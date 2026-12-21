// =============================================================================
// AI Crop Recommendation Page View
// Supports manual soil data input, quick presets, and live sensor auto-fill.
// Queries the backend dataset (22+ crops) for agronomic compatibility matching.
// =============================================================================

function renderRecommendationPage(container) {
  if (!container) return;

  const t = window.i18n.t;
  const currentLang = window.appState.language;
  const s = window.appState.sensors;
  const L = (en, bn) => currentLang === 'bn' ? bn : en;

  // Initialize or maintain state
  if (!window.recommendationState) {
    window.recommendationState = {
      isAnalyzing: false,
      hasAnalyzed: false,
      backendError: null,
      disclaimer: null,
      inputs: {
        moisture:    s.moisture !== null ? s.moisture : 45,
        ph:          s.ph !== null ? s.ph : 6.5,
        nitrogen:    s.nitrogen !== null ? s.nitrogen : 50,
        phosphorus:  s.phosphorus !== null ? s.phosphorus : 35,
        potassium:   s.potassium !== null ? s.potassium : 50,
        temperature: s.temperature !== null ? s.temperature : 26,
      },
      results: [],
      totalEvaluated: 0,
      saveToDashboard: true
    };
  }

  const state = window.recommendationState;

  // Quick preset data for Bangladeshi soil types
  const SOIL_PRESETS = [
    {
      id: 'alluvial',
      nameEn: 'Alluvial Loam (পলি দোআঁশ)',
      nameBn: 'নদীর পলি দোআঁশ মাটি',
      desc: 'Midland/plains - balanced nutrients',
      values: { moisture: 60, ph: 6.5, nitrogen: 55, phosphorus: 35, potassium: 50, temperature: 26 }
    },
    {
      id: 'coastal',
      nameEn: 'Coastal / Saline (উপকূলীয়)',
      nameBn: 'উপকূলীয় দক্ষিণাঞ্চল',
      desc: 'Higher moisture, slightly alkaline',
      values: { moisture: 75, ph: 7.2, nitrogen: 40, phosphorus: 30, potassium: 65, temperature: 28 }
    },
    {
      id: 'barind',
      nameEn: 'Barind Tract (বরেন্দ্র)',
      nameBn: 'বরেন্দ্র অঞ্চলের মাটি',
      desc: 'Drier, lower organic matter',
      values: { moisture: 30, ph: 5.8, nitrogen: 35, phosphorus: 25, potassium: 40, temperature: 25 }
    },
    {
      id: 'char',
      nameEn: 'Char / Sandy Loam (চর)',
      nameBn: 'চরের বেলে দোআঁশ মাটি',
      desc: 'Well-drained, sandy loose soil',
      values: { moisture: 35, ph: 6.8, nitrogen: 30, phosphorus: 30, potassium: 45, temperature: 27 }
    }
  ];

  // ---------------------------------------------------------------------------
  // Build Results View
  // ---------------------------------------------------------------------------
  let resultsContentHtml = '';

  if (state.isAnalyzing) {
    resultsContentHtml = `
      <div class="space-y-4">
        <div class="flex items-center gap-2 text-xs font-bold text-emerald-500 uppercase tracking-widest">
          <svg class="animate-spin h-4 w-4 text-emerald-500" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
            <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
            <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
          </svg>
          <span>${L('AI Scoring 22+ Crops from Dataset...', '২২+ ফসলের ডেটাসেট থেকে সেরা ফসল নির্বাচন করা হচ্ছে...')}</span>
        </div>
        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          ${[1, 2, 3, 4, 5, 6].map(() => `
            <div class="glass-card p-5 rounded-3xl space-y-4 border border-[var(--border-card)]">
              <div class="h-36 rounded-2xl skeleton-shimmer w-full"></div>
              <div class="h-4 w-1/3 rounded skeleton-shimmer"></div>
              <div class="h-6 w-2/3 rounded skeleton-shimmer"></div>
              <div class="grid grid-cols-2 gap-3 pt-2">
                <div class="h-8 rounded-xl skeleton-shimmer"></div>
                <div class="h-8 rounded-xl skeleton-shimmer"></div>
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  } else if (state.hasAnalyzed && state.backendError) {
    resultsContentHtml = `
      <div class="glass-card p-8 rounded-3xl border border-red-500/20 bg-red-500/5 text-center space-y-3">
        <div class="w-12 h-12 rounded-2xl bg-red-500/10 text-red-500 flex items-center justify-center mx-auto text-2xl font-bold">⚠️</div>
        <h3 class="text-sm font-extrabold text-red-500 uppercase tracking-wider">${L('Analysis Error', 'বিশ্লেষণ সমস্যা')}</h3>
        <p class="text-xs text-[var(--text-muted)] max-w-md mx-auto">${state.backendError}</p>
        <p class="text-[11px] text-[var(--text-muted)]">${L('Please verify the backend API server is online and reachable.', 'অনুগ্রহ করে নিশ্চিত করুন ব্যাকেন্ড চালু আছে।')}</p>
      </div>
    `;
  } else if (state.hasAnalyzed && state.results.length > 0) {
    const crops = state.results;

    resultsContentHtml = `
      <div class="space-y-6">
        <!-- Results Header Banner -->
        <div class="p-4 rounded-2xl bg-gradient-to-r from-emerald-500/10 via-teal-500/5 to-transparent border border-emerald-500/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div class="flex items-center gap-3">
            <span class="text-2xl">🌱</span>
            <div>
              <h3 class="text-sm font-black text-[var(--text-main)]">
                ${L(`Top ${crops.length} Recommended Crops for Your Soil`, `আপনার মাটির জন্য শীর্ষ ${crops.length}টি উপযুক্ত ফসল`)}
              </h3>
              <p class="text-[11px] text-[var(--text-muted)] mt-0.5">
                ${L(`Evaluated ${state.totalEvaluated || 22} crops from agronomic dataset against your manual inputs.`, `আপনার দেওয়া তথ্যের ভিত্তিতে ২২+ ফসলের ডেটাসেট থেকে সেরা ফসল সাজানো হয়েছে।`)}
              </p>
            </div>
          </div>
          <span class="px-3 py-1 rounded-xl bg-emerald-500/20 text-emerald-500 text-xs font-black uppercase tracking-wider shrink-0 border border-emerald-500/30">
            ★ ${L('Best Matched', 'সর্বাধিক মানানসই')}
          </span>
        </div>

        <!-- Crops Grid -->
        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          ${crops.map((crop, idx) => {
            const name      = currentLang === 'bn' ? (crop.nameBn || crop.nameEn) : crop.nameEn;
            const season    = currentLang === 'bn' ? (crop.seasonBn || crop.season) : crop.season;
            const score     = crop.score || 0;
            const isTop1    = idx === 0;
            const suitLabelEn = crop.suitability || (score >= 80 ? 'Highly Suitable' : score >= 60 ? 'Suitable' : 'Marginally Suitable');
            const suitMap = {
              'Highly Suitable': 'অত্যন্ত উপযুক্ত',
              'Suitable': 'উপযুক্ত',
              'Marginally Suitable': 'সীমিত উপযোগী'
            };
            const suitLabel = currentLang === 'bn' ? (suitMap[suitLabelEn] || suitLabelEn) : suitLabelEn;

            const waterDemandEn = crop.waterDemand || 'Medium';
            const waterMap = {
              'Low': 'কম',
              'Medium': 'মাঝারি',
              'High': 'উচ্চ',
              'Very High': 'অত্যন্ত উচ্চ'
            };
            const waterDemand = currentLang === 'bn' ? (waterMap[waterDemandEn] || crop.waterDemandBn || waterDemandEn) : waterDemandEn;

            const riskColor = score >= 80 ? 'text-emerald-500' : score >= 60 ? 'text-amber-500' : 'text-red-400';
            const barColor  = score >= 80 ? 'bg-emerald-500' : score >= 60 ? 'bg-amber-400' : 'bg-red-400';
            const imgUrl    = (typeof window.getCropImageUrl === 'function') ? window.getCropImageUrl(crop) : 'images/crops/default.jpg?v=wiki_20261108';

            return `
              <div class="glass-card p-4 rounded-3xl border ${isTop1 ? 'border-emerald-500/50 ring-2 ring-emerald-500/20 shadow-lg shadow-emerald-500/10' : 'border-[var(--border-card)]'} flex flex-col justify-between group hover:border-emerald-500/40 hover:-translate-y-1 transition-all duration-300">
                <div class="space-y-3">
                  <!-- Image Header -->
                  <div class="h-36 rounded-2xl overflow-hidden relative shadow-inner">
                    <img class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" src="${imgUrl}" alt="${name}" loading="lazy" onerror="this.onerror=null;this.src='images/crops/default.jpg';">
                    <div class="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-transparent flex items-end p-3.5">
                      <div class="w-full">
                        <div class="flex items-center justify-between gap-1 mb-0.5">
                          <span class="px-2 py-0.5 rounded text-[8px] font-bold bg-emerald-500 text-white uppercase tracking-wider">${season}</span>
                          ${isTop1 ? `<span class="px-2 py-0.5 rounded text-[8px] font-extrabold bg-amber-400 text-black uppercase tracking-wider shadow">★ ${L('TOP CHOICE', 'শীর্ষ পছন্দ')}</span>` : `<span class="text-[9px] text-white/70 font-mono font-bold">#${idx + 1}</span>`}
                        </div>
                        <h4 class="text-base font-extrabold text-white leading-tight drop-shadow-sm">${name}</h4>
                      </div>
                    </div>
                  </div>

                  <!-- Score Bar -->
                  <div>
                    <div class="flex items-center justify-between text-xs font-bold mb-1">
                      <span class="text-[10px] text-[var(--text-muted)] uppercase tracking-wider">${L('Compatibility Score', 'উপযোগিতা স্কোর')}</span>
                      <span class="font-black text-sm ${riskColor}">${score}%</span>
                    </div>
                    <div class="w-full bg-gray-200 dark:bg-emerald-950/20 h-2 rounded-full overflow-hidden">
                      <div class="${barColor} h-full transition-all duration-700 rounded-full" style="width: ${score}%"></div>
                    </div>
                  </div>

                  <!-- Quick Stats Grid -->
                  <div class="grid grid-cols-2 gap-2 text-xs">
                    <div class="p-2 rounded-xl bg-gray-100/50 dark:bg-emerald-950/10 border border-[var(--border-card)]">
                      <span class="text-[9px] text-[var(--text-muted)] font-bold uppercase tracking-wider block">${L('Water Demand', 'পানির চাহিদা')}</span>
                      <span class="text-[10px] font-extrabold text-[var(--text-main)] block mt-0.5 truncate">${waterDemand}</span>
                    </div>
                    <div class="p-2 rounded-xl bg-gray-100/50 dark:bg-emerald-950/10 border border-[var(--border-card)]">
                      <span class="text-[9px] text-[var(--text-muted)] font-bold uppercase tracking-wider block">${L('Suitability', 'উপযুক্ততা')}</span>
                      <span class="text-[10px] font-extrabold ${riskColor} block mt-0.5 truncate">${suitLabel}</span>
                    </div>
                  </div>

                  <!-- Optimal Ranges Pill -->
                  <div class="px-2.5 py-1.5 rounded-xl bg-emerald-500/5 border border-emerald-500/10 text-[9px] text-[var(--text-muted)] space-y-0.5">
                    <div class="flex justify-between"><span>${L('pH Ideal:', 'আদর্শ pH:')}</span> <strong class="text-[var(--text-main)]">${crop.phRange || '—'}</strong></div>
                    <div class="flex justify-between"><span>${L('Moisture Ideal:', 'আদর্শ আর্দ্রতা:')}</span> <strong class="text-[var(--text-main)]">${crop.moistureRange || '—'}</strong></div>
                  </div>

                  <!-- Warnings (if any) -->
                  ${crop.warnings && crop.warnings.length > 0 ? `
                    <div class="p-2 rounded-xl bg-amber-500/10 border border-amber-500/20 space-y-0.5">
                      ${crop.warnings.map(w => `<p class="text-[9px] text-amber-500 font-semibold leading-tight">⚠️ ${w}</p>`).join('')}
                    </div>
                  ` : ''}

                  <!-- Note -->
                  <p class="text-[10px] text-[var(--text-muted)] leading-relaxed line-clamp-2 italic">
                    "${crop.generalNote || ''}"
                  </p>
                </div>

                <button data-crop-detail-btn="${crop.id}" class="w-full mt-3 py-2.5 rounded-xl border border-[var(--border-card)] hover:bg-emerald-500 hover:text-white hover:border-emerald-500 text-xs font-extrabold text-[var(--text-main)] transition-colors focus:outline-none">
                  ${L('View Full Agronomic Details', 'সম্পূর্ণ চাষাবাদ বিবরণ দেখুন')} →
                </button>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  } else {
    // Initial Empty State
    resultsContentHtml = `
      <div class="glass-card p-12 rounded-3xl flex flex-col items-center justify-center text-center border-dashed border-2 border-[var(--border-card)] space-y-4">
        <div class="w-16 h-16 rounded-2xl bg-emerald-500/10 text-emerald-500 flex items-center justify-center text-3xl">
          🌾
        </div>
        <div class="max-w-md space-y-1.5">
          <h3 class="text-base font-extrabold text-[var(--text-main)] tracking-wide">
            ${L('Ready for Crop Recommendation Analysis', 'ফসল সুপারিশের জন্য ডেটা ইনপুট প্রস্তুত')}
          </h3>
          <p class="text-xs text-[var(--text-muted)] leading-relaxed">
            ${L('Enter your soil measurements manually on the left or click Auto-Fill from sensors. Our backend dataset matches 22+ crops to find your best unique yield.',
                'বাম পাশের ফর্মে আপনার মাটির তথ্য ম্যানুয়ালি দিন অথবা অটো-ফিল বাটন চাপুন। ব্যাকেন্ডের ২২+ ফসলের ডেটাসেট থেকে সেরা ফসল দেখানো হবে।')}
          </p>
        </div>
        <div class="flex flex-wrap gap-2 justify-center pt-2">
          <span class="px-3 py-1.5 rounded-xl bg-gray-100/50 dark:bg-emerald-950/20 text-[11px] font-bold text-[var(--text-muted)] border border-[var(--border-card)]">
            💧 ${L('Moisture & pH Driven', 'আর্দ্রতা ও pH ভিত্তিক')}
          </span>
          <span class="px-3 py-1.5 rounded-xl bg-gray-100/50 dark:bg-emerald-950/20 text-[11px] font-bold text-[var(--text-muted)] border border-[var(--border-card)]">
            🌱 ${L('NPK Balanced', 'নাইট্রোজেন-ফসফরাস-পটাশ')}
          </span>
          <span class="px-3 py-1.5 rounded-xl bg-gray-100/50 dark:bg-emerald-950/20 text-[11px] font-bold text-[var(--text-muted)] border border-[var(--border-card)]">
            🇧🇩 ${L('Bangladesh Agronomic Dataset', 'বাংলাদেশ কৃষি ডেটাসেট')}
          </span>
        </div>
      </div>
    `;
  }

  // ---------------------------------------------------------------------------
  // Main Container HTML
  // ---------------------------------------------------------------------------
  container.className = "space-y-6 fade-in";
  container.innerHTML = `
    <!-- Top Header -->
    <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
      <div>
        <h1 class="text-2xl lg:text-3xl font-extrabold text-[var(--text-main)] tracking-tight flex items-center gap-2">
          <span>🌾</span>
          <span>${t('navCropRecommendation')}</span>
        </h1>
        <p class="text-xs text-[var(--text-muted)] font-medium mt-1 leading-relaxed">
          ${L('Manual soil parameter input & AI-powered crop recommendation from backend dataset.',
              'ম্যানুয়াল মাটির তথ্য ইনপুট ও ব্যাকেন্ড ডেটাসেট থেকে সেরা ফসল নির্বাচন।')}
        </p>
      </div>

      <!-- Quick Action Buttons -->
      <div class="flex items-center gap-2 flex-wrap">
        <button id="recom-autofill-btn" class="px-4 py-2 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-500 border border-emerald-500/20 text-xs font-bold transition-all flex items-center gap-1.5">
          <span>⚡</span>
          <span>${L('Auto-Fill from Live Sensors', 'সেন্সর থেকে পূরণ')}</span>
        </button>
      </div>
    </div>

    <!-- Main 2-Column Grid -->
    <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">

      <!-- LEFT COLUMN: Manual Soil Parameter Form -->
      <div class="glass-card p-6 rounded-3xl h-fit space-y-5 border border-[var(--border-card)]">
        <div class="flex items-center justify-between pb-3 border-b border-[var(--border-card)]">
          <div class="flex items-center gap-2">
            <span class="p-1.5 rounded-lg bg-emerald-500/10 text-emerald-500 font-bold">✍️</span>
            <h3 class="text-sm font-black uppercase text-[var(--text-main)] tracking-wider">
              ${L('Manual Soil Data Input', 'ম্যানুয়াল মাটির তথ্য')}
            </h3>
          </div>
          <span class="text-[9px] font-bold text-emerald-500 bg-emerald-500/10 px-2 py-0.5 rounded-full uppercase">
            ${L('Custom Input', 'কাস্টম ইনপুট')}
          </span>
        </div>

        <!-- Quick Soil Presets for Fast Testing -->
        <div>
          <label class="block text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wider mb-2">
            ${L('⚡ Quick Presets (Optional)', '⚡ মাটির নমুনা প্রিসেট')}
          </label>
          <div class="grid grid-cols-2 gap-2">
            ${SOIL_PRESETS.map(p => `
              <button type="button" data-preset-id="${p.id}" class="p-2 rounded-xl border border-[var(--border-card)] hover:border-emerald-500/40 hover:bg-emerald-500/5 text-left text-[10px] font-bold text-[var(--text-main)] transition-colors">
                <span class="block truncate">${p.nameEn}</span>
                <span class="text-[8px] text-[var(--text-muted)] font-normal block truncate">${p.desc}</span>
              </button>
            `).join('')}
          </div>
        </div>

        <form id="recom-input-form" class="space-y-4" onsubmit="return false;">
          
          <!-- Moisture Input -->
          <div>
            <div class="flex justify-between items-center mb-1">
              <label for="input-moisture" class="block text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wider">
                💧 ${L('Soil Moisture (%) *', 'মাটির আর্দ্রতা (%) *')}
              </label>
              <span class="text-[9px] text-[var(--text-muted)] font-mono">10% - 95%</span>
            </div>
            <input type="number" id="input-moisture" min="0" max="100" step="0.1" required
              value="${state.inputs.moisture}" placeholder="e.g. 55"
              class="w-full px-3.5 py-2.5 rounded-xl border border-[var(--border-card)] bg-transparent text-[var(--text-main)] text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition-smooth">
          </div>

          <!-- pH Input -->
          <div>
            <div class="flex justify-between items-center mb-1">
              <label for="input-ph" class="block text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wider">
                🧪 ${L('Soil pH Level *', 'মাটির pH মাত্রা *')}
              </label>
              <span class="text-[9px] text-[var(--text-muted)] font-mono">3.0 - 10.0</span>
            </div>
            <input type="number" id="input-ph" min="3" max="10" step="0.05" required
              value="${state.inputs.ph}" placeholder="e.g. 6.5"
              class="w-full px-3.5 py-2.5 rounded-xl border border-[var(--border-card)] bg-transparent text-[var(--text-main)] text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition-smooth">
          </div>

          <!-- N-P-K Nutrients Row -->
          <div>
            <label class="block text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wider mb-1">
              🌱 ${L('Nutrient Values (NPK mg/kg)', 'মাটির পুষ্টি উপাদান (NPK)')}
            </label>
            <div class="grid grid-cols-3 gap-2">
              <div>
                <span class="block text-[8px] font-extrabold text-emerald-500 uppercase tracking-widest mb-1 text-center">N (Nitrogen)</span>
                <input type="number" id="input-n" min="0" max="300" step="1"
                  value="${state.inputs.nitrogen}" placeholder="50"
                  class="w-full px-2 py-2 rounded-xl border border-[var(--border-card)] bg-transparent text-[var(--text-main)] text-center text-xs font-bold focus:outline-none focus:ring-1 focus:ring-emerald-500 transition-smooth">
              </div>
              <div>
                <span class="block text-[8px] font-extrabold text-teal-400 uppercase tracking-widest mb-1 text-center">P (Phosphorus)</span>
                <input type="number" id="input-p" min="0" max="300" step="1"
                  value="${state.inputs.phosphorus}" placeholder="35"
                  class="w-full px-2 py-2 rounded-xl border border-[var(--border-card)] bg-transparent text-[var(--text-main)] text-center text-xs font-bold focus:outline-none focus:ring-1 focus:ring-emerald-500 transition-smooth">
              </div>
              <div>
                <span class="block text-[8px] font-extrabold text-orange-400 uppercase tracking-widest mb-1 text-center">K (Potassium)</span>
                <input type="number" id="input-k" min="0" max="300" step="1"
                  value="${state.inputs.potassium}" placeholder="50"
                  class="w-full px-2 py-2 rounded-xl border border-[var(--border-card)] bg-transparent text-[var(--text-main)] text-center text-xs font-bold focus:outline-none focus:ring-1 focus:ring-emerald-500 transition-smooth">
              </div>
            </div>
          </div>

          <!-- Temperature Input -->
          <div>
            <div class="flex justify-between items-center mb-1">
              <label for="input-temp" class="block text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wider">
                🌡️ ${L('Temperature (°C) *', 'তাপমাত্রা (°C) *')}
              </label>
              <span class="text-[9px] text-[var(--text-muted)] font-mono">10°C - 50°C</span>
            </div>
            <input type="number" id="input-temp" min="5" max="55" step="0.5" required
              value="${state.inputs.temperature}" placeholder="e.g. 26"
              class="w-full px-3.5 py-2.5 rounded-xl border border-[var(--border-card)] bg-transparent text-[var(--text-main)] text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition-smooth">
          </div>

          <!-- Save to Dashboard Checkbox -->
          <div class="flex items-center gap-2 pt-1">
            <input type="checkbox" id="recom-sync-dashboard" ${state.saveToDashboard ? 'checked' : ''} class="w-4 h-4 rounded border-gray-300 text-emerald-500 focus:ring-emerald-500">
            <label for="recom-sync-dashboard" class="text-xs text-[var(--text-muted)] font-medium cursor-pointer">
              ${L('Also update Dashboard with these manual inputs', 'ড্যাশবোর্ডেও এই তথ্য সাথে সাথে আপডেট করুন')}
            </label>
          </div>

          <!-- Submit Button -->
          <button id="recom-submit-btn" type="submit" class="w-full py-3.5 rounded-2xl bg-emerald-500 hover:bg-emerald-600 active:scale-98 text-white font-extrabold text-sm shadow-xl shadow-emerald-500/20 transition-all flex items-center justify-center gap-2">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/>
            </svg>
            <span>${L('Analyze & Get Recommendations', 'বিশ্লেষণ করুন ও ফসল দেখুন')}</span>
          </button>
        </form>
      </div>

      <!-- RIGHT COLUMN: Recommendation Output Cards -->
      <div class="lg:col-span-2">
        <div id="recom-results-workspace">
          ${resultsContentHtml}
        </div>
      </div>

    </div>
  `;

  // ---------------------------------------------------------------------------
  // Form submission handler: calls backend API
  // ---------------------------------------------------------------------------
  const form = container.querySelector('#recom-input-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();

    const parseNum = (id) => {
      const el = container.querySelector('#' + id);
      const val = parseFloat(el ? el.value : '');
      return isNaN(val) ? null : val;
    };

    const moist = parseNum('input-moisture');
    const ph    = parseNum('input-ph');
    const temp  = parseNum('input-temp');
    const n     = parseNum('input-n');
    const p     = parseNum('input-p');
    const k     = parseNum('input-k');
    const syncDashboard = container.querySelector('#recom-sync-dashboard')?.checked || false;

    if (moist === null || ph === null || temp === null) {
      window.appState.triggerToast('warning',
        'Please enter Moisture, pH and Temperature.',
        'অনুগ্রহ করে আর্দ্রতা, pH ও তাপমাত্রা লিখুন।'
      );
      return;
    }

    // Save inputs to state
    state.inputs = {
      moisture: moist,
      ph: ph,
      temperature: temp,
      nitrogen: n,
      phosphorus: p,
      potassium: k
    };
    state.saveToDashboard = syncDashboard;
    state.isAnalyzing = true;
    state.hasAnalyzed = false;
    state.backendError = null;

    renderRecommendationPage(container); // Repaint with loading skeleton

    try {
      // Call backend API /api/crop-recommendation
      const payload = {
        moisture: moist,
        ph: ph,
        temperature: temp,
        save: false
      };
      if (n !== null) payload.nitrogen = n;
      if (p !== null) payload.phosphorus = p;
      if (k !== null) payload.potassium = k;

      const res = await window.soilApi.getCropRecommendation(payload);

      state.isAnalyzing = false;
      state.hasAnalyzed = true;

      if (res.ok && res.data) {
        state.results = res.data.recommendations || [];
        state.totalEvaluated = res.data.total_crops_evaluated || state.results.length;
        state.disclaimer = res.data.disclaimer || null;
        state.backendError = null;

        // If user wants to sync to dashboard / live sensors
        if (syncDashboard) {
          window.appState.updateSensor('moisture', moist);
          window.appState.updateSensor('ph', ph);
          window.appState.updateSensor('temperature', temp);
          if (n !== null) window.appState.sensors.nitrogen   = n;
          if (p !== null) window.appState.sensors.phosphorus = p;
          if (k !== null) window.appState.sensors.potassium  = k;
          
          // Auto health score calculation
          let health = 50;
          if (moist >= 30 && moist <= 75) health += 15;
          if (ph >= 6.0 && ph <= 7.2) health += 15;
          if (n >= 30 && n <= 100) health += 10;
          if (p >= 20 && p <= 70) health += 5;
          if (k >= 25 && k <= 80) health += 5;
          window.appState.sensors.healthScore = Math.min(98, health);
          window.appState.sensors.lastUpdated = new Date();

          if (window.appState.broadcast) {
            window.appState.broadcast('sensorUpdate', window.appState.sensors);
          }
        }

        window.appState.triggerToast('success',
          `Found ${state.results.length} crops for your soil parameters! Top choice: ${state.results[0]?.nameEn || 'Recommended Crop'}`,
          `আপনার মাটির জন্য ${state.results.length}টি উপযুক্ত ফসল পাওয়া গেছে! সেরা ফসল: ${state.results[0]?.nameBn || 'সুপারিশকৃত ফসল'}`
        );
      } else {
        state.results = [];
        state.backendError = res.error || 'Failed to fetch recommendations from backend.';
        window.appState.triggerToast('danger', state.backendError, 'ব্যাকেন্ড থেকে তথ্য পেতে সমস্যা হয়েছে।');
      }
    } catch (err) {
      state.isAnalyzing = false;
      state.hasAnalyzed = true;
      state.backendError = err.message || 'Network request failed.';
      window.appState.triggerToast('danger', state.backendError, 'নেটওয়ার্ক সংযোগ ব্যর্থ হয়েছে।');
    }

    renderRecommendationPage(container); // Repaint with final results
  });

  // ---------------------------------------------------------------------------
  // Quick Presets Handler
  // ---------------------------------------------------------------------------
  container.querySelectorAll('[data-preset-id]').forEach(btn => {
    btn.addEventListener('click', () => {
      const presetId = btn.getAttribute('data-preset-id');
      const preset = SOIL_PRESETS.find(p => p.id === presetId);
      if (preset) {
        container.querySelector('#input-moisture').value = preset.values.moisture;
        container.querySelector('#input-ph').value       = preset.values.ph;
        container.querySelector('#input-temp').value     = preset.values.temperature;
        container.querySelector('#input-n').value        = preset.values.nitrogen;
        container.querySelector('#input-p').value        = preset.values.phosphorus;
        container.querySelector('#input-k').value        = preset.values.potassium;

        window.appState.triggerToast('info',
          `Loaded preset: ${preset.nameEn}`,
          `নমুনা প্রিসেট লোড হয়েছে: ${preset.nameBn}`
        );
      }
    });
  });

  // ---------------------------------------------------------------------------
  // Auto-Fill from Sensors Handler
  // ---------------------------------------------------------------------------
  const autofillBtn = container.querySelector('#recom-autofill-btn');
  if (autofillBtn) {
    autofillBtn.addEventListener('click', () => {
      const curSensors = window.appState.sensors;
      if (curSensors.moisture === null && curSensors.ph === null) {
        window.appState.triggerToast('warning',
          'No sensor data in memory yet. You can enter manually or choose a preset.',
          'এখনো কোনো সেন্সর তথ্য নেই। আপনি সরাসরি ম্যানুয়ালি টাইপ করুন বা প্রিসেট বেছে নিন।'
        );
        return;
      }
      if (curSensors.moisture !== null)    container.querySelector('#input-moisture').value = curSensors.moisture;
      if (curSensors.ph !== null)          container.querySelector('#input-ph').value       = curSensors.ph;
      if (curSensors.temperature !== null) container.querySelector('#input-temp').value     = curSensors.temperature;
      if (curSensors.nitrogen !== null)    container.querySelector('#input-n').value        = curSensors.nitrogen;
      if (curSensors.phosphorus !== null)  container.querySelector('#input-p').value        = curSensors.phosphorus;
      if (curSensors.potassium !== null)   container.querySelector('#input-k').value        = curSensors.potassium;

      window.appState.triggerToast('success',
        'Auto-filled from live IoT / Dashboard sensors!',
        'ড্যাশবোর্ড ও সেন্সর থেকে ডেটা পূরণ করা হয়েছে!'
      );
    });
  }

  // ---------------------------------------------------------------------------
  // Detail Modal Triggers
  // ---------------------------------------------------------------------------
  if (state.hasAnalyzed && !state.isAnalyzing) {
    container.querySelectorAll('[data-crop-detail-btn]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-crop-detail-btn');
        const crop = state.results.find(c => c.id === id);
        if (crop) {
          window.appState.openModal('cropDetail', { crop });
        }
      });
    });
  }
}

window.renderRecommendationPage = renderRecommendationPage;
