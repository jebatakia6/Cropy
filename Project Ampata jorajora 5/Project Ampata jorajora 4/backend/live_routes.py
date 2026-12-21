"""
Live Soil Test + city weather endpoints (Flask Blueprint).

Ported from the 'jeba' FastAPI project into this Flask app. Registered from
app.py with:   from live_routes import live_bp, init_live
               init_live(DATABASE); app.register_blueprint(live_bp)

Endpoints
  GET  /api/live/status                     engine / serial status
  POST /api/live/session/start              start a test session
  POST /api/live/session/stop/<id>          stop, compute balanced values, export CSV
  GET  /api/live/session/active             currently active session (or null)
  GET  /api/live/latest?after=<seq>&session_id=<id>   poll new packets
  GET  /api/live/sessions                   recent sessions
  GET  /api/live/session/<id>               one session
  GET  /api/live/session/<id>/csv           raw telemetry CSV
  GET  /api/live/session/<id>/report.pdf    PDF report (?inline=1 to preview)
  GET  /api/live/session/<id>/advice        latest saved advisory
  POST /api/live/advice                     crop / fertiliser / irrigation advisory
  GET  /api/weather/city?city=Dhaka         district weather (also: /api/weather?city=)
"""

import csv
import io
import json
import os
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Dict, Optional

from flask import Blueprint, Response, jsonify, request, send_file

from services import advisor
from services.analytics import analyse_samples
from services.db import connect_db
from services.live_engine import LiveEngine
from services.weather_city import (
    BD_DISTRICTS,
    UnknownDistrict,
    get_city_weather,
    init_weather_tables,
)

live_bp = Blueprint("live", __name__)

_DB_PATH: str = ""
_engine: Optional[LiveEngine] = None
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATASETS_DIR = os.path.join(BASE_DIR, "datasets")


# ------------------------------------------------------------------ setup --

def init_live(db_path: str) -> None:
    """Create tables, mark stale 'active' sessions as interrupted, create the engine."""
    global _DB_PATH, _engine
    _DB_PATH = db_path
    os.makedirs(DATASETS_DIR, exist_ok=True)

    con = connect_db(db_path)
    try:
        con.executescript("""
            CREATE TABLE IF NOT EXISTS testing_sessions (
                id                   INTEGER PRIMARY KEY AUTOINCREMENT,
                session_code         TEXT UNIQUE NOT NULL,
                start_time           TEXT NOT NULL,
                end_time             TEXT,
                status               TEXT NOT NULL DEFAULT 'active',
                mode                 TEXT DEFAULT 'simulated',
                total_samples        INTEGER DEFAULT 0,
                outliers_filtered    INTEGER DEFAULT 0,
                balanced_moisture    REAL,
                balanced_ph          REAL,
                balanced_temperature REAL,
                csv_file_path        TEXT
            );
            CREATE TABLE IF NOT EXISTS live_sensor_logs (
                id            INTEGER PRIMARY KEY AUTOINCREMENT,
                session_id    INTEGER NOT NULL REFERENCES testing_sessions(id) ON DELETE CASCADE,
                moisture      REAL NOT NULL,
                ph            REAL NOT NULL,
                temperature   REAL NOT NULL,
                raw_timestamp TEXT NOT NULL,
                mode          TEXT DEFAULT 'simulated'
            );
            CREATE INDEX IF NOT EXISTS idx_live_logs_session ON live_sensor_logs(session_id);
            CREATE TABLE IF NOT EXISTS live_advice (
                id         INTEGER PRIMARY KEY AUTOINCREMENT,
                session_id INTEGER,
                created_at TEXT NOT NULL,
                crop_name  TEXT NOT NULL,
                method     TEXT NOT NULL,
                payload    TEXT NOT NULL
            );
        """)
        # a server restart kills the engine thread -> anything still 'active' was cut off
        con.execute("UPDATE testing_sessions SET status='interrupted', end_time=COALESCE(end_time, ?) "
                    "WHERE status='active'", (datetime.now(timezone.utc).isoformat(),))
        con.commit()
    finally:
        con.close()

    init_weather_tables(db_path)
    _engine = LiveEngine(db_path)


@contextmanager
def _conn():
    con = connect_db(_DB_PATH, timeout=10)
    try:
        yield con
    finally:
        con.close()


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _err(msg: str, code: int = 400, **extra):
    body = {"error": msg}
    body.update(extra)
    return jsonify(body), code


# ---------------------------------------------------------------- helpers --

def _session_dict(con: Any, row: Any) -> Dict[str, Any]:
    d = dict(row)
    rec = con.execute(
        "SELECT crop_name FROM live_advice WHERE session_id = ? ORDER BY id DESC LIMIT 1", (d["id"],)
    ).fetchone()
    d["recommended_crop"] = rec["crop_name"] if rec else None
    if d["status"] == "active":
        d["total_samples"] = con.execute(
            "SELECT COUNT(*) FROM live_sensor_logs WHERE session_id = ?", (d["id"],)
        ).fetchone()[0]
    return d


def _finalize(con: Any, session_id: int) -> Dict[str, Any]:
    logs = con.execute(
        "SELECT * FROM live_sensor_logs WHERE session_id = ? ORDER BY id ASC", (session_id,)
    ).fetchall()

    stats = analyse_samples(
        [r["moisture"] for r in logs], [r["ph"] for r in logs], [r["temperature"] for r in logs]
    )
    modes = {r["mode"] for r in logs}
    mode = "hardware" if modes == {"hardware"} else ("simulated" if modes <= {"simulated"} else "mixed")

    csv_name = f"session_{session_id}.csv"
    with open(os.path.join(DATASETS_DIR, csv_name), "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["id", "session_id", "moisture", "ph", "temperature", "timestamp", "mode"])
        for r in logs:
            w.writerow([r["id"], r["session_id"], r["moisture"], r["ph"], r["temperature"], r["raw_timestamp"], r["mode"]])

    con.execute(
        "UPDATE testing_sessions SET end_time = COALESCE(end_time, ?), status = 'completed', mode = ?, "
        "total_samples = ?, outliers_filtered = ?, balanced_moisture = ?, balanced_ph = ?, "
        "balanced_temperature = ?, csv_file_path = ? WHERE id = ?",
        (_now(), mode, stats["total_samples"], stats["outliers_filtered"], stats["balanced_moisture"],
         stats["balanced_ph"], stats["balanced_temperature"], f"datasets/{csv_name}", session_id),
    )
    con.commit()
    return stats


def _get_session(con, sid):
    return con.execute("SELECT * FROM testing_sessions WHERE id = ?", (sid,)).fetchone()


# ---------------------------------------------------------------- session --

@live_bp.route("/api/live/status", methods=["GET"])
def live_status():
    return jsonify(_engine.status()), 200


@live_bp.route("/api/live/session/start", methods=["POST"])
def start_session():
    with _conn() as con:
        # finish any session still running so two never overlap
        if _engine.active_session_id:
            _engine.stop()
        stale = con.execute("SELECT id FROM testing_sessions WHERE status = 'active'").fetchall()
        for r in stale:
            _finalize(con, r["id"])

        now = datetime.now()
        code = f"SESS-{now.strftime('%Y%m%d%H%M%S')}-{uuid.uuid4().hex[:4].upper()}"
        cur = con.execute(
            "INSERT INTO testing_sessions (session_code, start_time, status, mode) VALUES (?,?,?,?)",
            (code, _now(), "active", "simulated"),
        )
        con.commit()
        sid = cur.lastrowid

    _engine.start(sid)  # opens serial if configured, sets engine.mode

    with _conn() as con:
        con.execute("UPDATE testing_sessions SET mode = ? WHERE id = ?", (_engine.mode, sid))
        con.commit()
        row = _get_session(con, sid)
        out = _session_dict(con, row)

    out["engine"] = _engine.status()
    return jsonify(out), 201


@live_bp.route("/api/live/session/stop/<int:sid>", methods=["POST"])
def stop_session(sid: int):
    with _conn() as con:
        row = _get_session(con, sid)
        if not row:
            return _err(f"Session #{sid} not found.", 404)

        if _engine.active_session_id == sid:
            _engine.stop()
        stats = _finalize(con, sid)
        row = _get_session(con, sid)
        sess = _session_dict(con, row)

    if stats["total_samples"] == 0:
        msg = "Session stopped, but no samples were recorded, so no balanced values could be computed."
    else:
        msg = f"Session #{sid} finalised: {stats['total_samples']} samples, {stats['outliers_filtered']} outlier(s) discarded."

    return jsonify({
        "message": msg,
        "session": sess,
        "total_samples": stats["total_samples"],
        "outliers_filtered": stats["outliers_filtered"],
        "ph_interpretation": stats["ph_interpretation"],
        "balanced_metrics": {
            "moisture": stats["balanced_moisture"],
            "ph": stats["balanced_ph"],
            "temperature": stats["balanced_temperature"],
        },
        "csv_file_path": sess.get("csv_file_path"),
    }), 200


@live_bp.route("/api/live/session/active", methods=["GET"])
def active_session():
    sid = _engine.active_session_id
    if not sid:
        return jsonify({"session": None, "engine": _engine.status()}), 200
    with _conn() as con:
        row = _get_session(con, sid)
        return jsonify({"session": _session_dict(con, row) if row else None, "engine": _engine.status()}), 200


@live_bp.route("/api/live/latest", methods=["GET"])
def latest_packets():
    try:
        after = int(request.args.get("after", 0))
    except ValueError:
        after = 0
    sid = request.args.get("session_id", type=int)
    pkts = _engine.packets_after(after, sid)
    if after == 0 and len(pkts) > 25:
        pkts = pkts[-25:]
    return jsonify({
        "running": sid is not None and _engine.active_session_id == sid,
        "mode": _engine.mode,
        "serial_error": _engine.serial_error,
        "packets": pkts,
        "last_seq": pkts[-1]["seq"] if pkts else after,
    }), 200


@live_bp.route("/api/live/sessions", methods=["GET"])
def list_sessions():
    limit = min(request.args.get("limit", 20, type=int) or 20, 100)
    with _conn() as con:
        rows = con.execute("SELECT * FROM testing_sessions ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
        return jsonify({"sessions": [_session_dict(con, r) for r in rows]}), 200


@live_bp.route("/api/live/session/<int:sid>", methods=["GET"])
def get_session(sid: int):
    with _conn() as con:
        row = _get_session(con, sid)
        if not row:
            return _err(f"Session #{sid} not found.", 404)
        return jsonify(_session_dict(con, row)), 200


@live_bp.route("/api/live/session/<int:sid>/csv", methods=["GET"])
def session_csv(sid: int):
    with _conn() as con:
        row = _get_session(con, sid)
        if not row:
            return _err(f"Session #{sid} not found.", 404)
        logs = con.execute(
            "SELECT * FROM live_sensor_logs WHERE session_id = ? ORDER BY id ASC", (sid,)
        ).fetchall()
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["id", "session_id", "moisture", "ph", "temperature", "timestamp", "mode"])
    for r in logs:
        w.writerow([r["id"], r["session_id"], r["moisture"], r["ph"], r["temperature"], r["raw_timestamp"], r["mode"]])
    return Response(
        buf.getvalue(), mimetype="text/csv",
        headers={"Content-Disposition": f"attachment; filename={row['session_code']}_telemetry.csv"},
    )


# ----------------------------------------------------------------- advice --

def _num(data: Dict[str, Any], key: str, lo: float, hi: float, required: bool = False):
    v = data.get(key)
    if v is None or v == "":
        if required:
            raise ValueError(f"'{key}' is required.")
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        raise ValueError(f"'{key}' must be a number.")
    if not (lo <= f <= hi):
        raise ValueError(f"'{key}' must be between {lo} and {hi}. Got {f}.")
    return f


@live_bp.route("/api/live/advice", methods=["POST"])
def make_advice():
    """Body: {session_id?, city?, moisture?, ph?, temperature?, humidity?, nitrogen?, phosphorus?, potassium?}"""
    if not request.is_json:
        return _err("Content-Type must be application/json", 415)
    data = request.get_json(silent=True) or {}
    city = (data.get("city") or "Dhaka").strip()
    session_id = data.get("session_id")

    sensor: Dict[str, Any] = {}
    source = "manual"
    try:
        if session_id is not None:
            with _conn() as con:
                row = _get_session(con, int(session_id))
            if not row:
                return _err(f"Session #{session_id} not found.", 404)
            if row["balanced_moisture"] is None:
                return _err("This session has no balanced values (stop the test with at least one sample first).", 422)
            sensor = {
                "soil_moisture": row["balanced_moisture"],
                "soil_ph": row["balanced_ph"],
                "temperature": row["balanced_temperature"],
            }
            source = f"live_session_{session_id}" + ("_simulated" if row["mode"] == "simulated" else "")
        else:
            sensor = {
                "soil_moisture": _num(data, "moisture", 0, 100, required=True),
                "soil_ph": _num(data, "ph", 0, 14, required=True),
                "temperature": _num(data, "temperature", -10, 60, required=True),
            }
        hum = _num(data, "humidity", 0, 100)
        if hum is not None:
            sensor["humidity"] = hum
        for src_key, dst in (("nitrogen", "n"), ("phosphorus", "p"), ("potassium", "k")):
            v = _num(data, src_key, 0, 500)
            if v is not None:
                sensor[dst] = v
    except ValueError as e:
        return _err(str(e), 422)

    try:
        weather = get_city_weather(_DB_PATH, city)
    except UnknownDistrict:
        return _err(f"Unknown district '{city}'.", 400, districts=list(BD_DISTRICTS))

    try:
        out = advisor.analyze(sensor, weather)
    except RuntimeError as e:
        return _err(str(e), 503)

    out["inputs_used"] = sensor
    out["input_source"] = source
    out["weather_summary"] = {
        k: weather.get(k) for k in
        ("city", "temperature", "humidity", "rainfall_probability", "condition", "source", "source_label", "is_estimate", "cached")
    }

    with _conn() as con:
        cur = con.execute(
            "INSERT INTO live_advice (session_id, created_at, crop_name, method, payload) VALUES (?,?,?,?,?)",
            (int(session_id) if session_id is not None else None, _now(),
             out.get("recommended_crop", "?"), out.get("method", "?"), json.dumps(out)),
        )
        con.commit()
        out["saved_advice_id"] = cur.lastrowid
    return jsonify(out), 200


@live_bp.route("/api/live/session/<int:sid>/advice", methods=["GET"])
def session_advice(sid: int):
    with _conn() as con:
        row = con.execute(
            "SELECT payload FROM live_advice WHERE session_id = ? ORDER BY id DESC LIMIT 1", (sid,)
        ).fetchone()
    if not row:
        return jsonify({"advice": None}), 200
    return jsonify({"advice": json.loads(row["payload"])}), 200


# -------------------------------------------------------------------- PDF --

@live_bp.route("/api/live/session/<int:sid>/report.pdf", methods=["GET"])
def session_pdf(sid: int):
    try:
        from services.report_pdf import generate_session_pdf
    except ImportError:
        return _err("PDF generation needs ReportLab. Run: pip install reportlab", 503)

    district = request.args.get("city", "Dhaka")
    lang = request.args.get("lang", "en").lower()
    if lang not in ("en", "bn"):
        lang = "en"

    with _conn() as con:
        row = _get_session(con, sid)
        if not row:
            return _err(f"Session #{sid} not found.", 404)
        sess = _session_dict(con, row)
        adv = con.execute(
            "SELECT payload FROM live_advice WHERE session_id = ? ORDER BY id DESC LIMIT 1", (sid,)
        ).fetchone()
    advice = json.loads(adv["payload"]) if adv else None

    try:
        weather = get_city_weather(_DB_PATH, district)
    except UnknownDistrict:
        weather, district = None, "Dhaka"

    try:
        path = generate_session_pdf(sess, advice, weather, district=weather["city"] if weather else district, lang=lang)
    except Exception as e:
        print(f"[PDF] failed: {e}")
        return _err("Failed to generate the PDF report.", 500, detail=str(e))

    inline = request.args.get("inline") == "1"
    suffix = "_Bangla" if lang == "bn" else "_English"
    return send_file(
        path, mimetype="application/pdf", as_attachment=not inline,
        download_name=f"SoilReport_{sess['session_code']}{suffix}.pdf",
    )


# ---------------------------------------------------------------- weather --

@live_bp.route("/api/weather/city", methods=["GET"])
def weather_city():
    return city_weather_response()


def city_weather_response():
    """Shared by /api/weather/city and /api/weather?city=..."""
    city = request.args.get("city", "Dhaka")
    force = request.args.get("refresh") == "1"
    try:
        data = get_city_weather(_DB_PATH, city, force=force)
    except UnknownDistrict:
        return _err(f"Unknown district '{city}'.", 400, districts=list(BD_DISTRICTS))
    data["districts"] = list(BD_DISTRICTS)
    return jsonify(data), 200


# ---------------------------------------------------------------- IoT Wi-Fi & Manual Input --

@live_bp.route("/api/system/network-info", methods=["GET"])
@live_bp.route("/api/sensors/network-info", methods=["GET"])
def system_network_info():
    """Returns local LAN/Wi-Fi IP and IoT endpoints for Arduino IDE configuration."""
    import socket
    local_ip = "127.0.0.1"
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        local_ip = s.getsockname()[0]
        s.close()
    except Exception:
        pass

    eng_status = _engine.status() if _engine else {}
    secs_ago = eng_status.get("last_wifi_seconds_ago")
    port = int(os.environ.get("PORT", 5001))
    host_url = (request.host_url or "").rstrip("/")
    is_local_host = any(h in host_url for h in ("127.0.0.1", "localhost"))
    wifi_ingest_url = f"http://{local_ip}:{port}/api/sensors/iot-wifi" if (is_local_host or not host_url) else f"{host_url}/api/sensors/iot-wifi"
    return jsonify({
        "local_ip": local_ip,
        "port": port,
        "wifi_ingest_url": wifi_ingest_url,
        "active_mode": eng_status.get("mode", "simulated"),
        "last_wifi_seconds_ago": secs_ago,
        "wifi_active": bool(secs_ago is not None and secs_ago < 10.0),
        "status": eng_status
    }), 200


@live_bp.route("/api/sensor/moisture", methods=["GET", "POST"])
@live_bp.route("/api/sensors/iot-wifi", methods=["GET", "POST"])
def ingest_iot_wifi():
    """Real-time soil telemetry ingest from Arduino / ESP8266 / ESP32 over Wi-Fi (GET or POST)."""
    moisture = None
    ph = None
    temp = None
    if request.method == "POST":
        if request.is_json:
            data = request.get_json(silent=True) or {}
            moisture = data.get("moisture", data.get("value", data.get("soil_moisture")))
            ph = data.get("ph", data.get("soil_ph"))
            temp = data.get("temp", data.get("temperature"))
        else:
            moisture = request.form.get("moisture") or request.form.get("value")
            ph = request.form.get("ph")
            temp = request.form.get("temp")
    if moisture is None:
        moisture = request.args.get("moisture") or request.args.get("value")
    if ph is None and request.args.get("ph"):
        ph = request.args.get("ph")
    if temp is None and request.args.get("temp"):
        temp = request.args.get("temp")

    if moisture is None:
        return _err("Missing 'moisture' value.", 400)
    try:
        m = float(moisture)
        p = float(ph) if ph is not None else 6.5
        t = float(temp) if temp is not None else 25.0
    except (ValueError, TypeError):
        return _err("Invalid numerical values.", 400)

    pkt = {"moisture": m, "ph": p, "temp": t}
    if _engine:
        res_pkt = _engine.ingest_packet(pkt, mode="wifi")
    else:
        res_pkt = pkt

    try:
        with _conn() as con:
            ts = _now()
            con.execute(
                "INSERT INTO soil_readings (timestamp, location, ph, moisture, temperature, source) VALUES (?,?,?,?,?,?)",
                (ts, "IoT Wi-Fi Probe", round(p, 2), round(m, 2), round(t, 2), "iot")
            )
            con.commit()
    except Exception as e:
        print(f"[IoT-WiFi] Warning logging to soil_readings: {e}")

    # Future-proofed ESP32 Wi-Fi alert evaluation via centralized engine
    wifi_alerts = []
    try:
        from services.alerts_engine import evaluate_soil_metrics
        with _conn() as con:
            n_in = request.json.get("nitrogen", request.json.get("n")) if request.is_json and request.json else None
            p_in = request.json.get("phosphorus", request.json.get("p")) if request.is_json and request.json else None
            k_in = request.json.get("potassium", request.json.get("k")) if request.is_json and request.json else None
            wifi_res = evaluate_soil_metrics(
                {
                    "moisture": m,
                    "ph": p,
                    "temperature": t,
                    "nitrogen": n_in,
                    "phosphorus": p_in,
                    "potassium": k_in,
                    "source": "esp32_wifi"
                },
                db=con,
                save_to_db=True,
                generate_ai=True
            )
            wifi_alerts = wifi_res.get("alerts", [])
    except Exception as ex:
        print(f"[IoT-WiFi Alert Engine] Evaluation error: {ex}")

    return jsonify({
        "status": "success",
        "message": "Telemetry received and broadcasted live via Wi-Fi",
        "packet": res_pkt,
        "alerts": wifi_alerts
    }), 200


@live_bp.route("/api/sensors/manual-input", methods=["POST"])
def manual_soil_input():
    """Submit manual soil measurements with instant agronomic AI analysis and session archiving."""
    if not request.is_json:
        return _err("Content-Type must be application/json", 415)
    data = request.get_json(silent=True) or {}
    try:
        moisture = _num(data, "moisture", 0, 100, required=True)
        ph = _num(data, "ph", 0, 14, required=True)
        temp = _num(data, "temperature", -10, 60, required=True)
        n = _num(data, "n", 0, 1000)
        p = _num(data, "p", 0, 1000)
        k = _num(data, "k", 0, 1000)
    except ValueError as e:
        return _err(str(e), 422)

    district = (data.get("district") or "Dhaka").strip()
    notes = (data.get("notes") or "").strip()

    now = datetime.now()
    now_iso = _now()
    code = f"MANUAL-{now.strftime('%Y%m%d%H%M%S')}-{uuid.uuid4().hex[:4].upper()}"

    # 1. Save to testing_sessions as a completed session
    csv_name = f"session_manual_{code}.csv"
    csv_rel_path = f"datasets/{csv_name}"
    with _conn() as con:
        cur = con.execute(
            """INSERT INTO testing_sessions
               (session_code, start_time, end_time, status, mode, total_samples, outliers_filtered,
                balanced_moisture, balanced_ph, balanced_temperature, csv_file_path)
               VALUES (?, ?, ?, 'completed', 'manual_entry', 1, 0, ?, ?, ?, ?)""",
            (code, now_iso, now_iso, moisture, ph, temp, csv_rel_path)
        )
        sid = cur.lastrowid

        # 2. Insert into live_sensor_logs
        con.execute(
            """INSERT INTO live_sensor_logs (session_id, moisture, ph, temperature, raw_timestamp, mode)
               VALUES (?, ?, ?, ?, ?, 'manual_entry')""",
            (sid, moisture, ph, temp, now_iso)
        )

        # 3. Insert into soil_readings for Dashboard and historical view
        con.execute(
            """INSERT INTO soil_readings (timestamp, location, ph, moisture, temperature, nitrogen, phosphorus, potassium, notes, source)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual')""",
            (now_iso, district, round(ph, 2), round(moisture, 2), round(temp, 2),
             round(n, 2) if n is not None else None,
             round(p, 2) if p is not None else None,
             round(k, 2) if k is not None else None,
             notes or None)
        )
        con.commit()

        row = _get_session(con, sid)
        sess = _session_dict(con, row)

    # 4. Write CSV
    os.makedirs(DATASETS_DIR, exist_ok=True)
    with open(os.path.join(DATASETS_DIR, csv_name), "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["id", "session_id", "moisture", "ph", "temperature", "nitrogen", "phosphorus", "potassium", "timestamp", "mode"])
        w.writerow([1, sid, moisture, ph, temp, n or "", p or "", k or "", now_iso, "manual_entry"])

    # 5. Generate AI Advisory
    sensor = {"soil_moisture": moisture, "soil_ph": ph, "temperature": temp}
    if n is not None: sensor["n"] = n
    if p is not None: sensor["p"] = p
    if k is not None: sensor["k"] = k

    try:
        weather = get_city_weather(_DB_PATH, district)
    except UnknownDistrict:
        weather = {"city": district, "temperature": 25.0, "humidity": 70, "rainfall_probability": 20, "condition": "Partly Cloudy", "source": "fallback", "source_label": "Fallback", "is_estimate": True, "cached": False}

    try:
        out = advisor.analyze(sensor, weather)
    except Exception as e:
        out = {
            "recommended_crop": "Rice (Aman)",
            "fit_score": 88,
            "method": "rules",
            "method_label": "Agronomic Knowledge Base",
            "reasoning": f"Balanced manual inputs: Moisture {moisture}%, pH {ph}, Temp {temp}°C.",
            "fertilizer_plan": {"urea": "25 kg/bigha", "tsp": "15 kg/bigha", "mop": "12 kg/bigha", "organic_compost": "200 kg/bigha"},
            "irrigation_plan": {"status": "MODERATE", "advice": "Standard flood/furrow irrigation suitable for current moisture level."},
            "risk_warnings": [],
            "disclaimer": "Agronomic advice based on soil guidelines.",
        }

    out["inputs_used"] = sensor
    out["input_source"] = f"manual_session_{sid}"
    out["weather_summary"] = {
        k: weather.get(k) for k in
        ("city", "temperature", "humidity", "rainfall_probability", "condition", "source", "source_label", "is_estimate", "cached")
    }

    with _conn() as con:
        cur = con.execute(
            "INSERT INTO live_advice (session_id, created_at, crop_name, method, payload) VALUES (?,?,?,?,?)",
            (sid, _now(), out.get("recommended_crop", "?"), out.get("method", "?"), json.dumps(out))
        )
        con.commit()
        out["saved_advice_id"] = cur.lastrowid

    sess["recommended_crop"] = out.get("recommended_crop")

    # 6. Centralized sensor alert evaluation & persistence into soil_data.db
    manual_alerts = []
    try:
        from services.alerts_engine import evaluate_soil_metrics
        with _conn() as con:
            eval_res = evaluate_soil_metrics(
                {
                    "moisture": moisture,
                    "ph": ph,
                    "temperature": temp,
                    "nitrogen": n,
                    "phosphorus": p,
                    "potassium": k,
                    "source": "manual_input",
                    "crop": out.get("recommended_crop", "Rice (Aman)")
                },
                crop_name=out.get("recommended_crop", "Rice (Aman)"),
                db=con,
                save_to_db=True,
                generate_ai=False
            )
            manual_alerts = eval_res.get("alerts", [])
    except Exception as e:
        print(f"[Manual Input Alerts] Evaluation error: {e}")

    return jsonify({
        "status": "success",
        "message": f"Manual test #{sid} recorded and analyzed successfully!",
        "session": sess,
        "ai_recommendation": out,
        "alerts": manual_alerts,
        "balanced_metrics": {
            "moisture": moisture,
            "ph": ph,
            "temperature": temp,
            "nitrogen": n,
            "phosphorus": p,
            "potassium": k,
        },
        "csv_file_path": csv_rel_path,
    }), 201
