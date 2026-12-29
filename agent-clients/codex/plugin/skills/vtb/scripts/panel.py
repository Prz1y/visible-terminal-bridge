"""Attach a delegated viewer to a verified idle Windows Codex Desktop shell."""

import argparse
import json
from pathlib import Path
import re
import runpy
import subprocess
import sys
import tempfile
import time
from types import SimpleNamespace
from uuid import UUID, uuid4


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def absolute(value):
    path = Path(value)
    if not path.is_absolute() or not path.exists():
        raise argparse.ArgumentTypeError("Select an existing absolute path.")
    return path.resolve()


def identifier(value):
    return str(UUID(value))


def command(shell, argv):
    # The only permitted panel input is the local viewer invocation.
    args = list(map(str, argv))
    require(not any(re.search(r'[\x00-\x1f\x7f-\x9f"\u2018-\u201f\u2028\u2029]', s) for s in args),
            "Unsafe viewer argument.")
    if shell == "cmd.exe":
        require(not any("%" in s or "!" in s for s in args), "Use PowerShell for paths subject to cmd expansion.")
        return " ".join('"' + s + '"' for s in args)
    require(shell in {"powershell.exe", "pwsh.exe"}, "Unsupported panel shell.")
    return "& " + " ".join("'" + s.replace("'", "''") + "'" for s in args)


def inspect_agent(args):
    selector = ["--env-file", args.env_file] if args.env_file else ["--binding", args.agent_binding]
    cmd = [args.node, args.root / "agent-clients/direct.mjs", "--client", "codex", *selector, "--cli", args.cli]
    # Panel pairing needs view metadata, never the contents of the screen.
    proc = subprocess.run(cmd, input='{"op":"list"}\n{"op":"quit"}\n',
                          capture_output=True, encoding="utf-8", timeout=25, creationflags=subprocess.CREATE_NO_WINDOW)
    require(proc.returncode == 0, "Direct agent verification failed. Check the assigned grant and broker.")
    rows = proc.stdout.split("\n")
    info = json.loads(rows[0])
    access = info["access"]
    require(info["protocol"] == 3 and info["health"]["status"] == "ready" and
            info["brokerInstanceId"] == args.broker_instance and access["role"] == "agent" and
            access["displayName"] == "codex" and "read" in access["permissions"], "Unexpected Codex identity or broker.")
    selected = next((s for s in json.loads(rows[1]) if s["id"] == args.session), None)
    require(selected and selected["status"] == "running" and not selected["private"] and
            not selected["control"].get("private"),
            "Expected an active, nonprivate session in the assigned grant.")
    return info, selected["views"]


def assignment(args):
    info, views = inspect_agent(args)
    require(isinstance(info.get("autoTakeover"), bool), "The assigned adapter must report its takeover policy.")
    automatic = "1" if info["autoTakeover"] else "0"
    require(args.auto_takeover in (None, automatic), "Conflicting takeover policy. Omit --auto-takeover.")
    require(re.fullmatch(r"binding-[0-9a-f-]{36}\.json", args.binding.name), "Select a managed viewer binding.")
    binding = json.loads(args.binding.read_text(encoding="utf-8"))
    policy = binding["policy"]
    require(args.binding.name == "binding-" + identifier(binding["bindingId"]) + ".json" and
            binding["runtimeId"] == info["runtimeId"] and binding["brokerInstanceId"] == args.broker_instance and
            policy["role"] == "human" and policy["displayName"] == "codex-viewer" and
            {"read", "attach", "human-input"}.issubset(policy["permissions"]) and
            (policy["sessions"] == "*" or args.session in policy["sessions"]), "Wrong viewer binding or session scope.")
    owner = identifier(binding["principalId"])
    require(owner != info["access"]["principalId"], "The viewer must have an independent grant.")
    return info["access"], owner, views, automatic


def panel(args, console, target):
    access, owner, views, automatic = assignment(args)
    restricted = access["views"] != "*"
    def children():
        return {pid: name for pid, (parent, name) in console.process_table().items()
                if parent == target["pid"] and name not in {"conhost.exe", "openconsole.exe"}}

    ready = args.ready_id
    if restricted and not ready and hasattr(console, "viewer_receipt"):
        ready = console.viewer_receipt(args.broker_instance, args.session, "codex-viewer", owner,
                                       {p for p, name in children().items() if name == "node.exe"})
    ready = ready or str(uuid4())
    receipt = Path(tempfile.gettempdir()) / ("vtb-view-" + ready + ".json")

    def attached(candidates=None):
        if restricted:
            if not receipt.is_file():
                return None
            data = receipt.read_bytes()
            if not data.endswith(b"\n"):
                return None
            view = json.loads(data)
            require(view["brokerInstanceId"] == args.broker_instance and view["session"] == args.session and
                    view["role"] == ("observer" if args.read_only else "human") and
                    view["displayName"] == "codex-viewer" and view["principalId"] == owner and
                    view["readOnly"] is args.read_only, "Wrong viewer acknowledgement or mode.")
            pid = view["pid"]
        else:
            if candidates is None:
                candidates = inspect_agent(args)[1]
            pids = children()
            matches = [v for v in candidates
                       if v["sessionId"] == args.session and v["kind"] == "manual" and v["state"] == "attached"
                       and v["ownerId"] == owner and v["viewerPid"] in pids]
            if not matches:
                return None
            require(len(matches) == 1, "Multiple matching viewers.")
            view = matches[0]
            require(view["readOnly"] is args.read_only, "This viewer is in a different mode. No input sent.")
            pid = view["viewerPid"]
        require(children().get(pid) == "node.exe", "The viewer does not belong to this panel.")
        handle = console.open_process(0x1000, False, pid)
        console.require(handle)
        try:
            child = console.process_details(handle, pid)
            require(Path(child["image"]).resolve() == args.node and child["created"] >= target["created"],
                    "Viewer process identity changed.")
            if restricted:
                # A crashed viewer can leave a receipt behind. Reject a recycled Windows PID.
                require(receipt.stat().st_mtime_ns // 100 + 116444736000000000 >= child["created"],
                        "Stale viewer acknowledgement.")
        finally:
            console.close_handle(handle)
        return {"viewId": identifier(view["viewId"]), "viewerPid": pid, **({"readyId": ready} if restricted else {})}

    reuse = bool(children() or args.ready_id)
    if reuse:
        result = attached(views)
        require(result, "Busy panel or unverified viewer. Do not send input.")
    else:
        require("open" in access["permissions"], "Opening a panel requires read and open.")
        prompt = (args.expect_line or "").rstrip()
        prefix = "" if target["shell"] == "cmd.exe" else "PS "
        require(re.fullmatch(prefix + r"[A-Za-z]:\\[^<>\r\n]*>", prompt),
                "Match this thread's idle local shell and pass --expect-line.")
        viewer = args.root / "agent-clients/view.mjs"
        require(viewer.is_file(), "Missing the VTB panel viewer.")
        argv = [args.node, viewer, "--client", "codex", "--session", args.session,
                "--broker-instance", args.broker_instance, "--binding", args.binding, "--cli", args.cli,
                "--auto-takeover", automatic]
        if args.read_only:
            argv.append("--read-only")
        if restricted:
            require(not receipt.exists(), "Viewer receipt already exists.")
            argv.extend(["--ready-id", ready])
        require(not children(), "The shell is now busy.")
        console.run_worker({"action": "line", "target": args.target, "expect_line": prompt,
                            "expect_contains": args.contains, "text": command(target["shell"], argv)})
        deadline = time.monotonic() + 20
        result = None
        while not result and time.monotonic() < deadline:
            time.sleep(0.15)
            if "node.exe" in children().values():
                result = attached()
        require(result, "Viewer not confirmed. Read this panel and the VTB inventory before any retry.")
    return {"session": args.session, "brokerInstanceId": args.broker_instance, "target": args.target,
            "state": "attached", "readOnly": args.read_only, "reused": reuse, **result}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("root", "node", "cli", "binding"):
        parser.add_argument("--" + key, type=absolute, required=True)
    grant = parser.add_mutually_exclusive_group(required=True)
    grant.add_argument("--env-file", type=absolute)
    grant.add_argument("--agent-binding", type=absolute)
    parser.add_argument("--session", type=identifier, required=True)
    parser.add_argument("--broker-instance", type=identifier, required=True)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--target")
    action.add_argument("--check", action="store_true", help="Verify the grants without accessing the desktop")
    parser.add_argument("--read-only", action="store_true", help="Watch without keyboard control")
    parser.add_argument("--expect-line")
    parser.add_argument("--contains", action="append", default=[])
    parser.add_argument("--auto-takeover", choices=("0", "1"), help="Assert the configured policy, never override it")
    parser.add_argument("--ready-id", type=identifier, help="Previous receipt for a restricted-scope viewer")
    args = parser.parse_args()
    require(args.node.name.lower() == "node.exe", "Use the assigned absolute node.exe path.")
    helper = "agent-clients/codex/scripts/terminal.py"
    installed = args.cli.parent.parent / helper
    console = SimpleNamespace(**runpy.run_path(str(installed if installed.is_file() else args.root / helper)))
    console.check_permission_profile()
    if args.check:
        access, _, _, automatic = assignment(args)
        require("open" in access["permissions"], "Opening a panel requires read and open.")
        print(json.dumps({"state": "grants-verified", "session": args.session,
                          "readOnly": args.read_only, "autoTakeover": automatic == "1"}))
        return
    handle, target = console.verify_target(args.target)
    try:
        print(json.dumps(panel(args, console, target)))
    finally:
        console.close_handle(handle)


if __name__ == "__main__":
    try:
        main()
    except (OSError, RuntimeError, ValueError, KeyError, StopIteration, subprocess.TimeoutExpired) as error:
        print(json.dumps({"error": str(error) if isinstance(error, RuntimeError) else
                          "Panel verification failed. Inspect the existing view before retrying."}), file=sys.stderr)
        sys.exit(1)
