# workbuddy-ssh-kit

Bundled CLI and local MCP server for the **ssh-kit** WorkBuddy connector.
Requires macOS or Linux, Node.js 22.14+, OpenSSH and a Linux or macOS remote with Python 3.8+. There are no npm runtime dependencies or install scripts.

Install the verified release archive with `npm install -g --ignore-scripts ./workbuddy-ssh-kit-2.0.0-rc.2.tgz`. Run `workbuddy-ssh-kit doctor` and `workbuddy-ssh-kit ui`. Use `workbuddy-ssh-kit serve` for MCP stdio, or `workbuddy-ssh-kit --help` for all commands.

Choose a saved ID with `list`. Use `copy init ID` and `copy pull ID PATH` to prepare a local draft. Review edits, run `copy status ID` for the revision and explicitly submit using `copy push ID PATH REVISION`. Resolve conflicts in the local manager. Working copies, baselines and conflict backups persist in plaintext.

To follow selected files and route tasks to SSH, run `project configure ID '{"sync":"tracked","remoteTools":true,"writeBack":false,"terminal":false}'`. Use `project refresh ID` for one update or `project watch ID` to follow changes in the foreground. Bound sessions and project terminals also check enabled projects. The other sync settings are `off` and `project`. Project mode discovers eligible text within a 200-file and 64 MiB baseline limit. Enabling write-back sends stable edits of tracked files without additional confirmation. New files and deletions never propagate automatically.

Use `mcp-config --project-only` to follow a WorkBuddy group folder or `mcp-config --workspace ID` to pin a connector to a fixed target. Verify that `list_workspaces` returns just the expected ID with `bound: true`. In shell mode, run `terminal --here ID` from the matching working copy. `shell-init zsh` only prints the optional WorkBuddy macOS startup snippet. Terminal automation also needs the project option.

Use a trusted SSH alias and verify host fingerprints independently. Start read-only. In shell mode commands have the full permissions of the remote account. See SECURITY.md.
