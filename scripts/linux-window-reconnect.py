"""Exercise the ordinary Shumora window on a private Xvfb display."""
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import time

import pyatspi
from Xlib import X, display, protocol


def until(label, check, timeout=30):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        value = check()
        if value:
            return value
        time.sleep(0.1)
    raise AssertionError(f"Timed out waiting for {label}")


def main_window(ui, screen):
    def find():
        assert ui.poll() is None, f"Desktop exited with {ui.returncode}"
        for window in screen.screen().root.query_tree().children:
            if window.get_wm_name() == "Shumora" and window.get_attributes().map_state == X.IsViewable:
                return window
    return until("Shumora window", find)


def close_window(ui, screen, window, choice):
    window.send_event(protocol.event.ClientMessage(
        window=window, client_type=screen.intern_atom("WM_PROTOCOLS"),
        data=(32, [screen.intern_atom("WM_DELETE_WINDOW"), X.CurrentTime, 0, 0, 0])))
    screen.sync()

    def button():
        for app in pyatspi.Registry.getDesktop(0):
            for dialog in app:
                if dialog.name == "Close Shumora?":
                    return pyatspi.findDescendant(dialog, lambda node:
                        node.getRole() == pyatspi.ROLE_PUSH_BUTTON and node.name == choice)
    action = until(choice, button).queryAction()
    assert action.doAction(0), f"Could not activate {choice}"
    assert ui.wait(timeout=30) == 0


def test(binary, root):
    screen = display.Display()
    env = os.environ.copy()
    for key in ("XDG_DATA_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME"):
        env[key] = str(root / key)
    profile = Path(env["XDG_DATA_HOME"]) / "dev.piworkspace.desktop.tauri-preview"
    profile.mkdir(parents=True, mode=0o700)
    (profile / "workspace-terminals.json").write_text(json.dumps([
        {"id": "window-smoke", "name": "Window smoke", "cwd": str(root)}]))
    # The normal saved-tab restore launches this foreground fixture in its PTY.
    shell = root / "test-shell"
    shell.write_text("""#!/bin/sh
echo $$ >> shell.pids
sh -c '
    echo $$ >> job.pids
    while [ ! -f released ]; do sleep 0.1; done
    echo "Detached job $$"
    echo $$ > detached
    read -r answer
    echo $$ > input-received
    while read -r answer; do :; done
'
exit $?
""")
    shell.chmod(0o700)
    env["SHELL"] = str(shell)
    shell_pids = root / "shell.pids"
    job_pids = root / "job.pids"
    owner = None
    ui = subprocess.Popen([binary], env=env)
    try:
        window = main_window(ui, screen)
        until("foreground PTY job", lambda: job_pids.exists() and job_pids.stat().st_size)
        shell_pid = int(shell_pids.read_text())
        job_pid = int(job_pids.read_text())
        assert shell_pid != job_pid
        # The runtime is the parent of this particular test shell.
        owner_pid = int(Path(f"/proc/{shell_pid}/stat").read_text().rsplit(") ", 1)[1].split()[1])
        assert Path(f"/proc/{owner_pid}/exe").resolve() == binary
        owner = owner_pid
        close_window(ui, screen, window, "Close window")
        os.kill(shell_pid, 0)
        os.kill(job_pid, 0)
        (root / "released").touch()
        until("job progress with the UI gone", lambda: (root / "detached").exists())

        ui = subprocess.Popen([binary], env=env)
        window = main_window(ui, screen)
        # Focus the restored terminal, then send one newline through the renderer.
        # The fixture records its PID as soon as input reaches the original job.
        def send_input():
            if (root / "input-received").exists():
                return True
            size = window.get_geometry()
            subprocess.run(["xdotool", "windowfocus", str(window.id), "mousemove", "--window",
                            str(window.id), str(size.width * 2 // 3), str(size.height // 2),
                            "click", "1", "key", "Return"], check=True)
            time.sleep(0.5)
        until("input in the reopened terminal", send_input)
        assert shell_pids.read_text().splitlines() == [str(shell_pid)]
        assert job_pids.read_text().splitlines() == [str(job_pid)]
        assert int((root / "detached").read_text()) == int((root / "input-received").read_text()) == job_pid
        close_window(ui, screen, window, "Quit and stop terminals")

        def ended(pid):
            try:
                return Path(f"/proc/{pid}/stat").read_text().rsplit(") ", 1)[1].startswith("Z ")
            except FileNotFoundError:
                return True
        until("Quit to stop the PTY owner, shell and job",
              lambda: all(ended(pid) for pid in (owner, shell_pid, job_pid)))
        print(f"Window exited and reopened with shell {shell_pid} and job {job_pid}; Quit stopped both.")
    finally:
        if ui.poll() is None:
            ui.terminate()
            ui.wait(timeout=10)
        if owner and Path(f"/proc/{owner}/exe").resolve() == binary:
            os.kill(owner, signal.SIGTERM)
        screen.close()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="shumora-window-") as directory:
        test(Path(sys.argv[1]).resolve(strict=True), Path(directory))
