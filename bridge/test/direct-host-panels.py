"""Check Windows panel selection without launching an app or sending any keys."""

import json
from pathlib import Path
import runpy
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch
from uuid import uuid4


clients = Path(__file__).resolve().parents[2] / "agent-clients"
codex, agy = [runpy.run_path(str(clients / key / "plugin/skills/vtb/scripts/panel.py"))
              for key in ("codex", "antigravity")]


class Selection(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name).resolve()
        self.binding_id = str(uuid4())
        self.args = SimpleNamespace(
            session=str(uuid4()), broker_instance=str(uuid4()), root=self.root, cli=self.root / "cli.js",
            env_file=self.root / "assigned.env", binding=self.root / ("binding-" + self.binding_id + ".json"),
            node=self.root / "node.exe", auto_takeover=None, agy_prefix=None, read_only=False,
            target="100:1", expect_line="PS C:\\>", ready_id=None, contains=[],
        )
        self.viewer = self.root / "agent-clients/view.mjs"
        self.viewer.parent.mkdir()
        self.viewer.touch()
        self.owner = str(uuid4())
        self.agent = str(uuid4())
        self.view = dict(kind="manual", state="attached", ownerId=self.owner, readOnly=False,
                         viewId=str(uuid4()), viewerPid=222, sessionId=self.args.session)
        self.grant = dict(bindingId=self.binding_id, principalId=self.owner, runtimeId="mock",
                          brokerInstanceId=self.args.broker_instance, policy=dict(
                              role="human", permissions=["read", "attach", "human-input"], sessions=[self.args.session]))
        self.console = SimpleNamespace(
            process_table=lambda: {222: (100, "node.exe")}, open_process=lambda *_: 2,
            require=lambda h: self.assertEqual(h, 2), close_handle=lambda _: None, run_worker=Mock(),
            process_details=lambda *_: dict(image=str(self.args.node), created=3))
        self.shell = dict(pid=100, shell="pwsh.exe", created=1)
        self.run = self.enterContext(patch.object(subprocess, "run"))
        self.enterContext(patch.object(subprocess, "CREATE_NO_WINDOW", 0, create=True))

    def respond(self, client, views=None, private=False, allowed=True):
        self.grant["policy"]["displayName"] = client + "-viewer"
        self.args.binding.write_text(json.dumps(self.grant), encoding="utf-8")
        info = dict(protocol=3, runtimeId="mock", brokerInstanceId=self.args.broker_instance,
                    health=dict(status="ready"), autoTakeover=True, access=dict(
                        principalId=self.agent, role="agent", displayName=client,
                        views="*" if allowed else [], permissions=["read", "open"]))
        listing = [dict(id=self.args.session, status="running", private=private, control={},
                        views=[self.view] if views is None else views)]
        self.run.return_value = SimpleNamespace(returncode=0, stdout="\n".join(map(json.dumps, [info, listing, {}])))

    def test_reuse(self):
        for mode in (True, False):
            self.args.read_only = self.view["readOnly"] = mode
            self.respond("codex")
            self.run.reset_mock()
            result = codex["panel"](self.args, self.console, self.shell)
            self.assertEqual(self.run.call_count, 1)
            self.assertNotIn("--read", self.run.call_args.args[0])
            self.assertTrue(result["reused"])
            self.assertEqual(result["viewId"], self.view["viewId"])
            self.assertIs(result["readOnly"], mode)
            self.respond("antigravity")
            self.assertEqual(agy["inventory"](self.args)[2], self.view)
        self.console.run_worker.assert_not_called()

    def test_readonly_title_and_evidence(self):
        self.args.read_only = True
        self.respond("codex", [], allowed=False)
        rid = str(uuid4())
        data = dict(brokerInstanceId=self.args.broker_instance, session=self.args.session, pid=222,
                    viewId=self.view["viewId"], role="observer", displayName="codex-viewer",
                    principalId=self.owner, readOnly=True)
        (self.root / ("vtb-view-" + rid + ".json")).write_text(json.dumps(data) + "\n", encoding="utf8")
        self.console.viewer_receipt = Mock(return_value=rid)
        with patch.object(tempfile, "gettempdir", return_value=str(self.root)):
            result = codex["panel"](self.args, self.console, self.shell)
        self.assertEqual(result["readyId"], rid)
        self.assertTrue(result["reused"])
        self.console.run_worker.assert_not_called()
        title = "VTB S:" + self.args.session[:8] + " V:" + self.view["viewId"][:8] + " | Read only"
        tab = Mock()
        tab.window_text.return_value = title
        tab.is_selected.return_value = True
        window = Mock()
        window.root.descendants.side_effect = lambda control_type: [tab] if control_type == "TabItem" else []
        agy["NativeWindow"].select_existing(window, self.args.session, self.view["viewId"], True)
        tab.select.assert_called_once()
        with self.assertRaisesRegex(RuntimeError, "already attached"):
            agy["NativeWindow"].select_existing(window, self.args.session, self.view["viewId"], False)

    def test_wrong_mode(self):
        for mode in (True, False):
            self.args.read_only = mode
            self.view["readOnly"] = not mode
            self.respond("codex")
            with self.assertRaisesRegex(RuntimeError, "different mode"):
                codex["panel"](self.args, self.console, self.shell)
            self.respond("antigravity")
            with self.assertRaisesRegex(RuntimeError, "different mode"):
                agy["inventory"](self.args)
        self.console.run_worker.assert_not_called()

    def test_private_or_wrong_binding(self):
        for client, inspect in [("codex", codex["assignment"]), ("antigravity", agy["inventory"])]:
            self.grant["principalId"] = self.owner
            self.respond(client, private=True)
            with self.assertRaisesRegex(RuntimeError, "nonprivate"):
                inspect(self.args)
            self.grant["principalId"] = self.agent
            self.respond(client)
            with self.assertRaises(RuntimeError):
                inspect(self.args)

    def test_observer_launch_with_optional_prefix(self):
        self.args.read_only = True
        self.respond("antigravity", [])
        self.assertIsNone(agy["inventory"](self.args)[2])
        self.assertIn("--read-only", agy["viewer_command"](self.args, "pwsh.exe", str(uuid4())))
        self.args.agy_prefix = "ctrl-shift-f12"
        self.assertIsNone(agy["inventory"](self.args)[2])
        launch = agy["viewer_command"](self.args, "pwsh.exe", str(uuid4()))
        self.assertIn("--read-only", launch)
        self.assertIn("--agy-prefix", launch)
        self.respond("codex", [])
        self.console.process_table = lambda: {}
        # Stop at the submission boundary. No console or subprocess is used.
        self.console.run_worker.side_effect = RuntimeError("intercepted")
        with self.assertRaisesRegex(RuntimeError, "intercepted"):
            codex["panel"](self.args, self.console, self.shell)
        self.assertIn("--read-only", self.console.run_worker.call_args.args[0]["text"])


if __name__ == "__main__":
    unittest.main()
