"""
===============================================================================
🌱 CROPY - Unified Single-Command Launcher
===============================================================================
Runs both Backend (Flask :5001) and Frontend (HTTP :8080) simultaneously.
Usage in VS Code:
    Just open this file and click the ▶ (Play/Run) button in the top-right corner!
    OR press F5 / Run Task ("Run Full Cropy Project")
    OR run in terminal: ./venv_mac/bin/python run.py  (macOS) / python run.py
===============================================================================
"""

import os
import signal
import sys
import time
import subprocess
import webbrowser
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent
BACKEND_PORT = int(os.environ.get("PORT", 5001))
FRONTEND_PORT = int(os.environ.get("FRONTEND_PORT", 8080))


def _find_project_dir(name: str, marker: str) -> Path:
    """Locate backend/ or frontend/ whether at root or nested inside subfolders."""
    candidates = [
        ROOT_DIR / name,
        ROOT_DIR / "Project Ampata jorajora 5" / "Project Ampata jorajora 4" / name,
    ]
    for candidate in candidates:
        if (candidate / marker).is_file():
            return candidate
    for match in ROOT_DIR.rglob(f"{name}/{marker}"):
        if not any(part in ("venv", "venv_mac", ".venv", "node_modules") for part in match.parts):
            return match.parent
    raise FileNotFoundError(f"Could not find {name}/{marker} under {ROOT_DIR}")


def _detect_python() -> str:
    """Pick the project's virtualenv Python for macOS/Linux or Windows."""
    if os.name == "nt":
        candidates = [
            ROOT_DIR / "venv" / "Scripts" / "python.exe",
            ROOT_DIR / ".venv" / "Scripts" / "python.exe",
        ]
    else:
        candidates = [
            ROOT_DIR / "venv_mac" / "bin" / "python",
            ROOT_DIR / "venv" / "bin" / "python",
            ROOT_DIR / ".venv" / "bin" / "python",
        ]
    for candidate in candidates:
        if candidate.is_file():
            return str(candidate)
    return sys.executable


BACKEND_DIR = _find_project_dir("backend", "app.py")
FRONTEND_DIR = _find_project_dir("frontend", "index.html")
PY_EXEC = _detect_python()


def kill_stale_ports():
    """Kill any stale process occupying the backend or frontend port."""
    for port in (BACKEND_PORT, FRONTEND_PORT):
        if os.name == "nt":
            try:
                cmd = f'netstat -ano | findstr ":{port} "'
                out = subprocess.check_output(cmd, shell=True, text=True, stderr=subprocess.DEVNULL)
                for line in out.strip().splitlines():
                    parts = line.split()
                    if len(parts) >= 5 and "LISTENING" in line:
                        pid = parts[-1]
                        if pid and pid != "0":
                            subprocess.run(f"taskkill /F /PID {pid}", shell=True, capture_output=True)
                            print(f"🧹 Cleared old process on port {port} (PID {pid})")
            except Exception:
                pass
        else:
            try:
                out = subprocess.check_output(
                    ["lsof", "-ti", f"tcp:{port}", "-sTCP:LISTEN"],
                    text=True,
                    stderr=subprocess.DEVNULL,
                )
                for pid_str in out.strip().splitlines():
                    if pid_str.strip().isdigit():
                        pid = int(pid_str.strip())
                        os.kill(pid, signal.SIGTERM)
                        print(f"🧹 Cleared old process on port {port} (PID {pid})")
            except Exception:
                pass


def _stop_process(proc: subprocess.Popen):
    """Terminate a spawned process (and its process group on POSIX)."""
    if proc.poll() is not None:
        return
    try:
        if os.name != "nt":
            os.killpg(os.getpgid(proc.pid), signal.SIGTERM)
        else:
            proc.terminate()
        proc.wait(timeout=3)
    except Exception:
        try:
            if os.name != "nt":
                os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
            else:
                proc.kill()
        except Exception:
            pass


def main():
    print("=" * 68)
    print("  🌱 Starting Cropy Smart Soil & Crop Recommendation System")
    print("=" * 68)
    print(f"  🐍 Python   : {PY_EXEC}")
    print(f"  📂 Backend  : {BACKEND_DIR}")
    print(f"  🌐 Frontend : {FRONTEND_DIR}")

    # 1. Clean up stale ports
    kill_stale_ports()

    env = os.environ.copy()
    env["PORT"] = str(BACKEND_PORT)
    env["FLASK_USE_RELOADER"] = "0"

    popen_kwargs = {
        "stdout": subprocess.PIPE,
        "stderr": subprocess.STDOUT,
        "text": True,
        "bufsize": 1,
        "env": env,
    }
    if os.name != "nt":
        popen_kwargs["start_new_session"] = True

    # 2. Launch Backend (Flask)
    print(f"\n[1/2] 🚀 Starting Flask Backend API on port {BACKEND_PORT}...")
    backend_proc = subprocess.Popen(
        [PY_EXEC, "app.py"],
        cwd=str(BACKEND_DIR),
        **popen_kwargs,
    )

    # 3. Launch Frontend (HTTP Server)
    print(f"[2/2] 🌐 Starting Frontend Web Server on port {FRONTEND_PORT}...")
    frontend_proc = subprocess.Popen(
        [PY_EXEC, "-m", "http.server", str(FRONTEND_PORT)],
        cwd=str(FRONTEND_DIR),
        **popen_kwargs,
    )

    time.sleep(1.5)

    if backend_proc.poll() is not None:
        print("\n⚠️ Backend failed to start:")
        out, _ = backend_proc.communicate()
        print(out)
        _stop_process(frontend_proc)
        sys.exit(1)

    if frontend_proc.poll() is not None:
        print("\n⚠️ Frontend server failed to start:")
        out, _ = frontend_proc.communicate()
        print(out)
        _stop_process(backend_proc)
        sys.exit(1)

    print("\n" + "=" * 68)
    print("  🎉 BOTH SERVERS ARE RUNNING SUCCESSFULLY!")
    print("  -------------------------------------------------------------")
    print(f"  👉 Frontend Web App : http://127.0.0.1:{FRONTEND_PORT}")
    print(f"  👉 Backend REST API : http://127.0.0.1:{BACKEND_PORT}")
    print("  -------------------------------------------------------------")
    print("  Press Ctrl + C anytime in this terminal to STOP both servers.")
    print("=" * 68 + "\n")

    # 4. Open default browser
    try:
        webbrowser.open(f"http://127.0.0.1:{FRONTEND_PORT}")
    except Exception:
        pass

    # 5. Monitor and stream output
    try:
        while True:
            if backend_proc.poll() is not None:
                print("\n⚠️ Backend stopped unexpectedly.")
                out, _ = backend_proc.communicate()
                print(out)
                break
            if frontend_proc.poll() is not None:
                print("\n⚠️ Frontend server stopped.")
                out, _ = frontend_proc.communicate()
                print(out)
                break
            time.sleep(1)
    except KeyboardInterrupt:
        print("\n🛑 Stopping Cropy servers...")
    finally:
        for p in (backend_proc, frontend_proc):
            _stop_process(p)
        print("✅ All servers stopped cleanly. Have a great day!")

if __name__ == "__main__":
    main()
