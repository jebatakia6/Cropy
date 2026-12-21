// Live Soil Test Page (Integrated from "jeba" project's LiveSoilTest.jsx & Cropy base)
//
// Features:
// 1. Real-time Wi-Fi (ESP32/ESP8266/Arduino HTTP) & Serial COM Telemetry streaming
// 2. Arduino IDE Wi-Fi Setup Modal (Local IP, Ingestion URL, Copy button, Test ping, ESP32/ESP8266 Sketch)
// 3. Manual Soil Data Input Modal with Bangladeshi regional soil presets (Alluvial, Clayey Boro, Sandy, Acidic Tea, Saline)
// 4. Start Live Soil Test -> Outlier IQR filtering + Balanced median/mean calculation -> Stop & Analyze
// 5. Automatic Gemini AI Crop Advisory & Diagnostic report generation
// 6. Publication-grade PDF Report preview and download
// 7. Drag-and-drop CSV field dataset parsing and batch advisory
// 8. Recent test sessions archive table

function renderLiveTestPage(container) {
  if (!container) return;

  const api = window.soilApi;
  const lang = window.appState.language;
  const L = (en, bn) => (lang === 'bn' ? bn : en);
  const toast = (type, en, bn) => window.appState.triggerToast(type, en, bn || en);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

  const DISTRICTS = ['Dhaka', 'Bogura', 'Rajshahi', 'Rangpur', 'Mymensingh', 'Sylhet',
                     'Chittagong', 'Khulna', 'Barishal', 'Comilla', 'Jessore', 'Dinajpur'];
  const OFFLINE_MSG = L('Backend is not reachable. Start it with: python app.py',
                        'ব্যাকেন্ডের সাথে সংযোগ হচ্ছে না। চালু করুন: python app.py');

  const PRESETS = [
    { label: 'Alluvial Loam', icon: '🌱', desc: L('Brahmaputra / Ganges floodplain', 'ব্রহ্মপুত্র/গঙ্গা প্লাবনভূমি পলি মাটি'), values: { moisture: 65.0, ph: 6.8, temperature: 26.0, n: 85.0, p: 45.0, k: 55.0 } },
    { label: 'Clayey Boro Soil', icon: '🌾', desc: L('Haor & low-lying winter rice paddy', 'হাওর ও নিচু জমির বোরো ধান উপযোগী এঁটেল মাটি'), values: { moisture: 82.0, ph: 6.2, temperature: 24.0, n: 110.0, p: 35.0, k: 70.0 } },
    { label: 'Sandy Loam', icon: '🥔', desc: L('Char land & winter tubers (Potato, Wheat)', 'চরের বেলে দোআঁশ (আলু, গম, রবিশস্য)'), values: { moisture: 42.0, ph: 7.1, temperature: 28.0, n: 55.0, p: 28.0, k: 40.0 } },
    { label: 'Acidic Tea Soil', icon: '🌿', desc: L('Surma-Kushiyara hilly loam (Sylhet)', 'সুরমা-কুশিয়ারা পাহাড়ি অম্লীয় চা মাটি (সিলেট)'), values: { moisture: 68.0, ph: 5.2, temperature: 23.0, n: 90.0, p: 30.0, k: 60.0 } },
    { label: 'Coastal Saline Loam', icon: '🌊', desc: L('Khulna / Satkhira tidal saline soil', 'খুলনা/সাতক্ষীরা উপকূলীয় লবণাক্ত মাটি'), values: { moisture: 75.0, ph: 7.8, temperature: 27.0, n: 48.0, p: 22.0, k: 65.0 } },
  ];

  // ---- state survives language/theme re-renders and page switches ----
  const S = (window._liveTestState = window._liveTestState || {
    status: 'idle',            // idle | testing | completed
    session: null,
    lastSeq: 0,
    series: [],                // last 25 packets for the chart
    reading: null,
    mode: null,                // simulated | hardware | wifi
    serialError: null,
    serialPort: null,
    results: null,             // response of /stop or /manual-input
    advice: null,
    city: 'Dhaka',
    error: '',
    warn: '',
    sessions: [],
    networkInfo: null,
    csv: { name: '', rows: [], stats: null, advice: null, error: '', loading: false },
  });

  // ---- timers ----
  function clearTimers() {
    const T = window._liveTestTimers;
    if (T) { clearInterval(T.poll); clearInterval(T.tick); }
    window._liveTestTimers = null;
  }
  clearTimers();
  if (window._liveChart) { try { window._liveChart.destroy(); } catch (_) {} window._liveChart = null; }

  const $ = (id) => container.querySelector('#' + id);
  const fmtTimer = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  const elapsed = () => (S.session ? Math.max(0, Math.floor((Date.now() - Date.parse(S.session.start_time)) / 1000)) : 0);

  // ===================================================================== UI pieces
  function modeBannerHtml() {
    const mode = S.mode;
    if (mode === 'wifi') {
      return `<div class="p-3.5 rounded-2xl bg-sky-500/10 border border-sky-500/30 text-xs font-bold text-sky-400 flex items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <span class="w-2.5 h-2.5 rounded-full bg-sky-400 animate-ping"></span>
          <span>${L('📡 Real-time Wi-Fi Telemetry streaming from Arduino/ESP32 node', '📡 আর্ডুইনো/ESP32 নোড থেকে লাইভ ওয়াই-ফাই টেলিমেট্রি প্রবাহিত হচ্ছে')}</span>
        </div>
        <button id="lt-banner-wifi-btn" class="px-2.5 py-1 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 text-[11px] text-sky-300 font-extrabold transition-smooth">
          ${L('Wi-Fi Settings', 'ওয়াই-ফাই সেটিংস')}
        </button>
      </div>`;
    }
    if (mode === 'hardware') {
      return `<div class="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-xs font-bold text-emerald-400 flex items-center gap-2">
        <span class="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-ping"></span>
        ${L('Hardware probe connected', 'হার্ডওয়্যার প্রোব সংযুক্ত')}${S.serialPort ? ' (' + esc(S.serialPort) + ')' : ''}
      </div>`;
    }
    if (mode === 'simulated') {
      return `<div class="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-xs font-semibold text-amber-400 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div class="flex items-start gap-2">
          <span class="text-base">⚠️</span>
          <span><strong>${L('SIMULATED TELEMETRY FALLBACK', 'সিমুলেটেড টেলিমেট্রি মোড')}</strong> —
          ${L('No physical probe or Wi-Fi stream detected. Showing dynamic simulated data for testing.',
              'কোনো ফিজিক্যাল প্রোব বা ওয়াই-ফাই সংকেত না পাওয়ায় ডেমো সিমুলেশন দেখানো হচ্ছে।')}
          ${S.serialError ? `<br><span class="opacity-80">${esc(S.serialError)}</span>` : ''}</span>
        </div>
        <button id="lt-banner-setup-btn" class="shrink-0 px-3 py-1.5 rounded-xl border border-amber-500/40 text-amber-300 hover:bg-amber-500/20 text-xs font-extrabold transition-smooth">
          📡 ${L('Setup Arduino Wi-Fi', 'ওয়াই-ফাই সেটআপ করুন')}
        </button>
      </div>`;
    }
    return '';
  }

  function controlsHtml() {
    if (S.status === 'idle') {
      return `
        <div class="flex flex-wrap items-center gap-2.5">
          <button id="lt-start" class="px-5 py-2.5 bg-emerald-500 hover:bg-emerald-600 text-white rounded-xl text-xs font-bold shadow-md shadow-emerald-500/20 transition-smooth flex items-center gap-2">
            <span>▶</span> ${L('Start Live Soil Test', 'লাইভ পরীক্ষা শুরু')}
          </button>
          <button id="lt-manual-btn" class="px-4 py-2.5 border border-emerald-500/40 text-emerald-500 hover:bg-emerald-500/10 rounded-xl text-xs font-bold transition-smooth flex items-center gap-1.5">
            <span>🎛️</span> ${L('Manual Soil Data Input', 'ম্যানুয়াল ডেটা ইনপুট')}
          </button>
          <button id="lt-wifi-btn" class="px-4 py-2.5 border border-sky-500/40 text-sky-500 hover:bg-sky-500/10 rounded-xl text-xs font-bold transition-smooth flex items-center gap-1.5">
            <span>📡</span> ${L('Arduino Wi-Fi Setup', 'আর্ডুইনো ওয়াই-ফাই')}
          </button>
        </div>`;
    }
    if (S.status === 'testing') {
      return `
        <div class="flex flex-wrap items-center gap-2.5">
          <div class="px-3.5 py-2 rounded-xl border border-[var(--border-card)] font-mono font-bold text-xs text-emerald-500 bg-emerald-500/5">
            ⏱ <span id="lt-timer">${fmtTimer(elapsed())}</span>
          </div>
          <button id="lt-stop" class="px-5 py-2.5 bg-red-500 hover:bg-red-600 text-white rounded-xl text-xs font-bold shadow-md shadow-red-500/20 transition-smooth flex items-center gap-1.5">
            <span>■</span> ${L('Stop & Analyze', 'থামান ও বিশ্লেষণ')}
          </button>
          <button id="lt-wifi-btn" class="px-3.5 py-2 border border-sky-500/40 text-sky-500 hover:bg-sky-500/10 rounded-xl text-xs font-bold transition-smooth flex items-center gap-1.5">
            <span>📡</span> ${L('Wi-Fi Info', 'ওয়াই-ফাই তথ্য')}
          </button>
        </div>`;
    }
    return `
      <div class="flex flex-wrap items-center gap-2">
        <button id="lt-manual-btn" class="px-3.5 py-2 border border-emerald-500/40 text-emerald-500 hover:bg-emerald-500/10 rounded-xl text-xs font-bold transition-smooth flex items-center gap-1.5">
          <span>🎛️</span> ${L('Manual Soil Input', 'ম্যানুয়াল ইনপুট')}
        </button>
        <button id="lt-new" class="px-4 py-2 bg-emerald-500 hover:bg-emerald-600 text-white rounded-xl text-xs font-bold shadow-sm transition-smooth flex items-center gap-1.5">
          <span>↺</span> ${L('New Soil Test', 'নতুন পরীক্ষা')}
        </button>
        <button id="lt-wifi-btn" class="px-3.5 py-2 border border-sky-500/40 text-sky-500 hover:bg-sky-500/10 rounded-xl text-xs font-bold transition-smooth flex items-center gap-1.5">
          <span>📡</span> ${L('Arduino Wi-Fi', 'আর্ডুইনো ওয়াই-ফাই')}
        </button>
      </div>`;
  }

  function plantHtml() {
    return `
      <div class="glass-card rounded-3xl p-6 flex flex-col items-center text-center border border-emerald-500/20">
        <div class="w-36 h-36">
          <svg viewBox="0 0 200 200" class="w-full h-full overflow-visible" xmlns="http://www.w3.org/2000/svg">
            <style>
              @keyframes ltSway{0%,100%{transform:rotate(-5deg)}50%{transform:rotate(5deg)}}
              @keyframes ltLeafL{0%,100%{transform:rotate(-10deg) scale(1)}50%{transform:rotate(12deg) scale(1.08)}}
              @keyframes ltLeafR{0%,100%{transform:rotate(10deg) scale(1)}50%{transform:rotate(-12deg) scale(1.08)}}
              @keyframes ltBounce{0%,100%{transform:translateY(0)}50%{transform:translateY(-8px)}}
              @keyframes ltBlink{0%,90%,100%{transform:scaleY(1)}95%{transform:scaleY(.1)}}
              .lt-root{animation:ltBounce 2s ease-in-out infinite;transform-origin:bottom center}
              .lt-stem{animation:ltSway 2.2s ease-in-out infinite;transform-origin:100px 145px}
              .lt-ll{animation:ltLeafL 2s ease-in-out infinite;transform-origin:100px 90px}
              .lt-lr{animation:ltLeafR 2.3s ease-in-out infinite;transform-origin:100px 80px}
              .lt-eye{animation:ltBlink 3.5s infinite;transform-origin:center}
            </style>
            <g class="lt-root">
              <path d="M70,140 L130,140 L122,185 Q100,192 78,185 Z" fill="#d97706" stroke="#b45309" stroke-width="3"/>
              <rect x="65" y="132" width="70" height="12" rx="4" fill="#f59e0b" stroke="#b45309" stroke-width="2.5"/>
              <circle cx="90" cy="158" r="3" fill="#451a03" class="lt-eye"/><circle cx="110" cy="158" r="3" fill="#451a03" class="lt-eye"/>
              <path d="M96,166 Q100,172 104,166" fill="none" stroke="#451a03" stroke-width="2.5" stroke-linecap="round"/>
              <g class="lt-stem">
                <path d="M100,135 Q102,100 100,65" fill="none" stroke="#10b981" stroke-width="6" stroke-linecap="round"/>
                <g class="lt-ll"><path d="M100,95 C75,90 60,65 72,50 C88,60 98,82 100,95 Z" fill="#34d399" stroke="#059669" stroke-width="2"/></g>
                <g class="lt-lr"><path d="M100,80 C125,75 140,50 128,35 C112,45 102,67 100,80 Z" fill="#10b981" stroke="#047857" stroke-width="2"/></g>
                <circle cx="100" cy="62" r="6" fill="#6ee7b7" stroke="#059669" stroke-width="1.5"/>
              </g>
            </g>
          </svg>
        </div>
        <div class="mt-1 px-4 py-1.5 rounded-full bg-emerald-500/15 text-emerald-500 font-bold text-xs animate-pulse border border-emerald-500/30">
          ✨ ${L('Sampling in progress... keep probe submerged in soil', 'নমুনা সংগ্রহ চলছে... সেন্সর মাটিতে রাখুন')}
        </div>
        <p class="text-[11px] text-[var(--text-muted)] mt-2 max-w-md">
          ${L('Sampling live moisture, pH and temperature. When values stabilize on your plot, press "Stop & Analyze" to compute balanced metrics.',
              'লাইভ আর্দ্রতা, pH ও তাপমাত্রা নেওয়া হচ্ছে। মান স্থির হলে "থামান ও বিশ্লেষণ করুন" চাপুন।')}
        </p>
      </div>`;
  }

  function gaugeCard(id, emoji, bg, label, unit, defaultTag) {
    return `
      <div class="glass-card p-5 rounded-3xl transition-all duration-300 hover:shadow-lg">
        <div class="flex items-center justify-between">
          <span class="text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wider">${label}</span>
          <div class="w-8 h-8 rounded-lg ${bg} flex items-center justify-center text-base">${emoji}</div>
        </div>
        <div class="mt-3 flex items-baseline justify-between">
          <span id="lt-${id}" class="text-3xl font-black text-[var(--text-main)] transition-all duration-300">--</span>
          <span id="lt-${id}-tag" class="text-[10px] font-bold px-2 py-0.5 rounded-full border border-[var(--border-card)] text-[var(--text-muted)]">${defaultTag}</span>
        </div>
        <div class="w-full h-2 rounded-full bg-gray-300/30 mt-3 overflow-hidden">
          <div id="lt-${id}-bar" class="h-2 rounded-full ${bg.replace('/10', '')} transition-all duration-500" style="width:0%"></div>
        </div>
        <span class="hidden" data-unit="${unit}"></span>
      </div>`;
  }

  const cropMapBn = {
    'Brinjal': 'বেগুন (Brinjal)',
    'Rice (Boro)': 'বোরো ধান (Boro Rice)',
    'Rice (Aman)': 'আমন ধান (Aman Rice)',
    'Wheat': 'গম (Wheat)',
    'Potato': 'গোল আলু (Potato)',
    'Tomato': 'টমেটো (Tomato)',
    'Maize': 'ভুট্টা (Maize)',
    'Mustard': 'সরিষা (Mustard)',
    'Jute': 'পাট (Jute)',
    'Lentil (Mosur)': 'মসুর ডাল (Lentil)',
    'Cotton': 'তুলা (Cotton)',
    'Sugarcane': 'আখ (Sugarcane)',
    'Chili': 'মরিচ (Chili)',
    'Watermelon': 'তরমুজ (Watermelon)'
  };

  function translateFertVal(val) {
    if (!val || lang !== 'bn') return val;
    return String(val)
      .replace(/kg\/bigha in 2-3 split top dressings/gi, 'কেজি/বিঘা (২-৩ কিস্তিতে উপরি প্রয়োগ)')
      .replace(/kg\/bigha as basal dose during final land preparation/gi, 'কেজি/বিঘা (জমি তৈরির শেষ চাষে বেসাল ডোজ)')
      .replace(/kg\/bigha in split doses/gi, 'কেজি/বিঘা (কিস্তিতে প্রয়োগ)')
      .replace(/250-300 kg\/bigha well-rotted cow dung or tricho-compost/gi, '২৫০-৩০০ কেজি/বিঘা পচা গোবর সার বা ট্রাইকো-কম্পোস্ট')
      .replace(/kg\/bigha/gi, 'কেজি/বিঘা');
  }

  function translateIrrigStatus(status) {
    if (!status || lang !== 'bn') return status;
    if (status.includes('Moderate Scheduled Irrigation')) return 'পরিমিত নির্ধারিত সেচ';
    if (status.includes('Immediate Watering Needed')) return 'অবিলম্বে সেচ প্রয়োগ আবশ্যক';
    if (status.includes('No Irrigation Needed (Field Saturated)')) return 'সেচ অপ্রয়োজনীয় (মাটি স্যাচুরেটেড)';
    if (status.includes('No Irrigation Needed (Rain Likely)')) return 'সেচের প্রয়োজন নেই (বৃষ্টির প্রবল সম্ভাবনা)';
    return status;
  }

  function translateIrrigAdvice(adv) {
    if (!adv || lang !== 'bn') return adv;
    if (adv.includes('adequate')) {
      return adv.replace(/Soil moisture is adequate \(([\d\.]+)%\)\. Maintain field capacity and check the rain probability \(([\d\.]+)%\) before the next irrigation cycle\./i,
                         'মাটির আর্দ্রতা সন্তোষজনক ($1%)। মাটির স্বাভাবিক রস ধরে রাখুন এবং পরবর্তী সেচ চক্রের পূর্বে বৃষ্টির সম্ভাবনা ($2%) পর্যবেক্ষণ করুন।');
    }
    if (adv.includes('Soil moisture is low') && adv.includes('rain')) {
      return 'মাটিতে আর্দ্রতার ঘাটতি রয়েছে, তবে বৃষ্টির সম্ভাবনা থাকায় প্রাকৃতিক বৃষ্টির সুবিধা পেতে পাম্প চালানো সাময়িক স্থগিত রাখুন।';
    }
    if (adv.includes('Soil moisture is low')) {
      return 'মাটিতে আর্দ্রতার ঘাটতি রয়েছে। গাছের ঢলে পড়া রোধ করতে সকাল বা শেষ বিকেলে হালকা সেচ (২-৩ সেমি) প্রদান করুন।';
    }
    if (adv.includes('Soil moisture is very high')) {
      return 'মাটিতে আর্দ্রতার পরিমাণ অতিরিক্ত বেশি। জলাবদ্ধতা ও শিকড় পচন রোধে মাঠের পানি নিষ্কাশন নালা পরিষ্কার রাখুন।';
    }
    return adv;
  }

  function translateRiskWarning(w) {
    if (!w || lang !== 'bn') return w;
    if (w.includes('late-blight')) return 'নাবী ধসা বা লেট-ব্লাইটের ঝুঁকি বেশি (ভেজা ও ঠান্ডা আবহাওয়া)। কৃষি কর্মকর্তার পরামর্শ অনুযায়ী ছত্রাকনাশক স্প্রে করুন।';
    if (w.includes('Humidity above 80%')) return 'বাতাসের আর্দ্রতা ৮০% এর বেশি হওয়ায় ছত্রাকজনিত রোগ (ব্লাইট, ব্লাস্ট) দেখা দিতে পারে। খেত নিয়মিত পর্যবেক্ষণ করুন।';
    if (w.includes('Soil is acidic')) return w.replace(/Soil is acidic \(pH ([\d\.]+)\)\. Liming \(dolomite\) is usually advised before the next sowing\./i, 'মাটি অম্লীয় (pH $1)। পরবর্তী ফসল বপনের পূর্বে ডলোমাইট বা চুন প্রয়োগ করার পরামর্শ দেওয়া হচ্ছে।');
    if (w.includes('Soil tends alkaline')) return w.replace(/Soil tends alkaline \(pH ([\d\.]+)\)\. Gypsum and organic compost can improve micronutrient uptake\./i, 'মাটি ক্ষারীয় প্রবণতার (pH $1)। জিপসাম ও জৈব সার প্রয়োগের মাধ্যমে মাইক্রোনিউট্রিয়েন্ট গ্রহণ ক্ষমতা বাড়ান।');
    if (w.includes('Conditions look stable')) return 'মাটির অবস্থা স্থিতিশীল রয়েছে। নিয়মিত পোকা-মাকড় পর্যবেক্ষণ অব্যাহত রাখুন।';
    return w;
  }

  function getPhInterp(ph) {
    if (ph == null) return '-';
    if (lang === 'bn') {
      if (ph >= 6.0 && ph <= 7.3) return 'চমৎকার নিরপেক্ষ pH (পুষ্টি গ্রহণের আদর্শ স্তর)';
      if (ph < 5.5) return 'তীব্র অম্লীয় মাটি (চুন/ডলোমাইট প্রয়োগ প্রয়োজন)';
      if (ph < 6.0) return 'সামান্য অম্লীয় মাটি (সহনশীল)';
      if (ph > 8.0) return 'তীব্র ক্ষারীয় মাটি';
      return 'সামান্য ক্ষারীয় মাটি';
    }
    if (ph >= 6.0 && ph <= 7.3) return 'Optimal Neutral';
    if (ph < 6.0) return 'Slightly Acidic';
    return 'Slightly Alkaline';
  }

  function adviceHtml(a, accent) {
    if (!a) return '';
    const fp = a.fertilizer_plan || {};
    const fp_bn = a.fertilizer_plan_bn || {};
    const ip = a.irrigation_plan || {};
    const ip_bn = a.irrigation_plan_bn || {};
    const w = a.weather_summary || {};

    const cropName = lang === 'bn' ? (a.recommended_crop_bn || cropMapBn[a.recommended_crop] || a.recommended_crop) : a.recommended_crop;

    const fertRows = [
      ['Urea (N)', lang === 'bn' ? (fp_bn.urea || translateFertVal(fp.urea)) : fp.urea],
      ['TSP (P)', lang === 'bn' ? (fp_bn.tsp || translateFertVal(fp.tsp)) : fp.tsp],
      ['MoP (K)', lang === 'bn' ? (fp_bn.mop || translateFertVal(fp.mop)) : fp.mop],
      [L('Organic compost', 'জৈব সার'), lang === 'bn' ? (fp_bn.organic_compost || translateFertVal(fp.organic_compost)) : fp.organic_compost]
    ]
      .filter(r => r[1])
      .map(r => `<div class="flex justify-between gap-3 p-2 rounded-lg border border-[var(--border-card)] text-xs"><span class="font-bold text-${accent}-500 shrink-0">${esc(r[0])}</span><span class="text-[var(--text-main)] text-right font-medium">${esc(r[1])}</span></div>`)
      .join('');

    const rawWarns = lang === 'bn' ? (a.risk_warnings_bn || (a.risk_warnings || []).map(translateRiskWarning)) : (a.risk_warnings || []);
    const warns = rawWarns.map(x => `<li>${esc(x)}</li>`).join('');

    const reasoningText = lang === 'bn'
      ? (a.reasoning_bn || `${cropName} আপনার বর্তমান মাটির উপাত্ত ও আর্দ্রতা-pH-তাপমাত্রার সাথে ডেটাসেটের সবচেয়ে উপযুক্ত ও মানানসই ফসল হিসেবে নির্বাচিত হয়েছে। সারের মাত্রা এই ফসলের স্থানীয় গড় পুষ্টি চাহিদার ভিত্তিতে তৈরি করা হয়েছে।`)
      : a.reasoning;

    const irrigStatus = lang === 'bn' ? (ip_bn.status || translateIrrigStatus(ip.status)) : ip.status;
    const irrigAdvice = lang === 'bn' ? (ip_bn.advice || translateIrrigAdvice(ip.advice)) : ip.advice;

    const methodLabel = lang === 'bn'
      ? (a.method_label_bn || (a.method === 'gemini' ? 'গুগল জেমিনাই এআই মডেল' : 'ফিল্ড ডেটাসেট পরিসংখ্যান মিল'))
      : a.method_label;

    const disclaimerText = lang === 'bn'
      ? (a.disclaimer_bn || 'শুধুমাত্র নির্দেশনামূলক পরামর্শ। উল্লেখিত সারের মাত্রা প্রতি বিঘা (৩৩ শতক) জমির নমুনা ডেটাসেট ও এআই মডেল ভিত্তিক, কোনো সার্টিফাইড ল্যাব প্রেসক্রিপশন নয়। জমিতে সার প্রয়োগের পূর্বে আপনার নিকটস্থ উপজেলা কৃষি কর্মকর্তার সাথে পরামর্শ করে নিন।')
      : a.disclaimer;

    return `
      <div class="glass-card rounded-3xl p-6 border border-${accent}-500/30 space-y-5">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[var(--border-card)]">
          <div class="flex items-center gap-3">
            <div class="w-12 h-12 rounded-2xl bg-${accent}-500 text-white flex items-center justify-center text-2xl shadow-md">🌱</div>
            <div>
              <span class="text-[10px] font-extrabold text-${accent}-500 uppercase tracking-wider block">${L('Suggested crop', 'প্রস্তাবিত ফসল')}</span>
              <h3 class="text-2xl font-black text-[var(--text-main)]">${esc(cropName)}</h3>
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            ${a.fit_score != null ? `<span class="px-3 py-1.5 rounded-full bg-${accent}-500/15 text-${accent}-500 text-xs font-extrabold">${esc(a.fit_score)}% ${L('fit score', 'ফিট স্কোর')}</span>` : ''}
            <span class="px-3 py-1.5 rounded-full border border-[var(--border-card)] text-[10px] font-bold text-[var(--text-muted)]" title="${esc(methodLabel)}">${a.method === 'gemini' ? '✨ Google Gemini AI' : '📊 ' + L('Dataset match', 'ডেটাসেট মিল')}</span>
          </div>
        </div>
        ${a.note ? `<p class="text-[11px] font-semibold text-amber-400 bg-amber-500/10 border border-amber-500/20 rounded-xl px-3 py-2">${esc(a.note)}</p>` : ''}
        <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div class="p-4 rounded-2xl bg-gray-100/50 dark:bg-emerald-950/10 space-y-2">
            <span class="text-[10px] font-bold text-[var(--text-muted)] uppercase block">${L('Reasoning & Suitability', 'যৌক্তিকতা ও উপযোগিতা')}</span>
            <p class="text-xs text-[var(--text-main)] leading-relaxed">${esc(reasoningText)}</p>
          </div>
          <div class="p-4 rounded-2xl bg-gray-100/50 dark:bg-emerald-950/10 space-y-2">
            <span class="text-[10px] font-bold text-[var(--text-muted)] uppercase block">${L('Fertiliser plan (indicative)', 'সার প্রয়োগ নির্দেশিকা')}</span>
            <div class="space-y-1.5">${fertRows}</div>
          </div>
          <div class="p-4 rounded-2xl bg-gray-100/50 dark:bg-emerald-950/10 space-y-2">
            <span class="text-[10px] font-bold text-[var(--text-muted)] uppercase block">${L('Irrigation scheduling', 'সেচ পরিকল্পনা')}</span>
            <span class="inline-block px-2 py-0.5 rounded bg-blue-500/10 text-blue-500 text-[10px] font-bold">${esc(irrigStatus)}</span>
            <p class="text-xs text-[var(--text-main)] leading-relaxed mt-1">${esc(irrigAdvice)}</p>
          </div>
        </div>
        ${warns ? `<div class="p-3 rounded-xl bg-amber-500/5 border border-amber-500/20"><span class="text-[10px] font-bold text-amber-500 uppercase block mb-1">${L('Agronomic warnings', 'সতর্কতা')}</span><ul class="list-disc pl-4 text-xs text-[var(--text-main)] space-y-0.5">${warns}</ul></div>` : ''}
        <p class="text-[10px] text-[var(--text-muted)] leading-relaxed">
          ${w.city ? `${L('Weather used', 'ব্যবহৃত আবহাওয়া')}: ${esc(w.city)}, ${esc(w.temperature)}°C, ${L('rain', 'বৃষ্টি')} ${esc(w.rainfall_probability)}% — ${esc(w.source_label)}${w.is_estimate ? ' ⚠️' : ''}<br>` : ''}
          ${esc(disclaimerText)}
        </p>
      </div>`;
  }

  function resultsHtml() {
    const r = S.results;
    if (!r) return '';
    const m = r.balanced_metrics || {};
    const empty = m.moisture == null;
    const sim = r.session && r.session.mode === 'simulated';
    const isManual = r.session && r.session.mode === 'manual_entry';
    return `
      <div class="glass-card rounded-3xl p-6 border border-emerald-500/30 space-y-5">
        <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-[var(--border-card)]">
          <div>
            <div class="flex items-center gap-2 mb-1 flex-wrap">
              <span class="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-500 text-[10px] font-extrabold uppercase tracking-wider">${L('Test complete', 'পরীক্ষা সম্পন্ন')}</span>
              ${isManual ? `<span class="px-2 py-0.5 rounded bg-sky-500/15 text-sky-400 text-[10px] font-extrabold uppercase">${L('Manual calibrated entry', 'ম্যানুয়াল এন্ট্রি')}</span>`
                : sim ? `<span class="px-2 py-0.5 rounded bg-amber-500/15 text-amber-400 text-[10px] font-extrabold uppercase">${L('Simulated data', 'সিমুলেটেড ডেটা')}</span>`
                : `<span class="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400 text-[10px] font-extrabold uppercase">${L('Live Sensor Feed', 'লাইভ সেন্সর')}</span>`}
              <span class="text-[11px] font-mono text-[var(--text-muted)]">${esc(r.session && r.session.session_code)}</span>
            </div>
            <h2 class="text-xl font-black text-[var(--text-main)]">${L('Balanced Soil Test Results', 'ভারসাম্যপূর্ণ মাটি পরীক্ষার ফলাফল')}</h2>
            <p class="text-[11px] text-[var(--text-muted)] mt-1 max-w-xl">
              ${empty ? esc(r.message)
                : L(`${r.total_samples || 1} samples processed; IQR filtered and stabilized metrics locked.`,
                    `${r.total_samples || 1}টি নমুনা প্রক্রিয়াজাত করে ভারসাম্যপূর্ণ মান নিশ্চিত করা হয়েছে।`)}
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <select id="lt-city" class="px-2.5 py-2 rounded-xl border border-[var(--border-card)] bg-transparent text-[var(--text-main)] text-xs font-bold focus:outline-none" title="${L('District for weather context', 'আবহাওয়ার জন্য জেলা')}">
              ${DISTRICTS.map(d => `<option value="${d}" class="text-black" ${d === S.city ? 'selected' : ''}>${d}</option>`).join('')}
            </select>
            <button id="lt-advice" ${empty ? 'disabled' : ''} class="px-4 py-2 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-40 text-white rounded-xl text-xs font-bold transition-smooth">🧠 ${L('Generate Advisory', 'পরামর্শ তৈরি করুন')}</button>
            <button data-dl="csv" class="px-3 py-2 border border-[var(--border-card)] hover:bg-emerald-500/10 text-[var(--text-main)] rounded-xl text-xs font-bold transition-smooth">📄 CSV</button>
            
            <!-- PDF Preview (EN / বাং) -->
            <div class="inline-flex rounded-xl border border-[var(--border-card)] overflow-hidden">
              <button id="lt-preview-en" class="px-2.5 py-2 hover:bg-emerald-500/10 text-[var(--text-main)] text-xs font-bold transition-smooth" title="Preview English PDF">👁 EN</button>
              <button id="lt-preview-bn" class="px-2.5 py-2 hover:bg-emerald-500/10 text-[var(--text-main)] text-xs font-bold transition-smooth border-l border-[var(--border-card)]" title="বাংলা প্রিভিউ দেখুন">👁 বাং</button>
            </div>

            <!-- Dual PDF Download (English and Bangla) -->
            <div class="inline-flex rounded-xl shadow-sm overflow-hidden border border-[var(--border-card)]">
              <button data-dl="pdf" data-pdf-lang="en" class="px-3 py-2 bg-blue-500 hover:bg-blue-600 text-white text-xs font-bold transition-smooth flex items-center gap-1.5" title="Download Official English PDF Report">
                ⬇ PDF (EN)
              </button>
              <button data-dl="pdf" data-pdf-lang="bn" class="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-smooth border-l border-white/20 flex items-center gap-1.5" title="বাংলা ভাষায় আনুষ্ঠানিক PDF রিপোর্ট ডাউনলোড করুন">
                ⬇ PDF (বাংলা)
              </button>
            </div>
          </div>
        </div>
        ${empty ? '' : `
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div class="p-4 rounded-2xl border border-[var(--border-card)]">
            <span class="text-[10px] font-bold text-[var(--text-muted)] uppercase block">${L('Balanced soil moisture', 'ভারসাম্যপূর্ণ আর্দ্রতা')}</span>
            <div class="text-3xl font-black text-blue-500 mt-1">${m.moisture}%</div>
          </div>
          <div class="p-4 rounded-2xl border border-[var(--border-card)]">
            <span class="text-[10px] font-bold text-[var(--text-muted)] uppercase block">${L('Balanced soil pH', 'ভারসাম্যপূর্ণ pH')}</span>
            <div class="text-3xl font-black text-emerald-500 mt-1">${m.ph}</div>
            <p class="text-[10px] text-[var(--text-muted)] mt-1 font-medium">${esc(getPhInterp(m.ph))}</p>
          </div>
          <div class="p-4 rounded-2xl border border-[var(--border-card)]">
            <span class="text-[10px] font-bold text-[var(--text-muted)] uppercase block">${L('Balanced probe temperature', 'ভারসাম্যপূর্ণ তাপমাত্রা')}</span>
            <div class="text-3xl font-black text-orange-500 mt-1">${m.temperature}°C</div>
          </div>
        </div>`}
      </div>`;
  }

  function csvSectionHtml() {
    const C = S.csv;
    const st = C.stats;
    const dash = (v, suffix) => (v === null || v === undefined ? '--' : v + (suffix || ''));
    const stat = (label, val, color) => `
      <div class="p-3 rounded-2xl border border-[var(--border-card)]">
        <span class="text-[9px] font-bold text-[var(--text-muted)] uppercase block">${label}</span>
        <span class="text-lg font-black font-mono ${color}">${val}</span>
      </div>`;

    let body;
    if (!st) {
      body = `
        <div id="lt-drop" class="border-2 border-dashed border-[var(--border-card)] hover:border-emerald-500/50 rounded-3xl p-10 text-center cursor-pointer transition-smooth">
          <input id="lt-file" type="file" accept=".csv" class="hidden">
          <div class="text-4xl mb-2">⬆️</div>
          <p class="text-sm font-bold text-[var(--text-main)]">${L('Drop a CSV file here, or', 'এখানে CSV ফাইল ড্রপ করুন, অথবা')} <span class="text-emerald-500 underline">${L('browse', 'ব্রাউজ করুন')}</span></p>
          <p class="text-[11px] text-[var(--text-muted)] mt-1">${L('Needs soil moisture, pH and temperature columns. N, P, K and humidity are optional.',
                                                               'মাটির আর্দ্রতা, pH ও তাপমাত্রার কলাম দরকার। N, P, K ও আর্দ্রতা ঐচ্ছিক।')}</p>
        </div>`;
    } else {
      const head = C.headers.map(h => `<th class="px-2 py-1 text-left">${esc(h)}</th>`).join('');
      const rows = C.rows.slice(0, 8).map((r, i) =>
        `<tr class="border-t border-[var(--border-card)]"><td class="px-2 py-1 text-[var(--text-muted)]">${i + 1}</td>${C.headers.map(h => `<td class="px-2 py-1">${esc(r[h])}</td>`).join('')}</tr>`).join('');
      body = `
        <div class="space-y-4">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-gray-100/50 dark:bg-emerald-950/10">
            <div>
              <h4 class="font-bold text-sm text-[var(--text-main)]">📊 ${esc(C.name)}</h4>
              <span class="text-[11px] text-[var(--text-muted)]">${st.totalRows} ${L('data rows parsed in your browser', 'সারি আপনার ব্রাউজারে পড়া হয়েছে')}</span>
            </div>
            <button id="lt-csv-advice" ${C.loading ? 'disabled' : ''} class="px-4 py-2 bg-purple-500 hover:bg-purple-600 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition-smooth">
              ${C.loading ? L('Analysing...', 'বিশ্লেষণ চলছে...') : '🧠 ' + L('Run advisory on dataset averages', 'ডেটাসেটের গড়ে পরামর্শ নিন')}
            </button>
          </div>
          <div class="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
            ${stat(L('Avg moisture', 'গড় আর্দ্রতা'), dash(st.avgMoisture, '%'), 'text-blue-500')}
            ${stat(L('Avg pH', 'গড় pH'), dash(st.avgPh), 'text-emerald-500')}
            ${stat(L('Avg temp', 'গড় তাপমাত্রা'), dash(st.avgTemp, '°C'), 'text-orange-500')}
            ${stat('Avg N', dash(st.avgN), 'text-[var(--text-main)]')}
            ${stat('Avg P', dash(st.avgP), 'text-[var(--text-main)]')}
            ${stat('Avg K', dash(st.avgK), 'text-[var(--text-main)]')}
          </div>
          <div class="rounded-2xl border border-[var(--border-card)] overflow-hidden">
            <div class="px-3 py-2 text-[11px] font-bold text-[var(--text-muted)] bg-gray-100/50 dark:bg-emerald-950/10">
              ${L('Preview', 'প্রিভিউ')} (${Math.min(8, C.rows.length)} / ${C.rows.length})
            </div>
            <div class="overflow-x-auto"><table class="w-full text-[11px] font-mono text-[var(--text-main)]"><thead><tr><th class="px-2 py-1 text-left">#</th>${head}</tr></thead><tbody>${rows}</tbody></table></div>
          </div>
        </div>`;
    }

    return `
      <div class="glass-card rounded-3xl p-6 space-y-5">
        <div class="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-4 border-b border-[var(--border-card)]">
          <div>
            <span class="px-2 py-0.5 rounded bg-purple-500/15 text-purple-400 text-[10px] font-extrabold uppercase tracking-wider">${L('Manual CSV import', 'ম্যানুয়াল CSV ইমপোর্ট')}</span>
            <h2 class="text-lg font-black text-[var(--text-main)] mt-1">${L('Upload & analyse a field CSV', 'মাঠের CSV আপলোড ও বিশ্লেষণ')}</h2>
            <p class="text-[11px] text-[var(--text-muted)] mt-0.5 max-w-xl">${L('The file is read locally in your browser; only the averages are sent to the advisory.',
                                                                              'ফাইলটি আপনার ব্রাউজারেই পড়া হয়; শুধু গড় মানগুলো পরামর্শের জন্য পাঠানো হয়।')}</p>
          </div>
          ${st ? `<button id="lt-csv-clear" class="px-3 py-2 text-red-400 hover:bg-red-500/10 rounded-xl text-xs font-bold transition-smooth">🗑 ${L('Clear', 'মুছুন')}</button>` : ''}
        </div>
        ${body}
        ${C.error ? `<p class="text-xs font-semibold text-red-400 bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2">⚠ ${esc(C.error)}</p>` : ''}
        ${C.advice ? adviceHtml(C.advice, 'purple') : ''}
      </div>`;
  }

  function sessionsHtml() {
    const rows = S.sessions.map(s => {
      const cropName = lang === 'bn' ? (cropMapBn[s.recommended_crop] || s.recommended_crop || '—') : esc(s.recommended_crop || '—');
      const statusLabel = s.status === 'completed' ? L('Completed', 'সম্পন্ন') : L('In Progress', 'চলমান');
      const modeBadge = s.mode === 'manual_entry'
        ? `<span class="ml-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-sky-500/15 text-sky-400">${L('MANUAL', 'ম্যানুয়াল')}</span>`
        : s.mode === 'wifi'
        ? `<span class="ml-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-sky-500/15 text-sky-400">${L('WIFI', 'ওয়াই-ফাই')}</span>`
        : s.mode === 'simulated'
        ? `<span class="ml-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-gray-500/15 text-[var(--text-muted)]">${L('SIM', 'সিমুলেশন')}</span>`
        : '';

      return `
        <tr class="border-t border-[var(--border-card)]">
          <td class="px-3 py-2 font-mono text-[11px]">${esc(s.session_code)}</td>
          <td class="px-3 py-2">
            <span class="px-1.5 py-0.5 rounded text-[10px] font-bold ${s.status === 'completed' ? 'bg-emerald-500/15 text-emerald-500' : 'bg-amber-500/15 text-amber-400'}">${statusLabel}</span>
            ${modeBadge}
          </td>
          <td class="px-3 py-2">${s.total_samples ?? 0}</td>
          <td class="px-3 py-2">${s.balanced_moisture ?? '--'}% / ${s.balanced_ph ?? '--'} / ${s.balanced_temperature ?? '--'}°C</td>
          <td class="px-3 py-2 font-medium">${cropName}</td>
          <td class="px-3 py-2 text-right whitespace-nowrap">
            <div class="inline-flex items-center gap-1">
              <button data-sdl="csv" data-id="${s.id}" data-code="${esc(s.session_code)}" class="px-2 py-1 text-[10px] font-bold border border-[var(--border-card)] rounded-lg hover:bg-emerald-500/10" title="Download CSV">CSV</button>
              <button data-sdl="pdf" data-pdf-lang="en" data-id="${s.id}" data-code="${esc(s.session_code)}" class="px-1.5 py-1 text-[10px] font-bold border border-[var(--border-card)] rounded-lg hover:bg-blue-500/10 text-blue-500" title="Download English PDF">EN</button>
              <button data-sdl="pdf" data-pdf-lang="bn" data-id="${s.id}" data-code="${esc(s.session_code)}" class="px-1.5 py-1 text-[10px] font-bold border border-[var(--border-card)] rounded-lg hover:bg-emerald-500/10 text-emerald-500" title="বাংলা PDF ডাউনলোড করুন">বাং</button>
            </div>
          </td>
        </tr>`;
    }).join('');
    return `
      <div class="glass-card rounded-3xl p-6">
        <h3 class="text-sm font-extrabold uppercase text-[var(--text-main)] tracking-wider mb-3">${L('Recent test sessions', 'সাম্প্রতিক পরীক্ষা সেশন')}</h3>
        ${S.sessions.length === 0
          ? `<p class="text-xs text-[var(--text-muted)]">${L('No sessions yet. Start your first live test above.', 'এখনো কোনো সেশন নেই। উপরে প্রথম পরীক্ষা শুরু করুন।')}</p>`
          : `<div class="overflow-x-auto"><table class="w-full text-xs text-[var(--text-main)]">
              <thead><tr class="text-left text-[10px] uppercase text-[var(--text-muted)]">
                <th class="px-3 py-1">${L('Session', 'সেশন')}</th><th class="px-3 py-1">${L('Status', 'অবস্থা')}</th><th class="px-3 py-1">${L('Samples', 'নমুনা')}</th>
                <th class="px-3 py-1">${L('Moisture / pH / Temp', 'আর্দ্রতা / pH / তাপ')}</th><th class="px-3 py-1">${L('Crop', 'ফসল')}</th><th class="px-3 py-1"></th>
              </tr></thead><tbody>${rows}</tbody></table></div>`}
      </div>`;
  }

  // ===================================================================== draw
  function draw() {
    if (window._liveChart) { try { window._liveChart.destroy(); } catch (_) {} window._liveChart = null; }
    container.className = 'space-y-6 fade-in';
    container.innerHTML = `
      <!-- Header Bar -->
      <div class="glass-card p-6 rounded-3xl flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div class="flex items-center gap-2 mb-1.5 flex-wrap">
            <span class="px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500 text-[10px] font-extrabold uppercase tracking-wider">
              ${L('REAL-TIME INGESTION & INGEST', 'রিয়েল-টাইম ইনজেশন')}
            </span>
            ${S.mode === 'wifi' ? `
              <span class="px-2.5 py-0.5 rounded-full bg-sky-500/15 text-sky-400 text-[10px] font-extrabold flex items-center gap-1.5 animate-pulse border border-sky-500/30">
                <span class="w-1.5 h-1.5 rounded-full bg-sky-400"></span>
                ${L('Wi-Fi Live (Arduino IDE)', 'ওয়াই-ফাই লাইভ (আর্ডুইনো)')}
              </span>
            ` : S.mode === 'hardware' ? `
              <span class="px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 text-[10px] font-extrabold flex items-center gap-1.5 border border-emerald-500/30">
                <span class="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping"></span>
                ${L('Serial COM Port', 'সিরিয়াল COM পোর্ট')}
              </span>
            ` : `
              <span class="px-2.5 py-0.5 rounded-full bg-gray-500/15 text-[var(--text-muted)] text-[10px] font-bold">
                ${L('Wi-Fi Ready / Fallback Simulation', 'ওয়াই-ফাই প্রস্তুত / সিমুলেশন')}
              </span>
            `}
            <span class="text-[11px] text-[var(--text-muted)]">
              ${L('Wi-Fi HTTP & Bluetooth SPP Telemetry', 'ওয়াই-ফাই HTTP ও ব্লুটুথ SPP')}
            </span>
          </div>
          <h1 class="text-2xl lg:text-3xl font-extrabold text-[var(--text-main)] tracking-tight flex items-center gap-2">
            <span class="text-emerald-500">📡</span> ${L('Live Soil Probe Testing & AI Diagnosis', 'লাইভ মাটি পরীক্ষা ও AI বিশ্লেষণ')}
          </h1>
          <p class="text-xs text-[var(--text-muted)] mt-1 max-w-2xl leading-relaxed">
            ${L('Connect wireless Wi-Fi probes (ESP32/ESP8266/Arduino) or Bluetooth SPP to stream live soil moisture, pH, and temperature. Stabilized readings are locked using IQR outlier filtering.',
                'ওয়্যারলেস ওয়াই-ফাই প্রোব (ESP32/ESP8266/Arduino) বা ব্লুটুথ SPP দিয়ে লাইভ মাটির আর্দ্রতা, pH ও তাপমাত্রা স্ট্রিম করুন। অস্বাভাবিক মান ফিল্টার করে নির্ভরযোগ্য ফলাফল দেওয়া হয়।')}
          </p>
        </div>
        <div id="lt-controls">${controlsHtml()}</div>
      </div>

      <div id="lt-mode">${modeBannerHtml()}</div>
      ${S.error ? `<p class="text-xs font-semibold text-red-400 bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2">⚠ ${esc(S.error)}</p>` : ''}
      <div id="lt-warn">${S.warn ? `<p class="text-xs font-semibold text-amber-400 bg-amber-500/10 border border-amber-500/20 rounded-xl px-3 py-2">⚠ ${esc(S.warn)}</p>` : ''}</div>

      ${S.status === 'testing' ? plantHtml() : ''}

      <!-- Live Gauges Cards -->
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
        ${gaugeCard('moist', '💧', 'bg-blue-500/10', L('Live soil moisture', 'লাইভ মাটির আর্দ্রতা'), '%', L('Volumetric', 'আয়তনিক'))}
        ${gaugeCard('ph', '🧪', 'bg-emerald-500/10', L('Live soil pH', 'লাইভ মাটির pH'), '', L('Optimal Neutral', 'আদর্শ নিরপেক্ষ'))}
        ${gaugeCard('temp', '🌡️', 'bg-orange-500/10', L('Probe temperature', 'প্রোব তাপমাত্রা'), '°C', L('Rhizosphere', 'রাইজোস্ফিয়ার'))}
      </div>

      ${S.status === 'testing' ? `
      <div class="glass-card p-5 rounded-3xl">
        <div class="flex items-center justify-between pb-2 mb-3 border-b border-[var(--border-card)]">
          <div>
            <h3 class="text-sm font-bold text-[var(--text-main)]">📈 ${L('Live telemetry stream', 'লাইভ টেলিমেট্রি স্ট্রিম')}</h3>
            <p class="text-[11px] text-[var(--text-muted)]">${L('Watch readings converge and settle', 'মান স্থির হচ্ছে দেখুন')} · <span id="lt-count">0</span> ${L('samples', 'নমুনা')}</p>
          </div>
        </div>
        <div style="height:240px;position:relative"><canvas id="lt-chart"></canvas></div>
        <p id="lt-chart-note" class="hidden text-[11px] text-amber-400 mt-2">${L('Chart library did not load (offline?). Live numbers above still update.', 'চার্ট লাইব্রেরি লোড হয়নি (অফলাইন?)। উপরের সংখ্যাগুলো ঠিকই আপডেট হচ্ছে।')}</p>
      </div>` : ''}

      ${S.status === 'completed' ? resultsHtml() : ''}
      ${S.status === 'completed' && S.advice ? adviceHtml(S.advice, 'emerald') : ''}

      ${csvSectionHtml()}
      <div id="lt-sessions">${sessionsHtml()}</div>
    `;
    bind();
    updateLive();
    if (S.status === 'testing') initChart();
  }

  // ============================================================== live updates
  function setGauge(id, val, text, pct, tag) {
    const v = $('lt-' + id), b = $('lt-' + id + '-bar'), g = $('lt-' + id + '-tag');
    if (v) v.textContent = text;
    if (b) b.style.width = Math.max(0, Math.min(100, pct)) + '%';
    if (g && tag) g.textContent = tag;
  }

  function updateLive() {
    const r = S.reading;
    if (!r) return;
    const isWifi = S.mode === 'wifi';
    setGauge('moist', r.moisture, `${r.moisture}%`, r.moisture, isWifi ? 'Wi-Fi Live' : L('Volumetric', 'আয়তনিক'));
    const phOk = r.ph >= 6.0 && r.ph <= 7.3;
    setGauge('ph', r.ph, `${r.ph}`, (r.ph / 14) * 100, phOk ? L('Optimal Neutral', 'আদর্শ নিরপেক্ষ') : L('Review Acid', 'যাচাই করুন'));
    setGauge('temp', r.temp, `${r.temp}°C`, (r.temp / 50) * 100, L('Rhizosphere', 'রাইজোস্ফিয়ার'));
    const cnt = $('lt-count'); if (cnt) cnt.textContent = S.series.length;
    const m = $('lt-mode'); if (m) m.innerHTML = modeBannerHtml();
    if (window._liveChart) {
      const c = window._liveChart;
      c.data.labels = S.series.map(p => p.time);
      c.data.datasets[0].data = S.series.map(p => p.moisture);
      c.data.datasets[1].data = S.series.map(p => p.ph);
      c.data.datasets[2].data = S.series.map(p => p.temp);
      c.update('none');
    }
  }

  function initChart() {
    const canvas = $('lt-chart');
    if (!canvas) return;
    if (typeof Chart === 'undefined') { const n = $('lt-chart-note'); if (n) n.classList.remove('hidden'); return; }
    const tick = '#9ca3af';
    window._liveChart = new Chart(canvas.getContext('2d'), {
      type: 'line',
      data: {
        labels: S.series.map(p => p.time),
        datasets: [
          { label: L('Moisture (%)', 'আর্দ্রতা (%)'), data: S.series.map(p => p.moisture), borderColor: '#06b6d4', borderWidth: 2, pointRadius: 0, tension: 0.3 },
          { label: 'pH',                                data: S.series.map(p => p.ph),       borderColor: '#10b981', borderWidth: 2, pointRadius: 0, tension: 0.3 },
          { label: L('Temp (°C)', 'তাপমাত্রা (°C)'),   data: S.series.map(p => p.temp),     borderColor: '#f59e0b', borderWidth: 2, pointRadius: 0, tension: 0.3 },
        ],
      },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        scales: {
          y: { min: 0, max: 100, ticks: { color: tick, font: { size: 10 } }, grid: { color: 'rgba(148,163,184,0.15)' } },
          x: { ticks: { color: tick, font: { size: 10 }, maxTicksLimit: 6 }, grid: { display: false } },
        },
        plugins: { legend: { labels: { color: tick, font: { size: 11 } } } },
      },
    });
  }

  // ================================================================== polling
  function startPolling() {
    clearTimers();
    window._liveTestTimers = {
      poll: setInterval(poll, 1000),
      tick: setInterval(() => { const t = $('lt-timer'); if (t) t.textContent = fmtTimer(elapsed()); }, 1000),
    };
    poll();
  }

  async function poll() {
    if (!document.body.contains(container) || S.status !== 'testing' || !S.session) { clearTimers(); return; }
    const r = await api.live.latest(S.session.id, S.lastSeq);
    if (!document.body.contains(container)) return;
    const w = $('lt-warn');
    if (!r.ok) {
      S.warn = r.status === 0 ? OFFLINE_MSG : r.error;
      if (w) w.innerHTML = `<p class="text-xs font-semibold text-amber-400 bg-amber-500/10 border border-amber-500/20 rounded-xl px-3 py-2">⚠ ${esc(S.warn)}</p>`;
      return;
    }
    S.warn = '';
    const d = r.data;
    S.mode = d.mode || S.mode;
    S.serialError = d.serial_error || null;
    d.packets.forEach((p) => {
      S.series.push({
        time: new Date(p.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        moisture: p.moisture, ph: p.ph, temp: p.temp,
      });
      S.reading = { moisture: p.moisture, ph: p.ph, temp: p.temp };
    });
    if (S.series.length > 25) S.series = S.series.slice(-25);
    S.lastSeq = d.last_seq;

    if (!d.running) {
      S.warn = L('The server is no longer running this session (it may have restarted). Press "Stop & Analyze" to finalise what was recorded.',
                 'সার্ভার আর এই সেশন চালাচ্ছে না (হয়তো রিস্টার্ট হয়েছে)। যা রেকর্ড হয়েছে তা চূড়ান্ত করতে "থামান ও বিশ্লেষণ করুন" চাপুন।');
      clearTimers();
    }
    if (w) w.innerHTML = S.warn ? `<p class="text-xs font-semibold text-amber-400 bg-amber-500/10 border border-amber-500/20 rounded-xl px-3 py-2">⚠ ${esc(S.warn)}</p>` : '';
    updateLive();
  }

  // ================================================================== actions
  async function startTest() {
    S.error = ''; S.warn = ''; S.advice = null; S.results = null;
    S.series = []; S.lastSeq = 0; S.reading = null;
    const btn = $('lt-start'); if (btn) btn.disabled = true;
    const r = await api.live.start();
    if (!r.ok) {
      S.error = r.status === 0 ? OFFLINE_MSG : r.error;
      draw();
      return;
    }
    S.session = r.data;
    S.status = 'testing';
    S.mode = r.data.engine.mode;
    S.serialError = r.data.engine.serial_error;
    S.serialPort = r.data.engine.serial_port_configured;
    draw();
    startPolling();
    toast('success', 'Live soil test started: ' + r.data.session_code, 'লাইভ মাটি পরীক্ষা শুরু হয়েছে: ' + r.data.session_code);
  }

  async function stopTest() {
    if (!S.session) return;
    clearTimers();
    const btn = $('lt-stop'); if (btn) { btn.disabled = true; btn.textContent = '...'; }
    const r = await api.live.stop(S.session.id);
    if (!r.ok) {
      S.error = r.status === 0 ? OFFLINE_MSG : r.error;
      draw();
      if (S.status === 'testing') startPolling();
      return;
    }
    S.results = r.data;
    S.session = r.data.session;
    S.status = 'completed';
    S.error = ''; S.warn = '';

    // Update global app state for dashboard sync
    const bm = r.data.balanced_metrics || {};
    if (bm.moisture != null) {
      window.appState.updateSensor('moisture', bm.moisture);
      window.appState.updateSensor('ph', bm.ph);
      window.appState.updateSensor('temperature', bm.temperature);
      if (window.mockData && window.mockData.historyLogs) {
        window.mockData.historyLogs.unshift({
          id: Date.now(),
          date: new Date(),
          moisture: bm.moisture,
          ph: bm.ph,
          temperature: bm.temperature,
          source: 'Live Test'
        });
      }
    }

    draw();
    loadSessions();
    toast('success', 'Test complete. Balanced soil values locked.', 'পরীক্ষা সম্পন্ন। ভারসাম্যপূর্ণ মান নির্ধারিত হয়েছে।');
  }

  function newTest() {
    S.status = 'idle'; S.session = null; S.results = null; S.advice = null;
    S.series = []; S.lastSeq = 0; S.reading = null; S.error = ''; S.warn = '';
    draw();
  }

  async function runAdvice() {
    if (!S.session) return;
    const sel = $('lt-city'); if (sel) S.city = sel.value;
    const btn = $('lt-advice'); if (btn) { btn.disabled = true; btn.textContent = L('Analysing...', 'বিশ্লেষণ চলছে...'); }
    const r = await api.live.advice({ session_id: S.session.id, city: S.city });
    if (!r.ok) {
      S.error = r.status === 0 ? OFFLINE_MSG : r.error;
      draw();
      return;
    }
    S.error = '';
    S.advice = r.data;
    if (window.appState) {
      window.appState.lastRecommendation = r.data;
    }
    draw();
    loadSessions();
    toast('success', 'Advisory ready: ' + r.data.recommended_crop, 'পরামর্শ প্রস্তুত: ' + r.data.recommended_crop);
  }

  async function fetchBlob(url) {
    try {
      const res = await fetch(url);
      if (!res.ok) {
        let msg = 'Request failed (' + res.status + ')';
        try { const j = await res.json(); msg = j.error || msg; } catch (_) {}
        return { ok: false, error: msg };
      }
      return { ok: true, blob: await res.blob() };
    } catch (e) {
      return { ok: false, error: OFFLINE_MSG };
    }
  }

  async function downloadFile(url, filename) {
    const r = await fetchBlob(url);
    if (!r.ok) { toast('danger', r.error, r.error); return; }
    const href = URL.createObjectURL(r.blob);
    const a = document.createElement('a');
    a.href = href; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 2000);
    toast('success', 'Downloaded ' + filename, filename + ' ডাউনলোড হয়েছে');
  }

  async function previewPdf(pdfLang = (lang === 'bn' ? 'bn' : 'en')) {
    if (!S.session) return;
    const r = await fetchBlob(api.live.pdfUrl(S.session.id, true, S.city, pdfLang));
    if (!r.ok) { toast('danger', r.error, r.error); return; }
    const href = URL.createObjectURL(r.blob);
    const ov = document.createElement('div');
    ov.id = 'lt-modal';
    ov.className = 'fixed inset-0 z-[100] bg-black/70 flex items-center justify-center p-4 backdrop-blur-sm';
    const langLabel = pdfLang === 'bn' ? 'বাংলা' : 'English';
    ov.innerHTML = `
      <div class="w-full max-w-4xl h-[88vh] rounded-3xl bg-[var(--bg-primary)] border border-[var(--border-card)] p-4 flex flex-col gap-3 shadow-2xl">
        <div class="flex items-center justify-between border-b border-[var(--border-card)] pb-3">
          <div class="flex items-center gap-2">
            <h3 class="font-bold text-sm text-[var(--text-main)]">📄 ${L('Report preview', 'রিপোর্ট প্রিভিউ')} (${langLabel}) — ${esc(S.session.session_code)}</h3>
          </div>
          <button id="lt-modal-close" class="px-3 py-1.5 rounded-lg border border-[var(--border-card)] text-[var(--text-main)] text-xs font-bold hover:bg-red-500/10">✕</button>
        </div>
        <iframe src="${href}" class="flex-1 w-full rounded-2xl border border-[var(--border-card)] bg-white" title="PDF preview"></iframe>
      </div>`;
    document.body.appendChild(ov);
    const close = () => { ov.remove(); URL.revokeObjectURL(href); };
    ov.querySelector('#lt-modal-close').addEventListener('click', close);
    ov.addEventListener('click', (e) => { if (e.target === ov) close(); });
  }

  async function loadSessions() {
    const r = await api.live.sessions(8);
    if (r.ok) {
      S.sessions = r.data.sessions || [];
      const box = $('lt-sessions');
      if (box && document.body.contains(container)) { box.innerHTML = sessionsHtml(); bindSessions(); }
    }
  }

  // ================================================================== Modals

  // 1. Arduino Wi-Fi Setup Modal (Real-Time Auto IP & Dynamic Sketch Generator)
  async function openWifiModal() {
    let net = S.networkInfo;
    try {
      const res = await api.live.networkInfo();
      if (res.ok) {
        net = res.data;
        S.networkInfo = net;
      }
    } catch (_) {}

    const isProdApi = window.soilApi && window.soilApi.apiBase && window.soilApi.apiBase.startsWith('https://');
    let currentIp = isProdApi
      ? window.soilApi.apiBase
      : ((net && net.local_ip && net.local_ip !== '127.0.0.1')
        ? net.local_ip
        : (window.location.hostname && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1' ? window.location.hostname : '192.168.1.11'));
    const backendPort = (net && net.port) ? net.port : 5001;
    let currentSsid = 'Mufi ';
    let currentPass = 'Mahim007';
    let currentBoard = 'esp32'; // 'esp32' | 'esp8266'
    let isOnline = Boolean(net && net.wifi_active);

    function formatIngestUrl(ipOrBase) {
      const v = (ipOrBase || '').trim().replace(/\/+$/, '');
      if (v.startsWith('http://') || v.startsWith('https://')) {
        return `${v}/api/sensors/iot-wifi`;
      }
      return `http://${v}:${backendPort}/api/sensors/iot-wifi`;
    }

    function buildSketch(board, ssid, pass, ip) {
      const targetUrl = formatIngestUrl(ip);
      const s = ssid;
      const p = pass;
      if (board === 'esp32') {
        return `/*
 * 🌱 CROPY - ESP32 Smart Soil Telemetry
 * Target Server : ${targetUrl}
 * Wi-Fi Network : ${s}
 */
#include <WiFi.h>
#include <WiFiMulti.h>
#include <HTTPClient.h>

WiFiMulti wifiMulti;
const char* SERVER_URL = "${targetUrl}";

#define SOIL_PIN 34   // Analog Soil Moisture (GPIO 34 / ADC1)
#define LED_PIN  2    // Onboard Blue LED

void setup() {
  Serial.begin(115200);
  pinMode(LED_PIN, OUTPUT);
  digitalWrite(LED_PIN, LOW);

  Serial.println("\\n====================================");
  Serial.println("🌱 CROPY ESP32 TELEMETRY STARTING");
  Serial.print("Target Server: "); Serial.println(SERVER_URL);
  Serial.println("====================================");

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);

  // রেজিস্টার ওয়াইফাই (স্পেস সহ এবং স্পেস ছাড়া দুটিই দেওয়া হয়েছে)
  wifiMulti.addAP("${s}", "${p}");
  wifiMulti.addAP("${s.trim()}", "${p}");
  wifiMulti.addAP("iPhone", "12345678");

  Serial.print("[WiFi] Connecting to '${s}'");
  int retry = 0;
  while (wifiMulti.run() != WL_CONNECTED && retry < 25) {
    delay(500);
    Serial.print(".");
    retry++;
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println("\\n[WiFi] CONNECTED! IP: " + WiFi.localIP().toString());
    for (int i = 0; i < 3; i++) { digitalWrite(LED_PIN, HIGH); delay(120); digitalWrite(LED_PIN, LOW); delay(120); }
  } else {
    Serial.println("\\n[WiFi] Initial connect timed out; reconnecting in background...");
  }
}

void loop() {
  if (wifiMulti.run() == WL_CONNECTED) {
    // ১. সেন্সর রিড করা (১০টি স্যাম্পল গড় করে নয়েজ ফিল্টার)
    long sum = 0;
    for (int i = 0; i < 10; i++) { sum += analogRead(SOIL_PIN); delay(10); }
    int raw = sum / 10;

    // ESP32 ADC: Dry air ~3300 (0%), Water ~1400 (100%)
    float moisture = map(raw, 3300, 1400, 0, 100);
    moisture = constrain(moisture, 0.0, 100.0);
    float ph = 6.5;
    float temp = 26.5;

    // ২. Cropy সার্ভারে HTTP POST ডেটা পাঠানো
    HTTPClient http;
    http.begin(SERVER_URL);
    http.addHeader("Content-Type", "application/json");
    http.setTimeout(2500);

    String payload = "{\\"moisture\\":" + String(moisture, 1) + ",\\"ph\\":" + String(ph, 2) + ",\\"temp\\":" + String(temp, 1) + "}";
    int code = http.POST(payload);

    Serial.printf("[HTTP] Sent Moisture: %.1f%% | Response Code: %d\\n", moisture, code);
    if (code == 200) {
      digitalWrite(LED_PIN, HIGH); delay(80); digitalWrite(LED_PIN, LOW);
    }
    http.end();
  } else {
    Serial.println("[WiFi] Reconnecting to Wi-Fi...");
  }
  delay(3000); // প্রতি ৩ সেকেন্ড পরপর ডেটা পাঠাবে
}`;
      } else {
        return `/*
 * 🌱 CROPY - ESP8266 (NodeMCU) Soil Telemetry
 * Target Server : ${targetUrl}
 * Wi-Fi Network : ${s}
 */
#include <ESP8266WiFi.h>
#include <ESP8266WiFiMulti.h>
#include <ESP8266HTTPClient.h>
#include <WiFiClient.h>

ESP8266WiFiMulti wifiMulti;
const char* SERVER_URL = "${targetUrl}";

#define SOIL_PIN A0   // ESP8266 Analog Pin (A0)
#define LED_PIN  2    // Onboard LED

void setup() {
  Serial.begin(115200);
  pinMode(LED_PIN, OUTPUT);
  digitalWrite(LED_PIN, HIGH);

  Serial.println("\\n====================================");
  Serial.println("🌱 CROPY ESP8266 TELEMETRY STARTING");
  Serial.print("Target Server: "); Serial.println(SERVER_URL);
  Serial.println("====================================");

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);

  wifiMulti.addAP("${s}", "${p}");
  wifiMulti.addAP("${s.trim()}", "${p}");

  Serial.print("[WiFi] Connecting to '${s}'");
  int retry = 0;
  while (wifiMulti.run() != WL_CONNECTED && retry < 25) {
    delay(500);
    Serial.print(".");
    retry++;
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println("\\n[WiFi] CONNECTED! IP: " + WiFi.localIP().toString());
    for (int i = 0; i < 3; i++) { digitalWrite(LED_PIN, LOW); delay(120); digitalWrite(LED_PIN, HIGH); delay(120); }
  } else {
    Serial.println("\\n[WiFi] Reconnecting in background...");
  }
}

void loop() {
  if (wifiMulti.run() == WL_CONNECTED) {
    WiFiClient client;
    HTTPClient http;

    long sum = 0;
    for (int i = 0; i < 10; i++) { sum += analogRead(SOIL_PIN); delay(10); }
    int raw = sum / 10;

    // ESP8266 ADC: Dry ~850 (0%), Wet ~380 (100%)
    float moisture = map(raw, 850, 380, 0, 100);
    moisture = constrain(moisture, 0.0, 100.0);
    float ph = 6.5;
    float temp = 26.5;

    http.begin(client, SERVER_URL);
    http.addHeader("Content-Type", "application/json");
    http.setTimeout(2500);

    String payload = "{\\"moisture\\":" + String(moisture, 1) + ",\\"ph\\":" + String(ph, 2) + ",\\"temp\\":" + String(temp, 1) + "}";
    int code = http.POST(payload);

    Serial.printf("[HTTP] Sent Moisture: %.1f%% | Response Code: %d\\n", moisture, code);
    if (code == 200) {
      digitalWrite(LED_PIN, LOW); delay(80); digitalWrite(LED_PIN, HIGH);
    }
    http.end();
  } else {
    Serial.println("[WiFi] Reconnecting to Wi-Fi...");
  }
  delay(3000);
}`;
      }
    }

    let activeSketch = buildSketch(currentBoard, currentSsid, currentPass, currentIp);

    const ov = document.createElement('div');
    ov.id = 'lt-wifi-modal';
    ov.className = 'fixed inset-0 z-[100] bg-black/75 flex items-center justify-center p-4 backdrop-blur-sm animate-fade-in';
    ov.innerHTML = `
      <div class="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-3xl bg-[var(--bg-primary)] border border-[var(--border-card)] p-6 space-y-4 shadow-2xl">
        <div class="flex items-center justify-between border-b border-[var(--border-card)] pb-3">
          <div class="flex items-center gap-3">
            <div class="w-10 h-10 rounded-2xl bg-sky-500/10 text-sky-500 flex items-center justify-center text-xl font-bold">
              📡
            </div>
            <div>
              <h3 class="font-extrabold text-base text-[var(--text-main)]">${L('Arduino IDE Wi-Fi Live Setup', 'আর্ডুইনো IDE ওয়াই-ফাই লাইভ সেটআপ')}</h3>
              <p class="text-[11px] text-[var(--text-muted)]">${L('Auto-generate flashable sketch for any Wi-Fi router or mobile hotspot', 'যেকোনো ওয়াই-ফাই বা হটস্পটের জন্য স্বয়ংক্রিয় স্কেচ কোড জেনারেটর')}</p>
            </div>
          </div>
          <button id="wifi-close-btn" class="w-8 h-8 rounded-xl border border-[var(--border-card)] text-[var(--text-main)] text-sm font-bold hover:bg-red-500/10 flex items-center justify-center transition-colors">✕</button>
        </div>

        <!-- Connection Status Banner -->
        <div id="wifi-status-banner" class="p-3.5 rounded-2xl border ${isOnline ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400' : 'bg-gray-100/40 dark:bg-emerald-950/20 border-[var(--border-card)] text-[var(--text-main)]'} flex items-center justify-between transition-all duration-300">
          <div class="flex items-center gap-3">
            <span id="wifi-status-dot" class="w-3 h-3 rounded-full ${isOnline ? 'bg-emerald-400 status-pulse-online' : 'bg-gray-400'}"></span>
            <div>
              <div id="wifi-status-title" class="text-xs font-bold uppercase tracking-wider">
                ${isOnline ? L('Wi-Fi Hardware Active 🎉', 'ওয়াই-ফাই হার্ডওয়্যার সক্রিয় 🎉') : L('Waiting for Arduino Signal', 'আর্ডুইনো সিগন্যালের অপেক্ষায়')}
              </div>
              <div id="wifi-status-desc" class="text-[11px] opacity-80">
                ${isOnline ? L('Receiving real-time soil telemetry from hardware over Wi-Fi', 'হার্ডওয়্যার থেকে ওয়াই-ফাইয়ের মাধ্যমে লাইভ ডেটা আসছে')
                           : L('Flash the sketch below to connect your ESP32 / ESP8266 automatically', 'নিচের স্কেচটি আপলোড করলেই স্বয়ংক্রিয়ভাবে কানেক্ট হবে')}
              </div>
            </div>
          </div>
          <span id="wifi-status-badge" class="px-2.5 py-1 rounded-full text-[10px] font-mono font-bold ${isOnline ? 'bg-emerald-500/20 text-emerald-400' : 'bg-gray-500/20 text-[var(--text-muted)]'}">
            ${isOnline ? 'ONLINE' : 'STANDBY'}
          </span>
        </div>

        <!-- Dynamic Parameters Grid -->
        <div class="p-4 rounded-2xl bg-[var(--bg-secondary)] border border-[var(--border-card)] space-y-3">
          <div class="flex items-center justify-between flex-wrap gap-2">
            <span class="text-xs font-bold text-[var(--text-main)] flex items-center gap-1.5">
              ⚙️ ${L('Wi-Fi & Server Parameters (Auto-Updates Code Below):', 'ওয়াই-ফাই ও সার্ভার কনফিগারেশন (কোড স্বয়ংক্রিয় আপডেট হবে):')}
            </span>
            <!-- Board Toggle -->
            <div class="flex items-center gap-1 bg-gray-200/50 dark:bg-emerald-950/40 p-1 rounded-xl text-[11px] font-bold">
              <button id="board-esp32-btn" class="px-2.5 py-1 rounded-lg bg-emerald-500 text-white shadow-xs transition-smooth">ESP32 (Default)</button>
              <button id="board-esp8266-btn" class="px-2.5 py-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-main)] transition-smooth">ESP8266</button>
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label class="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)] block mb-1">
                ${L('Wi-Fi / Hotspot SSID', 'ওয়াই-ফাই / হটস্পট নাম')}
              </label>
              <input id="wifi-param-ssid" type="text" value="${esc(currentSsid)}" placeholder="e.g. Mufi" class="w-full px-3 py-1.5 rounded-xl border border-[var(--border-card)] bg-transparent font-medium text-xs text-[var(--text-main)] focus:outline-none focus:border-emerald-500">
            </div>
            <div>
              <label class="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)] block mb-1">
                ${L('Wi-Fi Password', 'ওয়াই-ফাই পাসওয়ার্ড')}
              </label>
              <input id="wifi-param-pass" type="text" value="${esc(currentPass)}" placeholder="Password" class="w-full px-3 py-1.5 rounded-xl border border-[var(--border-card)] bg-transparent font-medium text-xs text-[var(--text-main)] focus:outline-none focus:border-emerald-500">
            </div>
            <div>
              <div class="flex items-center justify-between mb-1">
                <label class="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  ${L('PC / Server IP', 'সার্ভার আইপি')}
                </label>
                <button id="wifi-param-detect-btn" class="text-[9px] font-bold text-sky-500 hover:underline flex items-center gap-0.5" title="Auto-detect active network IP">
                  🔄 ${L('Detect IP', 'আইপি ডিটেক্ট')}
                </button>
              </div>
              <input id="wifi-param-ip" type="text" value="${esc(currentIp)}" placeholder="192.168.1.11" class="w-full px-3 py-1.5 rounded-xl border border-[var(--border-card)] bg-transparent font-mono text-xs text-emerald-500 font-bold focus:outline-none focus:border-emerald-500">
            </div>
          </div>

          <!-- Target URL Preview -->
          <div class="flex items-center gap-2 pt-1 border-t border-[var(--border-card)]/50">
            <span class="text-[11px] text-[var(--text-muted)] font-semibold shrink-0">Target URL:</span>
            <input id="wifi-endpoint-input" type="text" readonly value="${esc(formatIngestUrl(currentIp))}" class="flex-1 px-2.5 py-1 rounded-lg border border-[var(--border-card)] bg-gray-100/50 dark:bg-emerald-950/20 text-[var(--text-main)] font-mono text-[11px] focus:outline-none">
            <button id="wifi-copy-url-btn" class="px-3 py-1 border border-sky-500/40 text-sky-500 hover:bg-sky-500/10 rounded-lg text-xs font-bold transition-smooth flex items-center gap-1 shrink-0">
              <span>📋</span> <span id="wifi-copy-url-txt">${L('Copy URL', 'URL কপি')}</span>
            </button>
          </div>
        </div>

        <!-- Quick Test Ingestion -->
        <div class="p-3.5 rounded-2xl bg-sky-500/5 border border-sky-500/20 space-y-2">
          <div class="flex items-center justify-between">
            <span class="text-xs font-bold flex items-center gap-1.5 text-sky-500">
              ⚡ ${L('Quick Test Ping (Browser to Live Gauges):', 'দ্রুত টেস্ট পিং (ব্রাউজার থেকে লাইভ গেজ):')}
            </span>
            <span class="text-[10px] text-[var(--text-muted)]">${L('Simulates hardware packet instantly', 'সরাসরি হার্ডওয়্যার প্যাকেট টেস্ট')}</span>
          </div>
          <div class="flex items-center gap-2.5">
            <input id="wifi-test-val" type="number" min="0" max="100" value="68" class="w-20 px-3 py-1 rounded-xl border border-[var(--border-card)] bg-transparent font-bold text-sm text-[var(--text-main)]">
            <span class="text-xs font-bold text-[var(--text-main)]">%</span>
            <button id="wifi-test-send-btn" class="ml-auto px-4 py-1.5 bg-sky-500 hover:bg-sky-600 text-white rounded-xl text-xs font-bold shadow-sm transition-smooth">
              ${L('Send Test Reading', 'টেস্ট রিডিং পাঠান')}
            </button>
          </div>
        </div>

        <!-- Dynamic Live Arduino Sketch Code -->
        <div class="space-y-1.5">
          <div class="flex items-center justify-between">
            <label class="text-xs font-bold text-[var(--text-main)] flex items-center gap-1.5">
              <span>📝</span>
              <span>${L('Ready-to-Flash Arduino IDE Sketch (C++):', 'প্রস্তুত আর্ডুইনো IDE স্কেচ কোড (C++):')}</span>
              <span id="board-badge" class="px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-500 text-[10px] font-mono font-bold">ESP32</span>
            </label>
            <button id="wifi-copy-sketch-btn" class="px-3.5 py-1.5 bg-emerald-500 hover:bg-emerald-600 text-white rounded-xl text-xs font-bold shadow-sm transition-smooth flex items-center gap-1.5">
              <span>📋</span> <span id="wifi-copy-sketch-txt">${L('Copy Code to Arduino IDE', 'Arduino IDE-র জন্য কোড কপি করুন')}</span>
            </button>
          </div>
          <pre id="wifi-sketch-code" class="p-3.5 rounded-2xl bg-gray-900 text-emerald-400 font-mono text-[11px] overflow-x-auto max-h-52 border border-emerald-500/20 leading-relaxed">${esc(activeSketch)}</pre>
        </div>

        <div class="flex justify-between items-center pt-2 border-t border-[var(--border-card)]">
          <p class="text-[11px] text-[var(--text-muted)]">
            💡 ${L('Changes to IP or Wi-Fi above automatically re-generate the sketch!', 'ওপরে আইপি বা ওয়াইফাই নাম পরিবর্তন করলেই কোড নিজে থেকেই আপডেট হয়ে যাবে!')}
          </p>
          <button id="wifi-done-btn" class="px-5 py-2 bg-gray-500/20 hover:bg-gray-500/30 text-[var(--text-main)] rounded-xl text-xs font-bold transition-smooth">
            ${L('Close', 'বন্ধ করুন')}
          </button>
        </div>
      </div>`;

    document.body.appendChild(ov);

    // Dynamic Elements
    const ssidInput = ov.querySelector('#wifi-param-ssid');
    const passInput = ov.querySelector('#wifi-param-pass');
    const ipInput = ov.querySelector('#wifi-param-ip');
    const endpointInput = ov.querySelector('#wifi-endpoint-input');
    const codePre = ov.querySelector('#wifi-sketch-code');
    const boardBadge = ov.querySelector('#board-badge');
    const esp32Btn = ov.querySelector('#board-esp32-btn');
    const esp8266Btn = ov.querySelector('#board-esp8266-btn');
    const detectIpBtn = ov.querySelector('#wifi-param-detect-btn');

    function refreshCode() {
      currentSsid = ssidInput.value || 'Mufi ';
      currentPass = passInput.value || '';
      currentIp = ipInput.value.trim() || currentIp;
      const targetUrl = formatIngestUrl(currentIp);
      endpointInput.value = targetUrl;
      activeSketch = buildSketch(currentBoard, currentSsid, currentPass, currentIp);
      codePre.textContent = activeSketch;
    }

    ssidInput.addEventListener('input', refreshCode);
    passInput.addEventListener('input', refreshCode);
    ipInput.addEventListener('input', refreshCode);

    // Board Switchers
    esp32Btn.addEventListener('click', () => {
      currentBoard = 'esp32';
      esp32Btn.className = 'px-2.5 py-1 rounded-lg bg-emerald-500 text-white shadow-xs transition-smooth';
      esp8266Btn.className = 'px-2.5 py-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-main)] transition-smooth';
      boardBadge.textContent = 'ESP32';
      refreshCode();
    });

    esp8266Btn.addEventListener('click', () => {
      currentBoard = 'esp8266';
      esp8266Btn.className = 'px-2.5 py-1 rounded-lg bg-emerald-500 text-white shadow-xs transition-smooth';
      esp32Btn.className = 'px-2.5 py-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-main)] transition-smooth';
      boardBadge.textContent = 'ESP8266';
      refreshCode();
    });

    // Auto-detect IP button
    detectIpBtn.addEventListener('click', async () => {
      detectIpBtn.textContent = '⏳ ...';
      try {
        const r = await api.live.networkInfo();
        if (r.ok && r.data && r.data.local_ip) {
          ipInput.value = r.data.local_ip;
          refreshCode();
          toast('success', `Active IP detected: ${r.data.local_ip}`, `সক্রিয় আইপি পাওয়া গেছে: ${r.data.local_ip}`);
        }
      } catch (_) {}
      detectIpBtn.innerHTML = `🔄 ${L('Detect IP', 'আইপি ডিটেক্ট')}`;
    });

    // Auto-poll network info while modal is open to detect live Arduino transmissions!
    const pollInterval = setInterval(async () => {
      try {
        const st = await api.live.networkInfo();
        if (st.ok && st.data) {
          const active = Boolean(st.data.wifi_active);
          const banner = ov.querySelector('#wifi-status-banner');
          const dot = ov.querySelector('#wifi-status-dot');
          const title = ov.querySelector('#wifi-status-title');
          const desc = ov.querySelector('#wifi-status-desc');
          const badge = ov.querySelector('#wifi-status-badge');

          if (active) {
            banner.className = 'p-3.5 rounded-2xl border bg-emerald-500/10 border-emerald-500/30 text-emerald-400 flex items-center justify-between transition-all duration-300';
            dot.className = 'w-3 h-3 rounded-full bg-emerald-400 status-pulse-online';
            title.textContent = L('Wi-Fi Hardware Active 🎉', 'ওয়াই-ফাই হার্ডওয়্যার সক্রিয় 🎉');
            desc.textContent = L('Receiving real-time soil telemetry from hardware over Wi-Fi', 'হার্ডওয়্যার থেকে ওয়াই-ফাইয়ের মাধ্যমে লাইভ ডেটা আসছে');
            badge.className = 'px-2.5 py-1 rounded-full text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-400';
            badge.textContent = 'ONLINE';
            window.appState.setIotConnected(true);
          }
        }
      } catch (_) {}
    }, 1500);

    const close = () => {
      clearInterval(pollInterval);
      ov.remove();
    };

    ov.querySelector('#wifi-close-btn').addEventListener('click', close);
    ov.querySelector('#wifi-done-btn').addEventListener('click', close);
    ov.addEventListener('click', (e) => { if (e.target === ov) close(); });

    // Copy URL
    ov.querySelector('#wifi-copy-url-btn').addEventListener('click', () => {
      navigator.clipboard.writeText(endpointInput.value);
      ov.querySelector('#wifi-copy-url-txt').textContent = L('Copied!', 'কপি হয়েছে!');
      setTimeout(() => {
        const txt = ov.querySelector('#wifi-copy-url-txt');
        if (txt) txt.textContent = L('Copy URL', 'URL কপি');
      }, 2000);
      toast('success', 'Ingest URL copied to clipboard!', 'ইনজেশন URL ক্লিপবোর্ডে কপি করা হয়েছে!');
    });

    // Copy Sketch
    ov.querySelector('#wifi-copy-sketch-btn').addEventListener('click', () => {
      navigator.clipboard.writeText(activeSketch);
      ov.querySelector('#wifi-copy-sketch-txt').textContent = L('Copied to Clipboard!', 'ক্লিপবোর্ডে কপি হয়েছে!');
      setTimeout(() => {
        const txt = ov.querySelector('#wifi-copy-sketch-txt');
        if (txt) txt.textContent = L('Copy Code to Arduino IDE', 'Arduino IDE-র জন্য কোড কপি করুন');
      }, 2000);
      toast('success', 'Arduino sketch copied with your IP and Wi-Fi credentials!', 'আপনার আইপি ও ওয়াই-ফাই সহ স্কেচ কোড কপি হয়েছে!');
    });

    // Send Test packet
    ov.querySelector('#wifi-test-send-btn').addEventListener('click', async () => {
      const valInput = ov.querySelector('#wifi-test-val');
      const val = parseFloat(valInput.value) || 68.0;
      const btn = ov.querySelector('#wifi-test-send-btn');
      btn.disabled = true;
      btn.textContent = L('Sending...', 'পাঠানো হচ্ছে...');
      try {
        const res = await api.live.iotWifi(val, 6.5, 26.0);
        if (res.ok) {
          S.mode = 'wifi';
          window.appState.setIotConnected(true);
          window.appState.updateSensor('moisture', val);
          window.appState.updateSensor('ph', 6.5);
          window.appState.updateSensor('temperature', 26.0);
          S.reading = { moisture: val, ph: 6.5, temp: 26.0 };
          S.series.push({
            time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
            moisture: val, ph: 6.5, temp: 26.0
          });
          if (S.series.length > 25) S.series = S.series.slice(-25);
          updateLive();
          toast('success', `Test Wi-Fi packet (${val}%) ingested successfully!`, `টেস্ট ওয়াই-ফাই প্যাকেট (${val}%) সফলভাবে গৃহীত হয়েছে!`);
        } else {
          toast('danger', res.error || 'Failed to send test packet', 'টেস্ট প্যাকেট পাঠানো যায়নি');
        }
      } catch (err) {
        toast('danger', err.message, err.message);
      } finally {
        btn.disabled = false;
        btn.textContent = L('Send Test Reading', 'টেস্ট রিডিং পাঠান');
      }
    });
  }

  // 2. Manual Soil Data Input Modal
  function openManualModal() {
    let formValues = {
      moisture: 68.0,
      ph: 6.5,
      temperature: 25.5,
      n: 85.0,
      p: 45.0,
      k: 55.0,
      district: S.city || 'Bogura',
      notes: '',
    };
    let activePreset = 'Alluvial Loam';

    const ov = document.createElement('div');
    ov.id = 'lt-manual-modal';
    ov.className = 'fixed inset-0 z-[100] bg-black/75 flex items-center justify-center p-4 backdrop-blur-sm';
    ov.innerHTML = `
      <div class="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-3xl bg-[var(--bg-primary)] border border-[var(--border-card)] p-6 space-y-5 shadow-2xl">
        <div class="flex items-center justify-between border-b border-[var(--border-card)] pb-3">
          <div class="flex items-center gap-3">
            <div class="w-10 h-10 rounded-2xl bg-emerald-500/10 text-emerald-500 flex items-center justify-center text-xl font-bold">
              🎛️
            </div>
            <div>
              <h3 class="font-extrabold text-base text-[var(--text-main)]">${L('Manual Soil Data Input & AI Analysis', 'ম্যানুয়াল মাটি ডেটা ইনপুট ও AI বিশ্লেষণ')}</h3>
              <p class="text-[11px] text-[var(--text-muted)]">${L('Enter laboratory measurements or select regional Bangladeshi soil presets', 'ল্যাব টেস্ট মান দিন অথবা আঞ্চলিক মাটির প্রিসেট নির্বাচন করুন')}</p>
            </div>
          </div>
          <button id="manual-close-btn" class="px-3 py-1.5 rounded-lg border border-[var(--border-card)] text-[var(--text-main)] text-xs font-bold hover:bg-red-500/10">✕</button>
        </div>

        <!-- Presets Selection Bar -->
        <div class="space-y-2">
          <span class="text-xs font-extrabold uppercase text-[var(--text-muted)] tracking-wider">
            ${L('Regional Presets (One-Click Auto-Fill):', 'আঞ্চলিক প্রিসেট (এক ক্লিকে অটো-ফিল):')}
          </span>
          <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
            ${PRESETS.map(p => `
              <button type="button" data-preset="${esc(p.label)}" class="preset-btn p-2.5 rounded-2xl border text-left transition-all ${p.label === activePreset ? 'border-emerald-500 bg-emerald-500/10' : 'border-[var(--border-card)] hover:border-emerald-500/40'}">
                <div class="text-sm font-bold text-[var(--text-main)] flex items-center gap-1.5">
                  <span>${p.icon}</span> <span>${esc(p.label)}</span>
                </div>
                <div class="text-[10px] text-[var(--text-muted)] truncate mt-0.5">${esc(p.desc)}</div>
              </button>
            `).join('')}
          </div>
        </div>

        <!-- Form Grid -->
        <form id="manual-soil-form" class="space-y-4">
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label class="text-xs font-bold text-[var(--text-main)] block mb-1">
                💧 ${L('Soil Moisture (%) *', 'মাটির আর্দ্রতা (%) *')}
              </label>
              <input id="m-moisture" type="number" step="0.1" min="0" max="100" required value="${formValues.moisture}" class="w-full px-3 py-2 rounded-xl border border-[var(--border-card)] bg-transparent text-sm font-bold text-[var(--text-main)] focus:outline-none focus:border-emerald-500">
            </div>
            <div>
              <label class="text-xs font-bold text-[var(--text-main)] block mb-1">
                🧪 ${L('Soil pH (0-14) *', 'মাটির pH (০-১৪) *')}
              </label>
              <input id="m-ph" type="number" step="0.1" min="0" max="14" required value="${formValues.ph}" class="w-full px-3 py-2 rounded-xl border border-[var(--border-card)] bg-transparent text-sm font-bold text-[var(--text-main)] focus:outline-none focus:border-emerald-500">
            </div>
            <div>
              <label class="text-xs font-bold text-[var(--text-main)] block mb-1">
                🌡️ ${L('Temperature (°C) *', 'তাপমাত্রা (°C) *')}
              </label>
              <input id="m-temp" type="number" step="0.1" min="-10" max="60" required value="${formValues.temperature}" class="w-full px-3 py-2 rounded-xl border border-[var(--border-card)] bg-transparent text-sm font-bold text-[var(--text-main)] focus:outline-none focus:border-emerald-500">
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label class="text-xs font-bold text-[var(--text-main)] block mb-1">
                🌱 ${L('Nitrogen (N) mg/kg', 'নাইট্রোজেন (N)')}
              </label>
              <input id="m-n" type="number" step="1" min="0" max="500" value="${formValues.n}" class="w-full px-3 py-2 rounded-xl border border-[var(--border-card)] bg-transparent text-sm font-bold text-[var(--text-main)] focus:outline-none focus:border-emerald-500">
            </div>
            <div>
              <label class="text-xs font-bold text-[var(--text-main)] block mb-1">
                🌾 ${L('Phosphorus (P) mg/kg', 'ফসফরাস (P)')}
              </label>
              <input id="m-p" type="number" step="1" min="0" max="500" value="${formValues.p}" class="w-full px-3 py-2 rounded-xl border border-[var(--border-card)] bg-transparent text-sm font-bold text-[var(--text-main)] focus:outline-none focus:border-emerald-500">
            </div>
            <div>
              <label class="text-xs font-bold text-[var(--text-main)] block mb-1">
                🌿 ${L('Potassium (K) mg/kg', 'পটাশিয়াম (K)')}
              </label>
              <input id="m-k" type="number" step="1" min="0" max="500" value="${formValues.k}" class="w-full px-3 py-2 rounded-xl border border-[var(--border-card)] bg-transparent text-sm font-bold text-[var(--text-main)] focus:outline-none focus:border-emerald-500">
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="text-xs font-bold text-[var(--text-main)] block mb-1">
                📍 ${L('Region / District', 'অঞ্চল / জেলা')}
              </label>
              <select id="m-district" class="w-full px-3 py-2 rounded-xl border border-[var(--border-card)] bg-[var(--bg-primary)] text-sm font-bold text-[var(--text-main)] focus:outline-none focus:border-emerald-500">
                ${DISTRICTS.map(d => `<option value="${d}" ${d === formValues.district ? 'selected' : ''}>${d}</option>`).join('')}
              </select>
            </div>
            <div>
              <label class="text-xs font-bold text-[var(--text-main)] block mb-1">
                📝 ${L('Field Notes / Soil Type', 'মাঠের নোট / মাটির ধরন')}
              </label>
              <input id="m-notes" type="text" placeholder="${L('e.g. Plot 3, after monsoon harvesting', 'যেমন: প্লট ৩, ধান কাটার পর')}" class="w-full px-3 py-2 rounded-xl border border-[var(--border-card)] bg-transparent text-xs text-[var(--text-main)] focus:outline-none focus:border-emerald-500">
            </div>
          </div>

          <div id="manual-err-box" class="hidden text-xs font-semibold text-red-400 bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2"></div>

          <div class="flex items-center justify-end gap-3 pt-3 border-t border-[var(--border-card)]">
            <button type="button" id="manual-cancel-btn" class="px-5 py-2.5 rounded-xl border border-[var(--border-card)] text-xs font-bold text-[var(--text-main)] hover:bg-gray-500/10 transition-smooth">
              ${L('Cancel', 'বাতিল')}
            </button>
            <button type="submit" id="manual-submit-btn" class="px-6 py-2.5 bg-emerald-500 hover:bg-emerald-600 text-white rounded-xl text-xs font-bold shadow-md shadow-emerald-500/20 transition-smooth flex items-center gap-2">
              <span>🧠</span> <span>${L('Analyze with Gemini AI & Save', 'Gemini AI দিয়ে বিশ্লেষণ ও সংরক্ষণ')}</span>
            </button>
          </div>
        </form>
      </div>`;

    document.body.appendChild(ov);
    const close = () => ov.remove();
    ov.querySelector('#manual-close-btn').addEventListener('click', close);
    ov.querySelector('#manual-cancel-btn').addEventListener('click', close);
    ov.addEventListener('click', (e) => { if (e.target === ov) close(); });

    // Handle Preset clicks
    ov.querySelectorAll('.preset-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const name = btn.getAttribute('data-preset');
        const match = PRESETS.find(p => p.label === name);
        if (match) {
          activePreset = match.label;
          ov.querySelectorAll('.preset-btn').forEach(b => {
            b.classList.remove('border-emerald-500', 'bg-emerald-500/10');
            b.classList.add('border-[var(--border-card)]');
          });
          btn.classList.remove('border-[var(--border-card)]');
          btn.classList.add('border-emerald-500', 'bg-emerald-500/10');

          ov.querySelector('#m-moisture').value = match.values.moisture;
          ov.querySelector('#m-ph').value = match.values.ph;
          ov.querySelector('#m-temp').value = match.values.temperature;
          ov.querySelector('#m-n').value = match.values.n;
          ov.querySelector('#m-p').value = match.values.p;
          ov.querySelector('#m-k').value = match.values.k;
        }
      });
    });

    // Handle form submit
    ov.querySelector('#manual-soil-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = ov.querySelector('#manual-err-box');
      errBox.classList.add('hidden');
      errBox.textContent = '';

      const moisture = parseFloat(ov.querySelector('#m-moisture').value);
      const ph = parseFloat(ov.querySelector('#m-ph').value);
      const temperature = parseFloat(ov.querySelector('#m-temp').value);
      const n = parseFloat(ov.querySelector('#m-n').value) || 0;
      const p = parseFloat(ov.querySelector('#m-p').value) || 0;
      const k = parseFloat(ov.querySelector('#m-k').value) || 0;
      const district = ov.querySelector('#m-district').value;
      const notes = ov.querySelector('#m-notes').value;

      if (isNaN(moisture) || moisture < 0 || moisture > 100) {
        errBox.textContent = L('Moisture must be between 0% and 100%.', 'আর্দ্রতা ০% থেকে ১০০% এর মধ্যে হতে হবে।');
        errBox.classList.remove('hidden');
        return;
      }
      if (isNaN(ph) || ph < 0 || ph > 14) {
        errBox.textContent = L('pH must be between 0.0 and 14.0.', 'pH ০.০ থেকে ১৪.০ এর মধ্যে হতে হবে।');
        errBox.classList.remove('hidden');
        return;
      }
      if (isNaN(temperature) || temperature < -10 || temperature > 60) {
        errBox.textContent = L('Temperature must be between -10°C and 60°C.', 'তাপমাত্রা -১০°C থেকে ৬০°C এর মধ্যে হতে হবে।');
        errBox.classList.remove('hidden');
        return;
      }

      const submitBtn = ov.querySelector('#manual-submit-btn');
      submitBtn.disabled = true;
      submitBtn.innerHTML = `
        <svg class="animate-spin -ml-1 mr-2 h-3.5 w-3.5 text-white inline" fill="none" viewBox="0 0 24 24">
          <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
          <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path>
        </svg>
        <span>${L('Analyzing with AI...', 'AI বিশ্লেষণ চলছে...')}</span>
      `;

      try {
        const payload = { moisture, ph, temperature, n, p, k, district, notes };
        const res = await api.live.manualInput(payload);
        if (!res.ok) {
          errBox.textContent = res.error || 'Failed to submit manual soil reading.';
          errBox.classList.remove('hidden');
          submitBtn.disabled = false;
          submitBtn.innerHTML = `<span>🧠</span> <span>${L('Analyze with Gemini AI & Save', 'Gemini AI দিয়ে বিশ্লেষণ ও সংরক্ষণ')}</span>`;
          return;
        }

        const data = res.data;
        S.status = 'completed';
        S.session = data.session;
        S.mode = 'manual_entry';
        S.results = {
          message: data.message,
          session: data.session,
          total_samples: 1,
          balanced_metrics: data.balanced_metrics,
          csv_file_path: data.csv_file_path,
        };
        S.advice = data.ai_recommendation;
        S.reading = { moisture, ph, temp: temperature };
        S.city = district;

        // Sync to global app state, centralized alerts evaluation, and Dashboard safely
        try {
          if (window.appState) {
            window.appState.lastRecommendation = data.ai_recommendation;
          }
          if (window.appState && window.appState.evaluateManualInput) {
            window.appState.evaluateManualInput({
              moisture,
              ph,
              temperature,
              nitrogen: n,
              phosphorus: p,
              potassium: k,
              district,
              crop: (data.ai_recommendation && data.ai_recommendation.recommended_crop) || 'Rice (Aman)'
            });
          }
          if (data.alerts && data.alerts.length > 0 && window.appState && window.appState.integrateBackendAlerts) {
            window.appState.integrateBackendAlerts(data.alerts);
          }
          if (window.mockData && window.mockData.historyLogs) {
            window.mockData.historyLogs.unshift({
              id: Date.now(),
              date: new Date(),
              moisture,
              ph,
              temperature,
              source: 'Manual Lab Entry'
            });
          }
        } catch (syncErr) {
          console.warn('[Sync Warning]', syncErr);
        }

        close();
        draw();
        loadSessions();
        toast('success', `Manual test #${data.session.id} analyzed and synchronized across all views!`,
                        `ম্যানুয়াল টেস্ট #${data.session.id} বিশ্লেষণ করে ড্যাশবোর্ডে যুক্ত করা হয়েছে!`);
      } catch (err) {
        errBox.textContent = err.message || 'Error communicating with server.';
        errBox.classList.remove('hidden');
        submitBtn.disabled = false;
        submitBtn.innerHTML = `<span>🧠</span> <span>${L('Analyze with Gemini AI & Save', 'Gemini AI দিয়ে বিশ্লেষণ ও সংরক্ষণ')}</span>`;
      }
    });
  }

  // ================================================================ CSV import
  function parseCsv(text, fileName) {
    const C = S.csv;
    C.error = ''; C.advice = null;
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (lines.length < 2) { C.error = L('The CSV needs a header row and at least one data row.', 'CSV তে হেডার সারি ও অন্তত একটি ডেটা সারি থাকতে হবে।'); return; }

    const headers = lines[0].split(',').map(h => h.trim().replace(/^["']|["']$/g, ''));
    const lower = headers.map(h => h.toLowerCase());
    const used = new Set();
    const find = (syn) => {
      let idx = lower.findIndex((h, i) => !used.has(i) && syn.some(s => h === s));
      if (idx === -1) idx = lower.findIndex((h, i) => !used.has(i) && syn.some(s => s.length > 3 && h.includes(s)));
      if (idx !== -1) used.add(idx);
      return idx;
    };
    const col = {
      moisture: find(['soil_moisture', 'moisture', 'water_content']),
      ph: find(['soil_ph', 'ph']),
      temp: find(['temperature', 'temp', 'temp_c']),
      humidity: find(['humidity', 'hum']),
      n: find(['nitrogen', 'n']),
      p: find(['phosphorus', 'phosphate', 'p']),
      k: find(['potassium', 'potash', 'k']),
    };
    if (col.moisture === -1 || col.ph === -1 || col.temp === -1) {
      C.error = L('Could not find soil moisture, pH and temperature columns (accepted names: soil_moisture/moisture, soil_ph/ph, temperature/temp).',
                  'মাটির আর্দ্রতা, pH ও তাপমাত্রার কলাম পাওয়া যায়নি (গ্রহণযোগ্য নাম: soil_moisture/moisture, soil_ph/ph, temperature/temp)।');
      return;
    }

    const rows = [];
    for (let i = 1; i < lines.length; i++) {
      const parts = lines[i].split(',').map(p => p.trim().replace(/^["']|["']$/g, ''));
      if (parts.length !== headers.length) continue;
      const row = {};
      headers.forEach((h, j) => { row[h] = parts[j]; });
      const num = (c) => (c === -1 ? null : parseFloat(parts[c]));
      row._v = { moisture: num(col.moisture), ph: num(col.ph), temp: num(col.temp), humidity: num(col.humidity), n: num(col.n), p: num(col.p), k: num(col.k) };
      rows.push(row);
    }
    if (rows.length === 0) { C.error = L('No valid data rows found.', 'কোনো বৈধ ডেটা সারি পাওয়া যায়নি।'); return; }

    const avg = (key, digits = 2) => {
      const v = rows.map(r => r._v[key]).filter(x => x !== null && !isNaN(x));
      return v.length ? +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(digits) : null;
    };
    C.name = fileName; C.headers = headers; C.rows = rows;
    C.stats = { totalRows: rows.length, avgMoisture: avg('moisture'), avgPh: avg('ph'), avgTemp: avg('temp'),
                avgHumidity: avg('humidity'), avgN: avg('n'), avgP: avg('p'), avgK: avg('k') };
    toast('success', `Parsed ${rows.length} rows from ${fileName}`, `${fileName} থেকে ${rows.length}টি সারি পড়া হয়েছে`);
  }

  function readFile(file) {
    if (!file) return;
    if (!/\.csv$/i.test(file.name)) { S.csv.error = L('Please choose a .csv file.', 'অনুগ্রহ করে একটি .csv ফাইল দিন।'); draw(); return; }
    const reader = new FileReader();
    reader.onload = (ev) => { parseCsv(String(ev.target.result), file.name); draw(); };
    reader.readAsText(file);
  }

  async function runCsvAdvice() {
    const C = S.csv, st = C.stats;
    if (!st) return;
    C.loading = true; C.error = ''; draw();
    const body = { moisture: st.avgMoisture, ph: st.avgPh, temperature: st.avgTemp, city: S.city };
    if (st.avgHumidity !== null) body.humidity = st.avgHumidity;
    if (st.avgN !== null && st.avgP !== null && st.avgK !== null) { body.nitrogen = st.avgN; body.phosphorus = st.avgP; body.potassium = st.avgK; }
    const r = await api.live.advice(body);
    C.loading = false;
    if (r.ok) {
      C.advice = r.data;
      if (window.appState) {
        window.appState.lastRecommendation = r.data;
      }
      toast('success', 'Advisory ready: ' + r.data.recommended_crop, 'পরামর্শ প্রস্তুত: ' + r.data.recommended_crop);
    }
    else { C.error = r.status === 0 ? OFFLINE_MSG : r.error + (r.details && r.details.length ? ' ' + r.details.join(' ') : ''); }
    draw();
  }

  // ================================================================== binding
  function bindSessions() {
    container.querySelectorAll('[data-sdl]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = b.getAttribute('data-id'), code = b.getAttribute('data-code');
        const pdfLang = b.getAttribute('data-pdf-lang') || (lang === 'bn' ? 'bn' : 'en');
        if (b.getAttribute('data-sdl') === 'csv') downloadFile(api.live.csvUrl(id), code + '_telemetry.csv');
        else downloadFile(api.live.pdfUrl(id, false, S.city, pdfLang), 'SoilReport_' + code + (pdfLang === 'bn' ? '_Bangla.pdf' : '_English.pdf'));
      });
    });
  }

  function bind() {
    const on = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); };
    on('lt-start', startTest);
    on('lt-stop', stopTest);
    on('lt-new', newTest);
    on('lt-advice', runAdvice);
    on('lt-preview-en', () => previewPdf('en'));
    on('lt-preview-bn', () => previewPdf('bn'));
    on('lt-preview', () => previewPdf(lang === 'bn' ? 'bn' : 'en'));
    on('lt-csv-advice', runCsvAdvice);
    on('lt-csv-clear', () => { S.csv = { name: '', rows: [], stats: null, advice: null, error: '', loading: false }; draw(); });

    // Modals triggers
    on('lt-wifi-btn', openWifiModal);
    on('lt-manual-btn', openManualModal);
    on('lt-banner-wifi-btn', openWifiModal);
    on('lt-banner-setup-btn', openWifiModal);

    const city = $('lt-city'); if (city) city.addEventListener('change', (e) => { S.city = e.target.value; });

    container.querySelectorAll('[data-dl]').forEach((b) => {
      b.addEventListener('click', () => {
        if (!S.session) return;
        const code = S.session.session_code;
        const pdfLang = b.getAttribute('data-pdf-lang') || (lang === 'bn' ? 'bn' : 'en');
        if (b.getAttribute('data-dl') === 'csv') downloadFile(api.live.csvUrl(S.session.id), code + '_telemetry.csv');
        else downloadFile(api.live.pdfUrl(S.session.id, false, S.city, pdfLang), 'SoilReport_' + code + (pdfLang === 'bn' ? '_Bangla.pdf' : '_English.pdf'));
      });
    });

    const drop = $('lt-drop'), file = $('lt-file');
    if (drop && file) {
      drop.addEventListener('click', () => file.click());
      drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('border-emerald-500', 'bg-emerald-500/5'); });
      drop.addEventListener('dragleave', () => drop.classList.remove('border-emerald-500', 'bg-emerald-500/5'));
      drop.addEventListener('drop', (e) => { e.preventDefault(); readFile(e.dataTransfer.files && e.dataTransfer.files[0]); });
      file.addEventListener('change', (e) => readFile(e.target.files && e.target.files[0]));
    }
    bindSessions();
  }

  // ==================================================================== init
  draw();
  loadSessions();

  (async function sync() {
    const [st, act] = await Promise.all([api.live.status(), api.live.active()]);
    if (!document.body.contains(container)) return;

    if (st.ok && S.status === 'idle') {
      const isWifi = !!st.data.wifi_active;
      window.appState.setIotConnected(isWifi);
      S.mode = isWifi ? 'wifi' : (st.data.serial_port_configured && !st.data.serial_error ? 'hardware' : 'simulated');
      S.serialError = st.data.serial_error;
      S.serialPort = st.data.serial_port_configured;
      const m = $('lt-mode'); if (m) m.innerHTML = modeBannerHtml();
    } else if (!st.ok && S.status === 'idle') {
      S.error = st.status === 0 ? OFFLINE_MSG : st.error;
      draw();
      return;
    }

    if (act.ok && act.data.session) {
      const sess = act.data.session;
      if (S.status !== 'testing' || !S.session || S.session.id !== sess.id) {
        S.session = sess; S.status = 'testing'; S.series = []; S.lastSeq = 0; S.reading = null;
        S.mode = act.data.engine.mode; S.serialError = act.data.engine.serial_error;
        S.results = null; S.advice = null;
        draw();
      }
      startPolling();
    } else if (S.status === 'testing') {
      S.warn = L('The server is no longer running this session. Press "Stop & Analyze" to finalise what was recorded.',
                 'সার্ভার আর এই সেশন চালাচ্ছে না। যা রেকর্ড হয়েছে তা চূড়ান্ত করতে "থামান ও বিশ্লেষণ করুন" চাপুন।');
      draw();
    }
  })();
}

window.renderLiveTestPage = renderLiveTestPage;