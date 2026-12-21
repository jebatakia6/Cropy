"""
District-based weather for the Weather Forecast page (ported from 'jeba').

Data sources, tried in this order (the response says which one was used):
  1. OpenWeatherMap  - only if OPENWEATHER_API_KEY (or WEATHER_API_KEY) is set
  2. Open-Meteo      - free, NO key needed, real forecast data
  3. "estimate"      - rough climate averages for the district, clearly flagged
                       is_estimate=true. Used only if both online sources fail
                       (e.g. no internet). It is NOT a real forecast.

Results are cached in SQLite for 30 minutes per district (estimates are not cached).
"""

import json
import os
import random
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from services.db import connect_db

try:
    import requests as _requests
except ImportError:  # pragma: no cover
    _requests = None

CACHE_TTL_MINUTES = 30
BD_TZ = timezone(timedelta(hours=6))  # Asia/Dhaka, no DST

OWM_CURRENT_URL = "https://api.openweathermap.org/data/2.5/weather"
OWM_FORECAST_URL = "https://api.openweathermap.org/data/2.5/forecast"
OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast"

# name -> (lat, lon)
BD_DISTRICTS: Dict[str, tuple] = {
    "Dhaka": (23.8103, 90.4125),
    "Chittagong": (22.3569, 91.7832),
    "Rajshahi": (24.3745, 88.6042),
    "Khulna": (22.8456, 89.5403),
    "Barishal": (22.7010, 90.3535),
    "Sylhet": (24.8949, 91.8687),
    "Rangpur": (25.7439, 89.2752),
    "Mymensingh": (24.7471, 90.4203),
    "Bogura": (24.8465, 89.3773),
    "Comilla": (23.4607, 91.1809),
    "Jessore": (23.1634, 89.2182),
    "Dinajpur": (25.6217, 88.6354),
}

# rough climate averages, used only for the flagged "estimate" fallback
_BASELINE = {
    "Dhaka": (28.5, 68.0, "Partly Cloudy", 15.0),
    "Rajshahi": (30.0, 58.0, "Clear Sky", 10.0),
    "Rangpur": (26.0, 72.0, "Mild Haze", 12.0),
    "Bogura": (27.5, 65.0, "Scattered Clouds", 15.0),
    "Sylhet": (25.5, 82.0, "Light Rain", 65.0),
    "Chittagong": (29.0, 75.0, "Humid & Breezy", 25.0),
    "Khulna": (29.5, 74.0, "Partly Cloudy", 20.0),
    "Barishal": (28.0, 78.0, "Overcast", 30.0),
    "Mymensingh": (27.0, 70.0, "Partly Cloudy", 18.0),
    "Comilla": (28.0, 69.0, "Scattered Clouds", 15.0),
}

_WMO = {
    0: "Clear Sky", 1: "Mainly Clear", 2: "Partly Cloudy", 3: "Overcast",
    45: "Fog", 48: "Fog", 51: "Light Drizzle", 53: "Drizzle", 55: "Heavy Drizzle",
    56: "Freezing Drizzle", 57: "Freezing Drizzle", 61: "Light Rain", 63: "Rain", 65: "Heavy Rain",
    66: "Freezing Rain", 67: "Freezing Rain", 71: "Light Snow", 73: "Snow", 75: "Heavy Snow",
    77: "Snow Grains", 80: "Light Rain Showers", 81: "Rain Showers", 82: "Heavy Rain Showers",
    85: "Snow Showers", 86: "Snow Showers", 95: "Thunderstorm", 96: "Thunderstorm with Hail",
    99: "Thunderstorm with Hail",
}


class UnknownDistrict(ValueError):
    pass


def normalise_city(city: str) -> str:
    c = (city or "").strip().title()
    if c == "Chattogram":
        c = "Chittagong"
    if c == "Barisal":
        c = "Barishal"
    if c == "Jashore":
        c = "Jessore"
    if c == "Cumilla":
        c = "Comilla"
    if c == "Bagura":
        c = "Bogura"
    if c not in BD_DISTRICTS:
        raise UnknownDistrict(c)
    return c


def _owm_key() -> str:
    key = (os.environ.get("OPENWEATHER_API_KEY") or os.environ.get("WEATHER_API_KEY") or "").strip()
    return "" if key in ("", "your_openweathermap_api_key_here") else key


# ---------------------------------------------------------------- fetchers --

def _fetch_open_meteo(city: str) -> Dict[str, Any]:
    lat, lon = BD_DISTRICTS[city]
    params = {
        "latitude": lat,
        "longitude": lon,
        "current": "temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m",
        "hourly": "temperature_2m,relative_humidity_2m,precipitation_probability,weather_code",
        "forecast_days": 3,
        "timezone": "Asia/Dhaka",
        "wind_speed_unit": "kmh",
    }
    r = _requests.get(OPEN_METEO_URL, params=params, timeout=10)
    r.raise_for_status()
    d = r.json()

    cur = d["current"]
    hourly = d["hourly"]
    times: List[str] = hourly["time"]  # "2026-11-02T14:00" local Dhaka time

    now_local = datetime.now(BD_TZ).replace(tzinfo=None)
    start = 0
    for i, t in enumerate(times):
        if datetime.fromisoformat(t) > now_local:
            start = i
            break

    forecast = []
    for step in range(8):                      # 8 x 3-hour slots = next 24 h
        i = start + 2 + step * 3               # first slot ~3 h ahead
        if i >= len(times):
            break
        pop = hourly["precipitation_probability"][i]
        forecast.append({
            "datetime": times[i].replace("T", " "),
            "temperature": round(float(hourly["temperature_2m"][i]), 1),
            "condition": _WMO.get(int(hourly["weather_code"][i]), "Partly Cloudy"),
            "humidity": round(float(hourly["relative_humidity_2m"][i]), 1),
            "rainfall_probability": round(float(pop if pop is not None else 0), 1),
        })

    pops = [f["rainfall_probability"] for f in forecast]
    return {
        "temperature": round(float(cur["temperature_2m"]), 1),
        "humidity": round(float(cur["relative_humidity_2m"]), 1),
        "rainfall_probability": round(max(pops), 1) if pops else 0.0,
        "condition": _WMO.get(int(cur["weather_code"]), "Partly Cloudy"),
        "wind_speed_kmh": round(float(cur.get("wind_speed_10m", 0)), 1),
        "forecast": forecast,
        "source": "open-meteo",
        "source_label": "Open-Meteo (live forecast, no key)",
    }


def _fetch_owm(city: str, api_key: str) -> Dict[str, Any]:
    headers = {"User-Agent": "SmartSoilBD/1.0"}
    q = {"q": f"{city},BD", "units": "metric", "appid": api_key}
    cur = _requests.get(OWM_CURRENT_URL, params=q, headers=headers, timeout=10)
    cur.raise_for_status()
    fc = _requests.get(OWM_FORECAST_URL, params=q, headers=headers, timeout=10)
    fc.raise_for_status()
    c, f = cur.json(), fc.json()

    forecast, pops = [], []
    for item in f.get("list", [])[:8]:
        pop = round(float(item.get("pop", 0.0)) * 100.0, 1)
        pops.append(pop)
        utc = datetime.strptime(item["dt_txt"], "%Y-%m-%d %H:%M:%S")
        local = utc + timedelta(hours=6)     # OWM dt_txt is UTC -> Dhaka time
        forecast.append({
            "datetime": local.strftime("%Y-%m-%d %H:%M"),
            "temperature": round(float(item["main"]["temp"]), 1),
            "condition": item["weather"][0]["main"] if item.get("weather") else "Clear",
            "humidity": round(float(item["main"]["humidity"]), 1),
            "rainfall_probability": pop,
        })

    wind_ms = float(c.get("wind", {}).get("speed", 0))
    return {
        "temperature": round(float(c["main"]["temp"]), 1),
        "humidity": round(float(c["main"]["humidity"]), 1),
        "rainfall_probability": round(max(pops), 1) if pops else 0.0,
        "condition": c["weather"][0]["main"] if c.get("weather") else "Clear",
        "wind_speed_kmh": round(wind_ms * 3.6, 1),
        "forecast": forecast,
        "source": "openweathermap",
        "source_label": "OpenWeatherMap (live forecast)",
    }


def _estimate(city: str) -> Dict[str, Any]:
    temp0, hum0, cond0, rain0 = _BASELINE.get(city, (28.0, 68.0, "Partly Cloudy", 20.0))
    # same numbers for the same district within a 30-min window (so the page, advisory and PDF agree)
    rnd = random.Random(f"{city}-{int(time.time() // (CACHE_TTL_MINUTES * 60))}")
    temp = round(temp0 + rnd.uniform(-1.5, 1.5), 1)
    hum = round(max(30.0, min(98.0, hum0 + rnd.uniform(-4, 4))), 1)
    rain = round(max(0.0, min(100.0, rain0 + rnd.uniform(-5, 5))), 1)
    now = datetime.now(BD_TZ)
    forecast = []
    for i in range(1, 9):
        r = round(max(0.0, min(100.0, rain + rnd.uniform(-10, 10))), 1)
        forecast.append({
            "datetime": (now + timedelta(hours=i * 3)).strftime("%Y-%m-%d %H:%M"),
            "temperature": round(temp + rnd.uniform(-3, 2), 1),
            "condition": "Light Rain" if r > 40 else "Partly Cloudy",
            "humidity": round(max(35.0, min(95.0, hum + rnd.uniform(-6, 6))), 1),
            "rainfall_probability": r,
        })
    return {
        "temperature": temp, "humidity": hum, "rainfall_probability": rain,
        "condition": cond0, "wind_speed_kmh": None, "forecast": forecast,
        "source": "estimate",
        "source_label": "ESTIMATE from climate averages - NOT a real forecast (no weather service reachable)",
    }


# ------------------------------------------------------------------ cache --

def _cache_get(db_path: str, city: str) -> Optional[Dict[str, Any]]:
    con = connect_db(db_path)
    try:
        row = con.execute("SELECT payload, updated_at FROM weather_cache WHERE city = ?", (city.lower(),)).fetchone()
    finally:
        con.close()
    if not row:
        return None
    updated = datetime.fromisoformat(row[1])
    if datetime.now(timezone.utc) - updated >= timedelta(minutes=CACHE_TTL_MINUTES):
        return None
    data = json.loads(row[0])
    data["updated_at"] = row[1]
    return data


def _cache_put(db_path: str, city: str, data: Dict[str, Any], updated_iso: str) -> None:
    con = connect_db(db_path)
    try:
        con.execute(
            "INSERT INTO weather_cache (city, payload, updated_at) VALUES (?,?,?) "
            "ON CONFLICT(city) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at",
            (city.lower(), json.dumps(data), updated_iso),
        )
        con.commit()
    finally:
        con.close()


def init_weather_tables(db_path: str) -> None:
    con = connect_db(db_path)
    try:
        con.execute(
            "CREATE TABLE IF NOT EXISTS weather_cache ("
            " city TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at TEXT NOT NULL)"
        )
        con.commit()
    finally:
        con.close()


# ----------------------------------------------------------------- public --

def get_city_weather(db_path: str, city: str = "Dhaka", force: bool = False) -> Dict[str, Any]:
    """Return weather for a Bangladesh district. Raises UnknownDistrict for names not in BD_DISTRICTS."""
    name = normalise_city(city or "Dhaka")

    if not force:
        hit = _cache_get(db_path, name)
        if hit:
            hit["cached"] = True
            return hit

    data: Optional[Dict[str, Any]] = None
    errors: List[str] = []

    if _requests is None:
        errors.append("Python 'requests' is not installed")
    else:
        key = _owm_key()
        if key:
            try:
                data = _fetch_owm(name, key)
            except Exception as e:
                errors.append(f"OpenWeatherMap failed: {type(e).__name__}")
        if data is None:
            try:
                data = _fetch_open_meteo(name)
            except Exception as e:
                errors.append(f"Open-Meteo failed: {type(e).__name__}")

    now_iso = datetime.now(timezone.utc).isoformat()
    if data is None:
        data = _estimate(name)
        data["errors"] = errors
        data.update({"city": name, "cached": False, "is_estimate": True, "updated_at": now_iso})
        return data

    data.update({"city": name, "cached": False, "is_estimate": False})
    _cache_put(db_path, name, data, now_iso)
    data["updated_at"] = now_iso
    return data
