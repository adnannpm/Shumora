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
from Xlib import display


def until(label, check, timeout=30):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        value = check()
        if value:
            return value
        time.sleep(0.1)
    raise AssertionError(f"Timed out waiting for {label}")


def named_window(screen, name, pid):
    found = subprocess.run(
        ["xdotool", "search", "--all", "--onlyvisible", "--pid", str(pid), "--name", f"^{name}$"],
        text=True, capture_output=True)
    if found.returncode == 0:
        return screen.create_resource_object("window", int(found.stdout.splitlines()[0]))


def main_window(ui, screen):
    def find():
        assert ui.poll() is None, f"Desktop exited with {ui.returncode}"
        return named_window(screen, "Shumora", ui.pid)
    return until("Shumora window", find)


def web_accessible(name, *roles):
    for app in pyatspi.Registry.getDesktop(0):
        if app.name in ("shumora-tauri", "shumora"):
            match = pyatspi.findDescendant(app, lambda node:
                node.name == name and (not roles or node.getRole() in roles)
                and node.getState().contains(pyatspi.STATE_SHOWING))
            if match:
                return match


def web_button(name):
    return web_accessible(name, pyatspi.ROLE_PUSH_BUTTON)


def enabled_scrollback_button():
    # WebKitGTK exposes an HTML button with aria-haspopup="dialog" as a combo box.
    button = web_accessible("Open scrollback as text", pyatspi.ROLE_COMBO_BOX, pyatspi.ROLE_PUSH_BUTTON)
    if button and button.getState().contains(pyatspi.STATE_SENSITIVE):
        return button


def close_window(ui, screen, window, choice):
    if choice == "Close window":
        button = until("workspace title bar", lambda: web_button("Close window"))
        assert button.queryAction().doAction(0), "Could not activate the title bar Close window button"
    else:
        # Cover the native window manager close request as well.
        subprocess.run(["wmctrl", "-ic", hex(window.id)], check=True)
    dialog_window = until("native close dialog", lambda: named_window(screen, "Close Shumora[?]", ui.pid))
    print(f"Native close dialog opened for {choice}", flush=True)

    def button():
        # GTK may export a message dialog with the prompt as its accessible
        # name instead of its X11 title. Search the native dialog's button.
        for app in pyatspi.Registry.getDesktop(0):
            for dialog in app:
                if dialog.getRole() in (pyatspi.ROLE_DIALOG, pyatspi.ROLE_ALERT) or dialog.name == "Close Shumora?":
                    match = pyatspi.findDescendant(dialog, lambda node:
                        node.getRole() == pyatspi.ROLE_PUSH_BUTTON and node.name == choice)
                    if match:
                        return match
    try:
        action = until(choice, button).queryAction()
    except AssertionError:
        print("X11 dialog", dialog_window.get_wm_name(), "AT-SPI windows",
              [(app.name, [(w.name, w.getRoleName()) for w in app]) for app in pyatspi.Registry.getDesktop(0)])
        raise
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
    live_folder = root / "live folder"
    live_folder.mkdir()
    env["SHUMORA_TEST_ROOT"] = str(root)
    history_lines = 150
    env["SHUMORA_TEST_HISTORY_LINES"] = str(history_lines)
    shell = root / "test-shell"
    shell.write_text("""#!/bin/sh
echo $$ >> "$SHUMORA_TEST_ROOT/shell.pids"
if [ -f "$SHUMORA_TEST_ROOT/create-split" ]; then
    pwd -P > "$SHUMORA_TEST_ROOT/split.cwd"
    while read -r answer; do :; done
    exit 0
fi
cd "$SHUMORA_TEST_ROOT/live folder" || exit 1
sh -c '
    echo $$ >> "$SHUMORA_TEST_ROOT/job.pids"
    while [ ! -f "$SHUMORA_TEST_ROOT/released" ]; do sleep 0.1; done
    echo "Detached job $$"
    # Push the marker above the visible viewport at the smoke test screen size.
    seq "$SHUMORA_TEST_HISTORY_LINES"
    echo $$ > "$SHUMORA_TEST_ROOT/detached"
    read -r answer
    echo $$ > "$SHUMORA_TEST_ROOT/input-received"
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
        # A fresh desktop profile shows release notes over the terminal. Dismiss
        # them through the real UI before exercising the title bar or typing.
        welcome = until("release notes acknowledgement", lambda: web_button("Got it"))
        assert welcome.queryAction().doAction(0)
        until("dismissed release notes", lambda: web_button("Got it") is None)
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
        # Read the detached job's replay through the real Ghostty Web scrollback.
        expected_output = "\n".join([f"Detached job {job_pid}", *map(str, range(1, history_lines + 1))])
        # The button can be enabled before the async renderer writes replay data.
        # Reopen its immutable snapshot until the replay includes the marker.
        def rendered_output():
            open_snapshot = until("enabled terminal scrollback", enabled_scrollback_button)
            assert open_snapshot.queryAction().doAction(0), "Could not open scrollback"
            field = until("scrollback snapshot text", lambda: web_accessible("Scrollback text"))
            actual = field.queryText().getText(0, -1)
            subprocess.run(["xdotool", "windowfocus", str(window.id), "key", "Escape"], check=True)
            until("closed scrollback snapshot", lambda: web_accessible("Scrollback text") is None)
            return expected_output in actual
        until("Ghostty Web rendered output from the original PTY job", rendered_output)
        print(f"Ghostty Web scrollback contains the detached output from job {job_pid}", flush=True)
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
        assert Path(f"/proc/{shell_pid}/cwd").samefile(live_folder)
        (root / "create-split").touch()
        split = until("new split button", lambda: web_button("New session in split right"))
        assert split.queryAction().doAction(0), "Could not create the split"
        split_cwd = root / "split.cwd"
        until("new shell working directory", lambda: split_cwd.exists() and split_cwd.stat().st_size)
        original, split_pid = map(int, shell_pids.read_text().splitlines())
        assert original == shell_pid and split_pid != shell_pid
        assert Path(split_cwd.read_text().rstrip("\n")).samefile(live_folder)
        assert Path(f"/proc/{split_pid}/cwd").samefile(live_folder)
        print(f"Reopened shell {shell_pid} and new split {split_pid} share live directory {live_folder}", flush=True)
        close_window(ui, screen, window, "Quit and stop terminals")

        def ended(pid):
            try:
                return Path(f"/proc/{pid}/stat").read_text().rsplit(") ", 1)[1].startswith("Z ")
            except FileNotFoundError:
                return True
        until("Quit to stop the PTY owner, both shells and job",
              lambda: all(ended(pid) for pid in (owner, shell_pid, job_pid, split_pid)))
        print(f"Window exited and reopened with shell {shell_pid} and job {job_pid}; Quit stopped the owner, job and both shells.")
    except Exception:
        subprocess.run(["wmctrl", "-lpG"], check=False)
        print("Accessible windows:",
              [(app.name, [(w.name, w.getRoleName()) for w in app])
               for app in pyatspi.Registry.getDesktop(0)], flush=True)
        raise
    finally:
        if ui.poll() is None:
            ui.terminate()
            ui.wait(timeout=10)
        if owner and Path(f"/proc/{owner}/exe").resolve() == binary:
            os.kill(owner, signal.SIGTERM)
        screen.close()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="shumora-window-") as directory:
        wm = subprocess.Popen(["openbox", "--sm-disable"])
        try:
            until("window manager", lambda: subprocess.run(
                ["wmctrl", "-m"], capture_output=True).returncode == 0)
            test(Path(sys.argv[1]).resolve(strict=True), Path(directory))
        finally:
            wm.terminate()
            wm.wait(timeout=10)
