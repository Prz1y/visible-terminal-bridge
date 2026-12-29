"""Optional local host registration for managed VTB clients (Python 3.11+).

Use official plugin managers. Never infer permission from a matching name.
Only the VTB registrations in the selected user's default local profiles are
eligible. A conflicting source or a modified install requires manual review.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tomllib

NAME = "visible-terminal-bridge"
PLUGIN = NAME + "@vtb"
BUNDLE = "@local/" + NAME
WINDOWS = os.name == "nt"


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def read(path):
    return json.loads(path.read_bytes())


def digest(folder):
    require(folder.is_dir() and folder.resolve() == folder.absolute(), "Check the local plugin folder.")
    files = {}
    for item in folder.rglob("*"):
        require(not item.is_symlink() and item.resolve() == item.absolute(), "Unexpected linked plugin entry.")
        if item.is_file():
            files[item.relative_to(folder).as_posix()] = hashlib.sha256(item.read_bytes()).hexdigest()
    return hashlib.sha256(json.dumps(files, sort_keys=True).encode()).hexdigest()


def run(exe, *args, as_json=False):
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith("VTB_")}
    env.update(npm_config_offline="true", npm_config_ignore_scripts="true", DSH_TELEMETRY_DISABLED="1")
    argv = [exe, *map(str, args)]
    if WINDOWS and Path(exe).suffix.lower() in (".cmd", ".bat"):
        require(not any(set(arg) & set('&<>|^%!"\r\n') for arg in argv), "Use an executable path without shell characters.")
    proc = subprocess.run(argv, stdin=subprocess.DEVNULL, capture_output=True, timeout=120, env=env,
                          creationflags=subprocess.CREATE_NO_WINDOW if WINDOWS else 0)
    require(proc.returncode == 0, "Plugin manager failed. Check the host CLI and run doctor --hosts before retrying.")
    return json.loads(proc.stdout) if as_json else None


def executable(name, explicit):
    if explicit:
        path = Path(explicit)
        require(path.is_absolute() and path.is_file(), "Supply an absolute host CLI path.")
        return str(path)
    if name == "codex" and os.environ.get("CODEX_APP_RUNTIME_CLI_PATH"):
        return executable(name, os.environ["CODEX_APP_RUNTIME_CLI_PATH"])
    if name == "dsh" and WINDOWS:
        cli = Path(os.environ["LOCALAPPDATA"]) / "Programs/DeepSeek Harness/resources/runtime/cli/bin/dsh.cmd"
        if cli.is_file():
            return str(cli)
    return shutil.which("agy" if name == "antigravity" else name)


def inspect(name, src, sources, homes, receipt):
    home = homes[name]
    saved = receipt.get(name)
    if saved and saved.get("home") != str(home.resolve()):
        return "conflict"
    disabled = False
    if name == "dsh":
        profile = home / "package.json"
        if not profile.is_file():
            return "initialize"
        data = read(profile)
        entry = data.get("dependencies", {}).get(BUNDLE)
        count = data.get("dsh", {}).get("profile", {}).get("bundles", []).count(BUNDLE)
        link = home / "node_modules" / BUNDLE
        if not count and not entry:
            if not os.path.lexists(link):
                return "missing"
            if saved and saved.get("digest") == "linked" and link.resolve(strict=True) == src:
                return "link-only"
        if entry == "link:" + src.as_posix() and count == 1 and link.resolve(strict=True) == src:
            return "installed"
        return "conflict"
    if name == "codex":
        config = home / "config.toml"
        data = tomllib.loads(config.read_text(encoding="utf-8-sig")) if config.is_file() else {}
        entry = data.get("marketplaces", {}).get("vtb")
        plugin = data.get("plugins", {}).get(PLUGIN)
        if entry is not None:
            if entry.get("source_type") != "local" or not Path(entry.get("source", "")).samefile(sources):
                return "conflict"
        directory = home / "plugins/cache/vtb" / NAME
        candidates = list(directory.iterdir()) if directory.is_dir() else []
        if plugin is None:
            if candidates:
                return "conflict"
            return "market-only" if entry else "missing"
        if not entry or len(candidates) != 1:
            return "conflict"
        disabled = plugin.get("enabled") is not True
        installed = candidates[0]
    else:
        installed = home / "plugins" / NAME
        if not os.path.lexists(installed):
            return "missing"
    if installed.is_dir():
        local = digest(installed)
        if local == digest(src):
            return "disabled" if disabled else "installed"
        if saved and local == saved.get("digest"):
            return "disabled" if disabled else "update"
    return "conflict"


def change(name, cli, src, sources, home, state, remove):
    if name == "codex":
        if remove:
            if state != "market-only":
                run(cli, "plugin", "remove", PLUGIN, "--json")
            run(cli, "plugin", "marketplace", "remove", "vtb", "--json")
        else:
            if state == "update":
                run(cli, "plugin", "remove", PLUGIN, "--json")
            if state == "missing":
                run(cli, "plugin", "marketplace", "add", sources, "--json")
            run(cli, "plugin", "add", PLUGIN, "--json")
    elif name == "antigravity":
        if remove or state == "update":
            run(cli, "plugin", "uninstall", NAME)
        if not remove:
            run(cli, "plugin", "install", src)
    elif remove:
        if state != "link-only":
            run(cli, "plugin", "--profile", "desktop", "remove", BUNDLE)
        link = home / "node_modules" / BUNDLE
        # pnpm may leave the local package link behind. Never remove the target.
        if os.path.lexists(link):
            require(link.resolve(strict=True) == src, "Inspect the remaining DSH link.")
            if WINDOWS:
                # Windows PowerShell 5.1 may try to enumerate the contents of
                # a directory link. Never recurse or treat it as a real folder.
                ps = shutil.which("pwsh.exe")
                require(ps, "Use PowerShell 7 to remove the remaining DSH link, then repeat unregister.")
                script = ("$ErrorActionPreference='Stop';"
                          "if($PSVersionTable.PSVersion.Major -lt 7){throw 'PowerShell 7 required'};"
                          "$link=Get-Item -LiteralPath $env:DSH_PACKAGE_LINK -Force;"
                          "if($link.LinkType -notin @('SymbolicLink','Junction') -or "
                          "$link.ResolveLinkTarget($true).FullName -ine $env:DSH_PACKAGE_ROOT){throw 'Unexpected link'};"
                          "Remove-Item -LiteralPath $link.FullName -ErrorAction Stop")
                result = subprocess.run([ps, "-NoProfile", "-NonInteractive", "-Command", script],
                                        env={**os.environ, "DSH_PACKAGE_LINK": str(link), "DSH_PACKAGE_ROOT": str(src)},
                                        capture_output=True, creationflags=subprocess.CREATE_NO_WINDOW, timeout=20)
                require(result.returncode == 0, "Inspect the remaining DSH link and repeat unregister.")
            else:
                require(link.is_symlink(), "Expected the local DSH plugin link.")
                link.unlink()
    else:
        run(cli, "plugin", "--profile", "desktop", "add", "--offline", "--ignore-scripts", BUNDLE + "@link:" + src.as_posix())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("doctor", "register", "unregister"))
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--in-use", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--only", choices=("codex", "antigravity", "dsh"))
    for key in ("codex", "agy", "dsh"):
        parser.add_argument("--" + key + "-cli")
    args = parser.parse_args()
    require(not (args.action == "doctor" and args.apply), "Doctor is read-only.")
    root = args.root.resolve(strict=True)
    require(os.environ.get("CODEX_PERMISSION_PROFILE", "danger-full-access").lstrip(":") == "danger-full-access",
            "A restricted profile cannot configure clients.")
    require(not any(k.upper().startswith("VTB_") for k in os.environ), "Use the managed client command without selectors.")
    os.chdir(root)
    sources = root / "clients"
    agents = sources / "agent-clients"
    names = read(sources / "assignments.json")["plan"]["clients"]
    if args.only:
        require(args.only in names, "This client has no assignment.")
        names = [args.only]
    home = Path.home()
    homes = {"codex": Path(os.environ.get("CODEX_HOME", home / ".codex")),
             "antigravity": home / ".gemini/config",
             "dsh": Path(os.environ.get("DSH_HOME", home / ".dsh")) / "profiles/desktop"}
    targets = {"codex": agents / "codex/plugin", "antigravity": agents / "antigravity/plugin",
               "dsh": agents / "deepseek-harness"}
    explicit = {"codex": args.codex_cli, "antigravity": args.agy_cli, "dsh": args.dsh_cli}
    record = sources / "hosts.json"
    require(not record.is_symlink() and record.resolve() == record, "Check the local host record.")
    prior = read(record)['profiles'] if record.is_file() else {}

    remove = args.action == "unregister"
    def discover(name, cli):
        state = inspect(name, targets[name], sources, homes, prior)
        if state == "initialize" and remove and not os.path.lexists(homes[name] / "node_modules" / BUNDLE):
            return "missing"
        if state in ("initialize", "conflict") or not cli:
            return state
        if name == "codex":
            markets = run(cli, "plugin", "marketplace", "list", "--json", as_json=True)["marketplaces"]
            matches = [Path(m["root"]) for m in markets if m["name"] == "vtb"]
            if len(matches) > 1 or (matches and not matches[0].samefile(sources)) or (not matches and state != "missing"):
                return "conflict"
        if name == "antigravity":
            plugins = [p for p in run(cli, "plugin", "list", "--json", as_json=True) if p["name"] == NAME]
            if plugins:
                folder = homes[name] / "plugins" / NAME
                if (len(plugins) != 1 or state == "missing" or not Path(plugins[0]["path"]).samefile(folder)
                        or plugins[0]["version"] != read(folder / "plugin.json")["version"]
                        or plugins[0]["skills"] != ["vtb"]):
                    return "conflict"
                if not plugins[0]["enabled"]:
                    return "disabled"
            elif state != "missing":
                return "conflict"
        return state

    hashes = read(sources / "assignments.json")["hashes"]
    steps = []
    for name in names:
        cli = executable(name, explicit[name])
        if name != "dsh" and not remove:
            directory = targets[name]
            prefix = directory.relative_to(root).as_posix() + "/"
            owned = {key[len(prefix):]: val for key, val in hashes.items() if key.startswith(prefix)}
            require(digest(directory) == hashlib.sha256(json.dumps(owned, sort_keys=True).encode()).hexdigest(),
                    "Inspect additional files in the " + name + " plugin source before registering.")
        state = discover(name, cli)
        action = "none" if args.action == "doctor" or state == ("missing" if remove else "installed") else args.action
        steps.append(dict(name=name, state=state, command=action, cli=cli))
    if args.apply:
        for task in steps:
            require(not args.in_use or task["command"] == "none" or (not remove and task["state"] in ("missing", "market-only")),
                    "Finish assigned sessions before changing an installed plugin.")
            require(task["state"] != "disabled" or remove, "Respect the disabled plugin. Re-enable it in its host to refresh it.")
            require(task["state"] not in ("conflict", "initialize"), task["name"] + ": initialize the host or resolve a different registration.")
            require(task["command"] == "none" or (remove and task["state"] == "link-only") or task["cli"], task["name"] + ": supply the official CLI path.")
        for task in steps:
            name = task["name"]
            if task["command"] != "none":
                change(name, task["cli"], targets[name], sources, homes[name], task["state"], remove)
            task["state"] = discover(name, task["cli"])
            require(task["state"] == ("missing" if remove else "installed"), "Inspect the " + name + " registration.")
            if remove:
                prior.pop(name, None)
            else:
                prior[name] = {"home": str(homes[name].resolve()),
                               "digest": digest(targets[name]) if name != "dsh" else "linked"}
            print(json.dumps({"record": prior}), flush=True)
    print(json.dumps({"hosts": steps, "ready": all(t["state"] == ("missing" if remove else "installed") and (remove or bool(t["cli"])) for t in steps)}))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(json.dumps({"error": str(error) if isinstance(error, RuntimeError) else
                          "Cannot verify the selected host. Inspect its CLI path and VTB registration."}))
        sys.exit(1)
