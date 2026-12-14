"""Single-request remote helper. Python 3.8+ stdlib only, no installation."""

import base64
import codecs
import contextlib
import errno
import fcntl
import fnmatch
import hashlib
import json
import os
import platform
import re
import secrets
import selectors
import signal
import stat
import subprocess
import sys
import time
import unicodedata

MIN_PYTHON = (3, 8)
MAX_FILE = 8 * 1024 * 1024
MAX_PAGE = 256 * 1024
DIR_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
FILE_FLAGS = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK


class RequestError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def send(**fields):
    # A shell startup message may have left stdout mid-line.
    print("\n@ssh-kit/1 " + json.dumps(fields, separators=(",", ":")), flush=True)


def sha(value):
    return hashlib.sha256(value).hexdigest()


def valid_name(name):
    return (
        name not in ("", ".", "..")
        and "/" not in name
        and all(ord(c) >= 32 and ord(c) != 127 and not 0xD800 <= ord(c) <= 0xDFFF for c in name)
    )


def parts(path):
    if path.startswith(("/", "~")):
        raise RequestError("OUTSIDE", "Expected a relative path.")
    result = [name for name in path.split("/") if name not in (".", "")]
    if not all(valid_name(name) for name in result):
        raise RequestError("OUTSIDE", "Invalid path segment.")
    return result


@contextlib.contextmanager
def directory(fd, names):
    """Open every component without following symlinks, even after a rename."""
    current = os.dup(fd)
    try:
        for name in names:
            child = os.open(name, DIR_FLAGS, dir_fd=current)
            os.close(current)
            current = child
        yield current
    finally:
        os.close(current)


@contextlib.contextmanager
def project(root):
    if not root.startswith("/") or os.path.normpath(root) != root:
        raise RequestError("BAD_ROOT", "Reopen the remote folder in the local panel.")
    start = os.open("/", DIR_FLAGS)
    try:
        with directory(start, parts(root[1:])) as fd:
            yield fd
    finally:
        os.close(start)


def probe(path):
    if not (path == "~" or path.startswith(("~/", "/"))):
        raise RequestError("BAD_ROOT", "Enter an absolute path or ~/…")
    home = os.path.realpath(os.path.expanduser("~"))
    os.chdir(os.path.expanduser(path))
    root = os.getcwd()
    names = []
    with os.scandir(".") as entries:
        for entry in entries:
            if not valid_name(entry.name):
                continue
            try:
                is_dir = entry.is_dir(follow_symlinks=False)
            except OSError:
                continue
            if is_dir:
                names.append(entry.name)
                if len(names) > 500:
                    break
    return {
        "root": root,
        "home": home,
        "system": platform.system(),
        "directories": sorted(names[:500], key=str.casefold),
        "truncated": len(names) > 500,
    }


def list_files(fd, req):
    # Fail explicitly on enormous directories rather than silently returning
    # unstable pages from a partial sort.
    rows = []
    with os.scandir(fd) as entries:
        for item in entries:
            if not valid_name(item.name):
                continue
            if len(rows) >= 50000:
                raise RequestError("LIMIT", "Directory has over 50,000 entries. Use find_files.")
            try:
                info = item.stat(follow_symlinks=False)
            except FileNotFoundError:
                continue
            mode = info.st_mode
            kind = (
                "dir"
                if stat.S_ISDIR(mode)
                else "file"
                if stat.S_ISREG(mode)
                else "link"
                if stat.S_ISLNK(mode)
                else "other"
            )
            rows.append(
                {
                    "name": item.name,
                    "kind": kind,
                    "size": info.st_size,
                    "modified": int(info.st_mtime),
                }
            )
    rows.sort(key=lambda row: (row["kind"] != "dir", row["name"].casefold(), row["name"]))
    end = req["offset"] + req["limit"]
    return {
        "path": req["path"],
        "entries": rows[req["offset"] : end],
        "next": end if end < len(rows) else None,
    }


def read_regular(parent, name, limit=MAX_FILE):
    info = os.stat(name, dir_fd=parent, follow_symlinks=False)
    if not stat.S_ISREG(info.st_mode):
        raise RequestError(
            "FILE_TYPE", "Only regular files are supported. Links and devices are refused."
        )
    with os.fdopen(os.open(name, FILE_FLAGS, dir_fd=parent), "rb") as handle:
        info = os.fstat(handle.fileno())
        if not stat.S_ISREG(info.st_mode):
            raise RequestError("FILE_TYPE", "Expected a regular file.")
        if info.st_size > limit:
            raise RequestError("LIMIT", "File exceeds the size limit.")
        data = handle.read(limit + 1)
        if len(data) > limit:
            raise RequestError("LIMIT", "File grew beyond the size limit.")
        return data, info


def text(data):
    if b"\0" in data:
        raise RequestError("BINARY", "Binary file. Use download instead.")
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        raise RequestError("ENCODING", "Not UTF-8. Download the original file instead.")


def read_page(data, req):
    lines = text(data).splitlines(True)
    start = req["start"] - 1
    if start > 0 and start >= len(lines):
        raise RequestError("RANGE", "Start is beyond the last line.")
    page = []
    length = 0
    for line in lines[start : start + req["lines"]]:
        if length + len(line) > MAX_PAGE:
            if not page:
                raise RequestError("LIMIT", "Single line exceeds 256 Ki characters. Use download.")
            break
        page.append(line)
        length += len(line)
    end = start + len(page)
    return {
        "path": req["path"],
        "content": "".join(page),
        "sha256": sha(data),
        "bytes": len(data),
        "start": start + 1,
        "next": end + 1 if end < len(lines) else None,
    }


def replace_file(parent, name, req):
    # Cooperating ssh-kit writers lock the directory, not an inode that is
    # about to be swapped. External writers need not honor advisory locks.
    fcntl.flock(parent, fcntl.LOCK_EX)
    try:
        previous, info = read_regular(parent, name)
    except FileNotFoundError:
        previous, info = None, None
    current = sha(previous) if info else "new"
    if current != req["expected"]:
        raise RequestError(
            "CONFLICT", "File changed or already exists. Read it again before writing."
        )
    if req["op"] == "edit_file":
        original = text(previous)
        count = original.count(req["oldText"])
        if not count or (count > 1 and not req["all"]):
            raise RequestError("MATCH", f"Expected one match. Found {count}.")
        # Check before allocating, particularly when replacing a single byte.
        if (
            len(previous) + count * (len(req["newText"].encode()) - len(req["oldText"].encode()))
            > MAX_FILE
        ):
            raise RequestError("LIMIT", "Result exceeds 8 MiB.")
        data = original.replace(req["oldText"], req["newText"]).encode()
    elif req["op"] == "upload_file":
        data = base64.b64decode(req["base64"], validate=True)
    else:
        data = req["content"].encode()
    if len(data) > MAX_FILE:
        raise RequestError("LIMIT", "Result exceeds 8 MiB.")
    temp = ".ssh-kit-" + secrets.token_hex(12)
    handle = os.open(
        temp, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o600, dir_fd=parent
    )
    try:
        with os.fdopen(handle, "wb") as output:
            output.write(data)
            output.flush()
            if info:
                os.fchmod(output.fileno(), info.st_mode & 0o777)
            os.fsync(output.fileno())
        if info:
            now = os.stat(name, dir_fd=parent, follow_symlinks=False)
            if (info.st_ino, info.st_mtime_ns, info.st_size) != (
                now.st_ino,
                now.st_mtime_ns,
                now.st_size,
            ):
                raise RequestError("CONFLICT", "File changed while saving.")
            os.replace(temp, name, src_dir_fd=parent, dst_dir_fd=parent)
        else:
            # Hard-link creation is atomic and refuses to clobber a racing creator.
            os.link(temp, name, src_dir_fd=parent, dst_dir_fd=parent, follow_symlinks=False)
    finally:
        with contextlib.suppress(FileNotFoundError):
            os.unlink(temp, dir_fd=parent)
    return {"path": req["path"], "bytes": len(data), "sha256": sha(data), "created": info is None}


def matches_glob(path, chunks):
    if len(chunks) == 1:
        return fnmatch.fnmatchcase(path, chunks[0])

    # Between chunks, **/ accepts zero or more directories. Take the earliest
    # matching prefix since the next **/ can absorb any remaining directories.
    def matches(value, index):
        pattern = chunks[index]
        return fnmatch.fnmatchcase(value, pattern) or (
            index > 0 and fnmatch.fnmatchcase(value, "*/" + pattern)
        )

    for index in range(len(chunks) - 1):
        if not chunks[index]:
            continue
        end = path.find("/")
        while end != -1 and not matches(path[: end + 1], index):
            end = path.find("/", end + 1)
        if end == -1:
            return False
        path = path[end + 1 :]
    return matches(path, len(chunks) - 1)


def search(fd, req):
    matches = []
    skipped, scanned, budget = 0, 0, 64 * 1024 * 1024
    pattern = req["glob"]
    chunks = re.split(r"(?:^|(?<=/))\*\*/", pattern)
    content = req["op"] == "search_files"
    sensitive = req.get("caseSensitive", True)
    query = req.get("query", "")
    if not sensitive:
        query = query.casefold()
    prefix = "/".join(parts(req["path"]))
    ignore = {".git", "node_modules", "__pycache__", ".venv"}
    # fwalk opens directories by descriptor and does not follow symlinks.
    for current, dirs, files, parent in os.fwalk(".", dir_fd=fd, follow_symlinks=False):
        dirs[:] = sorted(d for d in dirs if d not in ignore and valid_name(d))
        if current.count("/") >= 64:
            skipped += len(dirs)
            dirs.clear()
        for name in sorted(files):
            scanned += 1
            if scanned > 100000 or budget <= 0:
                return {"matches": matches, "skipped": skipped, "truncated": True}
            if not valid_name(name):
                skipped += 1
                continue
            relative = os.path.join(current, name)[2:]
            path = os.path.join(prefix, relative)
            candidate = relative if "/" in pattern else name
            if not matches_glob(candidate, chunks):
                continue
            try:
                if not stat.S_ISREG(os.stat(name, dir_fd=parent, follow_symlinks=False).st_mode):
                    skipped += 1
                    continue
                if not content:
                    matches.append({"path": path})
                else:
                    data, _ = read_regular(parent, name, min(budget, 2 * 1024 * 1024))
                    budget -= len(data)
                    for number, line in enumerate(text(data).splitlines(), 1):
                        check = line if sensitive else line.casefold()
                        found = check.find(query)
                        if found >= 0:
                            start = max(0, found - 100)
                            matches.append(
                                {"path": path, "line": number, "text": line[start : start + 500]}
                            )
                            if len(matches) > req["limit"]:
                                break
            except (OSError, RequestError):
                skipped += 1
            if len(matches) > req["limit"]:
                return {"matches": matches[:-1], "skipped": skipped, "truncated": True}
    return {"matches": matches, "skipped": skipped, "truncated": False}


def project_snapshot(root, req):
    """One bounded delta over the existing SSH session. Never follow symlinks."""
    known = {item["path"]: item for item in req["files"]}
    rows, skipped, truncated = [], 0, False
    byte_budget, wire_budget = 64 * 1024 * 1024, MAX_FILE
    excluded = {
        "node_modules",
        "vendor",
        "__pycache__",
        "target",
        "dist",
        "build",
        "coverage",
        "venv",
    }
    reserved = {
        "agents.md",
        "agents.override.md",
        "codebuddy.md",
        "workbuddy.md",
        "claude.md",
        "gemini.md",
        "mcp.json",
        "workbuddy.local.md",
        "codebuddy.local.md",
        "claude.local.md",
    }

    def visible(name):
        name = unicodedata.normalize("NFKC", name)
        return (
            valid_name(name)
            and not name.startswith((".", "~"))
            and not name.endswith(".")
            and name == name.strip()
            and not any(c in name for c in ("\\", ":"))
            and name.lower() not in excluded | reserved
            and not re.search(
                r"^(id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|authorized_keys|known_hosts"
                r"|credentials(\.\w+)?|secrets?(\.\w+)?)$|\.(key|pem|p12|pfx|jks|keystore)$",
                name,
                re.IGNORECASE,
            )
        )

    def inspect(path, parent, name):
        nonlocal byte_budget, wire_budget, skipped, truncated
        item = known.get(path, {})
        if item.get("hold"):
            return
        info = os.stat(name, dir_fd=parent, follow_symlinks=False)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_size > MAX_FILE:
            skipped += 1
            return
        stamp = f"{info.st_dev}-{info.st_ino}-{info.st_size}-{info.st_mtime_ns}-{info.st_ctime_ns}"
        if item.get("stamp") == stamp:
            rows.append({"path": path, "sha256": item["base"], "stamp": stamp})
            return
        if info.st_size > byte_budget:
            truncated = True
            return
        data, opened = read_regular(parent, name, min(byte_budget, MAX_FILE))
        byte_budget -= len(data)
        current = os.stat(name, dir_fd=parent, follow_symlinks=False)
        if (
            not os.path.samestat(info, opened)
            or not os.path.samestat(info, current)
            or current.st_ctime_ns != info.st_ctime_ns
        ):
            skipped += 1
            return
        digest = sha(data)
        row = {"path": path, "sha256": digest, "stamp": stamp}
        if item.get("base") != digest:
            if wire_budget < len(data):
                truncated = True
                return
            text(data)
            row.update(bytes=len(data), base64=base64.b64encode(data).decode("ascii"))
            wire_budget -= len(data)
        rows.append(row)

    for path in known:
        names = parts(path)
        try:
            with directory(root, names[:-1]) as parent:
                inspect(path, parent, names[-1])
        except FileNotFoundError:
            rows.append({"path": path, "missing": True})
        except (OSError, RequestError):
            skipped += 1
    if req["discover"]:
        scanned = 0
        for current, dirs, files, parent in os.fwalk(".", dir_fd=root, follow_symlinks=False):
            scanned += 1
            if scanned > 10000:
                return {"rows": rows, "skipped": skipped, "truncated": True}
            dirs[:] = sorted(d for d in dirs if visible(d))
            if current.count("/") >= 39:
                dirs.clear()
            for name in sorted(files):
                scanned += 1
                if scanned > 10000 or len(rows) >= 200 or byte_budget <= 0:
                    return {"rows": rows, "skipped": skipped, "truncated": True}
                path = os.path.join(current, name)[2:]
                if path in known or not visible(name) or len(os.fsencode(path)) > 2048:
                    continue
                try:
                    inspect(path, parent, name)
                except (OSError, RequestError):
                    skipped += 1
    return {"rows": rows, "skipped": skipped, "truncated": truncated}


def stop_group(process):
    # A second hangup during cancellation must not interrupt group cleanup.
    signal.signal(signal.SIGHUP, signal.SIG_IGN)
    signal.signal(signal.SIGTERM, signal.SIG_IGN)
    for sig in (signal.SIGTERM, signal.SIGKILL):
        try:
            os.killpg(process.pid, sig)
        except ProcessLookupError:
            return
        except PermissionError:
            # Darwin can report EPERM when only the unreaped leader remains.
            if process.poll() is None:
                raise
            return
        if sig == signal.SIGTERM:
            time.sleep(0.15)


def run(fd, req):
    """Drain both pipes. The SSH stdin channel doubles as cancellation."""

    def disconnected(_signal, _frame):
        raise RequestError("CANCELLED", "SSH channel closed.")

    signal.signal(signal.SIGHUP, disconnected)
    signal.signal(signal.SIGTERM, disconnected)
    os.fchdir(fd)
    deadline = time.monotonic() + req["timeout"]
    timed_out = False
    process = subprocess.Popen(
        ["/bin/sh", "-c", req["command"]],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        start_new_session=True,
    )
    # poll works with SSH pipes, including the stdin pipe on macOS.
    with selectors.PollSelector() as selector:
        try:
            selector.register(sys.stdin, selectors.EVENT_READ, "cancel")
            decoders = {}
            for label, pipe in (("stdout", process.stdout), ("stderr", process.stderr)):
                selector.register(pipe, selectors.EVENT_READ, label)
                decoders[label] = codecs.getincrementaldecoder("utf-8")("replace")
            while len(selector.get_map()) > 1 or process.poll() is None:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    timed_out = True
                    stop_group(process)
                    break
                for key, _ in selector.select(min(remaining, 0.1)):
                    if key.data == "cancel":
                        raise RequestError("CANCELLED", "Command cancelled.")
                    chunk = os.read(key.fd, 16384)
                    output = decoders[key.data].decode(chunk, final=not chunk)
                    if output:
                        send(stream=key.data, text=output)
                    if not chunk:
                        selector.unregister(key.fileobj)
        except BaseException:
            stop_group(process)
            raise
        finally:
            process.wait()
            process.stdout.close()
            process.stderr.close()
    return {"exitCode": process.returncode, "timedOut": timed_out}


def dispatch(req):
    op = req["op"]
    if op == "probe":
        return probe(req["root"])
    with project(req["root"]) as root:
        if op == "project_snapshot":
            return project_snapshot(root, req)
        names = parts(req["path"])
        if op in ("list_files", "find_files", "search_files", "run_command"):
            with directory(root, names) as fd:
                if op == "run_command":
                    return run(fd, req)
                if op == "list_files":
                    return list_files(fd, req)
                return search(fd, req)
        if not names:
            raise RequestError("FILE_TYPE", "Expected a file path.")
        with directory(root, names[:-1]) as parent:
            name = names[-1]
            if op == "make_directory":
                os.mkdir(name, 0o700, dir_fd=parent)
                return {"path": req["path"], "created": True}
            if op in ("read_file", "download_file"):
                data, _ = read_regular(parent, name)
                if op == "download_file":
                    return {
                        "path": req["path"],
                        "base64": base64.b64encode(data).decode("ascii"),
                        "bytes": len(data),
                        "sha256": sha(data),
                    }
                return read_page(data, req)
            if op in ("edit_file", "write_file", "upload_file"):
                return replace_file(parent, name, req)
    raise RequestError("UNKNOWN", "Unknown operation.")


if __name__ == "__main__":
    try:
        if sys.version_info < MIN_PYTHON:
            minimum = ".".join(map(str, MIN_PYTHON))
            raise RequestError("PYTHON", f"The remote host needs Python {minimum} or later.")
        send(result=dispatch(json.loads(sys.stdin.buffer.readline(16 * 1024 * 1024))))
    except RequestError as error:
        send(error={"code": error.code, "message": str(error)})
    except OSError as error:
        code = errno.errorcode.get(error.errno, "IO")
        send(
            error={
                "code": code,
                "message": os.strerror(error.errno) if error.errno else "Remote I/O failed.",
            }
        )
    except (ValueError, KeyError, TypeError):
        send(error={"code": "INVALID_INPUT", "message": "Invalid remote request."})
