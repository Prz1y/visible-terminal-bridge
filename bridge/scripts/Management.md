# Local installation manager

Use a normal operator shell, Node.js 20.12+ on the Node 20 line, or Node 24 or 26, and the npm supplied with Node. Keep the checkout and the verified package outside the installation directory. Choose an empty, private directory on a local drive, with an existing physical parent. Avoid symlinks and junctions. The manager refuses an unrelated installation, including an older manual VTB prefix.

In 0.5.3, prefer the client plugin. Codex and Antigravity use Direct through their host command tools. DSH registers native tools. The manager provisions separate identities for the agent and its human viewer. Use `vtbtui` outside the apps and keep the CLI for scripts or fallback. Existing MCP integrations are optional.

## Install on Windows

The [0.5.3 release](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/releases/tag/v0.5.3) includes a standalone `manage.mjs`. Verify both the manager and the archive with `SHA256SUMS.txt` before executing them. From the download directory, use `.\manage.mjs` in place of `.\bridge\scripts\manage.mjs` below. From the repository root, select the package and its SHA-256 from a trusted release record or your own trusted build. A locally computed digest alone cannot authenticate a downloaded package.

```powershell
$root = Join-Path $env:LOCALAPPDATA 'VTB-managed'
$file = 'C:\Downloads\visible-terminal-bridge-0.5.3.tgz'
$sha = '<64 hexadecimal characters from the release record>'
node .\bridge\scripts\manage.mjs install $file --sha256 $sha --root $root --dry-run
node .\bridge\scripts\manage.mjs install $file --sha256 $sha --root $root
$manager = Join-Path $root 'manage.mjs'
node $manager cli --root $root -- start
node $manager status --root $root
node $manager tui --root $root --
```

The same commands work in a POSIX shell with `root="$HOME/vtb-managed"`, `manager="$root/manage.mjs"`, a local package path and the supplied digest. Use `node bridge/scripts/manage.mjs` from the checkout, or `node scripts/manage.mjs` from a trusted unpacked distribution. Run the manager outside any agent session with inherited VTB connection settings.

Add `--offline` to install or upgrade when the locked dependencies are in the local npm cache. A package built with `npm run package` includes a shrinkwrap. It still requires those dependency archives. The manager disables npm lifecycle scripts and binary links. On systems without a bundled native PTY binary, install the compiler, Python and the build tools for node-gyp. Offline native builds also require local Node headers.

## Connect clients

The operator starts the broker and authorizes the required scope separately. The manager supports archives containing the management and host setup scripts (0.5.3 and later). An older manual installation needs a fresh prefix. Create a local terminal in the TUI or with the CLI. Replace the example session placeholder with its exact UUID. Preview the policy, then apply it if appropriate.

```powershell
$session = '<existing session UUID>'
node $manager clients --root $root -- setup --clients codex,antigravity,dsh --session $session
node $manager clients --root $root -- setup --clients codex,antigravity,dsh --session $session --apply
node $manager clients --root $root -- doctor
```

Run the registration commands returned by setup for the desired hosts. The manager leaves third-party profiles under their respective plugin managers. Use a separate agent grant and human viewer binding in each client. A session-specific grant will not apply to a new terminal after the original closes.

## Register and diagnose host plugins

Use Python 3.11+ for the optional host manager. Install the official client CLIs, initialize their user profiles and complete any host-required reload. Use `--python` for a Python executable outside PATH. The Windows desktop panel helpers need Python 3, and Antigravity also uses pywinauto and pywin32. DSH uses its bundled runtime. On Windows use PowerShell 7 for cleanup if pnpm leaves its local DSH plugin link behind. Repeating unregister removes only a matching leftover link, even when the package entry is already gone. If the default Windows DSH CLI is not on PATH, the host manager looks in the standard user installation under LocalAppData.

```powershell
node $manager clients --root $root -- register
node $manager clients --root $root -- register --apply
node $manager clients --root $root -- doctor --hosts
```

`register` and `unregister` preview by default. Add `--only codex`, `--only antigravity` or `--only dsh` for one host. Add `--codex-cli FILE`, `--agy-cli FILE` or `--dsh-cli FILE` to select an absolute executable. The host check looks at the current user's local registrations. A different plugin source or a modified profile causes a conflict. Inspect the original installation and leave it untouched until ownership is clear. If a host command fails after another succeeds, inspect `doctor --hosts` and rerun the same request after addressing the reported host.

Open a fresh Codex or Antigravity conversation. In DSH, finish active work, quit the app completely and reopen it if it still shows an older plugin. Check `vtb_overview` and the **Open** and **View only** actions in **Connect to VTB**. Verify the expected viewer in each UI. The doctor confirms local files and identities, but cannot certify an open tab or an active model's tool inventory.

The manager creates `vtbtui.cmd` on Windows and `vtbtui` on Unix. It does not change PATH. Launch `& "$root\vtbtui.cmd"` in PowerShell or `"$root/vtbtui"` on Unix. These launchers follow the active package and use the managed broker. In Unix environments choose a short physical root to fit the local socket path.

Session-specific plans are deliberately narrow. Once a session ends, `doctor` reports `sessionActive:false`. It can still verify bindings and refresh files without changing the UUID. Unregister and remove the old assignments before authorizing a replacement session. For a dedicated personal broker, explicitly choose `--all-sessions` and optionally `--manage-sessions` and `--secret-use` as documented in the README.

## Switch or roll back

Use the next package and its own trusted digest. Check `status` first. An active terminal, a live viewer or a recoverable Windows PTY prevents a switch. Leave work running until it finishes. Never stop an active broker just to upgrade.

```powershell
node $manager upgrade $nextFile --sha256 $nextSha --root $root --dry-run
node $manager upgrade $nextFile --sha256 $nextSha --root $root
node $manager status --root $root
node $manager clients --root $root -- setup --apply
node $manager clients --root $root -- doctor
```

Use `node $manager rollback --root $root` to select the previous verified release. Refresh existing plugin sources with `clients setup --apply` and refresh the host registrations after either switch. Check the new broker identity and acquire control again before typing.

The shared runtime stays at `runtime/shared`. An offline broker stays offline. A running, idle broker restarts with the selected CLI. Managed policies are reissued under new principal IDs. One-time grants and leases expire. An exited terminal's in-memory screen disappears when the broker exits. Before shutdown the manager saves available bytes from opted-in terminal captures under the private runtime directory. Check `exported` for paths and `gap` for missing prefixes. Save important screens separately. A failed candidate start triggers a restart of the prior release when ownership is unambiguous.

## Uninstall

Use `node $manager clients --root $root -- unregister --apply` for managed host registrations, or unregister manually installed VTB plugins in their respective hosts first. To remove generated client files and revoke their managed bindings too, run `node $manager clients --root $root -- remove` to preview, followed by the same command with `--apply` while the broker is running.

```powershell
node $manager uninstall --root $root --dry-run
node $manager uninstall --root $root
```

The command verifies managed files and removes the installed releases and manager. It preserves runtime logs, retained assignments, unrecognized files and unrelated client settings. Inspect `retained` for the remaining root entries. An inert `active.json` allows a later installation alongside retained data. Keep that data private. A changed managed file blocks removal. Save your edits separately and restore the original file before retrying.

If an uninstall is interrupted after its preflight, use the original `scripts/manage.mjs` to repeat `uninstall --root DIR`. It checks remaining files against their receipts and preserves unrelated data.

## Inspect a problem

- `CHECKSUM` or `BAD_ARCHIVE` means the installer could not validate the supplied npm archive.
- `BUSY` means another operation owns the installation lock. If a process was interrupted, inspect the PID in `.vtb-manage.lock` and the selected broker before moving an abandoned lock aside. A failed operation never authorizes killing a process.
- `WRONG_BROKER` or `STALE_INSTANCE` means ownership changed. Keep all terminal sessions intact and check the runtime and selected CLI before retrying.
- `MODIFIED` or `UNSAFE_PATH` means the files, paths or ownership record differ from the managed installation. Never resolve this by relaxing ACLs.
