// Scientific Agronomic Soil Health Index Calculation
window.calculateSoilHealth = function(m, ph, temp, n, p, k) {
  if (m === null || ph === null || temp === null || m === undefined || ph === undefined || temp === undefined) {
    return null;
  }

  // 1. Moisture evaluation (ideal agronomic root-zone: 50% - 75%)
  let mScore = 100;
  if (m < 20 || m > 90) mScore = 35;
  else if (m < 35 || m > 80) mScore = 60;
  else if (m < 50 || m > 75) mScore = 80;
  else mScore = 100;

  // 2. pH evaluation (ideal nutrient bioavailability: 6.0 - 7.3)
  let phScore = 100;
  if (ph < 4.5 || ph > 8.5) phScore = 30;
  else if (ph < 5.5 || ph > 8.0) phScore = 60;
  else if (ph < 6.0 || ph > 7.3) phScore = 82;
  else phScore = 100;

  // 3. Rhizosphere temperature evaluation (ideal: 22°C - 30°C)
  let tScore = 100;
  if (temp < 12 || temp > 42) tScore = 40;
  else if (temp < 18 || temp > 35) tScore = 65;
  else if (temp < 22 || temp > 30) tScore = 85;
  else tScore = 100;

  // 4. NPK nutrient profile (if present)
  let npkWeight = 0;
  let npkScore = 0;
  if (n != null && p != null && k != null && (n > 0 || p > 0 || k > 0)) {
    npkWeight = 0.25;
    const nScore = (n >= 60 && n <= 130) ? 100 : (n >= 40 && n <= 160) ? 75 : 50;
    const pScore = (p >= 25 && p <= 65) ? 100 : (p >= 15 && p <= 85) ? 75 : 50;
    const kScore = (k >= 35 && k <= 90) ? 100 : (k >= 20 && k <= 120) ? 75 : 50;
    npkScore = (nScore + pScore + kScore) / 3;
  }

  let finalScore;
  if (npkWeight > 0) {
    finalScore = Math.round(mScore * 0.30 + phScore * 0.30 + tScore * 0.15 + npkScore * 0.25);
  } else {
    finalScore = Math.round(mScore * 0.40 + phScore * 0.40 + tScore * 0.20);
  }
  finalScore = Math.max(15, Math.min(99, finalScore));

  let ratingEn = 'Optimal';
  let ratingBn = 'চমৎকার উর্বর';
  let colorClass = 'text-emerald-500';
  let strokeColor = '#10b981';
  let descEn = 'Optimal biological and chemical balance. Soil moisture, neutral pH, and rhizosphere temperature are ideal for robust root development and high yield.';
  let descBn = 'মাটির সার্বিক রাসায়নিক ও জৈব বৈশিষ্ট্য অত্যন্ত উপযোগী। আর্দ্রতা ও নিরপেক্ষ pH সুস্থ মূল বৃদ্ধির সহায়ক।';

  if (finalScore >= 85) {
    ratingEn = 'Optimal';
    ratingBn = 'চমৎকার উর্বর';
    colorClass = 'text-emerald-500';
    strokeColor = '#10b981';
    descEn = 'Optimal biological and chemical balance. Soil moisture, neutral pH, and rhizosphere temperature are ideal for robust root development and high yield.';
    descBn = 'মাটির সার্বিক রাসায়নিক ও জৈব বৈশিষ্ট্য অত্যন্ত উপযোগী। আর্দ্রতা ও নিরপেক্ষ pH সুস্থ মূল বৃদ্ধির সহায়ক।';
  } else if (finalScore >= 72) {
    ratingEn = 'Good';
    ratingBn = 'অনুকূল ও ভালো';
    colorClass = 'text-teal-500';
    strokeColor = '#14b8a6';
    descEn = 'Soil condition is favorable with balanced moisture and nutrient bioavailability. Suitable for standard cultivation with routine monitoring.';
    descBn = 'মাটির অবস্থা অনুকূল। প্রয়োজনীয় আর্দ্রতা ও পুষ্টি বিদ্যমান রয়েছে, স্বাভাবিক চাষাবাদ করা যাবে।';
  } else if (finalScore >= 55) {
    ratingEn = 'Moderate';
    ratingBn = 'মধ্যম / পরিচর্যা দরকার';
    colorClass = 'text-amber-500';
    strokeColor = '#f59e0b';
    descEn = 'Sub-optimal soil metrics detected (check pH acidity or moisture saturation). Consider organic amendments or irrigation adjustments.';
    descBn = 'মাটির মানে কিছুটা ঘাটতি রয়েছে (pH অম্লতা বা আর্দ্রতার স্তর পরীক্ষা করুন)। প্রয়োজনীয় সার বা সেচ সমন্বয় করুন।';
  } else {
    ratingEn = 'Critical';
    ratingBn = 'সতর্কতা / প্রতিকূল';
    colorClass = 'text-rose-500';
    strokeColor = '#f43f5e';
    descEn = 'Severe stress detected in root zone (extreme acidity/alkalinity or drought/waterlogging). Requires soil conditioning before planting.';
    descBn = 'মাটির মূল জোনে প্রতিকূল অবস্থা সনাক্ত হয়েছে। চারা রোপণের পূর্বে মাটি সংশোধন ও পরিচর্যা প্রয়োজন।';
  }

  return {
    score: finalScore,
    ratingEn,
    ratingBn,
    colorClass,
    strokeColor,
    descEn,
    descBn
  };
};

// Global Application State Manager
class AppStateManager {
  constructor() {
    this.language = localStorage.getItem('agri_lang') || 'en';
    this.theme = localStorage.getItem('agri_theme') || 'dark'; // Default to modern elegant dark theme
    
    // Auth restoration from localStorage
    const savedToken = localStorage.getItem('cropy_token');
    const savedUserJson = localStorage.getItem('cropy_user');
    let savedUser = null;
    try {
      savedUser = savedUserJson ? JSON.parse(savedUserJson) : null;
      if (savedUser && savedUser.id > 1 && (savedUser.location === 'Cumilla Agronomy District, Zone A' || savedUser.location === 'Cumilla Ag-Station')) {
        savedUser.location = '';
        localStorage.setItem('cropy_user', JSON.stringify(savedUser));
      }
    } catch (_) {
      savedUser = null;
    }
    this.token = savedToken || null;
    this.currentUser = savedUser || null;
    this.isLoggedIn = !!(this.token && this.currentUser);

    // Initial page: inspect location.hash first so refresh or direct navigation works!
    const initialHash = (typeof window !== 'undefined' && window.location && window.location.hash)
      ? window.location.hash.replace('#', '').trim()
      : '';
    const publicPages = ['landing', 'login', 'register'];
    const protectedPages = ['dashboard', 'monitoring', 'livetest', 'recommendation', 'fertilizer', 'alerts', 'history', 'weather', 'settings', 'testpanel'];
    
    if (initialHash && publicPages.includes(initialHash)) {
      this.activePage = initialHash;
    } else if (this.isLoggedIn && initialHash && protectedPages.includes(initialHash)) {
      this.activePage = initialHash;
    } else {
      this.activePage = this.isLoggedIn ? 'dashboard' : 'landing';
    }

    this.toastNotification = null;
    this.activeModal = null;
    this.iotConnected = false; // Disconnected by default until device connects over Wi-Fi
    
    // Per-metric dismissal state latch: { moisture: 'danger'|'warning', ph: 'warning', nitrogen: 'info', ... }
    // Persists in localStorage so refreshing the page preserves dismissal state
    try {
      this.dismissedStates = JSON.parse(localStorage.getItem('cropy_dismissed_states') || '{}');
    } catch (_) {
      this.dismissedStates = {};
    }
    this.moistureDismissedState = this.dismissedStates['moisture'] || null;
    
    // Verify stored session with backend in background
    if (this.token) {
      setTimeout(async () => {
        if (window.soilApi && window.soilApi.getCurrentUser) {
          try {
            const res = await window.soilApi.getCurrentUser(this.token);
            if (res.ok && res.data && res.data.user) {
              this.currentUser = res.data.user;
              localStorage.setItem('cropy_user', JSON.stringify(res.data.user));
              this.broadcast('userAuthChange', this.currentUser);
            } else if (res.status === 401) {
              this.logout();
            }
          } catch (_) {}
        }
      }, 50);
    }
    
    // Live sensor values — null until user inputs data via Live Soil Test or Wi-Fi
    this.sensors = {
      moisture: null,
      ph: null,
      temperature: null,
      humidity: null,
      healthScore: null,
      irrigation: 'idle', // idle, active
      aiStatus: 'ready', // ready, calculating
      nitrogen: null,
      phosphorus: null,
      potassium: null,
      connection: 'disconnected', // disconnected by default until Arduino Wi-Fi sends data
      lastUpdated: null
    };

    // Active alert notifications
    // Structured with specific metrics, severity levels, and Gemini advice
    this.alerts = [
      {
        id: 'a1',
        metric: 'moisture',
        type: 'danger',
        level: 'critical',
        key: 'moisture_alert',
        value: 28,
        crop: 'Rice (Aman)',
        messageEn: "Critical Soil Moisture alert: Levels dropped to 28% in Zone A.",
        messageBn: "মাটির আর্দ্রতা সংকটজনক: জোন এ-তে আর্দ্রতা কমে ২৮% হয়েছে।",
        aiAdvice: "Moisture is critically low (28%) for Rice. Start the drip irrigation system for 25-30 minutes immediately.",
        aiAdviceBn: "ধানের জমিতে আর্দ্রতা সংকটজনক (২৮%)। অবিলম্বে ২৫-৩০ মিনিট সেচ ব্যবস্থা চালু করুন।",
        aiLoading: false,
        timestamp: new Date(Date.now() - 1000 * 60 * 15),
        read: false
      },
      {
        id: 'a2',
        metric: 'ph',
        type: 'warning',
        level: 'warning',
        key: 'ph_imbalance',
        value: 5.2,
        crop: 'Rice (Aman)',
        messageEn: "Soil pH imbalance: High acidity level (5.2 pH) detected.",
        messageBn: "মাটির পিএইচ ভারসাম্যহীনতা: উচ্চ অম্লতা (৫.২ পিএইচ) সনাক্ত হয়েছে।",
        aiAdvice: "Soil is acidic (pH 5.2). Apply agricultural limestone at 25 kg/decimal to neutralize root zone acidity.",
        aiAdviceBn: "মাটিতে উচ্চ অম্লতা (pH ৫.২)। অম্লতা কমাতে প্রতি শতাংশে ১-১.৫ কেজি কৃষি চুন প্রয়োগ করুন।",
        aiLoading: false,
        timestamp: new Date(Date.now() - 1000 * 60 * 45),
        read: false
      },
      {
        id: 'a3',
        metric: 'nitrogen',
        type: 'info',
        level: 'info',
        key: 'nitrogen_low',
        value: 180,
        crop: 'Rice (Aman)',
        messageEn: "Nutrient Alert: Nitrogen (N) is below optimal threshold (180 < 250 mg/kg).",
        messageBn: "পুষ্টির সতর্কতা: নাইট্রোজেন (N) স্বাভাবিক মাত্রার চেয়ে কম আছে (১৮০ < ২৫০ mg/kg)।",
        aiAdvice: "Nitrogen is below 250 mg/kg. Top-dress with Urea or apply well-rotted farmyard manure immediately.",
        aiAdviceBn: "নাইট্রোজেনের পরিমাণ ২৫০ mg/kg এর নিচে। দ্রুত ইউরিয়া সার উপরি-প্রয়োগ করুন বা ট্রাইকো-কম্পোস্ট দিন।",
        aiLoading: false,
        timestamp: new Date(Date.now() - 1000 * 60 * 120),
        read: false
      },
      {
        id: 'a4',
        metric: 'weather',
        type: 'success',
        level: 'info',
        key: 'sprayingWindow',
        messageEn: "Weather Alert: Perfect temperature window for organic fertilizer spraying.",
        messageBn: "আবহাওয়া সতর্কতা: জৈব সার ছিটানোর জন্য চমৎকার তাপমাত্রার আবহাওয়া রয়েছে।",
        timestamp: new Date(Date.now() - 1000 * 60 * 240),
        read: true
      }
    ];

    // Filter out initially dismissed alerts from localStorage
    this.alerts = this.alerts.filter(a => {
      const m = a.metric;
      return !this.dismissedStates[m];
    });

    this.listeners = [];

    // Set initial history state matching actual activePage
    if (typeof window !== 'undefined' && window.history && window.history.replaceState) {
      window.history.replaceState({ page: this.activePage }, '', '#' + this.activePage);
    }
  }

  // Subscribe to state updates
  subscribe(listener) {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter(l => l !== listener);
    };
  }

  // Broadcast state change
  broadcast(event, data) {
    this.listeners.forEach(listener => listener(event, data));
  }

  // Switch Active Page view
  setPage(page, pushHistory = true) {
    if (!this.isLoggedIn && page !== 'login' && page !== 'landing' && page !== 'register') {
      page = 'landing';
    }
    this.activePage = page;
    
    if (pushHistory) {
      window.history.pushState({ page: page }, '', `#${page}`);
    }
    
    this.broadcast('pageChange', page);
  }

  // Go back to landing/home page
  goHome() {
    this.setPage('landing');
  }

  // Login authentication with user profile & session token
  login(user, token) {
    this.isLoggedIn = true;
    this.token = token || null;
    this.currentUser = user || { name: 'Farmer', email: '' };
    if (token) {
      localStorage.setItem('cropy_token', token);
    }
    if (user) {
      localStorage.setItem('cropy_user', JSON.stringify(user));
    }
    this.sensors.connection = 'connected';
    this.setPage('dashboard');
    this.broadcast('userAuthChange', this.currentUser);
    const displayName = (user && (user.name || user.email)) || 'Farmer';
    this.triggerToast(
      'success',
      `Welcome, ${displayName}! Logged in successfully.`,
      `স্বাগতম, ${displayName}! সফলভাবে লগইন হয়েছে।`
    );
  }

  // Logout authentication — clears session in backend & localStorage
  async logout() {
    const token = this.token;
    if (token && window.soilApi && window.soilApi.logout) {
      try {
        await window.soilApi.logout(token);
      } catch (err) {
        console.warn('Backend logout notification failed:', err);
      }
    }
    this.isLoggedIn = false;
    this.token = null;
    this.currentUser = null;
    localStorage.removeItem('cropy_token');
    localStorage.removeItem('cropy_user');
    // Go to landing page on logout, not login
    this.setPage('landing');
    this.broadcast('userAuthChange', null);
    this.triggerToast('info', 'Logged out successfully. Your session has ended.', 'সফলভাবে লগআউট করা হয়েছে। আপনার সেশন সমাপ্ত হয়েছে।');
  }

  // Update current user profile in state & localStorage
  updateCurrentUser(updatedFields) {
    if (!this.currentUser) return;
    this.currentUser = { ...this.currentUser, ...updatedFields };
    localStorage.setItem('cropy_user', JSON.stringify(this.currentUser));
    this.broadcast('userAuthChange', this.currentUser);
  }

  // Toggle Language
  setLanguage(lang) {
    this.language = lang;
    localStorage.setItem('agri_lang', lang);
    this.broadcast('languageChange', lang);
  }

  // Toggle Theme
  setTheme(theme) {
    this.theme = theme;
    localStorage.setItem('agri_theme', theme);
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    this.broadcast('themeChange', theme);
  }

  // Trigger brief floating notifications (Toasts)
  triggerToast(type, textEn, textBn) {
    this.toastNotification = { type, textEn, textBn, id: Date.now() };
    this.broadcast('toast', this.toastNotification);
  }

  // Dismiss Toast
  dismissToast() {
    this.toastNotification = null;
    this.broadcast('toast', null);
  }

  // Set Modal View
  openModal(type, config = {}) {
    this.activeModal = { type, config };
    this.broadcast('modal', this.activeModal);
  }

  // Close Modal
  closeModal() {
    this.activeModal = null;
    this.broadcast('modal', null);
  }

  // Set IoT Sensor Node Wi-Fi status
  setIotConnected(connected) {
    const isConn = !!connected;
    const changed = this.iotConnected !== isConn;
    this.iotConnected = isConn;
    this.sensors.connection = isConn ? 'connected' : 'disconnected';
    if (changed) {
      this.broadcast('iotConnectionChange', this.iotConnected);
      const side = document.getElementById('app-sidebar-container');
      if (side && window.renderSidebar) window.renderSidebar(side);

      // Smooth in-place card update if on monitoring page to avoid full-page re-render and blinking
      const monCard = document.getElementById('monitoring-iot-status-card');
      if (monCard) {
        monCard.className = `glass-card p-5 rounded-2xl flex items-center gap-4 border transition-all duration-300 ${
          isConn ? 'border-emerald-500/30 bg-emerald-500/5' : 'border-rose-500/30 bg-rose-500/5'
        }`;
        const iconWrap = monCard.querySelector('div:first-child');
        if (iconWrap) {
          iconWrap.className = `w-12 h-12 rounded-xl ${isConn ? 'bg-emerald-500/10' : 'bg-rose-500/10'} flex items-center justify-center shrink-0`;
          iconWrap.innerHTML = `<span class="w-3.5 h-3.5 rounded-full ${isConn ? 'bg-emerald-400 status-pulse-online' : 'bg-rose-500'}"></span>`;
        }
        const textSpan = monCard.querySelector('#mon-iot-status-text') || monCard.querySelector('div > span:nth-child(2)');
        if (textSpan) {
          const isBn = this.language === 'bn';
          textSpan.className = `text-xs font-black ${isConn ? 'text-emerald-500' : 'text-rose-500'} block mt-0.5`;
          textSpan.innerText = isConn ? (isBn ? 'সংযুক্ত (ওয়াই-ফাই)' : 'Connected') : (isBn ? 'সংযুক্ত নয়' : 'Not Connected');
        }
      }
    }
  }

  // Periodic check with backend to verify if Arduino Wi-Fi telemetry is active
  async checkIotHealth() {
    if (window.soilApi && window.soilApi.live && window.soilApi.live.status) {
      try {
        const res = await window.soilApi.live.status();
        if (res && res.ok && res.data) {
          const isWifiActive = !!res.data.wifi_active;
          this.setIotConnected(isWifiActive);
          if (res.data.last_reading) {
            const lr = res.data.last_reading;
            if (lr.moisture != null) {
              this.updateSensor('moisture', lr.moisture);
            }
            if (lr.ph != null && this.sensors.ph === null) {
              this.sensors.ph = lr.ph;
            }
            if (lr.temp != null && this.sensors.temperature === null) {
              this.sensors.temperature = lr.temp;
            }
          }
        } else {
          this.setIotConnected(false);
        }
      } catch (_) {
        this.setIotConnected(false);
      }
    }
  }

  // Centralized Sensor Alerts Evaluation Function
  // Thresholds:
  // - Critical: Moisture < 30% (Needs immediate irrigation)
  // - Warning:  Moisture > 70% (Overwatering) OR pH < 5.5 (Acidic) OR pH > 8.0 (Alkaline)
  // - Info:     Nitrogen < 250 OR Phosphorus < 20 OR Potassium < 150
  evaluateAllSensors(sensorData = null) {
    const s = sensorData || this.sensors;
    const cropName = (this.lastRecommendation && this.lastRecommendation.name) || 'Rice (Aman)';

    // 1. Moisture evaluation
    if (s.moisture !== null && s.moisture !== undefined && !isNaN(s.moisture)) {
      const m = +(parseFloat(s.moisture).toFixed(1));
      if (m < 30.0) {
        // Critical: Moisture < 30%
        if (this.dismissedStates['moisture'] !== 'danger') {
          this._upsertAlert({
            key: 'moisture_alert',
            metric: 'moisture',
            type: 'danger',
            level: 'critical',
            value: m,
            crop: cropName,
            messageEn: `Critical Soil Moisture alert: Levels dropped to ${m}% in Zone A.`,
            messageBn: `মাটির আর্দ্রতা সংকটজনক: জোন এ-তে আর্দ্রতা কমে ${m}% হয়েছে।`
          });
        }
      } else if (m > 70.0) {
        // Warning: Moisture > 70%
        if (this.dismissedStates['moisture'] !== 'warning') {
          this._upsertAlert({
            key: 'moisture_alert',
            metric: 'moisture',
            type: 'warning',
            level: 'warning',
            value: m,
            crop: cropName,
            messageEn: `High Soil Moisture warning: Moisture levels reached ${m}% in Zone A.`,
            messageBn: `উচ্চ মাটির আর্দ্রতা সতর্কতা: জোন এ-তে আর্দ্রতা বেড়ে ${m}% হয়েছে।`
          });
        }
      } else {
        // Normal range: 30% - 70%
        this.dismissedStates['moisture'] = null;
        this.moistureDismissedState = null;
        this._removeAlertByMetric('moisture');
      }
    }

    // 2. pH evaluation
    if (s.ph !== null && s.ph !== undefined && !isNaN(s.ph)) {
      const ph = +(parseFloat(s.ph).toFixed(2));
      if (ph < 5.5) {
        // Warning: Acidic
        if (this.dismissedStates['ph'] !== 'warning' && this.dismissedStates['ph'] !== 'warning_acidic') {
          this._upsertAlert({
            key: 'ph_imbalance',
            metric: 'ph',
            type: 'warning',
            level: 'warning',
            subType: 'warning_acidic',
            value: ph,
            crop: cropName,
            messageEn: `Soil pH imbalance: High acidity level (${ph} pH) detected.`,
            messageBn: `মাটির পিএইচ ভারসাম্যহীনতা: উচ্চ অম্লতা (${ph} পিএইচ) সনাক্ত হয়েছে।`
          });
        }
      } else if (ph > 8.0) {
        // Warning: Alkaline
        if (this.dismissedStates['ph'] !== 'warning' && this.dismissedStates['ph'] !== 'warning_alkaline') {
          this._upsertAlert({
            key: 'ph_imbalance',
            metric: 'ph',
            type: 'warning',
            level: 'warning',
            subType: 'warning_alkaline',
            value: ph,
            crop: cropName,
            messageEn: `Soil pH imbalance: High alkalinity level (${ph} pH) detected.`,
            messageBn: `মাটির পিএইচ ভারসাম্যহীনতা: উচ্চ ক্ষারত্ব (${ph} পিএইচ) সনাক্ত হয়েছে।`
          });
        }
      } else {
        // Normal range: 5.5 - 8.0
        this.dismissedStates['ph'] = null;
        this._removeAlertByMetric('ph');
      }
    }

    // 3. Nitrogen evaluation (Info: Nitrogen < 250)
    if (s.nitrogen !== null && s.nitrogen !== undefined && !isNaN(s.nitrogen)) {
      const n = +(parseFloat(s.nitrogen).toFixed(1));
      if (n < 250.0) {
        if (this.dismissedStates['nitrogen'] !== 'info') {
          this._upsertAlert({
            key: 'nitrogen_low',
            metric: 'nitrogen',
            type: 'info',
            level: 'info',
            value: n,
            crop: cropName,
            messageEn: `Nutrient Alert: Nitrogen (N) is below optimal threshold (${n} < 250 mg/kg).`,
            messageBn: `পুষ্টির সতর্কতা: নাইট্রোজেন (N) স্বাভাবিক মাত্রার চেয়ে কম আছে (${n} < ২৫০ mg/kg)।`
          });
        }
      } else {
        this.dismissedStates['nitrogen'] = null;
        this._removeAlertByMetric('nitrogen');
      }
    }

    // 4. Phosphorus evaluation (Info: Phosphorus < 20)
    if (s.phosphorus !== null && s.phosphorus !== undefined && !isNaN(s.phosphorus)) {
      const p = +(parseFloat(s.phosphorus).toFixed(1));
      if (p < 20.0) {
        if (this.dismissedStates['phosphorus'] !== 'info') {
          this._upsertAlert({
            key: 'phosphorus_low',
            metric: 'phosphorus',
            type: 'info',
            level: 'info',
            value: p,
            crop: cropName,
            messageEn: `Nutrient Alert: Phosphorus (P) is below optimal threshold (${p} < 20 mg/kg).`,
            messageBn: `পুষ্টির সতর্কতা: ফসফরাস (P) স্বাভাবিক মাত্রার চেয়ে কম আছে (${p} < ২০ mg/kg)।`
          });
        }
      } else {
        this.dismissedStates['phosphorus'] = null;
        this._removeAlertByMetric('phosphorus');
      }
    }

    // 5. Potassium evaluation (Info: Potassium < 150)
    if (s.potassium !== null && s.potassium !== undefined && !isNaN(s.potassium)) {
      const k = +(parseFloat(s.potassium).toFixed(1));
      if (k < 150.0) {
        if (this.dismissedStates['potassium'] !== 'info') {
          this._upsertAlert({
            key: 'potassium_low',
            metric: 'potassium',
            type: 'info',
            level: 'info',
            value: k,
            crop: cropName,
            messageEn: `Nutrient Alert: Potassium (K) is below optimal threshold (${k} < 150 mg/kg).`,
            messageBn: `পুষ্টির সতর্কতা: পটাশিয়াম (K) স্বাভাবিক মাত্রার চেয়ে কম আছে (${k} < ১৫০ mg/kg)।`
          });
        }
      } else {
        this.dismissedStates['potassium'] = null;
        this._removeAlertByMetric('potassium');
      }
    }

    // Save updated dismissal states to localStorage
    try {
      localStorage.setItem('cropy_dismissed_states', JSON.stringify(this.dismissedStates));
    } catch (_) {}
  }

  // Alias for backward compatibility
  evaluateMoistureAlert(moisture) {
    this.evaluateAllSensors();
  }

  // Manual input integration (Live Soil Test or Manual Input Modal)
  evaluateManualInput(data) {
    if (!data) return;
    if (data.moisture != null) this.sensors.moisture = parseFloat(data.moisture);
    if (data.ph != null) this.sensors.ph = parseFloat(data.ph);
    if (data.temperature != null) this.sensors.temperature = parseFloat(data.temperature);
    if (data.nitrogen != null || data.n != null) this.sensors.nitrogen = parseFloat(data.nitrogen ?? data.n);
    if (data.phosphorus != null || data.p != null) this.sensors.phosphorus = parseFloat(data.phosphorus ?? data.p);
    if (data.potassium != null || data.k != null) this.sensors.potassium = parseFloat(data.potassium ?? data.k);
    this.sensors.lastUpdated = new Date();

    // Centralized evaluation & UI synchronization
    this.evaluateAllSensors(this.sensors);
    this.broadcast('sensorUpdate', this.sensors);
  }

  // Integrate backend evaluated alerts (from /api/sensors/manual-input or /api/alerts)
  integrateBackendAlerts(backendAlerts) {
    if (!Array.isArray(backendAlerts) || backendAlerts.length === 0) return;
    backendAlerts.forEach(ba => {
      const m = ba.metric;
      if (this.dismissedStates[m]) return;
      this._upsertAlert({
        dbId: ba.id,
        metric: ba.metric,
        key: `${ba.metric}_alert`,
        type: ba.type,
        level: ba.level,
        value: ba.value,
        crop: ba.crop,
        messageEn: ba.message_en,
        messageBn: ba.message_bn,
        aiAdvice: ba.ai_advice,
        aiAdviceBn: ba.ai_advice_bn
      });
    });
  }

  // Helper to upsert alerts without duplication
  _upsertAlert(cfg) {
    const existingIndex = this.alerts.findIndex(a => a.metric === cfg.metric || a.key === cfg.key);
    if (existingIndex !== -1) {
      const existing = this.alerts[existingIndex];
      if (existing.type === cfg.type && existing.level === cfg.level) {
        if (existing.value !== cfg.value) {
          existing.value = cfg.value;
          existing.messageEn = cfg.messageEn;
          existing.messageBn = cfg.messageBn;
          this.broadcast('alertsUpdate', this.alerts);
          this._syncAlertsUI();
        }
        return;
      } else {
        existing.type = cfg.type;
        existing.level = cfg.level;
        existing.value = cfg.value;
        existing.messageEn = cfg.messageEn;
        existing.messageBn = cfg.messageBn;
        existing.timestamp = new Date();
        existing.read = false;
        existing.aiAdvice = cfg.aiAdvice || null;
        existing.aiLoading = !cfg.aiAdvice;
        this.triggerToast(cfg.type, cfg.messageEn, cfg.messageBn);
        this.broadcast('alertsUpdate', this.alerts);
        this._syncAlertsUI();
        if (!cfg.aiAdvice) {
          this.fetchAiAdviceForAlert(existing, cfg.metric, cfg.value, cfg.level, cfg.crop);
        }
        return;
      }
    }

    // New alert
    const newAlert = {
      id: `${cfg.metric}_${Date.now()}`,
      dbId: cfg.dbId || null,
      metric: cfg.metric,
      subType: cfg.subType || null,
      key: cfg.key,
      type: cfg.type,
      level: cfg.level,
      value: cfg.value,
      crop: cfg.crop,
      messageEn: cfg.messageEn,
      messageBn: cfg.messageBn,
      timestamp: new Date(),
      read: false,
      aiAdvice: cfg.aiAdvice || null,
      aiAdviceBn: cfg.aiAdviceBn || null,
      aiLoading: !cfg.aiAdvice
    };
    this.alerts.unshift(newAlert);
    this.triggerToast(cfg.type, cfg.messageEn, cfg.messageBn);
    this.broadcast('alertsUpdate', this.alerts);
    this._syncAlertsUI();
    if (!cfg.aiAdvice) {
      this.fetchAiAdviceForAlert(newAlert, cfg.metric, cfg.value, cfg.level, cfg.crop);
    }
  }

  // Helper to remove alert by metric when condition returns to normal
  _removeAlertByMetric(metric) {
    const idx = this.alerts.findIndex(a => a.metric === metric || (a.key && a.key.startsWith(metric)));
    if (idx !== -1) {
      this.alerts.splice(idx, 1);
      this.broadcast('alertsUpdate', this.alerts);
      this._syncAlertsUI();
    }
  }

  // Non-blocking asynchronous Gemini API call for 1-sentence actionable advice
  async fetchAiAdviceForAlert(alert, metric, value, level, cropName) {
    const crop = cropName || alert.crop || 'Rice (Aman)';
    const lang = this.language || 'en';
    const m = metric || alert.metric || 'moisture';
    const val = value != null ? value : alert.value;
    const lev = level || alert.level || 'critical';

    try {
      if (window.soilApi && window.soilApi.getAlertAdvice) {
        const res = await window.soilApi.getAlertAdvice({
          metric: m,
          value: val,
          level: lev,
          crop: crop,
          lang: lang
        });
        if (res && res.ok && res.data && res.data.advice) {
          alert.aiAdvice = res.data.advice;
          alert.aiLoading = false;
          alert.aiSource = res.data.source || 'gemini';
          this.broadcast('alertsUpdate', this.alerts);
          this._syncAlertsUI();
          return;
        }
      }
    } catch (err) {
      console.warn('[Gemini Alert Advice Error]', err);
    }

    // Graceful offline fallback per metric
    alert.aiAdvice = this._getFallbackAdvice(m, val, lev, crop, lang);
    alert.aiLoading = false;
    this.broadcast('alertsUpdate', this.alerts);
    this._syncAlertsUI();
  }

  // Agronomic fallback advice when Gemini API is offline
  _getFallbackAdvice(metric, value, level, crop, lang) {
    const isBn = (lang === 'bn');
    const v = roundNumber(value, 1);
    if (metric === 'moisture') {
      if (level === 'critical') {
        return isBn ? `${crop}-এর জমিতে আর্দ্রতা সংকটজনক (${v}%)। অবিলম্বে ২০-৩০ মিনিট সেচ ব্যবস্থা চালু করুন।`
                    : `Soil moisture is critically low (${v}%) for {crop}. Start irrigation for 20-30 minutes immediately.`;
      } else {
        return isBn ? `${crop}-এর জমিতে অতিরিক্ত আর্দ্রতা (${v}%) সনাক্ত হয়েছে। সেচ বন্ধ রাখুন এবং ড্রেনেজ নালা পরিষ্কার করুন।`
                    : `Soil moisture is excessively high (${v}%) for {crop}. Suspend irrigation and clear field drainage channels immediately.`;
      }
    } else if (metric === 'ph') {
      if (value < 5.5) {
        return isBn ? `${crop}-এর জমিতে মাটির অম্লতা বেশি (pH ${v})। প্রতি শতাংশে ১-১.৫ কেজি কৃষি চুন প্রয়োগ করুন।`
                    : `Soil is acidic (pH ${v}) for ${crop}. Apply agricultural limestone at 25 kg/decimal to neutralize acidity.`;
      } else {
        return isBn ? `${crop}-এর জমিতে মাটির ক্ষারীয়তা বেশি (pH ${v})। ক্ষারত্ব কমাতে জৈব কম্পোস্ট ও জিপসাম প্রয়োগ করুন।`
                    : `Soil is alkaline (pH ${v}) for ${crop}. Apply agricultural gypsum and decomposed organic mulch to lower pH.`;
      }
    } else if (metric === 'nitrogen') {
      return isBn ? `${crop}-এর মাটিতে নাইট্রোজেনের ঘাটতি রয়েছে (${v} mg/kg)। ইউরিয়া সার উপরি-প্রয়োগ করুন।`
                  : `Nitrogen is low (${v} mg/kg) for ${crop}. Top-dress with Urea or apply well-rotted farmyard manure.`;
    } else if (metric === 'phosphorus') {
      return isBn ? `${crop}-এর মাটিতে ফসফরাসের ঘাটতি রয়েছে (${v} mg/kg)। টিএসপি (TSP) বা ডিএপি সার প্রয়োগ করুন।`
                  : `Phosphorus is low (${v} mg/kg) for ${crop}. Apply TSP (Triple Super Phosphate) to boost root growth.`;
    } else if (metric === 'potassium') {
      return isBn ? `${crop}-এর মাটিতে পটাশিয়ামের ঘাটতি রয়েছে (${v} mg/kg)। রোগ প্রতিরোধের জন্য এমওপি (MoP) সার প্রয়োগ করুন।`
                  : `Potassium is low (${v} mg/kg) for ${crop}. Apply MOP (Muriate of Potash) to improve crop vigor.`;
    }
    return isBn ? `${crop}-এর জন্য মাটির ${metric} (${v}) নিবিড়ভাবে পর্যবেক্ষণ করুন।` : `Monitor soil ${metric} (${v}) closely for ${crop}.`;
  }

  // Synchronize alerts state across Sidebar badge, Navbar bell, and active Alerts page
  _syncAlertsUI() {
    // Only re-render sidebar/navbar if unread count actually changed, avoiding continuous re-rendering
    const currentUnread = this.alerts.filter(a => !a.read).length;
    if (this._lastAlertCount !== currentUnread) {
      this._lastAlertCount = currentUnread;
      const side = document.getElementById('app-sidebar-container');
      if (side && window.renderSidebar) {
        window.renderSidebar(side);
      }
      const nav = document.getElementById('app-navbar-container');
      if (nav && window.renderNavbar) {
        window.renderNavbar(nav);
      }
    }
    if (this.activePage === 'alerts') {
      const pageWs = document.getElementById('page-content-wrapper') || document.getElementById('app-page-workspace') || document.getElementById('main-content');
      if (pageWs && window.renderAlertsPage) {
        window.renderAlertsPage(pageWs);
      }
    }
  }

  // Update specific IoT sensor variables
  updateSensor(key, value) {
    this.sensors[key] = value;
    this.sensors.lastUpdated = new Date();

    // Centralized real-time threshold evaluation across all metrics
    this.evaluateAllSensors();

    // Dynamically calculate agronomic Soil Health Index from live readings
    if (this.sensors.moisture !== null && this.sensors.ph !== null && this.sensors.temperature !== null) {
      const h = window.calculateSoilHealth(
        this.sensors.moisture,
        this.sensors.ph,
        this.sensors.temperature,
        this.sensors.nitrogen,
        this.sensors.phosphorus,
        this.sensors.potassium
      );
      if (h) {
        this.sensors.healthScore = h.score;
      }
    } else {
      this.sensors.healthScore = null;
    }

    this.broadcast('sensorUpdate', this.sensors);
  }

  // Trigger manual simulation of sensor readings fluctuating
  startSimulation() {
    // Check IoT hardware status every 1.5 seconds for instant real-time reaction
    setTimeout(() => this.checkIotHealth(), 300);
    setInterval(() => this.checkIotHealth(), 1500);

    setInterval(() => {
      if (!this.isLoggedIn || this.sensors.connection === 'offline') return;
      if (this.iotConnected) return; // Do not overwrite real connected sensor readings!
      if (this.sensors.moisture === null) return; // Wait until user inputs data via Live Soil Test or Wi-Fi

      // Small natural fluctuating changes (only active when no real hardware probe is connected)
      const moistureDelta = (Math.random() - 0.5) * 0.4;
      const tempDelta = (Math.random() - 0.5) * 0.2;
      const phDelta = (Math.random() - 0.5) * 0.02;

      const newMoisture = Math.max(10, Math.min(95, +(this.sensors.moisture + moistureDelta).toFixed(1)));
      const newTemp = Math.max(15, Math.min(45, +(this.sensors.temperature + tempDelta).toFixed(1)));
      const newPh = Math.max(3.5, Math.min(9.5, +(this.sensors.ph + phDelta).toFixed(2)));

      this.sensors.temperature = newTemp;
      this.sensors.ph = newPh;

      // Updating moisture via updateSensor triggers evaluateAllSensors smoothly
      this.updateSensor('moisture', newMoisture);

      // Recalculate dynamic Soil Health Index with fluctuations
      const h = window.calculateSoilHealth(newMoisture, newPh, newTemp, this.sensors.nitrogen, this.sensors.phosphorus, this.sensors.potassium);
      if (h) this.sensors.healthScore = h.score;

      this.sensors.lastUpdated = new Date();
      this.broadcast('sensorUpdate', this.sensors);
    }, 4000);
  }

  // Add notification to feed
  addAlert(type, key, msgEn, msgBn) {
    if (this.alerts.some(a => a.key === key && !a.read)) return;
    
    const newAlert = {
      id: 'a_' + Date.now(),
      type,
      key,
      messageEn: msgEn,
      messageBn: msgBn,
      timestamp: new Date(),
      read: false
    };
    
    this.alerts.unshift(newAlert);
    this.triggerToast(type, msgEn, msgBn);
    this.broadcast('alertsUpdate', this.alerts);
  }

  // Dismiss an alert with persistent per-metric state management (Prevents dismissal loop)
  dismissAlert(id) {
    const alert = this.alerts.find(a => a.id === id);
    if (alert) {
      const m = alert.metric || (alert.key ? alert.key.split('_')[0] : 'moisture');
      const stateVal = alert.subType || alert.type;
      this.dismissedStates[m] = stateVal;
      if (m === 'moisture') {
        this.moistureDismissedState = stateVal;
      }
      try {
        localStorage.setItem('cropy_dismissed_states', JSON.stringify(this.dismissedStates));
      } catch (_) {}

      // Persist dismissal to database (soil_data.db) if dbId exists
      if (alert.dbId && window.soilApi && window.soilApi.dismissAlert) {
        window.soilApi.dismissAlert(alert.dbId).catch(() => {});
      }
    }
    this.alerts = this.alerts.filter(a => a.id !== id);
    this.broadcast('alertsUpdate', this.alerts);
    this._syncAlertsUI();
  }

  // Clear all alerts with persistent state management (Prevents dismissal loop)
  clearAllAlerts() {
    this.alerts.forEach(a => {
      const m = a.metric || (a.key ? a.key.split('_')[0] : 'moisture');
      const stateVal = a.subType || a.type;
      this.dismissedStates[m] = stateVal;
      if (a.dbId && window.soilApi && window.soilApi.dismissAlert) {
        window.soilApi.dismissAlert(a.dbId).catch(() => {});
      }
    });
    this.moistureDismissedState = this.dismissedStates['moisture'] || null;
    try {
      localStorage.setItem('cropy_dismissed_states', JSON.stringify(this.dismissedStates));
    } catch (_) {}

    this.alerts = [];
    if (window.soilApi && window.soilApi.clearAlerts) {
      window.soilApi.clearAlerts().catch(() => {});
    }
    this.broadcast('alertsUpdate', this.alerts);
    this._syncAlertsUI();
  }
}

// Instantiate globally
window.appState = new AppStateManager();
// Initial setup of root element theme
window.appState.setTheme(window.appState.theme);
// Start simulating live data
window.appState.startSimulation();
