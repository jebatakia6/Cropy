"""
Gemini Circuit Breaker & Resiliency Guard.
Prevents API hangs, handles 429/503/504 quota exhaustion immediately,
and enables zero-latency fallback to Bangladeshi Agronomic Knowledge Base.
"""

import time
import os
import threading
from typing import Optional, Dict, Any, Callable

_COOLDOWN_UNTIL: float = 0.0
_COOLDOWN_REASON: str = ""

def is_gemini_active() -> bool:
    """Return True if Gemini API key exists and is not in cooldown."""
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key or api_key == "your_gemini_api_key_here":
        return False
    return time.time() >= _COOLDOWN_UNTIL

def trip_cooldown(seconds: float = 600.0, reason: str = "Quota limit or latency reached"):
    """Trip circuit breaker so future calls immediately fall back without waiting."""
    global _COOLDOWN_UNTIL, _COOLDOWN_REASON
    _COOLDOWN_UNTIL = time.time() + seconds
    _COOLDOWN_REASON = reason
    print(f"[Gemini Guard] Circuit breaker activated for {int(seconds)}s: {reason}")

def get_cooldown_reason() -> Optional[str]:
    if time.time() < _COOLDOWN_UNTIL:
        rem = int(_COOLDOWN_UNTIL - time.time())
        return f"{_COOLDOWN_REASON} (resumes in {rem}s)"
    return None

def reset_guard():
    """Manual reset of circuit breaker."""
    global _COOLDOWN_UNTIL, _COOLDOWN_REASON
    _COOLDOWN_UNTIL = 0.0
    _COOLDOWN_REASON = ""

def run_with_hard_timeout(func: Callable, args=(), kwargs=None, timeout_sec: float = 2.5) -> Any:
    """
    Executes a callable in a daemon thread with a strict hard timeout (in seconds).
    If the callable does not finish within timeout_sec, or encounters a server error / quota breach,
    it trips the circuit breaker for 10 minutes and returns None immediately.
    """
    if kwargs is None:
        kwargs = {}
    if not is_gemini_active():
        return None

    result = [None]
    exception = [None]
    completed = [False]

    def _worker():
        try:
            result[0] = func(*args, **kwargs)
            completed[0] = True
        except Exception as e:
            exception[0] = e

    t = threading.Thread(target=_worker, daemon=True)
    t.start()
    t.join(timeout=timeout_sec)

    if not t.is_alive() and completed[0]:
        return result[0]

    if t.is_alive():
        # Call took too long -> trip cooldown and return None
        trip_cooldown(600.0, f"Gemini call timed out after {timeout_sec}s")
        return None

    if exception[0]:
        err_msg = str(exception[0])
        if any(code in err_msg for code in ("429", "503", "504", "RESOURCE_EXHAUSTED", "UNAVAILABLE", "DEADLINE_EXCEEDED")):
            trip_cooldown(600.0, f"Gemini server load / quota limit: {err_msg[:60]}")
        else:
            trip_cooldown(300.0, f"Gemini error: {err_msg[:60]}")
        return None

    return None
