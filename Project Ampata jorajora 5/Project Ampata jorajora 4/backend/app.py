"""
IoT-Based Smart Soil Analysis -- Flask Backend (app.py)
==============================================
Honesty notes:
  * Crop recommendations use hand-written agronomic rules, NOT a trained AI/ML model.
  * All sample data submitted via the test panel is manually entered -- no real sensor.
  * Weather data is fetched live from Google Maps Platform Weather API when a key is set.
    If GOOGLE_WEATHER_API_KEY is not set, the endpoint returns a clearly-labelled error.
  * IoT ingest requires DEVICE_TOKEN env variable; simulated payloads are allowed for testing.
"""

import os
import re
import time
import secrets
import json
import io
import csv
from urllib.parse import urlencode
from datetime import datetime, timezone
from dotenv import load_dotenv
from flask import Flask, request, jsonify, g, Response
from flask_cors import CORS
from werkzeug.security import generate_password_hash, check_password_hash
load_dotenv()
try:
    import requests as _requests
    _REQUESTS_AVAILABLE = True
except ImportError:
    _REQUESTS_AVAILABLE = False

from services.db import connect_db, is_postgres

app = Flask(__name__)

_raw_origins = os.environ.get("ALLOWED_ORIGINS", "*").strip()
_cors_origins = "*" if _raw_origins == "*" else [o.strip().rstrip("/") for o in _raw_origins.split(",") if o.strip()]
CORS(app, resources={r"/api/*": {"origins": _cors_origins}})

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATABASE = os.environ.get("DATABASE_PATH", os.path.join(BASE_DIR, "soil_data.db"))

# --- Live Soil Test + district weather (ported from the "jeba" project) ---
from live_routes import live_bp, init_live, city_weather_response
from services.alerts_engine import evaluate_soil_metrics, init_alerts_table
init_live(DATABASE)
app.register_blueprint(live_bp)

# ---------------------------------------------------------------------------
# Environment-variable secrets (never exposed in responses or logs)
# ---------------------------------------------------------------------------
# Set in terminal before running:  export GOOGLE_WEATHER_API_KEY="YOUR_KEY"
# Set in terminal before running:  export DEVICE_TOKEN="your-secret-iot-token"
GOOGLE_WEATHER_API_KEY = os.environ.get("GOOGLE_WEATHER_API_KEY", "")
DEVICE_TOKEN           = os.environ.get("DEVICE_TOKEN", "iot-dev-token-change-me")

# Lightweight in-process rate-limit store for IoT ingest (device_id -> [timestamps])
_iot_rate_store: dict = {}

def get_db():
    db = getattr(g, "_database", None)
    if db is None:
        db = g._database = connect_db(DATABASE)
    return db

@app.teardown_appcontext
def close_db(exception):
    db = getattr(g, "_database", None)
    if db is not None:
        db.close()

def init_db():
    with app.app_context():
        db = get_db()
        db.executescript("""
            CREATE TABLE IF NOT EXISTS soil_readings (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp   TEXT NOT NULL,
                location    TEXT DEFAULT 'Unknown',
                ph          REAL NOT NULL,
                moisture    REAL NOT NULL,
                temperature REAL NOT NULL,
                nitrogen    REAL DEFAULT NULL,
                phosphorus  REAL DEFAULT NULL,
                potassium   REAL DEFAULT NULL,
                notes       TEXT DEFAULT NULL,
                source      TEXT DEFAULT 'manual'
            );
            CREATE TABLE IF NOT EXISTS crop_recommendations (
                id                INTEGER PRIMARY KEY AUTOINCREMENT,
                reading_id        INTEGER REFERENCES soil_readings(id),
                timestamp         TEXT NOT NULL,
                recommended_crops TEXT NOT NULL,
                method            TEXT NOT NULL DEFAULT 'rule-based',
                inputs_snapshot   TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS users (
                id            INTEGER PRIMARY KEY AUTOINCREMENT,
                email         TEXT UNIQUE NOT NULL COLLATE NOCASE,
                phone         TEXT,
                name          TEXT,
                password_hash TEXT NOT NULL,
                location      TEXT DEFAULT 'Cumilla Agronomy District, Zone A',
                created_at    TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS user_sessions (
                token         TEXT PRIMARY KEY,
                user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at    TEXT NOT NULL,
                last_active   TEXT NOT NULL
            );
        """)
        db.commit()

        # Initialize Alerts table in soil_data.db
        init_alerts_table(db)

        # Seed default demo account if no users exist
        cur = db.execute("SELECT id FROM users WHERE LOWER(email) = 'farmer@smartagri.io'")
        if not cur.fetchone():
            db.execute("""
                INSERT INTO users (email, phone, name, password_hash, location, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
            """, (
                'farmer@smartagri.io',
                '+8801700000000',
                'Farmer Abdur Rahman',
                generate_password_hash('farmer123'),
                'Cumilla Agronomy District, Zone A',
                datetime.now(timezone.utc).isoformat()
            ))
            db.commit()
    print("[DB] Tables verified / created.")

def get_user_from_token(token: str):
    if not token:
        return None
    db = get_db()
    cur = db.execute("""
        SELECT u.id, u.email, u.phone, u.name, u.location, u.created_at
        FROM user_sessions s
        JOIN users u ON s.user_id = u.id
        WHERE s.token = ?
    """, (token,))
    row = cur.fetchone()
    if row:
        db.execute("UPDATE user_sessions SET last_active = ? WHERE token = ?",
                   (datetime.now(timezone.utc).isoformat(), token))
        db.commit()
        return dict(row)
    return None

# ---------------------------------------------------------------------------
# IoT rate-limit helper  (max 30 requests / device / minute)
# ---------------------------------------------------------------------------
MAX_IOT_RPM = 30

def _iot_rate_ok(device_id: str) -> bool:
    now = time.time()
    window = now - 60
    hits = _iot_rate_store.get(device_id, [])
    hits = [t for t in hits if t > window]
    if len(hits) >= MAX_IOT_RPM:
        _iot_rate_store[device_id] = hits
        return False
    hits.append(now)
    _iot_rate_store[device_id] = hits
    return True

VALID_LOCATION_RE = re.compile(r"^[\w\s\-,.()/]{1,120}$")

def validate_soil_payload(data):
    errors = []
    # Moisture is required for capacitive sensor
    val_m = data.get("moisture")
    if val_m is None:
        val_m = data.get("soil_moisture")
    if val_m is None:
        errors.append("'moisture' is required.")
    else:
        try:
            num = float(val_m)
            if not (0.0 <= num <= 100.0):
                errors.append("Moisture (%) must be between 0 and 100. Got: {}".format(num))
        except (ValueError, TypeError):
            errors.append("'moisture' must be a number.")

    # pH and temperature optional (defaulted if omitted)
    for field, (lo, hi, label) in [("ph", (0.0, 14.0, "pH")), ("temperature", (-10.0, 60.0, "Temperature"))]:
        val = data.get(field)
        if val is not None:
            try:
                num = float(val)
                if not (lo <= num <= hi):
                    errors.append("{} must be between {} and {}. Got: {}".format(label, lo, hi, num))
            except (ValueError, TypeError):
                errors.append("'{}' must be a number.".format(field))

    for field, label in {"nitrogen": "Nitrogen", "phosphorus": "Phosphorus", "potassium": "Potassium"}.items():
        val = data.get(field)
        if val is not None:
            try:
                num = float(val)
                if not (0 <= num <= 500):
                    errors.append("{} must be 0-500 mg/kg. Got: {}".format(label, num))
            except (ValueError, TypeError):
                errors.append("'{}' must be a number if provided.".format(field))

    loc = data.get("location", "")
    if loc and not VALID_LOCATION_RE.match(str(loc)):
        errors.append("'location' contains invalid characters or exceeds 120 chars.")
    return errors

# ---------------------------------------------------------------------------
# Rule-Based Crop Scoring & Comprehensive Agronomic Dataset
# ---------------------------------------------------------------------------

CROP_RULES = [
    {
        "id": "rice_aman", "nameEn": "Rice (Aman)", "nameBn": "আমান ধান",
        "ph_min": 5.5, "ph_max": 6.8, "moist_min": 60, "moist_max": 95, "temp_min": 20, "temp_max": 38,
        "n_min": 40, "n_max": 100, "p_min": 20, "p_max": 60, "k_min": 30, "k_max": 80,
        "season": "Kharif (Monsoon)", "seasonBn": "খরিফ (বর্ষাকাল)", "water": "High",
        "image": "images/crops/rice.jpg",
        "note": "Aman rice thrives in monsoon conditions with high soil moisture. Well suited for alluvial river plains."
    },
    {
        "id": "rice_boro", "nameEn": "Rice (Boro)", "nameBn": "বোরো ধান",
        "ph_min": 5.5, "ph_max": 7.0, "moist_min": 65, "moist_max": 95, "temp_min": 16, "temp_max": 30,
        "n_min": 60, "n_max": 130, "p_min": 25, "p_max": 65, "k_min": 35, "k_max": 90,
        "season": "Rabi (Winter-Spring)", "seasonBn": "রবি (শীত-বসন্ত)", "water": "Very High",
        "image": "images/crops/rice.jpg",
        "note": "High-yielding winter rice requiring consistent irrigation. High nitrogen and phosphorus uptake."
    },
    {
        "id": "rice_aus", "nameEn": "Rice (Aus)", "nameBn": "আউশ ধান",
        "ph_min": 5.5, "ph_max": 7.0, "moist_min": 45, "moist_max": 75, "temp_min": 22, "temp_max": 36,
        "n_min": 35, "n_max": 80, "p_min": 20, "p_max": 50, "k_min": 25, "k_max": 70,
        "season": "Pre-Kharif (Summer)", "seasonBn": "আউশ (গ্রীষ্মকাল)", "water": "Medium-High",
        "image": "images/crops/rice.jpg",
        "note": "Direct-seeded or transplanted early summer rice. Moderately drought-tolerant compared to Aman."
    },
    {
        "id": "wheat", "nameEn": "Wheat (Sonalika)", "nameBn": "গম (সোনালিকা)",
        "ph_min": 6.0, "ph_max": 7.5, "moist_min": 30, "moist_max": 55, "temp_min": 12, "temp_max": 25,
        "n_min": 50, "n_max": 100, "p_min": 25, "p_max": 60, "k_min": 30, "k_max": 75,
        "season": "Rabi (Winter)", "seasonBn": "রবি (শীতকাল)", "water": "Medium",
        "image": "images/crops/wheat.jpg",
        "note": "Prefers cool dry temperatures, moderate moisture, and well-drained loam. Waterlogging causes yellowing."
    },
    {
        "id": "maize", "nameEn": "Maize (Corn)", "nameBn": "ভুট্টা",
        "ph_min": 5.8, "ph_max": 7.5, "moist_min": 40, "moist_max": 70, "temp_min": 18, "temp_max": 35,
        "n_min": 60, "n_max": 140, "p_min": 30, "p_max": 75, "k_min": 40, "k_max": 95,
        "season": "Year-Round / Rabi", "seasonBn": "রবি / সারাবছর", "water": "Medium-High",
        "image": "images/crops/maize.jpg",
        "note": "Heavy nutrient feeder. Excellent yield potential in warm climates with adequate nitrogen and sunlight."
    },
    {
        "id": "potato", "nameEn": "Potato (Diamant)", "nameBn": "আলু (ডায়মন্ট)",
        "ph_min": 5.0, "ph_max": 6.5, "moist_min": 35, "moist_max": 60, "temp_min": 10, "temp_max": 22,
        "n_min": 50, "n_max": 110, "p_min": 40, "p_max": 85, "k_min": 60, "k_max": 130,
        "season": "Rabi (Winter)", "seasonBn": "রবি (শীতকাল)", "water": "Medium",
        "image": "images/crops/potato.jpg",
        "note": "Needs slightly acidic friable soil and cool weather. High potassium requirement for optimal tuber formation."
    },
    {
        "id": "tomato", "nameEn": "Tomato (Roma)", "nameBn": "টমেটো",
        "ph_min": 6.0, "ph_max": 7.0, "moist_min": 40, "moist_max": 65, "temp_min": 16, "temp_max": 30,
        "n_min": 50, "n_max": 100, "p_min": 35, "p_max": 75, "k_min": 50, "k_max": 110,
        "season": "Rabi / Winter", "seasonBn": "রবি / শীতকাল", "water": "Medium",
        "image": "images/crops/tomato.jpg",
        "note": "Requires deep rich loamy soil. Consistent moisture avoids blossom-end rot. Sensitive to frost and waterlogging."
    },
    {
        "id": "mustard", "nameEn": "Mustard (Tori-7)", "nameBn": "সরিষা (টোরি-৭)",
        "ph_min": 6.0, "ph_max": 7.5, "moist_min": 25, "moist_max": 48, "temp_min": 10, "temp_max": 25,
        "n_min": 30, "n_max": 75, "p_min": 20, "p_max": 50, "k_min": 20, "k_max": 60,
        "season": "Rabi (Winter)", "seasonBn": "রবি (শীতকাল)", "water": "Low",
        "image": "images/crops/mustard.jpg",
        "note": "Short duration oilseed crop. Thrives on residual soil moisture after Aman rice harvest. Sensitive to excess water."
    },
    {
        "id": "jute", "nameEn": "Jute (Tossa)", "nameBn": "পাট (তোষা)",
        "ph_min": 5.2, "ph_max": 7.0, "moist_min": 55, "moist_max": 85, "temp_min": 24, "temp_max": 38,
        "n_min": 40, "n_max": 85, "p_min": 20, "p_max": 55, "k_min": 25, "k_max": 65,
        "season": "Kharif-1 (Monsoon)", "seasonBn": "খরিফ-১ (বর্ষাকাল)", "water": "High",
        "image": "images/crops/jute.jpg",
        "note": "Golden fibre crop requiring high humidity and warm rains. Prefers sandy loam or clay loam alluvium."
    },
    {
        "id": "lentil", "nameEn": "Lentil (Masoor)", "nameBn": "মসুর ডাল",
        "ph_min": 6.0, "ph_max": 8.0, "moist_min": 20, "moist_max": 45, "temp_min": 10, "temp_max": 25,
        "n_min": 15, "n_max": 40, "p_min": 25, "p_max": 65, "k_min": 20, "k_max": 55,
        "season": "Rabi (Winter)", "seasonBn": "রবি (শীতকাল)", "water": "Low",
        "image": "images/crops/lentil.jpg",
        "note": "Nitrogen-fixing pulse. Requires little water and enriches soil nitrogen naturally for the next crop."
    },
    {
        "id": "chickpea", "nameEn": "Chickpea (Chola)", "nameBn": "ছোলা / বুট",
        "ph_min": 6.2, "ph_max": 8.2, "moist_min": 20, "moist_max": 45, "temp_min": 12, "temp_max": 28,
        "n_min": 15, "n_max": 45, "p_min": 30, "p_max": 70, "k_min": 25, "k_max": 65,
        "season": "Rabi (Winter)", "seasonBn": "রবি (শীতকাল)", "water": "Low",
        "image": "images/crops/chickpea.jpg",
        "note": "Drought-hardy legume suitable for drier Barind and river char tracts. Improves soil health."
    },
    {
        "id": "mungbean", "nameEn": "Mung Bean (Moog)", "nameBn": "মুগ ডাল",
        "ph_min": 6.0, "ph_max": 7.5, "moist_min": 30, "moist_max": 60, "temp_min": 22, "temp_max": 35,
        "n_min": 15, "n_max": 45, "p_min": 25, "p_max": 60, "k_min": 20, "k_max": 55,
        "season": "Kharif-1 / Summer", "seasonBn": "গ্রীষ্মকালীন / খরিফ", "water": "Low-Medium",
        "image": "images/crops/mungbean.jpg",
        "note": "Fast 60-day crop fit between Boro and Aman seasons. High soil-restorative capability."
    },
    {
        "id": "onion", "nameEn": "Onion (Taherpuri)", "nameBn": "পেঁয়াজ (তাহেরপুরী)",
        "ph_min": 6.0, "ph_max": 7.2, "moist_min": 35, "moist_max": 60, "temp_min": 14, "temp_max": 28,
        "n_min": 40, "n_max": 90, "p_min": 30, "p_max": 75, "k_min": 45, "k_max": 95,
        "season": "Rabi (Winter)", "seasonBn": "রবি (শীতকাল)", "water": "Medium",
        "image": "images/crops/onion.jpg",
        "note": "Requires loose, well-drained fertile loam. Shallow rooted, needs light frequent watering."
    },
    {
        "id": "garlic", "nameEn": "Garlic", "nameBn": "রসুন",
        "ph_min": 6.0, "ph_max": 7.5, "moist_min": 30, "moist_max": 55, "temp_min": 12, "temp_max": 26,
        "n_min": 40, "n_max": 80, "p_min": 30, "p_max": 65, "k_min": 35, "k_max": 80,
        "season": "Rabi (Winter)", "seasonBn": "রবি (শীতকাল)", "water": "Medium",
        "image": "images/crops/garlic.jpg",
        "note": "Zero-tillage garlic on paddy straw mulch is widely popular in Chalan Beel areas."
    },
    {
        "id": "eggplant", "nameEn": "Eggplant / Brinjal", "nameBn": "বেগুন",
        "ph_min": 5.8, "ph_max": 7.0, "moist_min": 45, "moist_max": 70, "temp_min": 20, "temp_max": 34,
        "n_min": 50, "n_max": 110, "p_min": 35, "p_max": 70, "k_min": 40, "k_max": 90,
        "season": "Year-Round", "seasonBn": "সারাবছর", "water": "Medium",
        "image": "images/crops/brinjal.jpg",
        "note": "Warm season vegetable with continuous fruiting. Requires steady nutrients and pest monitoring."
    },
    {
        "id": "cabbage", "nameEn": "Cabbage (Probhati)", "nameBn": "বাঁধাকপি",
        "ph_min": 6.0, "ph_max": 7.2, "moist_min": 40, "moist_max": 65, "temp_min": 12, "temp_max": 24,
        "n_min": 60, "n_max": 120, "p_min": 35, "p_max": 70, "k_min": 50, "k_max": 105,
        "season": "Rabi (Winter)", "seasonBn": "রবি (শীতকাল)", "water": "Medium",
        "image": "images/crops/cabbage.jpg",
        "note": "Heavy feeder of nitrogen and potash. Forms firm heads in cool crisp winter temperatures."
    },
    {
        "id": "cauliflower", "nameEn": "Cauliflower (Agrahani)", "nameBn": "ফুলকপি",
        "ph_min": 6.0, "ph_max": 7.0, "moist_min": 45, "moist_max": 70, "temp_min": 14, "temp_max": 24,
        "n_min": 60, "n_max": 120, "p_min": 40, "p_max": 80, "k_min": 50, "k_max": 110,
        "season": "Rabi (Winter)", "seasonBn": "রবি (শীতকাল)", "water": "Medium",
        "image": "images/crops/cauliflower.jpg",
        "note": "Sensitive to boron and molybdenum deficiencies. Curd formation is best under cool humid conditions."
    },
    {
        "id": "cucumber", "nameEn": "Cucumber (Khira)", "nameBn": "শসা / খিরা",
        "ph_min": 6.0, "ph_max": 7.2, "moist_min": 45, "moist_max": 70, "temp_min": 20, "temp_max": 35,
        "n_min": 40, "n_max": 90, "p_min": 30, "p_max": 65, "k_min": 40, "k_max": 85,
        "season": "Kharif / Summer", "seasonBn": "গ্রীষ্মকাল / খরিফ", "water": "Medium-High",
        "image": "images/crops/cucumber.jpg",
        "note": "Fast growing climber. Requires trellis support and consistent moisture for straight, crisp fruits."
    },
    {
        "id": "chilli", "nameEn": "Green Chilli (Bogura)", "nameBn": "কাঁচা মরিচ",
        "ph_min": 5.8, "ph_max": 7.2, "moist_min": 35, "moist_max": 60, "temp_min": 20, "temp_max": 35,
        "n_min": 40, "n_max": 90, "p_min": 25, "p_max": 65, "k_min": 35, "k_max": 80,
        "season": "Year-Round", "seasonBn": "সারাবছর", "water": "Medium",
        "image": "images/crops/chilli.jpg",
        "note": "Widely cultivated in Bogura, Sariakandi, and char areas. Requires well-drained loam soil."
    },
    {
        "id": "watermelon", "nameEn": "Watermelon", "nameBn": "তরমুজ",
        "ph_min": 5.8, "ph_max": 7.2, "moist_min": 30, "moist_max": 55, "temp_min": 22, "temp_max": 36,
        "n_min": 45, "n_max": 95, "p_min": 30, "p_max": 70, "k_min": 50, "k_max": 115,
        "season": "Late Winter - Summer", "seasonBn": "শীত-গ্রীষ্ম", "water": "Medium",
        "image": "images/crops/watermelon.jpg",
        "note": "Grows exceptionally in sandy loam riverbanks and southern coastal districts (Barishal, Patuakhali)."
    },
    {
        "id": "sugarcane", "nameEn": "Sugarcane", "nameBn": "আখ",
        "ph_min": 6.0, "ph_max": 7.8, "moist_min": 50, "moist_max": 80, "temp_min": 20, "temp_max": 38,
        "n_min": 70, "n_max": 150, "p_min": 35, "p_max": 85, "k_min": 60, "k_max": 130,
        "season": "Annual (10-12 months)", "seasonBn": "বার্ষিক ফসল", "water": "High",
        "image": "images/crops/sugarcane.jpg",
        "note": "Long duration cash crop. High biomass producer requiring deep fertile soils and good drainage."
    },
    {
        "id": "groundnut", "nameEn": "Groundnut / Peanut", "nameBn": "চিনাবাদাম",
        "ph_min": 5.5, "ph_max": 7.0, "moist_min": 25, "moist_max": 50, "temp_min": 20, "temp_max": 34,
        "n_min": 20, "n_max": 50, "p_min": 25, "p_max": 65, "k_min": 30, "k_max": 70,
        "season": "Rabi / Kharif", "seasonBn": "রবি / খরিফ", "water": "Low-Medium",
        "image": "images/crops/groundnut.jpg",
        "note": "Ideal for sandy river chars (char land) with loose soil for easy peg penetration."
    }
]

def score_crop(c, inputs):
    ph    = float(inputs.get("ph", 0))
    moist = float(inputs.get("moisture", 0))
    temp  = float(inputs.get("temperature", 0))
    n     = float(inputs["nitrogen"])   if inputs.get("nitrogen")   is not None else None
    p     = float(inputs["phosphorus"]) if inputs.get("phosphorus") is not None else None
    k     = float(inputs["potassium"])  if inputs.get("potassium")  is not None else None

    has_npk = (n is not None and p is not None and k is not None)

    def score_metric(val, min_v, max_v, weight):
        if val is None:
            return weight * 0.5
        if min_v <= val <= max_v:
            mid = (min_v + max_v) / 2.0
            span = max(1.0, (max_v - min_v) / 2.0)
            dist_factor = abs(val - mid) / span
            return weight * (1.0 - 0.15 * dist_factor)
        else:
            dist = (min_v - val) if val < min_v else (val - max_v)
            span = max(1.0, max_v - min_v)
            penalty = (dist / span) * 1.5
            return max(0.0, weight * max(0.0, 1.0 - penalty))

    if has_npk:
        s_ph    = score_metric(ph,    c["ph_min"],    c["ph_max"],    20.0)
        s_moist = score_metric(moist, c["moist_min"], c["moist_max"], 20.0)
        s_temp  = score_metric(temp,  c["temp_min"],  c["temp_max"],  20.0)
        s_n     = score_metric(n,     c.get("n_min", 20), c.get("n_max", 100), 15.0)
        s_p     = score_metric(p,     c.get("p_min", 15), c.get("p_max", 60),  12.0)
        s_k     = score_metric(k,     c.get("k_min", 20), c.get("k_max", 80),  13.0)
        total   = round(s_ph + s_moist + s_temp + s_n + s_p + s_k)
    else:
        s_ph    = score_metric(ph,    c["ph_min"],    c["ph_max"],    35.0)
        s_moist = score_metric(moist, c["moist_min"], c["moist_max"], 35.0)
        s_temp  = score_metric(temp,  c["temp_min"],  c["temp_max"],  30.0)
        total   = round(s_ph + s_moist + s_temp)

    total = max(5, min(99, total))

    if total >= 80:   suit, risk = "Highly Suitable", "Low Risk"
    elif total >= 60: suit, risk = "Suitable",         "Moderate Risk"
    elif total >= 40: suit, risk = "Marginally Suitable", "Higher Risk"
    else:             suit, risk = "Low Suitability",  "High Risk"

    warns = []
    if ph < c["ph_min"]:
        warns.append(f"pH {ph:.1f} is acidic for {c['nameEn']} (ideal: {c['ph_min']}-{c['ph_max']}). Liming recommended.")
    elif ph > c["ph_max"]:
        warns.append(f"pH {ph:.1f} is alkaline for {c['nameEn']} (ideal: {c['ph_min']}-{c['ph_max']}).")

    if moist < c["moist_min"]:
        warns.append(f"Moisture {moist:.1f}% is below requirement ({c['moist_min']}%-{c['moist_max']}%). Regular irrigation needed.")
    elif moist > c["moist_max"]:
        warns.append(f"Moisture {moist:.1f}% exceeds optimal range ({c['moist_min']}%-{c['moist_max']}%). Proper drainage required.")

    if temp < c["temp_min"]:
        warns.append(f"Temperature {temp:.1f}°C is too cool (optimal: {c['temp_min']}°C-{c['temp_max']}°C).")
    elif temp > c["temp_max"]:
        warns.append(f"Temperature {temp:.1f}°C is above optimal range ({c['temp_min']}°C-{c['temp_max']}°C).")

    if n is not None:
        if n < c.get("n_min", 20):
            warns.append(f"Low Nitrogen ({n:.0f} mg/kg). Supplement with Urea or compost.")
        elif n > c.get("n_max", 120):
            warns.append(f"High Nitrogen ({n:.0f} mg/kg). Avoid excess urea to prevent vegetative overgrowth.")

    return {
        "id": c["id"],
        "nameEn": c["nameEn"],
        "nameBn": c["nameBn"],
        "score": total,
        "suitability": suit,
        "risk": risk,
        "season": c["season"],
        "seasonBn": c.get("seasonBn", c["season"]),
        "waterDemand": c["water"],
        "phRange": f"{c['ph_min']} - {c['ph_max']}",
        "moistureRange": f"{c['moist_min']}% - {c['moist_max']}%",
        "tempRange": f"{c['temp_min']}°C - {c['temp_max']}°C",
        "nRange": f"{c.get('n_min', 20)} - {c.get('n_max', 100)} mg/kg",
        "pRange": f"{c.get('p_min', 15)} - {c.get('p_max', 60)} mg/kg",
        "kRange": f"{c.get('k_min', 20)} - {c.get('k_max', 80)} mg/kg",
        "generalNote": c["note"],
        "warnings": warns[:3],
        "image": c.get("image", "https://images.unsplash.com/photo-1559666096-8155319db5a4?auto=format&fit=crop&q=80&w=400")
    }

# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------

@app.route("/api/health", methods=["GET"])
def health_check():
    db_status = "connected"
    http_code = 200
    try:
        db = get_db()
        db.execute("SELECT 1").fetchone()
    except Exception as ex:
        db_status = f"error: {type(ex).__name__}"
        http_code = 503
    return jsonify({
        "status": "ok" if http_code == 200 else "degraded",
        "message": "Backend is running.",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "database": db_status,
        "database_engine": "postgresql" if is_postgres() else "sqlite",
        "version": "1.0.0",
        "project": "Cropy - IoT Smart Soil Analysis System"
    }), http_code


# ---------------------------------------------------------------------------
# Authentication & User Profile Endpoints
# ---------------------------------------------------------------------------

@app.route("/api/auth/register", methods=["POST"])
def auth_register():
    if not request.is_json:
        return jsonify({"ok": False, "error": "Content-Type must be application/json"}), 415
    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    phone = (data.get("phone") or data.get("mobile") or "").strip()
    password = data.get("password") or ""
    name = (data.get("name") or "").strip()

    if not email or "@" not in email:
        return jsonify({"ok": False, "error": "A valid email address is required."}), 400
    if not password or len(password) < 4:
        return jsonify({"ok": False, "error": "Password must be at least 4 characters long."}), 400

    if not name:
        prefix = email.split("@")[0].replace(".", " ").replace("_", " ").title()
        name = f"Farmer {prefix}"

    location = (data.get("location") or "").strip()
    now_iso = datetime.now(timezone.utc).isoformat()

    db = get_db()
    cur = db.execute("SELECT id FROM users WHERE LOWER(email) = ?", (email,))
    if cur.fetchone():
        return jsonify({"ok": False, "error": "An account with this email already exists. Please log in."}), 409

    pwd_hash = generate_password_hash(password)
    cur = db.execute("""
        INSERT INTO users (email, phone, name, password_hash, location, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
    """, (email, phone, name, pwd_hash, location, now_iso))
    user_id = cur.lastrowid

    token = secrets.token_hex(24)
    db.execute("""
        INSERT INTO user_sessions (token, user_id, created_at, last_active)
        VALUES (?, ?, ?, ?)
    """, (token, user_id, now_iso, now_iso))
    db.commit()

    return jsonify({
        "ok": True,
        "message": "Account created successfully.",
        "token": token,
        "user": {
            "id": user_id,
            "email": email,
            "phone": phone,
            "name": name,
            "location": location,
            "created_at": now_iso
        }
    }), 201


@app.route("/api/auth/login", methods=["POST"])
def auth_login():
    if not request.is_json:
        return jsonify({"ok": False, "error": "Content-Type must be application/json"}), 415
    data = request.get_json(silent=True) or {}
    identifier = (data.get("email") or data.get("identifier") or "").strip().lower()
    password = data.get("password") or ""

    if not identifier or not password:
        return jsonify({"ok": False, "error": "Email/phone and password are required."}), 400

    db = get_db()
    cur = db.execute("""
        SELECT id, email, phone, name, password_hash, location, created_at
        FROM users
        WHERE LOWER(email) = ? OR LOWER(name) = ? OR phone = ?
    """, (identifier, identifier, identifier))
    user = cur.fetchone()

    if not user or not check_password_hash(user["password_hash"], password):
        return jsonify({"ok": False, "error": "Invalid email/phone or password."}), 401

    now_iso = datetime.now(timezone.utc).isoformat()
    token = secrets.token_hex(24)
    db.execute("""
        INSERT INTO user_sessions (token, user_id, created_at, last_active)
        VALUES (?, ?, ?, ?)
    """, (token, user["id"], now_iso, now_iso))
    db.commit()

    return jsonify({
        "ok": True,
        "message": "Login successful.",
        "token": token,
        "user": {
            "id": user["id"],
            "email": user["email"],
            "phone": user["phone"],
            "name": user["name"],
            "location": user["location"],
            "created_at": user["created_at"]
        }
    }), 200


@app.route("/api/auth/me", methods=["GET"])
def auth_me():
    auth_header = request.headers.get("Authorization", "")
    token = None
    if auth_header.startswith("Bearer "):
        token = auth_header[7:].strip()
    elif "token" in request.args:
        token = request.args.get("token")

    user = get_user_from_token(token)
    if not user:
        return jsonify({"ok": False, "error": "Unauthorized or session expired."}), 401

    return jsonify({"ok": True, "user": user}), 200


@app.route("/api/auth/logout", methods=["POST"])
def auth_logout():
    auth_header = request.headers.get("Authorization", "")
    token = None
    if auth_header.startswith("Bearer "):
        token = auth_header[7:].strip()
    data = request.get_json(silent=True) or {}
    if not token and "token" in data:
        token = data["token"]

    if token:
        db = get_db()
        db.execute("DELETE FROM user_sessions WHERE token = ?", (token,))
        db.commit()

    return jsonify({"ok": True, "message": "Logged out successfully."}), 200


@app.route("/api/auth/profile", methods=["PUT"])
def auth_update_profile():
    auth_header = request.headers.get("Authorization", "")
    token = None
    if auth_header.startswith("Bearer "):
        token = auth_header[7:].strip()

    user = get_user_from_token(token)
    if not user:
        return jsonify({"ok": False, "error": "Unauthorized."}), 401

    data = request.get_json(silent=True) or {}
    new_name = (data.get("name") or user.get("name") or "").strip()
    new_location = (data.get("location") or user.get("location") or "").strip()
    new_phone = (data.get("phone") if data.get("phone") is not None else (user.get("phone") or "")).strip()

    db = get_db()
    db.execute("""
        UPDATE users
        SET name = ?, location = ?, phone = ?
        WHERE id = ?
    """, (new_name, new_location, new_phone, user["id"]))
    db.commit()

    updated_user = {
        "id": user["id"],
        "email": user["email"],
        "phone": new_phone,
        "name": new_name,
        "location": new_location,
        "created_at": user["created_at"]
    }
    return jsonify({"ok": True, "user": updated_user, "message": "Profile updated successfully."}), 200


@app.route("/api/soil-data", methods=["POST"])
def submit_soil_reading():
    if not request.is_json:
        return jsonify({"error": "Content-Type must be application/json"}), 415
    data = request.get_json(silent=True)
    if not data:
        return jsonify({"error": "Empty or invalid JSON body."}), 400
    errs = validate_soil_payload(data)
    if errs:
        return jsonify({"error": "Validation failed.", "details": errs}), 422

    loc  = str(data.get("location", "Unknown"))[:120].strip() or "Unknown"
    n    = float(data["nitrogen"])   if data.get("nitrogen")   is not None else None
    p    = float(data["phosphorus"]) if data.get("phosphorus") is not None else None
    k    = float(data["potassium"])  if data.get("potassium")  is not None else None
    notes = str(data.get("notes", ""))[:500].strip() or None
    src  = str(data.get("source", "manual"))[:20].strip()
    if src not in ("manual", "iot", "test"):
        src = "manual"
    ts = datetime.now(timezone.utc).isoformat()

    db  = get_db()
    cur = db.execute(
        "INSERT INTO soil_readings (timestamp, location, ph, moisture, temperature, nitrogen, phosphorus, potassium, notes, source) VALUES (?,?,?,?,?,?,?,?,?,?)",
        (ts, loc,
         round(float(data["ph"]), 3), round(float(data["moisture"]), 3), round(float(data["temperature"]), 3),
         round(n, 3) if n is not None else None,
         round(p, 3) if p is not None else None,
         round(k, 3) if k is not None else None,
         notes, src)
    )
    db.commit()
    return jsonify({
        "message": "Soil reading saved successfully.", "id": cur.lastrowid, "timestamp": ts,
        "data": {"ph": round(float(data["ph"]), 3), "moisture": round(float(data["moisture"]), 3),
                 "temperature": round(float(data["temperature"]), 3),
                 "nitrogen": round(n, 3) if n is not None else None,
                 "phosphorus": round(p, 3) if p is not None else None,
                 "potassium": round(k, 3) if k is not None else None,
                 "location": loc, "notes": notes, "source": src}
    }), 201


@app.route("/api/soil-data", methods=["GET"])
def get_soil_readings():
    try: limit = min(int(request.args.get("limit", 50)), 200)
    except ValueError: limit = 50
    loc_f = request.args.get("location", "").strip()
    db = get_db()
    if loc_f:
        rows  = db.execute("SELECT * FROM soil_readings WHERE location LIKE ? ORDER BY id DESC LIMIT ?", ("%{}%".format(loc_f), limit)).fetchall()
        total = db.execute("SELECT COUNT(*) FROM soil_readings WHERE location LIKE ?", ("%{}%".format(loc_f),)).fetchone()[0]
    else:
        rows  = db.execute("SELECT * FROM soil_readings ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
        total = db.execute("SELECT COUNT(*) FROM soil_readings").fetchone()[0]
    return jsonify({"total": total, "returned": len(rows), "readings": [dict(r) for r in rows]}), 200


# ---------------------------------------------------------------------------
# GET /api/history & /api/history/csv — Historical Sensor Archive from soil_data.db
# ---------------------------------------------------------------------------
HISTORY_CROP_BN_MAP = {c["nameEn"].lower(): c["nameBn"] for c in CROP_RULES}
HISTORY_CROP_BN_MAP.update({
    "rice (aman)": "ধান (আমন)",
    "rice (boro)": "ধান (বোরো)",
    "rice (aus)": "ধান (আউশ)",
    "rice": "ধান (Rice)",
    "wheat": "গম (Wheat)",
    "maize": "ভুট্টা (Maize)",
    "potato": "আলু (Potato)",
    "tomato": "টমেটো (Tomato)",
    "mustard": "সরিষা (Mustard)",
    "jute": "পাট (Jute)",
    "lentil": "মসুর ডাল (Lentil)",
    "chickpea": "ছোলা (Chickpea)",
    "mungbean": "মুগ ডাল (Mungbean)",
    "onion": "পেঁয়াজ (Onion)",
    "garlic": "রসুন (Garlic)",
    "brinjal": "বেগুন (Brinjal)",
    "cabbage": "বাঁধাকপি (Cabbage)",
    "cauliflower": "ফুলকপি (Cauliflower)",
    "cucumber": "শসা (Cucumber)",
    "chilli": "মরিচ (Chilli)",
    "watermelon": "তরমুজ (Watermelon)",
    "sugarcane": "আখ (Sugarcane)",
    "groundnut": "চীনাবাদাম (Groundnut)"
})

def _get_history_fertilizer_summary(reading, la_payload=None):
    if la_payload:
        try:
            payload_obj = json.loads(la_payload) if isinstance(la_payload, str) else la_payload
            fp = payload_obj.get("fertilizer_plan")
            if fp and isinstance(fp, dict):
                parts_en = []
                if fp.get("urea"): parts_en.append("Urea")
                if fp.get("tsp"): parts_en.append("TSP")
                if fp.get("mop"): parts_en.append("MOP")
                if fp.get("organic_compost"): parts_en.append("Compost")
                if parts_en:
                    fert_en = ", ".join(parts_en) + " Mix"
                    parts_bn = ["ইউরিয়া" if p == "Urea" else "টিএসপি" if p == "TSP" else "এমওপি" if p == "MOP" else "জৈব সার" for p in parts_en]
                    fert_bn = "সুষম সার পরিকল্পনা (" + ", ".join(parts_bn) + ")"
                    return fert_en, fert_bn
        except Exception:
            pass

    n = reading.get("nitrogen")
    p = reading.get("phosphorus")
    k = reading.get("potassium")
    ph = reading.get("ph") if reading.get("ph") is not None else 6.5
    m = reading.get("moisture") if reading.get("moisture") is not None else 50.0

    if n is not None and n < 30:
        return "Urea (Nitrogen Supplement)", "ইউরিয়া (নাইট্রোজেন ঘাটতি)"
    elif p is not None and p < 20:
        return "TSP (Phosphorus Supplement)", "টিএসপি (ফসফরাস ঘাটতি)"
    elif k is not None and k < 40:
        return "MOP (Potassium Supplement)", "এমওপি (পটাশ ঘাটতি)"
    elif ph < 5.8:
        return "Agricultural Lime (pH Low)", "কৃষি চুন (অম্লীয় মাটি)"
    elif ph > 7.5:
        return "Gypsum / Organic Compost", "জিপসাম / ট্রাইকো-কম্পোস্ট"
    elif m < 35:
        return "Balanced NPK & Irrigation", "সুষম সার ও সেচ প্রয়োজন"
    else:
        return "Balanced NPK Mix", "সুষম এনপিকে মিশ্রণ"

def _get_history_status_labels(source):
    s = str(source or "").lower()
    if "iot" in s or "wifi" in s or "sensor" in s:
        return "Connected", "সংযুক্ত"
    elif "manual" in s:
        return "Manual Entry", "ম্যানুয়াল এন্ট্রি"
    elif "sim" in s:
        return "Simulated", "সিমুলেশন"
    else:
        return "Connected", "সংযুক্ত"

@app.route("/api/history", methods=["GET"])
def get_sensor_history():
    """
    Returns real historical sensor logs from soil_data.db.
    Supports query parameters:
      - limit: int (default: 500)
      - moisture: 'all' | 'low' / 'dry' | 'medium' / 'optimal' | 'high' / 'wet'
      - ph: 'all' | 'acidic' | 'neutral' | 'alkaline'
      - search: string
      - sort: 'date' | 'moisture' | 'ph' | 'temperature' | 'crop'
      - order: 'asc' | 'desc'
      - format: 'json' | 'csv'
    """
    try:
        limit = min(max(1, int(request.args.get("limit", 500))), 2000)
    except (ValueError, TypeError):
        limit = 500

    moisture_f = str(request.args.get("moisture", "all")).lower().strip()
    ph_f = str(request.args.get("ph", "all")).lower().strip()
    search_q = str(request.args.get("search", "")).lower().strip()
    sort_col = str(request.args.get("sort", "date")).lower().strip()
    order = str(request.args.get("order", "desc")).lower().strip()
    format_type = str(request.args.get("format", "json")).lower().strip()

    db = get_db()
    query = """
        SELECT sr.id, sr.timestamp, sr.location, sr.ph, sr.moisture, sr.temperature,
               sr.nitrogen, sr.phosphorus, sr.potassium, sr.notes, sr.source,
               (SELECT la.crop_name FROM testing_sessions ts
                JOIN live_advice la ON ts.id = la.session_id
                WHERE ts.start_time = sr.timestamp
                ORDER BY la.id DESC LIMIT 1) AS la_crop,
               (SELECT la.payload FROM testing_sessions ts
                JOIN live_advice la ON ts.id = la.session_id
                WHERE ts.start_time = sr.timestamp
                ORDER BY la.id DESC LIMIT 1) AS la_payload
        FROM soil_readings sr
        ORDER BY sr.id DESC
    """
    rows = db.execute(query).fetchall()
    total_in_db = len(rows)

    logs = []
    for r in rows:
        row_dict = dict(r)
        crop_en = row_dict.get("la_crop")
        crop_bn = None
        if crop_en:
            crop_bn = HISTORY_CROP_BN_MAP.get(crop_en.lower())
        if not crop_en:
            scored = sorted(filter(None, [score_crop(c, row_dict) for c in CROP_RULES]), key=lambda x: x["score"], reverse=True)
            if scored:
                crop_en = scored[0]["nameEn"]
                crop_bn = scored[0]["nameBn"]
            else:
                crop_en = "Rice (Aman)"
                crop_bn = "ধান (আমন)"
        elif not crop_bn:
            crop_bn = HISTORY_CROP_BN_MAP.get(crop_en.lower(), crop_en)

        fert_en, fert_bn = _get_history_fertilizer_summary(row_dict, row_dict.get("la_payload"))
        stat_en, stat_bn = _get_history_status_labels(row_dict.get("source"))

        log_entry = {
            "id": row_dict["id"],
            "date": row_dict["timestamp"],
            "moisture": round(float(row_dict["moisture"]), 1) if row_dict["moisture"] is not None else 0.0,
            "ph": round(float(row_dict["ph"]), 2) if row_dict["ph"] is not None else 7.0,
            "temperature": round(float(row_dict["temperature"]), 1) if row_dict["temperature"] is not None else 25.0,
            "nitrogen": round(float(row_dict["nitrogen"]), 1) if row_dict.get("nitrogen") is not None else None,
            "phosphorus": round(float(row_dict["phosphorus"]), 1) if row_dict.get("phosphorus") is not None else None,
            "potassium": round(float(row_dict["potassium"]), 1) if row_dict.get("potassium") is not None else None,
            "location": row_dict.get("location") or "Main Field",
            "notes": row_dict.get("notes"),
            "source": row_dict.get("source") or "manual",
            "recommendedCropEn": crop_en,
            "recommendedCropBn": crop_bn,
            "fertilizerAdviceEn": fert_en,
            "fertilizerAdviceBn": fert_bn,
            "statusEn": stat_en,
            "statusBn": stat_bn,
        }
        logs.append(log_entry)

    # Apply Search Filter
    if search_q:
        logs = [
            l for l in logs if search_q in l["recommendedCropEn"].lower()
            or search_q in l["recommendedCropBn"].lower()
            or search_q in l["fertilizerAdviceEn"].lower()
            or search_q in l["fertilizerAdviceBn"].lower()
            or search_q in l["statusEn"].lower()
            or search_q in l["statusBn"].lower()
            or search_q in (l["location"] or "").lower()
            or search_q in (l["notes"] or "").lower()
        ]

    # Apply Moisture Filter
    if moisture_f in ("low", "dry"):
        logs = [l for l in logs if l["moisture"] < 40.0]
    elif moisture_f in ("medium", "optimal"):
        logs = [l for l in logs if 40.0 <= l["moisture"] <= 60.0]
    elif moisture_f in ("high", "wet"):
        logs = [l for l in logs if l["moisture"] > 60.0]

    # Apply pH Filter
    if ph_f in ("acidic", "acid"):
        logs = [l for l in logs if l["ph"] < 6.0]
    elif ph_f in ("neutral", "optimal"):
        logs = [l for l in logs if 6.0 <= l["ph"] <= 7.0]
    elif ph_f in ("alkaline", "basic"):
        logs = [l for l in logs if l["ph"] > 7.0]

    # Apply Sorting
    reverse_sort = (order != "asc")
    if sort_col in ("moisture", "ph", "temperature"):
        logs.sort(key=lambda x: x.get(sort_col) or 0.0, reverse=reverse_sort)
    elif sort_col == "crop":
        logs.sort(key=lambda x: x.get("recommendedCropEn") or "", reverse=reverse_sort)
    else:  # default 'date'
        logs.sort(key=lambda x: x.get("date") or "", reverse=reverse_sort)

    logs = logs[:limit]

    # Handle CSV format output if requested
    if format_type == "csv":
        output = io.StringIO()
        output.write('\ufeff')  # UTF-8 BOM
        writer = csv.writer(output)
        writer.writerow([
            "ID", "Date/Time", "Location", "Moisture (%)", "pH", "Temperature (°C)",
            "Nitrogen (N)", "Phosphorus (P)", "Potassium (K)",
            "Recommended Crop (EN)", "Recommended Crop (BN)",
            "Fertilizer Advice (EN)", "Fertilizer Advice (BN)",
            "Status"
        ])
        for l in logs:
            writer.writerow([
                l["id"], l["date"], l["location"], l["moisture"], l["ph"], l["temperature"],
                l["nitrogen"] if l["nitrogen"] is not None else "",
                l["phosphorus"] if l["phosphorus"] is not None else "",
                l["potassium"] if l["potassium"] is not None else "",
                l["recommendedCropEn"], l["recommendedCropBn"],
                l["fertilizerAdviceEn"], l["fertilizerAdviceBn"],
                l["statusEn"]
            ])
        output.seek(0)
        return Response(
            output.getvalue(),
            mimetype="text/csv",
            headers={"Content-Disposition": "attachment; filename=cropy_sensor_history.csv"}
        )

    return jsonify({
        "status": "ok",
        "total": total_in_db,
        "returned": len(logs),
        "logs": logs
    }), 200


@app.route("/api/history/csv", methods=["GET"])
def get_sensor_history_csv():
    # Helper alias for direct CSV download
    args = dict(request.args)
    args["format"] = "csv"
    with app.test_request_context(f"/api/history?{urlencode(args)}"):
        return get_sensor_history()


@app.route("/api/crop-recommendation", methods=["POST"])
def crop_recommendation():
    if not request.is_json:
        return jsonify({"error": "Content-Type must be application/json"}), 415
    data = request.get_json(silent=True)
    if not data:
        return jsonify({"error": "Empty or invalid JSON body."}), 400
    errs = validate_soil_payload(data)
    if errs:
        return jsonify({"error": "Validation failed.", "details": errs}), 422

    results = sorted(filter(None, [score_crop(c, data) for c in CROP_RULES]), key=lambda x: x["score"], reverse=True)

    saved_id = None
    if data.get("save", False):
        loc = str(data.get("location", "Unknown"))[:120].strip() or "Unknown"
        n   = float(data["nitrogen"])   if data.get("nitrogen")   is not None else None
        p   = float(data["phosphorus"]) if data.get("phosphorus") is not None else None
        k   = float(data["potassium"])  if data.get("potassium")  is not None else None
        ts  = datetime.now(timezone.utc).isoformat()
        db  = get_db()
        cur = db.execute(
            "INSERT INTO soil_readings (timestamp, location, ph, moisture, temperature, nitrogen, phosphorus, potassium, source) VALUES (?,?,?,?,?,?,?,?,?)",
            (ts, loc, round(float(data["ph"]), 3), round(float(data["moisture"]), 3), round(float(data["temperature"]), 3),
             round(n, 3) if n is not None else None,
             round(p, 3) if p is not None else None,
             round(k, 3) if k is not None else None, "manual")
        )
        db.commit()
        saved_id = cur.lastrowid

    return jsonify({
        "disclaimer": "RULE-BASED SYSTEM -- NOT AI: These recommendations are generated using hand-coded agronomic thresholds and scoring rules. They are preliminary guidelines only and not the output of a trained machine-learning model.",
        "inputs_received": {
            "ph": float(data["ph"]), "moisture": float(data["moisture"]), "temperature": float(data["temperature"]),
            "nitrogen": float(data["nitrogen"]) if data.get("nitrogen") is not None else None,
            "phosphorus": float(data["phosphorus"]) if data.get("phosphorus") is not None else None,
            "potassium": float(data["potassium"]) if data.get("potassium") is not None else None,
        },
        "method": "rule-based agronomic scoring",
        "total_crops_evaluated": len(CROP_RULES),
        "recommendations": results,
        "saved_reading_id": saved_id,
    }), 200


# ---------------------------------------------------------------------------
# GET /api/crops - Full crop dataset (Bangladeshi & regional agronomic dataset)
# ---------------------------------------------------------------------------
@app.route("/api/crops", methods=["GET"])
def get_all_crops():
    return jsonify({
        "total": len(CROP_RULES),
        "crops": CROP_RULES
    }), 200


# ---------------------------------------------------------------------------
# GET /api/soil-data/<id>  — retrieve a single reading by primary key
# ---------------------------------------------------------------------------
@app.route("/api/soil-data/<int:reading_id>", methods=["GET"])
def get_soil_reading_by_id(reading_id):
    db = get_db()
    row = db.execute("SELECT * FROM soil_readings WHERE id = ?", (reading_id,)).fetchone()
    if row is None:
        return jsonify({"error": "Reading not found.", "id": reading_id}), 404
    return jsonify(dict(row)), 200


# ---------------------------------------------------------------------------
# GET /api/weather  — proxy to Google Maps Platform Weather API (server-side key)
# ---------------------------------------------------------------------------
@app.route("/api/weather", methods=["GET"])
def get_weather():
    # NEW: district mode  ->  /api/weather?city=Dhaka  (Open-Meteo / OpenWeatherMap, 30-min cache)
    if request.args.get("city"):
        return city_weather_response()

    # Legacy mode: lat/lon via Google Weather API. Validate query params
    try:
        lat = float(request.args.get("lat", ""))
        lon = float(request.args.get("lon", ""))
    except (TypeError, ValueError):
        return jsonify({
            "error": "'lat' and 'lon' query parameters are required and must be numbers.",
            "example": "/api/weather?lat=23.8103&lon=90.4125"
        }), 400

    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        return jsonify({"error": "'lat' must be -90..90 and 'lon' must be -180..180."}), 400

    # API key check
    if not GOOGLE_WEATHER_API_KEY:
        return jsonify({
            "error": "GOOGLE_WEATHER_API_KEY is not configured on the server.",
            "action": "Set the environment variable before starting the backend: export GOOGLE_WEATHER_API_KEY=\"YOUR_KEY\"",
            "simulated": True,
            "note": "Without a key this endpoint cannot return real weather data."
        }), 503

    if not _REQUESTS_AVAILABLE:
        return jsonify({"error": "Python 'requests' library is not installed. Run: pip install requests"}), 503

    # -----------------------------------------------------------------------
    # Google Maps Platform Weather API
    # Endpoint: https://weather.googleapis.com/v1/currentConditions:lookup
    # Docs: https://developers.google.com/maps/documentation/weather
    # -----------------------------------------------------------------------
    GW_URL = "https://weather.googleapis.com/v1/currentConditions:lookup"
    GW_FORECAST_URL = "https://weather.googleapis.com/v1/forecast/days:lookup"

    try:
        params = {
            "key": GOOGLE_WEATHER_API_KEY,
            "location.latitude": lat,
            "location.longitude": lon,
            "unitsSystem": "METRIC",
        }
        cond_resp = _requests.get(GW_URL, params=params, timeout=10)

        # Separate forecast request (5-day)
        fc_params = dict(params)
        fc_params["days"] = 5
        fc_resp = _requests.get(GW_FORECAST_URL, params=fc_params, timeout=10)

    except _requests.exceptions.Timeout:
        return jsonify({"error": "Weather API request timed out. Try again later."}), 504
    except _requests.exceptions.ConnectionError as e:
        return jsonify({"error": "Could not reach Google Weather API.", "detail": str(e)}), 502

    # Handle non-200 from Google
    if cond_resp.status_code != 200:
        err_body = {}
        try:
            err_body = cond_resp.json()
        except Exception:
            pass
        code = cond_resp.status_code
        hint = ""
        if code == 400: hint = "Check your API key or request parameters."
        elif code == 403: hint = "API key lacks Weather API permission or billing is not enabled."
        elif code == 429: hint = "Rate limit exceeded. Wait before retrying."
        return jsonify({
            "error": "Google Weather API returned an error.",
            "http_status": code,
            "google_error": err_body,
            "hint": hint
        }), 502

    # Build clean response (key is never echoed back)
    current = cond_resp.json()
    forecast_days = []
    if fc_resp.status_code == 200:
        fc_data = fc_resp.json()
        forecast_days = fc_data.get("forecastDays", [])

    return jsonify({
        "source": "Google Maps Platform Weather API",
        "location": {"lat": lat, "lon": lon},
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "current": current,
        "forecast_days": forecast_days,
    }), 200


# ---------------------------------------------------------------------------
# POST /api/iot/ingest  — authenticated device data ingestion
# ---------------------------------------------------------------------------
@app.route("/api/iot/ingest", methods=["POST"])
def iot_ingest():
    """
    Authenticated endpoint for ESP32 / IoT devices to push soil readings.

    Expected JSON payload:
    {
      "device_id": "esp32-zone-a",
      "ph": 6.4,
      "moisture": 58.2,
      "temperature": 29.1,
      "nitrogen": 45,       (optional)
      "phosphorus": 32,     (optional)
      "potassium": 54,      (optional)
      "location": "Zone A" (optional)
    }

    Authentication: Bearer token in Authorization header
      Authorization: Bearer <DEVICE_TOKEN>
    """
    # --- Authentication ---
    auth_header = request.headers.get("Authorization", "")
    if not auth_header.startswith("Bearer "):
        return jsonify({"error": "Authorization header required: 'Bearer <token>'"}), 401
    token = auth_header[7:].strip()
    if token != DEVICE_TOKEN:
        return jsonify({"error": "Invalid device token."}), 403

    if not request.is_json:
        return jsonify({"error": "Content-Type must be application/json"}), 415
    data = request.get_json(silent=True)
    if not data:
        return jsonify({"error": "Empty or invalid JSON body."}), 400

    # --- Device ID ---
    device_id = str(data.get("device_id", "unknown"))[:60].strip() or "unknown"

    # --- Rate limiting ---
    if not _iot_rate_ok(device_id):
        return jsonify({"error": "Rate limit exceeded.", "limit": f"{MAX_IOT_RPM} requests/minute/device"}), 429

    # --- Soil validation (reuse existing function) ---
    errs = validate_soil_payload(data)
    if errs:
        return jsonify({"error": "Validation failed.", "details": errs}), 422

    loc  = str(data.get("location", device_id))[:120].strip() or device_id
    m_val = float(data.get("moisture", data.get("soil_moisture")))
    p_val = float(data["ph"]) if data.get("ph") is not None else 6.5
    t_val = float(data["temperature"]) if data.get("temperature") is not None else 25.0
    n    = float(data["nitrogen"])   if data.get("nitrogen")   is not None else None
    p    = float(data["phosphorus"]) if data.get("phosphorus") is not None else None
    k    = float(data["potassium"])  if data.get("potassium")  is not None else None
    ts   = datetime.now(timezone.utc).isoformat()

    db  = get_db()
    cur = db.execute(
        "INSERT INTO soil_readings (timestamp, location, ph, moisture, temperature, nitrogen, phosphorus, potassium, notes, source) VALUES (?,?,?,?,?,?,?,?,?,?)",
        (ts, loc,
         round(p_val, 3), round(m_val, 3), round(t_val, 3),
         round(n, 3) if n is not None else None,
         round(p, 3) if p is not None else None,
         round(k, 3) if k is not None else None,
         str(data.get("notes", ""))[:500].strip() or None,
         "iot")
    )
    db.commit()

    # Centralized alert evaluation and database logging
    alert_res = None
    try:
        alert_res = evaluate_soil_metrics(
            {
                "moisture": m_val,
                "ph": p_val,
                "temperature": t_val,
                "nitrogen": n,
                "phosphorus": p,
                "potassium": k,
                "source": f"esp32_{device_id}"
            },
            crop_name=str(data.get("crop", "Rice (Aman)")),
            db=db,
            save_to_db=True,
            generate_ai=True
        )
    except Exception as ex:
        print(f"[IoT Ingest] Alert evaluation error: {ex}")

    # Real-time sync with Live telemetry engine for instant UI response
    try:
        from live_routes import _engine
        if _engine is not None:
            _engine.ingest_packet({"moisture": m_val, "ph": p_val, "temp": t_val}, mode="wifi")
    except Exception as ex:
        print(f"[IoT Ingest] LiveEngine packet sync error: {ex}")
    return jsonify({
        "message": "IoT reading ingested successfully.",
        "id": cur.lastrowid,
        "device_id": device_id,
        "timestamp": ts,
        "source": "iot",
        "alerts": alert_res.get("alerts", []) if alert_res else []
    }), 201


# ---------------------------------------------------------------------------
# Centralized Alerts System API Endpoints (soil_data.db & Gemini AI)
# ---------------------------------------------------------------------------

@app.route("/api/alerts", methods=["GET"])
def get_alerts():
    """Returns active (non-dismissed and non-resolved) alerts from soil_data.db."""
    db = get_db()
    init_alerts_table(db)
    include_all = request.args.get("all", "0") == "1"
    if include_all:
        rows = db.execute("SELECT * FROM alerts ORDER BY id DESC LIMIT 100").fetchall()
    else:
        rows = db.execute(
            "SELECT * FROM alerts WHERE is_dismissed = 0 AND is_resolved = 0 ORDER BY id DESC LIMIT 50"
        ).fetchall()
    return jsonify({"alerts": [dict(r) for r in rows], "count": len(rows)}), 200


@app.route("/api/alerts/evaluate", methods=["POST"])
def evaluate_alerts_endpoint():
    """
    Centralized endpoint for evaluating sensor metrics against thresholds:
      - Critical: Moisture < 30%
      - Warning:  Moisture > 70% OR pH < 5.5 OR pH > 8.0
      - Info:     Nitrogen < 250 OR Phosphorus < 20 OR Potassium < 150
    """
    if not request.is_json:
        return jsonify({"error": "Content-Type must be application/json"}), 415
    data = request.get_json(silent=True) or {}
    db = get_db()
    crop = str(data.get("crop", "Rice (Aman)")).strip()
    lang = str(data.get("lang", "en")).strip().lower()
    res = evaluate_soil_metrics(
        data,
        crop_name=crop,
        db=db,
        save_to_db=True,
        generate_ai=True,
        lang=lang
    )
    return jsonify(res), 200


@app.route("/api/alerts/<int:id>/dismiss", methods=["POST"])
def dismiss_alert(id: int):
    """Marks a specific alert as dismissed in soil_data.db."""
    db = get_db()
    init_alerts_table(db)
    db.execute("UPDATE alerts SET is_dismissed = 1 WHERE id = ?", (id,))
    db.commit()
    return jsonify({"ok": True, "message": f"Alert #{id} dismissed."}), 200


@app.route("/api/alerts/clear", methods=["POST"])
def clear_alerts():
    """Dismisses all active alerts in soil_data.db."""
    db = get_db()
    init_alerts_table(db)
    db.execute("UPDATE alerts SET is_dismissed = 1 WHERE is_dismissed = 0")
    db.commit()
    return jsonify({"ok": True, "message": "All alerts dismissed."}), 200


@app.route("/api/alert/advice", methods=["POST"])
def alert_advice():
    """
    Generates a 1-sentence actionable advice using Google Gemini API
    for any evaluated soil metric (Moisture, pH, N, P, K).
    """
    if not request.is_json:
        return jsonify({"error": "Content-Type must be application/json"}), 415
    data = request.get_json(silent=True) or {}

    metric = str(data.get("metric", "moisture")).strip().lower()
    value = data.get("value")
    level = str(data.get("level", "critical")).strip().lower()
    crop = str(data.get("crop", "Rice (Aman)")).strip()
    lang = str(data.get("lang", "en")).strip().lower()

    if value is None:
        return jsonify({"error": "Missing 'value' parameter."}), 400

    try:
        val_float = round(float(value), 1)
    except (ValueError, TypeError):
        return jsonify({"error": "'value' must be a number."}), 400

    from services.alerts_engine import generate_gemini_advice
    advice_text = generate_gemini_advice(metric, val_float, level, crop, lang)

    return jsonify({
        "ok": True,
        "advice": advice_text,
        "crop": crop,
        "metric": metric,
        "value": val_float
    }), 200


# ---------------------------------------------------------------------------
# GET /api/fertilizer-advice  — preliminary rule-based fertilizer guidance
# ---------------------------------------------------------------------------
@app.route("/api/fertilizer-advice", methods=["GET"])
def fertilizer_advice():
    """
    Returns preliminary fertilizer guidance based on N, P, K values.
    DISCLAIMER: These are general guidance ranges only.
    Accurate dosing requires a certified soil test and agronomist consultation.

    Query params: nitrogen, phosphorus, potassium (all optional; values in mg/kg)
    """
    def _get_float(key, default=None):
        v = request.args.get(key)
        if v is None: return default
        try: return float(v)
        except ValueError: return default

    n = _get_float("nitrogen")
    p = _get_float("phosphorus")
    k = _get_float("potassium")

    advice = []
    warnings = []

    # Nitrogen guidance (optimal: 50-80 mg/kg for most cereals)
    if n is not None:
        if n < 25:
            advice.append({"nutrient": "Nitrogen (N)", "status": "Critically Low",
                "general_guidance": "Consider urea (46-0-0) or ammonium sulphate application. Consult local agronomist for dosing specific to your crop and area.",
                "note": "Do NOT apply without a certified soil test and crop-specific guidance."})
        elif n < 50:
            advice.append({"nutrient": "Nitrogen (N)", "status": "Deficient",
                "general_guidance": "Mild nitrogen supplementation may be beneficial. Consider a split application approach.",
                "note": "Confirm with a certified soil test before application."})
        elif n <= 80:
            advice.append({"nutrient": "Nitrogen (N)", "status": "Optimal", "general_guidance": "No immediate action required. Maintain current soil management.", "note": ""})
        else:
            advice.append({"nutrient": "Nitrogen (N)", "status": "Excess",
                "general_guidance": "High nitrogen may cause leaf burn and water pollution. Avoid additional N fertiliser. Flush soil with irrigation if >150 mg/kg.",
                "note": "Excess nitrogen can leach into groundwater."})
            warnings.append("Nitrogen excess detected: avoid additional N fertiliser.")

    # Phosphorus guidance (optimal: 25-50 mg/kg)
    if p is not None:
        if p < 10:
            advice.append({"nutrient": "Phosphorus (P)", "status": "Critically Low",
                "general_guidance": "Consider single superphosphate (SSP) or di-ammonium phosphate (DAP). Beneficial for root development and flowering.",
                "note": "Dosing must be based on crop type, soil test, and field area. Seek agronomist advice."})
        elif p < 25:
            advice.append({"nutrient": "Phosphorus (P)", "status": "Deficient",
                "general_guidance": "Moderate phosphate supplementation may improve yields. Use at planting for best uptake.",
                "note": "Confirm with a certified soil test."})
        elif p <= 50:
            advice.append({"nutrient": "Phosphorus (P)", "status": "Optimal", "general_guidance": "No immediate action required.", "note": ""})
        else:
            advice.append({"nutrient": "Phosphorus (P)", "status": "High",
                "general_guidance": "Avoid additional phosphate application. High P can lock out zinc and iron.",
                "note": ""})

    # Potassium guidance (optimal: 100-200 mg/kg)
    if k is not None:
        if k < 50:
            advice.append({"nutrient": "Potassium (K)", "status": "Critically Low",
                "general_guidance": "Consider muriate of potash (MOP 0-0-60) or sulphate of potash (SOP). Potassium improves drought resistance.",
                "note": "Application rates depend on crop type and field area. Consult agronomist."})
        elif k < 100:
            advice.append({"nutrient": "Potassium (K)", "status": "Deficient",
                "general_guidance": "Mild K supplementation recommended especially for root crops and fruits.",
                "note": "Confirm with a certified soil test."})
        elif k <= 200:
            advice.append({"nutrient": "Potassium (K)", "status": "Optimal", "general_guidance": "No immediate action required.", "note": ""})
        else:
            advice.append({"nutrient": "Potassium (K)", "status": "High", "general_guidance": "Avoid additional potassium. Very high K can inhibit magnesium uptake.", "note": ""})

    if not advice:
        return jsonify({
            "error": "Provide at least one of: nitrogen, phosphorus, potassium as a query parameter.",
            "example": "/api/fertilizer-advice?nitrogen=40&phosphorus=20&potassium=80"
        }), 400

    return jsonify({
        "disclaimer": (
            "PRELIMINARY GUIDANCE ONLY — NOT A CERTIFIED RECOMMENDATION. "
            "These ranges are derived from general agronomic literature. "
            "Accurate fertiliser dosing requires a certified soil test, knowledge of your "
            "specific crop, field area (hectares), and consultation with a qualified agronomist."
        ),
        "inputs": {"nitrogen_mg_kg": n, "phosphorus_mg_kg": p, "potassium_mg_kg": k},
        "advice": advice,
        "warnings": warnings,
    }), 200


# ---------------------------------------------------------------------------
# GET /api/routes  — list all available endpoints
# ---------------------------------------------------------------------------
@app.route("/api/routes", methods=["GET"])
def list_routes():
    return jsonify({
        "endpoints": [
            {"method": "GET",  "path": "/api/health",              "description": "Backend health check"},
            {"method": "POST", "path": "/api/auth/register",       "description": "Register a new farmer account"},
            {"method": "POST", "path": "/api/auth/login",          "description": "Log in with email/phone & password"},
            {"method": "GET",  "path": "/api/auth/me",             "description": "Get current logged-in farmer profile"},
            {"method": "POST", "path": "/api/auth/logout",         "description": "Log out and invalidate session"},
            {"method": "PUT",  "path": "/api/auth/profile",        "description": "Update logged-in farmer profile"},
            {"method": "POST", "path": "/api/soil-data",           "description": "Submit a soil reading"},
            {"method": "GET",  "path": "/api/soil-data",           "description": "Retrieve soil readings (limit, location query params)"},
            {"method": "GET",  "path": "/api/soil-data/<id>",      "description": "Retrieve a single reading by ID"},
            {"method": "GET",  "path": "/api/weather",             "description": "Current weather + forecast (lat, lon query params). Requires GOOGLE_WEATHER_API_KEY."},
            {"method": "POST", "path": "/api/crop-recommendation", "description": "Rule-based crop recommendations (ph, moisture, temperature required)"},
            {"method": "GET",  "path": "/api/fertilizer-advice",   "description": "Preliminary fertiliser guidance (nitrogen, phosphorus, potassium query params)"},
            {"method": "POST", "path": "/api/iot/ingest",          "description": "Authenticated IoT device data ingestion (Bearer token required)"},
            {"method": "GET",  "path": "/api/weather?city=Dhaka",  "description": "District weather + 24h forecast (no key needed)"},
            {"method": "POST", "path": "/api/live/session/start",  "description": "Start a Live Soil Test session"},
            {"method": "POST", "path": "/api/live/session/stop/<id>", "description": "Stop session, compute balanced values"},
            {"method": "GET",  "path": "/api/live/latest",         "description": "Poll live telemetry packets"},
            {"method": "GET",  "path": "/api/live/sessions",       "description": "Recent test sessions"},
            {"method": "POST", "path": "/api/live/advice",         "description": "Crop / fertiliser / irrigation advisory"},
            {"method": "GET",  "path": "/api/live/session/<id>/csv", "description": "Download session telemetry CSV"},
            {"method": "GET",  "path": "/api/live/session/<id>/report.pdf", "description": "Download session PDF report"},
            {"method": "GET",  "path": "/api/history",             "description": "Chronological soil sensor logs from soil_data.db (search, moisture, ph, sort, format query params)"},
            {"method": "GET",  "path": "/api/history/csv",         "description": "Export chronological soil sensor logs as CSV file"},
            {"method": "GET",  "path": "/api/routes",              "description": "This endpoint — lists all routes"},
        ]
    }), 200


@app.errorhandler(404)
def not_found(e):
    return jsonify({"error": "Endpoint not found.", "hint": "Check /api/routes for available routes."}), 404

@app.errorhandler(405)
def method_not_allowed(e):
    return jsonify({"error": "HTTP method not allowed on this endpoint."}), 405

@app.errorhandler(500)
def internal_error(e):
    return jsonify({"error": "An internal server error occurred. Check server logs."}), 500


# Ensure schema & seed data are initialized under WSGI servers (e.g., Gunicorn)
init_db()

if __name__ == "__main__":
    port = int(os.environ.get("PORT", 5001))
    debug_mode = os.environ.get("FLASK_DEBUG", "0") == "1"
    use_reloader = debug_mode and (os.environ.get("FLASK_USE_RELOADER", "1") == "1")
    print("=" * 60)
    print("  Cropy - IoT Smart Soil Analysis - Backend Running")
    print(f"  URL  : http://127.0.0.1:{port}")
    print(f"  Docs : http://127.0.0.1:{port}/api/health")
    print("=" * 60)
    app.run(debug=debug_mode, use_reloader=use_reloader, host="0.0.0.0", port=port)
