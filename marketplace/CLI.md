# workbuddy-ssh-kit

Bundled CLI and local MCP server for the **ssh-kit** WorkBuddy connector.
Requires macOS or Linux, Node.js 22.14+, OpenSSH and a Linux or macOS remote with Python 3.8+. There are no npm runtime dependencies or install scripts.

Install the verified local release archive with `npm install -g --ignore-scripts ./workbuddy-ssh-kit-1.0.1.tgz`. Run `workbuddy-ssh-kit doctor` and `workbuddy-ssh-kit ui`. Use `workbuddy-ssh-kit serve` for MCP stdio, or `workbuddy-ssh-kit --help` for all commands.

Use a trusted SSH alias and verify host fingerprints independently. Start read-only. In shell mode commands have the full permissions of the remote account. See SECURITY.md.
