"""
Centralized Agronomic Sensor Alerts Evaluation Engine with Google Gemini AI Advice.

Evaluates real-time and manual soil metrics against agronomic thresholds:
- Critical: Moisture < 30% (Needs immediate irrigation)
- Warning:  Moisture > 70% (Overwatering) OR pH < 5.5 (Acidic) OR pH > 8.0 (Alkaline)
- Info:     Nitrogen < 250 OR Phosphorus < 20 OR Potassium < 150

Integrates with Google Gemini API for 1-sentence actionable advice.
Saves evaluated alerts to SQLite (soil_data.db).
Future-proof for ESP32 Wi-Fi telemetry and manual inputs.
"""

import os
import time
import sqlite3
from datetime import datetime, timezone
from typing import Dict, Any, List, Optional, Tuple

# In-memory advice cache: key -> {"advice": str, "time": float}
_ADVICE_CACHE: Dict[str, Dict[str, Any]] = {}

# ---------------------------------------------------------------------------
# Threshold Definitions
# ---------------------------------------------------------------------------
THRESHOLDS = {
    "moisture": {
        "critical_low": 30.0,
        "warning_high": 70.0,
        "normal_range": (30.0, 70.0),
        "unit": "%",
    },
    "ph": {
        "warning_low": 5.5,
        "warning_high": 8.0,
        "normal_range": (5.5, 8.0),
        "unit": "pH",
    },
    "nitrogen": {
        "info_low": 250.0,
        "normal_min": 250.0,
        "unit": "mg/kg",
    },
    "phosphorus": {
        "info_low": 20.0,
        "normal_min": 20.0,
        "unit": "mg/kg",
    },
    "potassium": {
        "info_low": 150.0,
        "normal_min": 150.0,
        "unit": "mg/kg",
    },
}

# ---------------------------------------------------------------------------
# Database Schema Helper
# ---------------------------------------------------------------------------
def init_alerts_table(db: sqlite3.Connection) -> None:
    """Ensure the alerts table exists in soil_data.db."""
    db.executescript("""
        CREATE TABLE IF NOT EXISTS alerts (
            id            INTEGER PRIMARY KEY AUTOINCREMENT,
            timestamp     TEXT NOT NULL,
            metric        TEXT NOT NULL,
            level         TEXT NOT NULL,
            type          TEXT NOT NULL,
            value         REAL NOT NULL,
            crop          TEXT,
            message_en    TEXT NOT NULL,
            message_bn    TEXT NOT NULL,
            ai_advice     TEXT,
            ai_advice_bn  TEXT,
            source        TEXT DEFAULT 'manual',
            is_dismissed  INTEGER DEFAULT 0,
            is_resolved   INTEGER DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_alerts_metric ON alerts(metric);
        CREATE INDEX IF NOT EXISTS idx_alerts_dismissed ON alerts(is_dismissed);
    """)
    db.commit()


# ---------------------------------------------------------------------------
# Rule-Based Actionable Advice Fallbacks (Instant / Offline)
# ---------------------------------------------------------------------------
def get_rule_based_advice(metric: str, value: float, level: str, crop: str = "Rice (Aman)", lang: str = "en") -> str:
    """Generate instant rule-based fallback advice if Gemini is unavailable."""
    is_bn = (lang == "bn")
    v = round(value, 1)

    if metric == "moisture":
        if level == "critical":
            return f"{crop}-এর জমিতে আর্দ্রতা সংকটজনক ({v}%)। অবিলম্বে ২০-৩০ মিনিট সেচ ব্যবস্থা চালু করুন।" if is_bn \
                else f"Soil moisture is critically low ({v}%) for {crop}. Start irrigation for 20-30 minutes immediately."
        else:
            return f"{crop}-এর জমিতে অতিরিক্ত আর্দ্রতা ({v}%) সনাক্ত হয়েছে। সেচ বন্ধ রাখুন এবং ড্রেনেজ নালা পরিষ্কার করুন।" if is_bn \
                else f"Soil moisture is excessively high ({v}%) for {crop}. Suspend irrigation and clear field drainage channels immediately."

    elif metric == "ph":
        if value < 5.5:
            return f"{crop}-এর জমিতে মাটির অম্লতা বেশি (pH {v})। অম্লতা কমাতে প্রতি শতাংশে ১-১.৫ কেজি ডলোমাইট বা কৃষি চুন প্রয়োগ করুন।" if is_bn \
                else f"Soil is acidic (pH {v}) for {crop}. Apply agricultural limestone at 25 kg/decimal to neutralize acidity."
        else:
            return f"{crop}-এর জমিতে মাটির ক্ষারীয়তা বেশি (pH {v})। ক্ষারত্ব কমাতে জৈব কম্পোস্ট ও জিপসাম সার প্রয়োগ করুন।" if is_bn \
                else f"Soil is alkaline (pH {v}) for {crop}. Apply agricultural gypsum and decomposed organic mulch to lower pH."

    elif metric == "nitrogen":
        return f"{crop}-এর মাটিতে নাইট্রোজেনের ঘাটতি রয়েছে ({v} mg/kg)। ইউরিয়া সার উপরি-প্রয়োগ করুন বা ট্রাইকো-কম্পোস্ট দিন।" if is_bn \
            else f"Nitrogen is deficient ({v} mg/kg) for {crop}. Top-dress with Urea or apply well-rotted farmyard manure."

    elif metric == "phosphorus":
        return f"{crop}-এর মাটিতে ফসফরাসের ঘাটতি রয়েছে ({v} mg/kg)। শিকড় মজবুত করতে টিএসপি (TSP) বা ডিএপি সার প্রয়োগ করুন।" if is_bn \
            else f"Phosphorus is deficient ({v} mg/kg) for {crop}. Apply TSP (Triple Super Phosphate) or bone meal to strengthen root development."

    elif metric == "potassium":
        return f"{crop}-এর মাটিতে পটাশিয়ামের ঘাটতি রয়েছে ({v} mg/kg)। রোগ প্রতিরোধ ও দানার পুষ্টির জন্য এমওপি (MoP) সার প্রয়োগ করুন।" if is_bn \
            else f"Potassium is low ({v} mg/kg) for {crop}. Apply MOP (Muriate of Potash) or clean wood ash to improve crop vigor."

    return f"Monitor soil {metric} ({v}) closely for {crop}." if not is_bn else f"{crop}-এর জন্য মাটির {metric} ({v}) নিবিড়ভাবে পর্যবেক্ষণ করুন।"


# ---------------------------------------------------------------------------
# Dynamic Gemini API Actionable Advice
# ---------------------------------------------------------------------------
def generate_gemini_advice(metric: str, value: float, level: str, crop: str = "Rice (Aman)", lang: str = "en") -> str:
    """
    Calls Gemini API to generate a concise, 1-sentence agronomic advice.
    Uses in-memory caching bucketed to reduce redundant API calls.
    Protected by Gemini Circuit Breaker to prevent server latency/freezes.
    """
    from services.gemini_guard import is_gemini_active, trip_cooldown, run_with_hard_timeout

    val_float = round(float(value), 1)
    bucket = round(val_float / 2.0) * 2.0 if metric != "ph" else round(val_float, 1)
    cache_key = f"{metric}:{bucket}:{level}:{crop}:{lang}"
    now_ts = time.time()

    if cache_key in _ADVICE_CACHE:
        cached = _ADVICE_CACHE[cache_key]
        if now_ts - cached["time"] < 600:  # 10 minute TTL
            return cached["advice"]

    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    fallback = get_rule_based_advice(metric, val_float, level, crop, lang)
    if not api_key or not is_gemini_active():
        return fallback

    # Construct context-rich agronomic prompt
    metric_desc = {
        "moisture": f"soil moisture is {val_float}% ({level} level, <30% is severe drought needing irrigation, >70% is overwatered)",
        "ph": f"soil pH is {val_float} ({level} level, <5.5 is acidic needing lime, >8.0 is alkaline needing gypsum)",
        "nitrogen": f"soil available nitrogen is {val_float} mg/kg (info alert, <250 is deficient needing urea or compost)",
        "phosphorus": f"soil phosphorus is {val_float} mg/kg (info alert, <20 is deficient needing TSP or DAP)",
        "potassium": f"soil potassium is {val_float} mg/kg (info alert, <150 is deficient needing MoP or wood ash)"
    }.get(metric, f"soil {metric} is {val_float} ({level} alert)")

    prompt = (
        f"You are an agronomy AI expert for farming in South Asia. The crop is '{crop}'. "
        f"Current {metric_desc}. "
        f"Generate EXACTLY ONE short, direct, 1-sentence actionable agronomic advice "
        f"{'in Bengali' if lang == 'bn' else 'in English'} telling the farmer what immediate action to take "
        f"(e.g., specific minutes to irrigate, exact fertilizer or lime to apply). "
        f"Keep it strictly under 18 words. Output ONLY the single advice sentence without quotes, preamble, or markdown."
    )

    def _call_gemini_advice():
        from google import genai
        client = genai.Client(api_key=api_key)
        return client.models.generate_content(model="gemini-3.8-flash", contents=prompt)

    try:
        resp = run_with_hard_timeout(_call_gemini_advice, timeout_sec=1.5)
        if resp and resp.text:
            cleaned = resp.text.strip().replace('"', '').replace('**', '').replace('`', '')
            cleaned = " ".join(cleaned.split())
            _ADVICE_CACHE[cache_key] = {"advice": cleaned, "time": now_ts}
            return cleaned
    except Exception as ex:
        print(f"[Gemini Alert Engine Exception] {metric}={value}: {ex}")

    return fallback


# ---------------------------------------------------------------------------
# Centralized Evaluation Function
# ---------------------------------------------------------------------------
def evaluate_soil_metrics(
    data: Dict[str, Any],
    crop_name: str = "Rice (Aman)",
    db: Optional[sqlite3.Connection] = None,
    save_to_db: bool = True,
    generate_ai: bool = True,
    lang: str = "en"
) -> Dict[str, Any]:
    """
    Centralized function to evaluate sensor data (Moisture, pH, N, P, K)
    against the defined thresholds:
      - Critical: Moisture < 30%
      - Warning:  Moisture > 70% OR pH < 5.5 OR pH > 8.0
      - Info:     Nitrogen < 250 OR Phosphorus < 20 OR Potassium < 150

    Returns triggered alerts, resolved metrics, and summary evaluations.
    """
    source = str(data.get("source", "manual")).strip()
    crop = str(data.get("crop", crop_name)).strip() or crop_name
    now_iso = datetime.now(timezone.utc).isoformat()

    # Normalize input metrics
    moisture = data.get("moisture") if data.get("moisture") is not None else data.get("soil_moisture")
    ph = data.get("ph") if data.get("ph") is not None else data.get("soil_ph")
    nitrogen = data.get("nitrogen") if data.get("nitrogen") is not None else data.get("n")
    phosphorus = data.get("phosphorus") if data.get("phosphorus") is not None else data.get("p")
    potassium = data.get("potassium") if data.get("potassium") is not None else data.get("k")

    triggered_alerts: List[Dict[str, Any]] = []
    resolved_metrics: List[str] = []
    evaluations: Dict[str, Any] = {}

    # 1. Moisture Evaluation
    if moisture is not None:
        try:
            m = round(float(moisture), 1)
            evaluations["moisture"] = {"value": m, "unit": "%"}
            if m < 30.0:
                # Critical Alert
                level, alert_type = "critical", "danger"
                msg_en = f"Critical Soil Moisture alert: Levels dropped to {m}% in root zone."
                msg_bn = f"মাটির আর্দ্রতা সংকটজনক: আর্দ্রতা কমে {m}% হয়েছে।"
                if lang == "bn":
                    ai_bn = generate_gemini_advice("moisture", m, level, crop, "bn") if generate_ai else get_rule_based_advice("moisture", m, level, crop, "bn")
                    ai_en = get_rule_based_advice("moisture", m, level, crop, "en")
                else:
                    ai_en = generate_gemini_advice("moisture", m, level, crop, "en") if generate_ai else get_rule_based_advice("moisture", m, level, crop, "en")
                    ai_bn = get_rule_based_advice("moisture", m, level, crop, "bn")
                triggered_alerts.append({
                    "metric": "moisture",
                    "level": level,
                    "type": alert_type,
                    "value": m,
                    "crop": crop,
                    "key": "moisture_alert",
                    "message_en": msg_en,
                    "message_bn": msg_bn,
                    "ai_advice": ai_en,
                    "ai_advice_bn": ai_bn,
                    "source": source,
                    "timestamp": now_iso
                })
                evaluations["moisture"]["status"] = "critical"
            elif m > 70.0:
                # Warning Alert
                level, alert_type = "warning", "warning"
                msg_en = f"High Soil Moisture warning: Moisture levels reached {m}% (saturated)."
                msg_bn = f"উচ্চ মাটির আর্দ্রতা সতর্কতা: আর্দ্রতা বেড়ে {m}% হয়েছে (অতিরিক্ত পানি)।"
                if lang == "bn":
                    ai_bn = generate_gemini_advice("moisture", m, level, crop, "bn") if generate_ai else get_rule_based_advice("moisture", m, level, crop, "bn")
                    ai_en = get_rule_based_advice("moisture", m, level, crop, "en")
                else:
                    ai_en = generate_gemini_advice("moisture", m, level, crop, "en") if generate_ai else get_rule_based_advice("moisture", m, level, crop, "en")
                    ai_bn = get_rule_based_advice("moisture", m, level, crop, "bn")
                triggered_alerts.append({
                    "metric": "moisture",
                    "level": level,
                    "type": alert_type,
                    "value": m,
                    "crop": crop,
                    "key": "moisture_alert",
                    "message_en": msg_en,
                    "message_bn": msg_bn,
                    "ai_advice": ai_en,
                    "ai_advice_bn": ai_bn,
                    "source": source,
                    "timestamp": now_iso
                })
                evaluations["moisture"]["status"] = "warning"
            else:
                # Normal range: 30% - 70%
                resolved_metrics.append("moisture")
                evaluations["moisture"]["status"] = "normal"
        except (ValueError, TypeError):
            pass

    # 2. pH Evaluation
    if ph is not None:
        try:
            p_val = round(float(ph), 2)
            evaluations["ph"] = {"value": p_val, "unit": "pH"}
            if p_val < 5.5:
                # Warning Alert: Acidic
                level, alert_type = "warning", "warning"
                msg_en = f"Soil pH imbalance: High acidity level ({p_val} pH) detected."
                msg_bn = f"মাটির পিএইচ ভারসাম্যহীনতা: উচ্চ অম্লতা ({p_val} পিএইচ) সনাক্ত হয়েছে।"
                if lang == "bn":
                    ai_bn = generate_gemini_advice("ph", p_val, level, crop, "bn") if generate_ai else get_rule_based_advice("ph", p_val, level, crop, "bn")
                    ai_en = get_rule_based_advice("ph", p_val, level, crop, "en")
                else:
                    ai_en = generate_gemini_advice("ph", p_val, level, crop, "en") if generate_ai else get_rule_based_advice("ph", p_val, level, crop, "en")
                    ai_bn = get_rule_based_advice("ph", p_val, level, crop, "bn")
                triggered_alerts.append({
                    "metric": "ph",
                    "level": level,
                    "type": alert_type,
                    "value": p_val,
                    "crop": crop,
                    "key": "ph_imbalance",
                    "message_en": msg_en,
                    "message_bn": msg_bn,
                    "ai_advice": ai_en,
                    "ai_advice_bn": ai_bn,
                    "source": source,
                    "timestamp": now_iso
                })
                evaluations["ph"]["status"] = "warning"
            elif p_val > 8.0:
                # Warning Alert: Alkaline
                level, alert_type = "warning", "warning"
                msg_en = f"Soil pH imbalance: High alkalinity level ({p_val} pH) detected."
                msg_bn = f"মাটির পিএইচ ভারসাম্যহীনতা: উচ্চ ক্ষারত্ব ({p_val} পিএইচ) সনাক্ত হয়েছে।"
                if lang == "bn":
                    ai_bn = generate_gemini_advice("ph", p_val, level, crop, "bn") if generate_ai else get_rule_based_advice("ph", p_val, level, crop, "bn")
                    ai_en = get_rule_based_advice("ph", p_val, level, crop, "en")
                else:
                    ai_en = generate_gemini_advice("ph", p_val, level, crop, "en") if generate_ai else get_rule_based_advice("ph", p_val, level, crop, "en")
                    ai_bn = get_rule_based_advice("ph", p_val, level, crop, "bn")
                triggered_alerts.append({
                    "metric": "ph",
                    "level": level,
                    "type": alert_type,
                    "value": p_val,
                    "crop": crop,
                    "key": "ph_imbalance",
                    "message_en": msg_en,
                    "message_bn": msg_bn,
                    "ai_advice": ai_en,
                    "ai_advice_bn": ai_bn,
                    "source": source,
                    "timestamp": now_iso
                })
                evaluations["ph"]["status"] = "warning"
            else:
                # Normal range: 5.5 - 8.0
                resolved_metrics.append("ph")
                evaluations["ph"]["status"] = "normal"
        except (ValueError, TypeError):
            pass

    # 3. Nitrogen (N) Evaluation
    if nitrogen is not None:
        try:
            n_val = round(float(nitrogen), 1)
            evaluations["nitrogen"] = {"value": n_val, "unit": "mg/kg"}
            if n_val < 250.0:
                # Info Alert: Low Nitrogen
                level, alert_type = "info", "info"
                msg_en = f"Nutrient Alert: Nitrogen (N) is below optimal threshold ({n_val} < 250 mg/kg)."
                msg_bn = f"পুষ্টির সতর্কতা: নাইট্রোজেন (N) স্বাভাবিক মাত্রার চেয়ে কম আছে ({n_val} < ২৫০ mg/kg)।"
                if lang == "bn":
                    ai_bn = generate_gemini_advice("nitrogen", n_val, level, crop, "bn") if generate_ai else get_rule_based_advice("nitrogen", n_val, level, crop, "bn")
                    ai_en = get_rule_based_advice("nitrogen", n_val, level, crop, "en")
                else:
                    ai_en = generate_gemini_advice("nitrogen", n_val, level, crop, "en") if generate_ai else get_rule_based_advice("nitrogen", n_val, level, crop, "en")
                    ai_bn = get_rule_based_advice("nitrogen", n_val, level, crop, "bn")
                triggered_alerts.append({
                    "metric": "nitrogen",
                    "level": level,
                    "type": alert_type,
                    "value": n_val,
                    "crop": crop,
                    "key": "nitrogen_low",
                    "message_en": msg_en,
                    "message_bn": msg_bn,
                    "ai_advice": ai_en,
                    "ai_advice_bn": ai_bn,
                    "source": source,
                    "timestamp": now_iso
                })
                evaluations["nitrogen"]["status"] = "info"
            else:
                resolved_metrics.append("nitrogen")
                evaluations["nitrogen"]["status"] = "normal"
        except (ValueError, TypeError):
            pass

    # 4. Phosphorus (P) Evaluation
    if phosphorus is not None:
        try:
            p_nut = round(float(phosphorus), 1)
            evaluations["phosphorus"] = {"value": p_nut, "unit": "mg/kg"}
            if p_nut < 20.0:
                # Info Alert: Low Phosphorus
                level, alert_type = "info", "info"
                msg_en = f"Nutrient Alert: Phosphorus (P) is below optimal threshold ({p_nut} < 20 mg/kg)."
                msg_bn = f"পুষ্টির সতর্কতা: ফসফরাস (P) স্বাভাবিক মাত্রার চেয়ে কম আছে ({p_nut} < ২০ mg/kg)।"
                if lang == "bn":
                    ai_bn = generate_gemini_advice("phosphorus", p_nut, level, crop, "bn") if generate_ai else get_rule_based_advice("phosphorus", p_nut, level, crop, "bn")
                    ai_en = get_rule_based_advice("phosphorus", p_nut, level, crop, "en")
                else:
                    ai_en = generate_gemini_advice("phosphorus", p_nut, level, crop, "en") if generate_ai else get_rule_based_advice("phosphorus", p_nut, level, crop, "en")
                    ai_bn = get_rule_based_advice("phosphorus", p_nut, level, crop, "bn")
                triggered_alerts.append({
                    "metric": "phosphorus",
                    "level": level,
                    "type": alert_type,
                    "value": p_nut,
                    "crop": crop,
                    "key": "phosphorus_low",
                    "message_en": msg_en,
                    "message_bn": msg_bn,
                    "ai_advice": ai_en,
                    "ai_advice_bn": ai_bn,
                    "source": source,
                    "timestamp": now_iso
                })
                evaluations["phosphorus"]["status"] = "info"
            else:
                resolved_metrics.append("phosphorus")
                evaluations["phosphorus"]["status"] = "normal"
        except (ValueError, TypeError):
            pass

    # 5. Potassium (K) Evaluation
    if potassium is not None:
        try:
            k_val = round(float(potassium), 1)
            evaluations["potassium"] = {"value": k_val, "unit": "mg/kg"}
            if k_val < 150.0:
                # Info Alert: Low Potassium
                level, alert_type = "info", "info"
                msg_en = f"Nutrient Alert: Potassium (K) is below optimal threshold ({k_val} < 150 mg/kg)."
                msg_bn = f"পুষ্টির সতর্কতা: পটাশিয়াম (K) স্বাভাবিক মাত্রার চেয়ে কম আছে ({k_val} < ১৫০ mg/kg)।"
                if lang == "bn":
                    ai_bn = generate_gemini_advice("potassium", k_val, level, crop, "bn") if generate_ai else get_rule_based_advice("potassium", k_val, level, crop, "bn")
                    ai_en = get_rule_based_advice("potassium", k_val, level, crop, "en")
                else:
                    ai_en = generate_gemini_advice("potassium", k_val, level, crop, "en") if generate_ai else get_rule_based_advice("potassium", k_val, level, crop, "en")
                    ai_bn = get_rule_based_advice("potassium", k_val, level, crop, "bn")
                triggered_alerts.append({
                    "metric": "potassium",
                    "level": level,
                    "type": alert_type,
                    "value": k_val,
                    "crop": crop,
                    "key": "potassium_low",
                    "message_en": msg_en,
                    "message_bn": msg_bn,
                    "ai_advice": ai_en,
                    "ai_advice_bn": ai_bn,
                    "source": source,
                    "timestamp": now_iso
                })
                evaluations["potassium"]["status"] = "info"
            else:
                resolved_metrics.append("potassium")
                evaluations["potassium"]["status"] = "normal"
        except (ValueError, TypeError):
            pass

    # -----------------------------------------------------------------------
    # Database Persistence (soil_data.db)
    # -----------------------------------------------------------------------
    if db is not None and save_to_db:
        try:
            init_alerts_table(db)

            # Mark resolved metrics as resolved in DB
            for res_metric in resolved_metrics:
                db.execute(
                    "UPDATE alerts SET is_resolved = 1 WHERE metric = ? AND is_resolved = 0",
                    (res_metric,)
                )

            # Insert or update triggered alerts
            for al in triggered_alerts:
                # Check for existing active non-dismissed alert for this metric
                existing = db.execute(
                    "SELECT id FROM alerts WHERE metric = ? AND is_dismissed = 0 AND is_resolved = 0 ORDER BY id DESC LIMIT 1",
                    (al["metric"],)
                ).fetchone()

                if existing:
                    # Update value and timestamp without duplicating
                    db.execute(
                        """UPDATE alerts SET
                            timestamp = ?, value = ?, level = ?, type = ?,
                            message_en = ?, message_bn = ?, ai_advice = ?, ai_advice_bn = ?, source = ?
                        WHERE id = ?""",
                        (now_iso, al["value"], al["level"], al["type"],
                         al["message_en"], al["message_bn"], al["ai_advice"], al["ai_advice_bn"],
                         al["source"], existing[0])
                    )
                    al["id"] = existing[0]
                else:
                    cur = db.execute(
                        """INSERT INTO alerts
                            (timestamp, metric, level, type, value, crop, message_en, message_bn,
                             ai_advice, ai_advice_bn, source, is_dismissed, is_resolved)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)""",
                        (now_iso, al["metric"], al["level"], al["type"], al["value"], al["crop"],
                         al["message_en"], al["message_bn"], al["ai_advice"], al["ai_advice_bn"], al["source"])
                    )
                    al["id"] = cur.lastrowid
            db.commit()
        except Exception as db_err:
            print(f"[Alerts Engine DB Error]: {db_err}")

    return {
        "status": "success",
        "alerts_count": len(triggered_alerts),
        "alerts": triggered_alerts,
        "resolved_metrics": resolved_metrics,
        "evaluations": evaluations
    }
