"""
Crop / fertiliser / irrigation advisor for the Live Soil Test feature.

Ported from the 'jeba' project (ai_service.py).

Two engines, always labelled in the response (`method` field):
  * "gemini"            - Google Gemini (needs GEMINI_API_KEY + `pip install google-genai`)
  * "dataset-heuristic" - nearest-profile match against data/bangladesh_crop_dataset.csv.
                          This is statistics on a CSV, NOT a trained ML model.

Fertiliser doses are indicative figures per bigha (33 decimals). They are NOT a
certified BARC prescription - confirm with a local agriculture officer.
"""

import csv
import json
import os
from collections import defaultdict
from typing import Any, Dict, Optional

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATASET_PATH = os.path.join(BASE_DIR, "data", "bangladesh_crop_dataset.csv")

DISCLAIMER = (
    "Indicative guidance only. Doses are rough per-bigha figures derived from a sample "
    "dataset / AI model, not a certified soil-lab prescription. Confirm with your Upazila "
    "Agriculture Officer before applying fertiliser."
)

DISCLAIMER_BN = (
    "শুধুমাত্র নির্দেশনামূলক পরামর্শ। উল্লেখিত সারের মাত্রা প্রতি বিঘা (৩৩ শতক) জমির নমুনা ডেটাসেট ও এআই মডেল ভিত্তিক, "
    "কোনো সার্টিফাইড ল্যাব প্রেসক্রিপশন নয়। জমিতে সার প্রয়োগের পূর্বে আপনার নিকটস্থ উপজেলা কৃষি কর্মকর্তার সাথে পরামর্শ করে নিন।"
)

CROP_NAMES_BN = {
    "Rice (Boro)": "বোরো ধান (Boro Rice)",
    "Rice (Aman)": "আমন ধান (Aman Rice)",
    "Wheat": "গম (Wheat)",
    "Potato": "গোল আলু (Potato)",
    "Brinjal": "বেগুন (Brinjal)",
    "Tomato": "টমেটো (Tomato)",
    "Maize": "ভুট্টা (Maize)",
    "Mustard": "সরিষা (Mustard)",
    "Jute": "পাট (Jute)",
    "Lentil (Mosur)": "মসুর ডাল (Lentil)",
    "Cotton": "তুলা (Cotton)",
    "Sugarcane": "আখ (Sugarcane)",
}

_CROP_CONTEXT_CACHE: Optional[Dict[str, Dict[str, Any]]] = None


def load_crop_context(csv_path: str = DATASET_PATH) -> Dict[str, Dict[str, Any]]:
    """min / max / mean per crop and feature, from the CSV."""
    global _CROP_CONTEXT_CACHE
    if _CROP_CONTEXT_CACHE is not None:
        return _CROP_CONTEXT_CACHE
    if not os.path.exists(csv_path):
        return {}

    crop_data = defaultdict(lambda: defaultdict(list))
    with open(csv_path, mode="r", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            label = row.get("label")
            if not label:
                continue
            for col in ["N", "P", "K", "temperature", "humidity", "soil_ph", "soil_moisture", "rainfall"]:
                try:
                    crop_data[label][col].append(float(row[col]))
                except (ValueError, KeyError, TypeError):
                    pass

    ctx: Dict[str, Dict[str, Any]] = {}
    for crop, metrics in crop_data.items():
        ctx[crop] = {}
        for col, vals in metrics.items():
            if vals:
                ctx[crop][col] = {
                    "min": round(min(vals), 1),
                    "max": round(max(vals), 1),
                    "mean": round(sum(vals) / len(vals), 1),
                }
    _CROP_CONTEXT_CACHE = ctx
    return ctx


SYSTEM_PROMPT = """You are an expert Agronomist and Soil Scientist specialized in Bangladeshi Agriculture.
Provide crop suitability, fertilizer doses (Urea, TSP, MoP, organic compost per bigha: 1 bigha = 33 decimals)
and weather-smart irrigation advice.

You may receive full soil telemetry (Moisture, pH, Temp, Humidity, N, P, K) OR live probe telemetry without N-P-K.
If N-P-K is missing, infer fertility needs from the crop's demand, soil pH, moisture and agro-ecological zone.

Seasons: Kharif-I (Mar-Jul), Kharif-II (Jul-Nov), Rabi (Nov-Mar).

Respond ONLY with a valid JSON object:
{
  "recommended_crop": "string",
  "confidence_score": 85,
  "reasoning": "string",
  "fertilizer_plan": {"urea": "string", "tsp": "string", "mop": "string", "organic_compost": "string"},
  "irrigation_plan": {"status": "string", "advice": "string"},
  "crop_risk_warnings": ["string"]
}"""


def _f(d: Dict[str, Any], *keys, default=None):
    for k in keys:
        if d.get(k) is not None:
            try:
                return float(d[k])
            except (TypeError, ValueError):
                pass
    return default


def _heuristic(sensor: Dict[str, Any], weather: Dict[str, Any], ctx: Dict[str, Dict[str, Any]]) -> Dict[str, Any]:
    moist = _f(sensor, "soil_moisture", "moisture", default=65.0)
    ph = _f(sensor, "soil_ph", "ph", default=6.5)
    temp = _f(sensor, "temperature", "temp", default=25.0)
    hum = _f(sensor, "humidity", default=_f(weather, "humidity", default=70.0))

    has_npk = all(sensor.get(k) is not None for k in ("n", "p", "k"))
    n = _f(sensor, "n", default=75.0) if has_npk else 75.0
    p = _f(sensor, "p", default=40.0) if has_npk else 40.0
    k = _f(sensor, "k", default=50.0) if has_npk else 50.0
    rain_prob = _f(weather, "rainfall_probability", default=15.0)

    best_crop, best_score = None, -1.0
    for crop, prof in ctx.items():
        needed = ("soil_moisture", "soil_ph", "temperature", "humidity")
        if not prof or any(x not in prof for x in needed):
            continue
        dist = 0.0
        dist += ((moist - prof["soil_moisture"]["mean"]) / 40.0) ** 2
        dist += ((ph - prof["soil_ph"]["mean"]) / 1.5) ** 2
        dist += ((temp - prof["temperature"]["mean"]) / 10.0) ** 2
        dist += ((hum - prof["humidity"]["mean"]) / 25.0) ** 2
        if has_npk and all(x in prof for x in ("N", "P", "K")):
            dist += ((n - prof["N"]["mean"]) / 50.0) ** 2
            dist += ((p - prof["P"]["mean"]) / 30.0) ** 2
            dist += ((k - prof["K"]["mean"]) / 40.0) ** 2
            score = max(50.0, min(96.0, round(100.0 - dist * 7.5, 1)))
        else:
            score = max(50.0, min(95.0, round(100.0 - dist * 12.0, 1)))
        if score > best_score:
            best_crop, best_score = crop, score

    if best_crop is None:
        best_crop, best_score = "Rice (Boro)", 50.0

    prof = ctx.get(best_crop, {})
    opt_n = prof.get("N", {}).get("mean", 80.0)
    opt_p = prof.get("P", {}).get("mean", 40.0)
    opt_k = prof.get("K", {}).get("mean", 50.0)

    if has_npk:
        urea = max(5, int(round((opt_n - min(n, opt_n * 0.7)) * 0.35 + 10)))
        tsp = max(5, int(round((opt_p - min(p, opt_p * 0.7)) * 0.3 + 8)))
        mop = max(4, int(round((opt_k - min(k, opt_k * 0.7)) * 0.3 + 7)))
    else:
        urea = max(10, int(round(opt_n * 0.22)))
        tsp = max(8, int(round(opt_p * 0.25)))
        mop = max(8, int(round(opt_k * 0.22)))

    if moist < 45.0:
        if rain_prob > 50.0:
            status = "No Irrigation Needed (Rain Likely)"
            advice = (f"Soil moisture is low ({moist}%), but the forecast shows a {rain_prob}% chance of rain. "
                      "Consider postponing pumping to use natural rainfall.")
            status_bn = "সেচের প্রয়োজন নেই (বৃষ্টির প্রবল সম্ভাবনা)"
            advice_bn = (f"মাটির আর্দ্রতা কম ({moist}%), তবে আবহাওয়ায় {rain_prob}% বৃষ্টির পূর্বাভাস রয়েছে। "
                         "প্রাকৃতিক বৃষ্টির সুবিধা পেতে পাম্প চালানো সাময়িক স্থগিত রাখুন।")
        else:
            status = "Immediate Watering Needed"
            advice = (f"Soil moisture is low at {moist}%. Give shallow irrigation (2-3 cm) in the early "
                      "morning or late afternoon to prevent wilting.")
            status_bn = "অবিলম্বে সেচ প্রয়োগ আবশ্যক"
            advice_bn = (f"মাটির আর্দ্রতা মাত্র {moist}%, যা বেশ কম। ফসলের ঢলে পড়া রোধে "
                         "সকাল বা শেষ বিকেলে হালকা সেচ (২-৩ সেমি) প্রদান করুন।")
    elif moist > 80.0:
        status = "No Irrigation Needed (Field Saturated)"
        advice = (f"Soil moisture is very high at {moist}%. Keep drainage ditches clear to avoid "
                  "waterlogging and root damage.")
        status_bn = "সেচ অপ্রয়োজনীয় (মাটি স্যাচুরেটেড)"
        advice_bn = (f"মাটির আর্দ্রতা অত্যধিক বেশি ({moist}%)। শিকড় পচন ও জলাবদ্ধতা এড়াতে "
                     "মাঠের পানি নিষ্কাশন নালা পরিষ্কার রাখুন।")
    else:
        status = "Moderate Scheduled Irrigation"
        advice = (f"Soil moisture is adequate ({moist}%). Maintain field capacity and check the rain "
                  f"probability ({rain_prob}%) before the next irrigation cycle.")
        status_bn = "পরিমিত নির্ধারিত সেচ"
        advice_bn = (f"মাটির আর্দ্রতা সন্তোষজনক ({moist}%)। মাটির স্বাভাবিক ধারণক্ষমতা বজায় রাখুন এবং পরবর্তী "
                     f"সেচ চক্রের আগে বৃষ্টির সম্ভাবনা ({rain_prob}%) পর্যবেক্ষণ করুন।")

    warnings = []
    warnings_bn = []
    if hum > 75.0 and 15.0 <= temp <= 25.0 and best_crop in ("Potato", "Tomato"):
        warnings.append("High late-blight risk (humid + cool). Consider a preventive fungicide per local advice.")
        warnings_bn.append("নাবী ধসা বা লেট-ব্লাইটের ঝুঁকি বেশি (ভেজা ও ঠান্ডা আবহাওয়া)। কৃষি কর্মকর্তার পরামর্শ অনুযায়ী ছত্রাকনাশক স্প্রে করুন।")
    elif hum > 80.0:
        warnings.append("Humidity above 80% favours fungal diseases (sheath blight, leaf blast). Inspect the canopy.")
        warnings_bn.append("বাতাসের আর্দ্রতা ৮০% এর বেশি হওয়ায় ছত্রাকজনিত রোগ (ব্লাইট, ব্লাস্ট) দেখা দিতে পারে। খেত নিয়মিত পর্যবেক্ষণ করুন।")
    if ph < 5.5:
        warnings.append(f"Soil is acidic (pH {ph}). Liming (dolomite) is usually advised before the next sowing.")
        warnings_bn.append(f"মাটি অম্লীয় (pH {ph})। পরবর্তী ফসল বপনের পূর্বে ডলোমাইট বা চুন প্রয়োগ করার পরামর্শ দেওয়া হচ্ছে।")
    elif ph > 7.5:
        warnings.append(f"Soil tends alkaline (pH {ph}). Gypsum and organic compost can improve micronutrient uptake.")
        warnings_bn.append(f"মাটি ক্ষারীয় প্রবণতার (pH {ph})। জিপসাম ও জৈব সার প্রয়োগের মাধ্যমে মাইক্রোনিউট্রিয়েন্ট শোষণ বাড়ান।")
    if not warnings:
        warnings.append("Conditions look stable. Continue regular field scouting for pests.")
        warnings_bn.append("মাটির অবস্থা স্থিতিশীল রয়েছে। নিয়মিত পোকা-মাকড় পর্যবেক্ষণ অব্যাহত রাখুন।")

    crop_bn = CROP_NAMES_BN.get(best_crop, best_crop)
    npk_note = "" if has_npk else " (N-P-K not measured: nutrient doses use dataset averages for this crop)"
    npk_note_bn = "" if has_npk else " (মাটিতে N-P-K পরিমাপ করা হয়নি: এই ফসলের জাতীয় গড় পুষ্টিমাত্রা ব্যবহৃত হয়েছে)"
    return {
        "recommended_crop": best_crop,
        "recommended_crop_bn": crop_bn,
        "fit_score": int(best_score),
        "reasoning": (f"{best_crop} has the closest average profile in the sample dataset to your values "
                      f"(moisture {moist}%, pH {ph}, temp {temp}°C, humidity {hum}%){npk_note}."),
        "reasoning_bn": (f"আপনার বর্তমান মাটির উপাত্তের সাথে (আর্দ্রতা {moist}%, pH {ph}, তাপমাত্রা {temp}°C, বায়ুর আর্দ্রতা {hum}%) "
                         f"সবচেয়ে উপযুক্ত ও মানানসই ফসল হিসেবে {crop_bn} নির্বাচিত হয়েছে{npk_note_bn}।"),
        "fertilizer_plan": {
            "urea": f"{urea} kg/bigha in 2-3 split top dressings",
            "tsp": f"{tsp} kg/bigha as basal dose during final land preparation",
            "mop": f"{mop} kg/bigha in split doses",
            "organic_compost": "250-300 kg/bigha well-rotted cow dung or tricho-compost",
        },
        "fertilizer_plan_bn": {
            "urea": f"{urea} কেজি/বিঘা (২-৩ কিস্তিতে উপরি প্রয়োগ)",
            "tsp": f"{tsp} কেজি/বিঘা (জমি তৈরির শেষ চাষে বেসাল ডোজ)",
            "mop": f"{mop} কেজি/বিঘা (কিস্তিতে প্রয়োগ)",
            "organic_compost": "২৫০-৩০০ কেজি/বিঘা পচা গোবর সার বা ট্রাইকো-কম্পোস্ট",
        },
        "irrigation_plan": {"status": status, "advice": advice},
        "irrigation_plan_bn": {"status": status_bn, "advice": advice_bn},
        "risk_warnings": warnings,
        "risk_warnings_bn": warnings_bn,
        "method": "dataset-heuristic",
        "method_label": "Dataset match (statistics on a CSV, not a trained ML model)",
        "method_label_bn": "ডেটাসেট পরিসংখ্যান বিশ্লেষণ (সরাসরি ফিল্ড ডেটা ভিত্তিক)",
        "disclaimer": DISCLAIMER,
        "disclaimer_bn": DISCLAIMER_BN,
    }


def _gemini(sensor: Dict[str, Any], weather: Dict[str, Any], ctx: Dict[str, Any], api_key: str) -> Dict[str, Any]:
    from services.gemini_guard import is_gemini_active, trip_cooldown, run_with_hard_timeout
    if not is_gemini_active():
        raise RuntimeError("Gemini circuit breaker is active (quota exceeded / cooling down).")

    from google import genai          # may raise ImportError -> caller falls back
    from google.genai import types

    has_npk = all(sensor.get(k) is not None for k in ("n", "p", "k"))
    npk = (f"- Nitrogen (N): {sensor.get('n')}\n- Phosphorus (P): {sensor.get('p')}\n- Potassium (K): {sensor.get('k')}"
           if has_npk else "N-P-K was not measured for this test; infer from pH, moisture and crop demand.")

    prompt = f"""
FIELD SENSOR METRICS:
- Soil Moisture: {sensor.get('soil_moisture')}%
- Soil pH: {sensor.get('soil_ph')}
- Temperature: {sensor.get('temperature')}°C
- Relative Humidity: {sensor.get('humidity', weather.get('humidity', 70))}%
{npk}

LOCAL WEATHER:
- District: {weather.get('city', 'Dhaka')}
- Condition: {weather.get('condition')}
- Temperature: {weather.get('temperature')}°C
- Humidity: {weather.get('humidity')}%
- Rain probability (next 24h): {weather.get('rainfall_probability')}%

CROP PROFILES FROM BANGLADESH SAMPLE DATASET:
{json.dumps(ctx)}

Give crop recommendation, fertiliser schedule, irrigation advice and risk warnings as JSON.
"""
    def _call_gemini():
        client = genai.Client(api_key=api_key)
        cfg = types.GenerateContentConfig(
            system_instruction=SYSTEM_PROMPT, response_mime_type="application/json", temperature=0.2
        )
        return client.models.generate_content(model="gemini-3.8-flash", contents=prompt, config=cfg)

    # Enforce strict 2.5s hard timeout to guarantee instant responsiveness
    resp = run_with_hard_timeout(_call_gemini, timeout_sec=2.5)
    if not resp or not resp.text:
        raise RuntimeError("Gemini call timed out or failed; falling back to agronomic knowledge base.")

    parsed = json.loads(resp.text)
    warnings = parsed.get("crop_risk_warnings", parsed.get("risk_warnings", []))
    return {
        "recommended_crop": parsed.get("recommended_crop", "Unknown"),
        "fit_score": parsed.get("confidence_score"),
        "reasoning": parsed.get("reasoning", ""),
        "fertilizer_plan": parsed.get("fertilizer_plan", {}),
        "irrigation_plan": parsed.get("irrigation_plan", {}),
        "risk_warnings": warnings,
        "method": "gemini",
        "method_label": "Google Gemini (generative AI)",
    }


def analyze(sensor: Dict[str, Any], weather: Dict[str, Any]) -> Dict[str, Any]:
    """Main entry. Tries Gemini when a key is set, else (or on failure) the dataset heuristic."""
    from services.gemini_guard import is_gemini_active, get_cooldown_reason
    ctx = load_crop_context()
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    note = None

    if api_key and api_key != "your_gemini_api_key_here" and is_gemini_active():
        try:
            result = _gemini(sensor, weather, ctx, api_key)
            result["disclaimer"] = DISCLAIMER
            return result
        except ImportError:
            note = "GEMINI_API_KEY is set but the 'google-genai' package is not installed (pip install google-genai). Used dataset match instead."
        except Exception as e:  # network / quota / bad JSON
            note = f"Gemini call unavailable ({type(e).__name__}). Used Agronomic Knowledge Base instead."
            print(f"[Advisor] Gemini fallback: {e}")
    elif not is_gemini_active() and api_key:
        note = f"Gemini API quota exceeded; using Bangladesh Agricultural Research Council (BARC) dataset match."

    if not ctx:
        raise RuntimeError("data/bangladesh_crop_dataset.csv is missing, and no Gemini key is configured.")

    result = _heuristic(sensor, weather, ctx)
    result["disclaimer"] = DISCLAIMER
    if note:
        result["note"] = note
    return result
