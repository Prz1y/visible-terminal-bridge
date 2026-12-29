"""Show a managed VTB viewer in the foreground Antigravity App on Windows."""

import argparse
import ctypes as ct
import json
import os
from pathlib import Path
import re
import runpy
import subprocess
import sys
import tempfile
import time
from types import SimpleNamespace
from uuid import UUID, uuid4


class PanelError(RuntimeError):
    pass


def require(ok, message):
    if not ok:
        raise PanelError(message)


def absolute(value):
    path = Path(value)
    if not path.is_absolute() or not path.exists():
        raise argparse.ArgumentTypeError("Select an existing absolute path.")
    return path.resolve()


def identifier(value):
    return str(UUID(value))


def inventory(args):
    selector = ["--env-file", args.env_file] if args.env_file else ["--binding", args.agent_binding]
    proc = subprocess.run(
        [args.node, args.root / "agent-clients/direct.mjs", "--client", "antigravity", *selector, "--cli", args.cli],
        input='{"op":"list"}\n{"op":"quit"}\n', capture_output=True, encoding="utf-8",
        timeout=25, creationflags=subprocess.CREATE_NO_WINDOW,
    )
    require(proc.returncode == 0, "Verify the assigned Antigravity grant and broker.")
    overview, listing, _ = map(json.loads, proc.stdout.rstrip("\n").split("\n"))
    access = overview["access"]
    require(overview["protocol"] == 3 and overview["health"]["status"] == "ready" and
            overview["brokerInstanceId"] == args.broker_instance and access["role"] == "agent" and
            access["displayName"] == "antigravity" and "read" in access["permissions"], "Wrong agent or broker.")
    require(isinstance(overview.get("autoTakeover"), bool), "Use the matching direct adapter with takeover support.")
    takeover = "1" if overview["autoTakeover"] else "0"
    require(args.auto_takeover in (None, takeover), "The takeover setting conflicts with the assigned selector.")
    args.auto_takeover = takeover
    session = next((item for item in listing if item["id"] == args.session), None)
    require(session and session["status"] == "running" and not session["private"] and not session["control"].get("private"),
            "Select an active, nonprivate session in the assigned scope.")
    require(re.fullmatch(r"binding-[0-9a-f-]{36}\.json", args.binding.name), "Select a managed viewer binding.")
    binding = json.loads(args.binding.read_text(encoding="utf-8"))
    policy = binding["policy"]
    require(args.binding.name == "binding-" + identifier(binding["bindingId"]) + ".json" and
            binding["runtimeId"] == overview["runtimeId"] and binding["brokerInstanceId"] == args.broker_instance and
            binding["principalId"] != access["principalId"] and policy["role"] == "human" and
            policy["displayName"] == "antigravity-viewer" and
            {"read", "attach", "human-input"}.issubset(policy["permissions"]) and
            (policy["sessions"] == "*" or args.session in policy["sessions"]), "Wrong viewer grant or session scope.")
    owner = identifier(binding["principalId"])
    existing = [v for v in session["views"] if v["kind"] == "manual" and v["state"] == "attached" and
                v["sessionId"] == args.session and v["ownerId"] == owner]
    require(len(existing) <= 1, "Multiple viewers match this assignment. Inspect the terminal tabs.")
    require(not existing or existing[0]["readOnly"] is args.read_only,
            "The matching viewer is in a different mode. Detach it before changing modes.")
    return access, owner, existing[0] if existing else None


def viewer_command(args, shell, ready):
    # Only fixed viewer flags and canonical paths enter a fresh shell. No command or text argument.
    parts = [args.node, args.root / "agent-clients/view.mjs", "--client", "antigravity", "--session", args.session,
             "--broker-instance", args.broker_instance, "--binding", args.binding, "--cli", args.cli, "--ready-id", ready]
    if getattr(args, "agy_prefix", None):
        parts.extend(["--agy-prefix", args.agy_prefix])
    if args.read_only:
        parts.append("--read-only")
    if args.auto_takeover is not None:
        parts.extend(["--auto-takeover", args.auto_takeover])
    parts = list(map(str, parts))
    require(not any(re.search(r'[\x00-\x1f\x7f-\x9f"\u2018-\u201f\u2028\u2029]', p) for p in parts),
            "Unsafe viewer path.")
    if shell == "cmd.exe":
        require(not any("%" in p or "!" in p for p in parts), "Use PowerShell for paths subject to cmd expansion.")
        return " ".join('"' + p + '"' for p in parts)
    require(shell in {"pwsh.exe", "powershell.exe"}, "Unsupported terminal shell.")
    return "& " + " ".join("'" + p.replace("'", "''") + "'" for p in parts)


def process(console, pid):
    handle = console.open_process(0x1000, False, pid)
    console.require(handle)
    try:
        console.check_tokens(handle)
        return console.process_details(handle, pid)
    finally:
        console.close_handle(handle)


def app_shell(console, processes, pid, app):
    parent, name = processes[pid]
    require(name in console.SHELL_NAMES, "Unsupported terminal process.")
    shell = process(console, pid)
    host = process(console, parent)
    if parent != app["pid"]:
        location = Path(app["image"]).parent / "resources/bin/language_server.exe"
        require(Path(host["image"]) == location and processes[parent][0] == app["pid"],
                "The shell does not belong to this Antigravity window.")
    require(app["created"] <= host["created"] <= shell["created"] and
            app["session"] == host["session"] == shell["session"], "Terminal process identity changed.")
    return {**shell, "shell": name}


class NativeWindow:
    def __init__(self, console, expected):
        from pywinauto import Desktop
        import win32gui
        import win32process

        self.gui = win32gui
        self.hwnd = expected if expected is not None else win32gui.GetForegroundWindow()
        require(self.hwnd and self.foreground(), "Select the intended Antigravity window.")
        self.app = process(console, win32process.GetWindowThreadProcessId(self.hwnd)[1])
        paths = [Path(os.environ[k]) / suffix / "Antigravity.exe" for k, suffix in
                 (("LOCALAPPDATA", "Programs/antigravity"), ("ProgramFiles", "Antigravity")) if k in os.environ]
        require(Path(self.app["image"]) in paths and win32gui.GetClassName(self.hwnd) == "Chrome_WidgetWin_1",
                "The foreground window is not the local Antigravity App.")
        self.root = Desktop(backend="uia").window(handle=self.hwnd).wrapper_object()
        self.check()

    def foreground(self):
        # Recheck focus only. Never activate windows or replay an action.
        if self.gui.GetForegroundWindow() == self.hwnd:
            return not self.gui.IsIconic(self.hwnd)
        deadline = time.monotonic() + 2
        while not self.gui.IsIconic(self.hwnd):
            if self.gui.GetForegroundWindow() == self.hwnd:
                return True
            if time.monotonic() >= deadline:
                break
            time.sleep(0.1)
        return False

    def check(self):
        require(self.foreground() and self.root.process_id() == self.app["pid"],
                "The active Antigravity window changed. Inspect the current tab before any retry.")

    def action(self, titles):
        buttons = [item for title in titles
                   for item in self.root.descendants(control_type="Button", title=title)
                   if item.is_visible() and item.is_enabled()]
        require(len(buttons) <= 1, "Multiple actions match. Select the intended Antigravity conversation.")
        return buttons[0] if buttons else None

    def wait_terminal(self):
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            self.check()
            terminal = self.action(("Terminal", "终端"))
            if terminal:
                return terminal
            time.sleep(0.12)
        raise PanelError("The app did not expose a Terminal action. No input sent.")

    def open_terminal(self):
        terminal = self.action(("Terminal", "终端"))
        if not terminal:
            terminal = self.action(("New Terminal", "新建终端"))
        if not terminal:
            # Prefer the side panel's launcher to avoid changing a layout preference.
            # A conversation with a closed side panel may only expose Overview.
            new_tab = self.action(("New Tab", "新标签页"))
            self.check()
            if new_tab:
                classes = set((new_tab.element_info.class_name or "").split())
                require("agy-button" in classes and classes.intersection({"agy-button-icon", "agy-button-custom"}),
                        "Unrecognized New Tab control.")
                new_tab.invoke()
                terminal = self.wait_terminal()
            else:
                labels = ("Toggle Overview Panel", "显示/隐藏概览面板")
                toggle = self.action(labels)
                require(toggle and "agy-button" in (toggle.element_info.class_name or "").split(),
                        "No Antigravity terminal launcher. Expose the Overview panel.")
                self.check()
                require(toggle.get_toggle_state() == 0, "Only a collapsed Overview can be expanded.")
                identity = toggle.element_info.runtime_id
                context = self.root.window_text()
                toggle.toggle()
                try:
                    terminal = self.wait_terminal()
                except PanelError:
                    # Nothing launched. Restore only this unchanged, foreground control.
                    current = self.action(labels)
                    self.check()
                    if (identity and current and context == self.root.window_text() and
                            current.element_info.runtime_id == identity and
                            current.get_toggle_state() == 1):
                        current.toggle()
                    raise
        self.check()
        terminal.invoke()

    def select_existing(self, session, view, read_only):
        title = "VTB S:" + session[:8] + " V:" + view[:8] + " |"
        # The App represents side tabs as buttons. Exclude the separate Close
        # button and split-group titles, which can refer to an inactive pane.
        owners = ("Read only",) if read_only else ("available", "agent", "human")
        names = {title + " " + owner for owner in owners}
        tabs = [(role, t) for role in ("TabItem", "Button") for t in self.root.descendants(control_type=role)
                if t.is_visible() and t.is_enabled() and t.window_text() in names]
        require(len(tabs) == 1, "A viewer is already attached. Select its terminal tab without opening another.")
        self.check()
        role, tab = tabs[0]
        if role == "TabItem":
            tab.select()
            require(tab.is_selected(), "The matching terminal tab could not be selected.")
            return
        def current():
            properties = tab.element_info.element.CurrentAriaProperties or ""
            return "current=page" in properties.split(";") and tab.window_text() in names and self.terminal_visible()

        if current():
            return
        tab.invoke()
        deadline = time.monotonic() + 3
        while time.monotonic() < deadline:
            self.check()
            if current():
                return
            time.sleep(0.1)
        raise PanelError("Viewer attached. Check its terminal tab before continuing.")

    def terminal_inputs(self):
        self.check()
        return [e for e in self.root.descendants(control_type="Edit")
                if "xterm-helper-textarea" in (e.element_info.class_name or "").split()
                or e.element_info.name in ("Terminal input", "终端输入")]

    def terminal_focused(self):
        return any(e.has_keyboard_focus() for e in self.terminal_inputs())

    def terminal_visible(self):
        return any(e.is_visible() for e in self.terminal_inputs())


def idle_prompt(screen, shell):
    # A narrow side panel can wrap the working directory onto several rows.
    # Only join full-width predecessors and recheck the cursor before input.
    left, top, right, _ = screen["window"]
    row = screen["cursor"][1] - top
    if left or row < 0 or row >= len(screen["screen"]):
        return None
    prefix = "" if shell == "cmd.exe" else "PS "
    text = screen["screen"][row]
    while True:
        if re.fullmatch(prefix + r"[A-Za-z]:\\[^<>\r\n]*>", text):
            return text, screen["cursor"], screen["window"]
        if not row or right + 1 != screen["size"][0] or len(screen["screen"][row - 1]) != right + 1:
            return None
        row -= 1
        text = screen["screen"][row] + text


def start_viewer(console, window, args, ready):
    # The helper runs detached from its caller. Never send keystrokes to the desktop.
    before = console.process_table()
    window.open_terminal()
    deadline = time.monotonic() + 10
    shell = None
    while time.monotonic() < deadline:
        processes = console.process_table()
        candidates = [pid for pid, (parent, name) in processes.items()
                      if pid not in before and name in console.SHELL_NAMES and
                      (parent == window.app["pid"] or processes.get(parent, (None,))[0] == window.app["pid"])]
        require(len(candidates) <= 1, "Ambiguous new shells. No viewer command sent.")
        if candidates and window.terminal_focused():
            shell = app_shell(console, processes, candidates[0], window.app)
            break
        time.sleep(0.12)
    require(shell, "No verified new Antigravity terminal. No input sent.")
    line = viewer_command(args, shell["shell"], ready)
    console.free_console()
    # A new Windows ConPTY process can be listed before its console is ready.
    while not console.attach_console(shell["pid"]):
        error = ct.get_last_error()
        if error != 31 or time.monotonic() >= deadline:
            raise PanelError("Cannot attach to the new local console. No input sent.")
        time.sleep(0.1)
        require(process(console, shell["pid"])["target"] == shell["target"], "The new shell changed.")
    handles = []
    try:
        out = console.open_console_device("CONOUT$", 0x80000000)
        handles.append(out)
        while time.monotonic() < deadline:
            prompt = idle_prompt(console.read_screen(out), shell["shell"])
            if prompt:
                break
            time.sleep(0.1)
        else:
            raise PanelError("No empty local prompt detected.")
        keys = console.text_events(line) + console.named_key_events("enter")
        inp = console.open_console_device("CONIN$", 0xC0000000)
        handles.append(inp)
        require(window.terminal_focused() and process(console, shell["pid"])["target"] == shell["target"] and
                set(console.console_processes()) == {shell["pid"], os.getpid()}, "Terminal focus or ownership changed.")
        require(idle_prompt(console.read_screen(out), shell["shell"]) == prompt,
                "The terminal prompt changed. No input sent.")
        events = (console.InputRecord * len(keys))(*keys)
        written = ct.c_ulong()
        require(console.write_input(inp, events, len(keys), ct.byref(written)) and written.value == len(keys),
                "Viewer submission uncertain. Check the existing panel without retrying.")
    finally:
        for handle in handles:
            console.close_handle(handle)
        console.free_console()
    return shell


def attach(console, args):
    import win32api
    import win32event

    window = NativeWindow(console, args.window)
    mutex = win32event.CreateMutex(None, False, "Local\\VTB-Antigravity-" + str(window.hwnd))
    require(win32event.WaitForSingleObject(mutex, 0) == win32event.WAIT_OBJECT_0, "Another panel request is active.")
    try:
        access, owner, existing = inventory(args)
        require(not args.ready_id or existing or access["views"] != "*", "The previous viewer is no longer attached.")
        previous = args.ready_id
        if not previous and not existing and access["views"] != "*" and hasattr(console, "viewer_receipt"):
            pids = {p for p, (_, name) in console.process_table().items() if name == "node.exe"}
            previous = console.viewer_receipt(args.broker_instance, args.session, "antigravity-viewer", owner, pids)
        ready = previous or str(uuid4())
        receipt = Path(tempfile.gettempdir()) / ("vtb-view-" + ready + ".json")
        shell = None
        if not existing and not previous:
            require("open" in access["permissions"] and not receipt.exists(), "Opening requires read and open.")
            shell = start_viewer(console, window, args, ready)
            deadline = time.monotonic() + 20
            while not receipt.exists() and time.monotonic() < deadline:
                time.sleep(0.15)
            if access["views"] == "*":
                _, current, existing = inventory(args)
                require(current == owner and existing, "The broker did not confirm this viewer.")
        if shell or not existing:
            require(receipt.is_file(), "No viewer receipt. Check the existing panel before retrying.")
            # The viewer creates its exclusive file before writing the JSON line.
            # Only the new launch may wait for publication, never resubmit it.
            with receipt.open("rb") as reader:
                data = reader.read()
                while shell and not data.endswith(b"\n") and time.monotonic() < deadline:
                    time.sleep(0.025)
                    reader.seek(0)
                    data = reader.read()
            require(data.endswith(b"\n"), "Incomplete viewer receipt. Check the existing panel.")
            r = json.loads(data)
            require(r["brokerInstanceId"] == args.broker_instance and r["session"] == args.session and
                    r["principalId"] == owner and r["role"] == ("observer" if args.read_only else "human") and
                    r["displayName"] == "antigravity-viewer" and r["readOnly"] is args.read_only,
                    "Wrong viewer receipt or mode.")
            if existing:
                require(existing["viewId"] == r["viewId"] and existing["viewerPid"] == r["pid"], "Viewer changed.")
            pid, view = r["pid"], identifier(r["viewId"])
        else:
            pid, view = existing["viewerPid"], identifier(existing["viewId"])
        viewer = process(console, pid)
        processes = console.process_table()
        target = app_shell(console, processes, processes[pid][0], window.app)
        require(Path(viewer["image"]) == args.node and viewer["created"] >= target["created"] and
                viewer["session"] == target["session"], "Viewer process identity changed.")
        if shell or not existing:
            require(receipt.stat().st_mtime_ns // 100 + 116444736000000000 >= viewer["created"], "Stale viewer receipt.")
        if shell:
            require(target["target"] == shell["target"], "The viewer opened in another terminal.")
        else:
            window.select_existing(args.session, view, args.read_only)
        return {"state": "attached", "session": args.session, "brokerInstanceId": args.broker_instance,
                "viewId": view, "viewerPid": pid, "readOnly": args.read_only, "reused": not shell, "window": window.hwnd,
                **({"readyId": ready} if access["views"] != "*" else {})}
    finally:
        win32event.ReleaseMutex(mutex)
        win32api.CloseHandle(mutex)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("root", "node", "cli", "binding"):
        parser.add_argument("--" + key, type=absolute, required=True)
    selector = parser.add_mutually_exclusive_group(required=True)
    selector.add_argument("--env-file", type=absolute)
    selector.add_argument("--agent-binding", type=absolute)
    parser.add_argument("--session", type=identifier, required=True)
    parser.add_argument("--broker-instance", type=identifier, required=True)
    parser.add_argument("--window", type=lambda value: int(value, 0))
    parser.add_argument("--ready-id", type=identifier)
    parser.add_argument("--read-only", action="store_true", help="Watch without keyboard control")
    parser.add_argument("--agy-prefix", choices=("ctrl-shift-f12",))
    parser.add_argument("--auto-takeover", choices=("0", "1"))
    parser.add_argument("--check", action="store_true", help="Check both grants without accessing the desktop.")
    args = parser.parse_args()
    require(os.name == "nt" and args.node.name.lower() == "node.exe" and args.cli.name == "cli.js" and
            (args.root / "agent-clients/view.mjs").is_file(), "Select the local Windows VTB installation.")
    # The installed CLI also ships the Windows console primitives used by the Codex adapter.
    file = Path("agent-clients/codex/scripts/terminal.py")
    installed = args.cli.parent.parent / file
    console = SimpleNamespace(**runpy.run_path(str(installed if installed.is_file() else args.root / file)))
    if "CODEX_PERMISSION_PROFILE" in os.environ:
        console.check_permission_profile()
    console.check_tokens(console.current_process())
    if args.check:
        access, _, existing = inventory(args)
        require(existing or "open" in access["permissions"], "Opening requires read and open.")
        print(json.dumps({"state": "grants-verified", "session": args.session, "existing": bool(existing),
                          "readOnly": args.read_only, "autoTakeover": args.auto_takeover == "1"}))
    elif any(stream.isatty() for stream in (sys.stdout, sys.stderr, sys.stdin)):
        child = subprocess.run([sys.executable, "-B", *sys.argv], input=b"", capture_output=True,
                               creationflags=subprocess.CREATE_NO_WINDOW, timeout=90)
        sys.stdout.buffer.write(child.stdout)
        sys.stderr.buffer.write(child.stderr)
        sys.exit(child.returncode)
    else:
        print(json.dumps(attach(console, args)))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        message = str(error) if isinstance(error, PanelError) else "Panel verification failed. Check the existing tab."
        print(json.dumps({"error": message}), file=sys.stderr)
        sys.exit(1)
