"""
Root app.py Proxy / Bridge
================================================================================
If you run 'python app.py' directly from the root project folder, this automatically
switches to the backend directory and starts the Flask server cleanly without any
'No such file or directory' errors!
================================================================================
"""

import os
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent

def _find_backend_dir() -> Path:
    candidates = [
        ROOT_DIR / "backend",
        ROOT_DIR / "Project Ampata jorajora 5" / "Project Ampata jorajora 4" / "backend",
    ]
    for candidate in candidates:
        if (candidate / "app.py").is_file():
            return candidate
    for match in ROOT_DIR.rglob("backend/app.py"):
        if "venv" not in match.parts and "venv_mac" not in match.parts:
            return match.parent
    raise FileNotFoundError(f"Could not locate backend/app.py under {ROOT_DIR}")

# Automatically adjust directory and Python path to backend
BACKEND_DIR = _find_backend_dir()

if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

os.chdir(str(BACKEND_DIR))

# Launch backend app
if __name__ == "__main__":
    import runpy
    runpy.run_path(str(BACKEND_DIR / "app.py"), run_name="__main__")
