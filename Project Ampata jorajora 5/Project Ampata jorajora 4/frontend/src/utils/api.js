/**
 * api.js — Backend API Client
 * ============================
 * Connects the frontend SPA to the Flask backend via fetch().
 * This file does NOT modify any existing frontend code.
 *
 * Usage (after backend is running on http://127.0.0.1:5000):
 *   window.soilApi.checkHealth()
 *   window.soilApi.submitReading({ph, moisture, temperature, ...})
 *   window.soilApi.getReadings({limit, location})
 *   window.soilApi.getReadingById(id)
 *   window.soilApi.getCropRecommendation({ph, moisture, temperature, ...})
 *   window.soilApi.getWeather({lat, lon})
 *   window.soilApi.getFertilizerAdvice({nitrogen, phosphorus, potassium})
 */

(function () {
  "use strict";

  // ---------------------------------------------------------------------------
  // Configuration
  // Dynamic API Base resolution:
  // - If window.CROP_API_BASE is set (e.g., via config.js in production), use it.
  // - If accessed on localhost / 127.0.0.1 / private LAN IP, use host:5001.
  // - Otherwise fallback to same-origin (window.location.origin).
  // ---------------------------------------------------------------------------
  const API_BASE = (() => {
    if (typeof window !== 'undefined' && window.CROP_API_BASE) {
      return String(window.CROP_API_BASE).replace(/\/+$/, "");
    }
    if (typeof window !== 'undefined' && window.location) {
      const hostname = window.location.hostname;
      const protocol = window.location.protocol;
      const isPrivateLan = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(hostname);
      if (hostname === 'localhost' || hostname === '127.0.0.1' || isPrivateLan) {
        return `${protocol}//${hostname}:5001`;
      }
      if (window.location.origin && window.location.origin !== 'null') {
        return window.location.origin;
      }
    }
    return "http://127.0.0.1:5001";
  })();

  // ---------------------------------------------------------------------------
  // Internal helper: perform a fetch and return a normalised result object.
  // Always resolves (never throws) so callers get a consistent shape.
  // ---------------------------------------------------------------------------
  async function _request(method, path, body, timeoutMs = 35000) {
    const url = API_BASE + path;
    const controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

    const opts = {
      method,
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      signal: controller ? controller.signal : undefined
    };
    if (body !== undefined) {
      opts.body = JSON.stringify(body);
    }

    try {
      const response = await fetch(url, opts);
      if (timeoutId) clearTimeout(timeoutId);
      let json;
      try {
        json = await response.json();
      } catch (_) {
        json = { error: "Server returned a non-JSON response." };
      }

      if (!response.ok) {
        return {
          ok: false,
          status: response.status,
          error: json.error || "Unknown API error.",
          details: json.details || [],
          raw: json,
        };
      }

      return { ok: true, status: response.status, data: json };

    } catch (networkErr) {
      if (timeoutId) clearTimeout(timeoutId);
      const isTimeout = networkErr.name === 'AbortError';
      return {
        ok: false,
        status: 0,
        error: isTimeout ? "Request timed out. Please try again." : "Cannot connect to backend API server.",
        details: [networkErr.message],
        raw: null,
      };
    }
  }

  // ---------------------------------------------------------------------------
  // Public API surface — attached to window.soilApi
  // ---------------------------------------------------------------------------
  const soilApi = {

    /**
     * Auth API Methods
     */
    async register(userData) {
      return _request("POST", "/api/auth/register", userData);
    },

    async login(credentials) {
      return _request("POST", "/api/auth/login", credentials);
    },

    async getCurrentUser(token) {
      const url = API_BASE + "/api/auth/me";
      const opts = {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
          "Authorization": token ? `Bearer ${token}` : ""
        }
      };
      try {
        const resp = await fetch(url, opts);
        const json = await resp.json();
        return { ok: resp.ok, status: resp.status, data: json, error: json.error };
      } catch (err) {
        return { ok: false, status: 0, error: err.message };
      }
    },

    async logout(token) {
      const url = API_BASE + "/api/auth/logout";
      const opts = {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
          "Authorization": token ? `Bearer ${token}` : ""
        },
        body: JSON.stringify({ token })
      };
      try {
        const resp = await fetch(url, opts);
        const json = await resp.json();
        return { ok: resp.ok, status: resp.status, data: json };
      } catch (err) {
        return { ok: false, status: 0, error: err.message };
      }
    },

    async updateProfile(token, profileData) {
      const url = API_BASE + "/api/auth/profile";
      const opts = {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
          "Authorization": token ? `Bearer ${token}` : ""
        },
        body: JSON.stringify(profileData)
      };
      try {
        const resp = await fetch(url, opts);
        const json = await resp.json();
        return { ok: resp.ok, status: resp.status, data: json, error: json.error };
      } catch (err) {
        return { ok: false, status: 0, error: err.message };
      }
    },

    /**
     * GET /api/health
     * Returns true if backend is up. Safe to call on page load.
     */
    async checkHealth() {
      return _request("GET", "/api/health");
    },

    /**
     * GET /api/routes
     * Lists all available API endpoints.
     */
    async listRoutes() {
      return _request("GET", "/api/routes");
    },

    /**
     * POST /api/soil-data
     * Submit a new soil sensor reading.
     *
     * @param {object} reading
     *   Required: ph (number), moisture (number), temperature (number)
     *   Optional: location (string), nitrogen, phosphorus, potassium (numbers),
     *             notes (string), source ('manual'|'iot'|'test')
     */
    async submitReading(reading) {
      return _request("POST", "/api/soil-data", reading);
    },

    /**
     * GET /api/soil-data
     * Retrieve stored soil readings.
     *
     * @param {object} [options]
     *   limit    (number, default 50, max 200)
     *   location (string) — partial match filter
     */
    async getReadings(options = {}) {
      const params = new URLSearchParams();
      if (options.limit)    params.set("limit",    options.limit);
      if (options.location) params.set("location", options.location);
      const qs = params.toString() ? "?" + params.toString() : "";
      return _request("GET", "/api/soil-data" + qs);
    },

    /**
     * GET /api/soil-data/<id>
     * Retrieve a single reading by its database ID.
     */
    async getReadingById(id) {
      return _request("GET", "/api/soil-data/" + id);
    },

    /**
     * GET /api/history
     * Retrieve chronological soil test & sensor records from soil_data.db
     *
     * @param {object} [params]
     *   limit (number)
     *   moisture ('all' | 'low' | 'medium' | 'high')
     *   ph ('all' | 'acidic' | 'neutral' | 'alkaline')
     *   search (string)
     *   sort ('date' | 'moisture' | 'ph' | 'temperature' | 'crop')
     *   order ('asc' | 'desc')
     */
    async getHistory(params = {}) {
      const q = new URLSearchParams();
      if (params.limit) q.set("limit", params.limit);
      if (params.moisture && params.moisture !== 'all') q.set("moisture", params.moisture);
      if (params.ph && params.ph !== 'all') q.set("ph", params.ph);
      if (params.search) q.set("search", params.search);
      if (params.sort) q.set("sort", params.sort);
      if (params.order) q.set("order", params.order);
      const qs = q.toString() ? "?" + q.toString() : "";
      return _request("GET", "/api/history" + qs);
    },

    /**
     * POST /api/crop-recommendation
     * Get rule-based crop recommendations.
     *
     * NOTE: This is NOT an AI model. The backend clearly labels its responses
     * as rule-based. Display the disclaimer to users.
     *
     * @param {object} inputs
     *   Required: ph, moisture, temperature
     *   Optional: nitrogen, phosphorus, potassium, location
     *   Optional: save (boolean) — if true, reading is also saved to DB
     */
    async getCropRecommendation(inputs) {
      return _request("POST", "/api/crop-recommendation", inputs);
    },

    /**
     * GET /api/weather
     * Retrieve current weather + 5-day forecast via Google Maps Platform Weather API.
     * The API key is kept server-side and never exposed to the frontend.
     *
     * @param {object} options
     *   lat (number) — latitude  e.g. 23.8103 for Dhaka
     *   lon (number) — longitude e.g. 90.4125
     *
     * @returns {object}
     *   ok: true  → data.current, data.forecast_days (from Google)
     *   ok: false → if GOOGLE_WEATHER_API_KEY not set, status 503 with clear error
     */
    async getWeather({ lat, lon } = {}) {
      if (lat == null || lon == null) {
        return { ok: false, status: 0, error: "lat and lon are required." };
      }
      const params = new URLSearchParams({ lat, lon });
      return _request("GET", "/api/weather?" + params.toString());
    },

    /**
     * GET /api/fertilizer-advice
     * Preliminary fertilizer guidance based on N, P, K levels.
     *
     * @param {object} options
     *   nitrogen   (number, mg/kg) — optional
     *   phosphorus (number, mg/kg) — optional
     *   potassium  (number, mg/kg) — optional
     */
    async getFertilizerAdvice({ nitrogen, phosphorus, potassium } = {}) {
      const params = new URLSearchParams();
      if (nitrogen   != null) params.set("nitrogen",   nitrogen);
      if (phosphorus != null) params.set("phosphorus", phosphorus);
      if (potassium  != null) params.set("potassium",  potassium);
      return _request("GET", "/api/fertilizer-advice?" + params.toString());
    },
  };

  // ---------------------------------------------------------------------------
  // Live Soil Test + district weather (ported from the "jeba" project)
  // ---------------------------------------------------------------------------
  soilApi.apiBase = API_BASE;

  /** Absolute URL for downloads / iframe previews (CSV, PDF). */
  soilApi.url = function (path) { return API_BASE + path; };

  /** GET /api/weather?city=Dhaka  -> district weather + 24h forecast (no key needed). */
  soilApi.getCityWeather = function (city, refresh) {
    const p = new URLSearchParams({ city: city || "Dhaka" });
    if (refresh) p.set("refresh", "1");
    return _request("GET", "/api/weather?" + p.toString());
  };

  soilApi.live = {
    status:        ()            => _request("GET",  "/api/live/status"),
    start:         ()            => _request("POST", "/api/live/session/start", {}),
    stop:          (id)          => _request("POST", "/api/live/session/stop/" + id, {}),
    active:        ()            => _request("GET",  "/api/live/session/active"),
    latest:        (id, after)   => _request("GET",  "/api/live/latest?session_id=" + id + "&after=" + (after || 0)),
    sessions:      (limit)       => _request("GET",  "/api/live/sessions?limit=" + (limit || 10)),
    advice:        (body)        => _request("POST", "/api/live/advice", body),
    sessionAdvice: (id)          => _request("GET",  "/api/live/session/" + id + "/advice"),
    networkInfo:   ()            => _request("GET",  "/api/system/network-info"),
    iotWifi:       (m, p, t)     => {
      const q = new URLSearchParams();
      if (m != null) q.set("moisture", m);
      if (p != null) q.set("ph", p);
      if (t != null) q.set("temp", t);
      return _request("GET", "/api/sensors/iot-wifi?" + q.toString());
    },
    postIotWifi:   (data)        => _request("POST", "/api/sensors/iot-wifi", data),
    manualInput:   (data)        => _request("POST", "/api/sensors/manual-input", data),
    csvUrl:        (id)          => API_BASE + "/api/live/session/" + id + "/csv",
    pdfUrl:        (id, inline, city, lang) =>
      API_BASE + "/api/live/session/" + id + "/report.pdf?" +
      (inline ? "inline=1&" : "") + "city=" + encodeURIComponent(city || "Dhaka") +
      (lang ? "&lang=" + encodeURIComponent(lang) : ""),
  };

  // Dynamic Gemini actionable advice for alert notifications
  soilApi.getAlertAdvice = async function({ metric, value, level, crop, lang }) {
    return _request("POST", "/api/alert/advice", {
      metric: metric || "moisture",
      value: value,
      level: level || "critical",
      crop: crop || "Rice (Aman)",
      lang: lang || (window.appState && window.appState.language) || "en"
    });
  };

  // Centralized alert evaluation and retrieval from soil_data.db
  soilApi.getAlerts = async function(includeAll = false) {
    return _request("GET", `/api/alerts${includeAll ? '?all=1' : ''}`);
  };

  soilApi.evaluateAlerts = async function(payload) {
    return _request("POST", "/api/alerts/evaluate", payload);
  };

  soilApi.dismissAlert = async function(id) {
    return _request("POST", `/api/alerts/${id}/dismiss`);
  };

  soilApi.clearAlerts = async function() {
    return _request("POST", "/api/alerts/clear");
  };

  // ---------------------------------------------------------------------------
  // Expose globally
  // ---------------------------------------------------------------------------
  window.soilApi = soilApi;

  // ---------------------------------------------------------------------------
  // On load: silently ping the backend health endpoint so the dashboard
  // can show a backend connection badge without blocking startup.
  // ---------------------------------------------------------------------------
  window.addEventListener("load", async () => {
    const result = await soilApi.checkHealth();
    window._backendOnline = result.ok;

    if (result.ok) {
      console.info("[SoilAPI] Backend connected ✓", result.data);
    } else {
      console.warn("[SoilAPI] Backend NOT reachable.", result.error);
    }
  });

})();
