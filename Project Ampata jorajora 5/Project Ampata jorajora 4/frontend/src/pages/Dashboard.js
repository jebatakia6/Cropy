// Dashboard Home Page View
function renderDashboardPage(container) {
  if (!container) return;

  const t = window.i18n.t;
  const currentLang = window.appState.language;
  const s = window.appState.sensors;
  const unreadAlerts = window.appState.alerts.filter(a => !a.read).slice(0, 3);

  const user = window.appState.currentUser || {};
  const userName = user.name || (user.email ? user.email.split('@')[0] : (currentLang === 'bn' ? 'কৃষক' : 'Farmer'));
  const userLoc = (user.location || '').trim();

  // Helper: show value or null placeholder
  const val = (v, suffix = '') => v !== null && v !== undefined ? `${v}${suffix}` : `<span class="text-gray-400 dark:text-gray-600 font-bold text-lg">—</span>`;
  const pct = (v, max = 100) => v !== null && v !== undefined ? (v / max) * 100 : 0;
  const hasData = s.moisture !== null;

  // Calculate dynamic Soil Health Score if not yet computed
  if (hasData && (s.healthScore === null || s.healthScore === undefined) && window.calculateSoilHealth) {
    const h = window.calculateSoilHealth(s.moisture, s.ph, s.temperature, s.nitrogen, s.phosphorus, s.potassium);
    if (h) s.healthScore = h.score;
  }

  // ph label helper
  const phLabel = s.ph !== null
    ? (s.ph < 6.0 ? t('phAcidic') : s.ph > 7.2 ? t('phAlkaline') : t('phOptimal'))
    : `<span class="text-gray-400">—</span>`;

  // Dynamic Best Crop calculation based on latest AI recommendation & live soil sensors
  const getTopRecommendedCrops = () => {
    const rawList = (window.mockData && window.mockData.cropsDb) ? window.mockData.cropsDb : [];
    const crops = rawList.map(c => Object.assign({}, c));
    const lastRec = window.appState.lastRecommendation;
    const hasSensors = s.moisture !== null && !isNaN(s.moisture);
    const m = hasSensors ? parseFloat(s.moisture) : 65.0;
    const p = (s.ph !== null && !isNaN(s.ph)) ? parseFloat(s.ph) : 6.5;

    crops.forEach(c => {
      let score = c.compatibility || 80;
      if (hasSensors) {
        if (c.phRange) {
          const parts = c.phRange.split('-').map(x => parseFloat(x));
          if (parts.length === 2) {
            const [pMin, pMax] = parts;
            if (p < pMin) score -= (pMin - p) * 12;
            else if (p > pMax) score -= (p - pMax) * 12;
          }
        }
        if (c.moistureRange) {
          const parts = c.moistureRange.replace(/%/g, '').split('-').map(x => parseFloat(x));
          if (parts.length === 2) {
            const [mMin, mMax] = parts;
            if (m < mMin) score -= (mMin - m) * 0.7;
            else if (m > mMax) score -= (m - mMax) * 0.7;
          }
        }
        score = Math.max(50, Math.min(98, Math.round(score)));
      }
      c.score = score;
    });

    // Sort descending by score so highest compatibility is always first
    crops.sort((a, b) => (b.score || b.compatibility) - (a.score || a.compatibility));

    // If an explicit AI advisory exists (from Live Test or Manual Input), ensure that recommended crop is top #1
    if (lastRec) {
      const recName = String(lastRec.recommended_crop || lastRec.crop || '').toLowerCase();
      const recBn = String(lastRec.recommended_crop_bn || '').toLowerCase();
      const fitScore = lastRec.fit_score || 96;

      const foundIdx = crops.findIndex(c =>
        (c.nameEn && c.nameEn.toLowerCase().includes(recName)) ||
        (c.id && c.id.toLowerCase().includes(recName)) ||
        (recBn && c.nameBn && c.nameBn.toLowerCase().includes(recBn))
      );

      if (foundIdx !== -1) {
        const topCrop = crops.splice(foundIdx, 1)[0];
        topCrop.score = Math.max(topCrop.score, fitScore);
        topCrop.isAIRecommended = true;
        crops.unshift(topCrop);
      } else if (lastRec.recommended_crop) {
        crops.unshift({
          id: recName.replace(/\s+/g, '_'),
          nameEn: lastRec.recommended_crop,
          nameBn: lastRec.recommended_crop_bn || lastRec.recommended_crop,
          image: window.getCropImageUrl(lastRec.recommended_crop),
          score: fitScore,
          seasonEn: 'Recommended Cycle',
          seasonBn: 'অনুকূল মৌসুম',
          isAIRecommended: true,
          compatibility: fitScore
        });
      }
    }

    return crops.slice(0, 3);
  };

  const topCrops = getTopRecommendedCrops();

  container.className = "space-y-6 fade-in";
  container.innerHTML = `
    <!-- Top Row: Welcome & Dynamic Summary Status Bar -->
    <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
      <div>
        <h1 class="text-2xl lg:text-3xl font-extrabold text-[var(--text-main)] tracking-tight">
          ${currentLang === 'bn' ? `${userName}-এর খামার ড্যাশবোর্ড` : `${userName}'s Farm Dashboard`}
        </h1>
        <p class="text-xs text-[var(--text-muted)] font-medium mt-1 leading-relaxed flex items-center gap-2 flex-wrap">
          <span>${t('projectSubtitle')}</span>
          ${userLoc ? `
            <span class="inline-block w-1 h-1 rounded-full bg-emerald-500"></span>
            <span class="text-emerald-500 font-semibold">${userLoc}</span>
          ` : ''}
        </p>
      </div>
      <div class="flex items-center gap-3">
        <button id="db-refresh-btn" class="group relative px-5 py-2.5 rounded-2xl bg-white dark:bg-[#0c1611] border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-100 hover:border-emerald-500 dark:hover:border-emerald-400 hover:text-emerald-500 dark:hover:text-emerald-400 hover:shadow-md hover:shadow-emerald-500/10 dark:hover:shadow-[0_0_15px_rgba(52,211,153,0.18)] hover:-translate-y-0.5 active:translate-y-0 transition-all duration-300 inline-flex items-center justify-center gap-2.5 whitespace-nowrap shrink-0 cursor-pointer focus:outline-none disabled:opacity-60 disabled:cursor-wait">
          <!-- Refresh Icon (Rotates 180deg on hover and turns emerald) -->
          <svg id="refresh-icon" class="w-4 h-4 shrink-0 text-current transition-transform duration-500 ease-out group-hover:rotate-180" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"></path>
          </svg>
          <!-- Refresh Text (Turns emerald on hover) -->
          <span id="refresh-text" class="font-bold text-xs tracking-wide text-current transition-colors duration-300 whitespace-nowrap">
            ${t('btnRefresh')}
          </span>
        </button>
      </div>
    </div>

    <!-- Overview Grid Cards -->
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4">
      
      <!-- Moisture -->
      <div class="glass-card p-4 rounded-2xl flex flex-col justify-between min-h-[120px] group cursor-default transition-all duration-300 hover:shadow-lg hover:shadow-blue-500/10 hover:-translate-y-0.5 hover:border-blue-400/30">
        <div class="flex justify-between items-center text-[var(--text-muted)]">
          <span class="text-[10px] font-bold uppercase tracking-wider">${t('sensorMoisture')}</span>
          <span class="p-1.5 rounded-lg bg-blue-500/10 text-blue-500 group-hover:bg-blue-500/20 transition-colors">
            <svg class="w-4 h-4" fill="currentColor" viewBox="0 0 20 20" xmlns="http://www.w3.org/2000/svg"><path d="M2 10a8 8 0 018-8v8h8a8 8 0 11-16 0z"></path><path d="M12 2.252A8.014 8.014 0 0117.748 8H12V2.252z"></path></svg>
          </span>
        </div>
        <div class="mt-2">
          <span class="text-2xl font-black text-[var(--text-main)]">${val(s.moisture, '%')}</span>
          <div class="w-full bg-gray-200 dark:bg-emerald-950/20 h-1.5 rounded-full mt-2 overflow-hidden">
            <div class="bg-blue-500 h-full transition-all duration-1000" style="width: ${pct(s.moisture)}%"></div>
          </div>
          ${!hasData ? `<p class="text-[9px] text-gray-400 mt-1 font-semibold">${currentLang === 'bn' ? 'ডেটা নেই' : 'No data yet'}</p>` : ''}
        </div>
      </div>

      <!-- pH Level -->
      <div class="glass-card p-4 rounded-2xl flex flex-col justify-between min-h-[120px] group cursor-default transition-all duration-300 hover:shadow-lg hover:shadow-emerald-500/10 hover:-translate-y-0.5 hover:border-emerald-400/30">
        <div class="flex justify-between items-center text-[var(--text-muted)]">
          <span class="text-[10px] font-bold uppercase tracking-wider">${t('sensorPH')}</span>
          <span class="p-1.5 rounded-lg bg-emerald-500/10 text-emerald-500 group-hover:bg-emerald-500/20 transition-colors">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19.428 15.428a2 2 0 00-1.022-.547l-2.387-.477a6 6 0 00-3.86.517l-.318.158a6 6 0 01-3.86.517L6.05 15.21a2 2 0 00-1.806.547"></path></svg>
          </span>
        </div>
        <div class="mt-2">
          <span class="text-2xl font-black text-[var(--text-main)]">${val(s.ph)}</span>
          ${s.ph !== null ? `<span class="text-[10px] font-bold ml-1.5 text-emerald-500 uppercase tracking-widest">${phLabel}</span>` : ''}
          <div class="w-full bg-gray-200 dark:bg-emerald-950/20 h-1.5 rounded-full mt-2 overflow-hidden">
            <div class="bg-emerald-500 h-full transition-all duration-1000" style="width: ${pct(s.ph, 14)}%"></div>
          </div>
          ${!hasData ? `<p class="text-[9px] text-gray-400 mt-1 font-semibold">${currentLang === 'bn' ? 'ডেটা নেই' : 'No data yet'}</p>` : ''}
        </div>
      </div>

      <!-- Temp -->
      <div class="glass-card p-4 rounded-2xl flex flex-col justify-between min-h-[120px] group cursor-default transition-all duration-300 hover:shadow-lg hover:shadow-orange-500/10 hover:-translate-y-0.5 hover:border-orange-400/30">
        <div class="flex justify-between items-center text-[var(--text-muted)]">
          <span class="text-[10px] font-bold uppercase tracking-wider">${t('sensorTemp')}</span>
          <span class="p-1.5 rounded-lg bg-orange-500/10 text-orange-500 group-hover:bg-orange-500/20 transition-colors">
            <svg class="w-4 h-4" fill="currentColor" viewBox="0 0 20 20" xmlns="http://www.w3.org/2000/svg"><path fill-rule="evenodd" d="M5.05 4.05a7 7 0 119.9 9.9L10 18.9l-4.95-4.95a7 7 0 010-9.9zM10 11a2 2 0 100-4 2 2 0 000 4z" clip-rule="evenodd"></path></svg>
          </span>
        </div>
        <div class="mt-2">
          <span class="text-2xl font-black text-[var(--text-main)]">${val(s.temperature, '°C')}</span>
          <div class="w-full bg-gray-200 dark:bg-emerald-950/20 h-1.5 rounded-full mt-2 overflow-hidden">
            <div class="bg-orange-500 h-full transition-all duration-1000" style="width: ${pct(s.temperature, 50)}%"></div>
          </div>
          ${!hasData ? `<p class="text-[9px] text-gray-400 mt-1 font-semibold">${currentLang === 'bn' ? 'ডেটা নেই' : 'No data yet'}</p>` : ''}
        </div>
      </div>

      <!-- Soil Health -->
      <div class="glass-card p-4 rounded-2xl flex flex-col justify-between min-h-[120px] group cursor-default transition-all duration-300 hover:shadow-lg hover:shadow-teal-500/10 hover:-translate-y-0.5 hover:border-teal-400/30">
        <div class="flex justify-between items-center text-[var(--text-muted)]">
          <span class="text-[10px] font-bold uppercase tracking-wider">${t('sensorHealth')}</span>
          <span class="p-1.5 rounded-lg bg-teal-500/10 text-teal-500 group-hover:bg-teal-500/20 transition-colors">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z"></path></svg>
          </span>
        </div>
        <div class="mt-2">
          <span class="text-2xl font-black text-[var(--text-main)]">${val(s.healthScore, '%')}</span>
          <div class="w-full bg-gray-200 dark:bg-emerald-950/20 h-1.5 rounded-full mt-2 overflow-hidden">
            <div class="bg-teal-500 h-full transition-all duration-1000" style="width: ${pct(s.healthScore)}%"></div>
          </div>
          ${!hasData ? `<p class="text-[9px] text-gray-400 mt-1 font-semibold">${currentLang === 'bn' ? 'ডেটা নেই' : 'No data yet'}</p>` : ''}
        </div>
      </div>

      <!-- Irrigation Status -->
      <div class="glass-card p-4 rounded-2xl flex flex-col justify-between min-h-[120px] group cursor-default transition-all duration-300 hover:shadow-lg hover:shadow-sky-500/10 hover:-translate-y-0.5 hover:border-sky-400/30">
        <div class="flex justify-between items-center text-[var(--text-muted)]">
          <span class="text-[10px] font-bold uppercase tracking-wider">${t('sensorIrrigation')}</span>
          <span class="p-1.5 rounded-lg bg-sky-500/10 text-sky-400 group-hover:bg-sky-500/20 transition-colors">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19.428 15.428a2 2 0 00-1.022-.547l-2.387-.477a6 6 0 00-3.86.517l-.318.158a6 6 0 01-3.86.517L6.05 15.21a2 2 0 00-1.806.547"></path></svg>
          </span>
        </div>
        <div class="mt-2 flex flex-col justify-end">
          <span class="text-lg font-black text-[var(--text-main)] truncate uppercase tracking-wide">
            ${hasData ? (s.irrigation === 'active' ? t('statusActive') : t('statusIdle')) : '<span class="text-gray-400 font-bold text-lg">—</span>'}
          </span>
          <span class="text-[9px] font-bold text-sky-400 uppercase tracking-widest mt-1 flex items-center gap-1">
            <span class="w-1.5 h-1.5 rounded-full ${hasData && s.irrigation === 'active' ? 'bg-sky-400 animate-ping' : 'bg-gray-400'}"></span>
            ${hasData ? (s.irrigation === 'active' ? t('irrigationPumpConnected') : t('irrigationValveReady')) : (currentLang === 'bn' ? 'ডেটা নেই' : 'No data yet')}
          </span>
        </div>
      </div>

      <!-- AI Status -->
      <div class="glass-card p-4 rounded-2xl flex flex-col justify-between min-h-[120px] group cursor-default transition-all duration-300 hover:shadow-lg hover:shadow-purple-500/10 hover:-translate-y-0.5 hover:border-purple-400/30">
        <div class="flex justify-between items-center text-[var(--text-muted)]">
          <span class="text-[10px] font-bold uppercase tracking-wider">${t('sensorAIStatus')}</span>
          <span class="p-1.5 rounded-lg bg-purple-500/10 text-purple-400 group-hover:bg-purple-500/20 transition-colors">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707"></path></svg>
          </span>
        </div>
        <div class="mt-2">
          <span class="text-lg font-black text-[var(--text-main)] uppercase tracking-wide truncate">
            ${hasData ? (s.aiStatus === 'calculating' ? t('statusAnalyzing') : t('statusOptimal')) : '<span class="text-gray-400 font-bold text-lg">—</span>'}
          </span>
          <span class="text-[9px] font-bold text-emerald-500 uppercase tracking-widest mt-1 block">
            ${hasData ? t('advisoryModelVersion') : (currentLang === 'bn' ? 'ডেটা নেই' : 'No data yet')}
          </span>
        </div>
      </div>

    </div>

    <!-- No data banner — shown when no sensor data available -->
    ${!hasData ? `
    <div class="glass-card p-5 rounded-2xl border border-amber-500/20 bg-amber-500/5 flex items-center gap-4">
      <span class="text-2xl">🌱</span>
      <div>
        <h3 class="text-sm font-extrabold text-[var(--text-main)]">
          ${currentLang === 'bn' ? 'এখনো কোনো সেন্সর ডেটা নেই' : 'No sensor data yet'}
        </h3>
        <p class="text-xs text-[var(--text-muted)] mt-0.5">
          ${currentLang === 'bn' 
            ? 'Live Soil Test পেজে গিয়ে মাটির তথ্য ইনপুট করুন — তারপর সব পরিসংখ্যান এখানে দেখাবে।' 
            : 'Go to Live Soil Test and input your soil readings — all statistics will appear here.'}
        </p>
      </div>
      <button id="db-goto-livetest" class="ml-auto shrink-0 px-4 py-2 rounded-xl bg-emerald-500 text-white text-xs font-extrabold hover:bg-emerald-600 transition-colors">
        ${currentLang === 'bn' ? 'ডেটা দিন' : 'Input Data'}
      </button>
    </div>
    ` : ''}

    <!-- Main Widget Section Grid -->
    <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
      
      <!-- Left 2 Columns: Live Charts and Nutrient Diagnostics -->
      <div class="lg:col-span-2 space-y-6">
        
        <!-- Live Chart Card -->
        <div class="glass-card p-6 rounded-3xl">
          <div class="flex justify-between items-center mb-6">
            <div>
              <h3 class="text-sm font-extrabold uppercase text-[var(--text-main)] tracking-wider">${t('soilAnalyticsTitle')}</h3>
              <span class="text-[10px] text-[var(--text-muted)] mt-1 block">${t('soilAnalyticsSubtitle')}</span>
            </div>
            <div class="flex items-center gap-1.5 bg-gray-200/40 dark:bg-emerald-950/20 p-0.5 rounded-xl border border-[var(--border-card)]">
              <button class="px-3 py-1.5 rounded-lg text-[10px] font-bold bg-emerald-500 text-white shadow-sm">${t('moistureTempTab')}</button>
            </div>
          </div>

          <!-- Chart canvas viewport -->
          <div class="h-64 relative flex items-center justify-center">
            ${!hasData ? `
              <div class="text-center space-y-2">
                <div class="text-4xl">📊</div>
                <p class="text-xs text-[var(--text-muted)] font-semibold">${currentLang === 'bn' ? 'ডেটা ইনপুট করলে চার্ট দেখাবে' : 'Chart will appear after data input'}</p>
              </div>
            ` : '<canvas id="dashboard-main-chart"></canvas>'}
          </div>
        </div>

        <!-- Nutrient diagnostics and NPK Status -->
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-6">
          
          <!-- NPK values status meters -->
          <div class="glass-card p-6 rounded-3xl group hover:shadow-lg transition-all duration-300">
            <h3 class="text-sm font-extrabold uppercase text-[var(--text-main)] tracking-wider mb-4">${t('npkStatus')}</h3>
            <div class="space-y-4">
              <!-- N -->
              <div>
                <div class="flex justify-between items-center text-xs font-bold text-[var(--text-main)] mb-1.5">
                  <span class="flex items-center gap-2">
                    <span class="w-2.5 h-2.5 rounded-full bg-emerald-500"></span>
                    ${t('nitrogen')}
                  </span>
                  <span>${s.nitrogen !== null ? `${s.nitrogen} mg/kg` : '—'}</span>
                </div>
                <div class="w-full bg-gray-200 dark:bg-emerald-950/20 h-2 rounded-full overflow-hidden">
                  <div class="bg-emerald-500 h-full transition-all duration-1000" style="width: ${pct(s.nitrogen)}%"></div>
                </div>
              </div>
              <!-- P -->
              <div>
                <div class="flex justify-between items-center text-xs font-bold text-[var(--text-main)] mb-1.5">
                  <span class="flex items-center gap-2">
                    <span class="w-2.5 h-2.5 rounded-full bg-teal-400"></span>
                    ${t('phosphorus')}
                  </span>
                  <span>${s.phosphorus !== null ? `${s.phosphorus} mg/kg` : '—'}</span>
                </div>
                <div class="w-full bg-gray-200 dark:bg-emerald-950/20 h-2 rounded-full overflow-hidden">
                  <div class="bg-teal-400 h-full transition-all duration-1000" style="width: ${pct(s.phosphorus)}%"></div>
                </div>
              </div>
              <!-- K -->
              <div>
                <div class="flex justify-between items-center text-xs font-bold text-[var(--text-main)] mb-1.5">
                  <span class="flex items-center gap-2">
                    <span class="w-2.5 h-2.5 rounded-full bg-orange-400"></span>
                    ${t('potassium')}
                  </span>
                  <span>${s.potassium !== null ? `${s.potassium} mg/kg` : '—'}</span>
                </div>
                <div class="w-full bg-gray-200 dark:bg-emerald-950/20 h-2 rounded-full overflow-hidden">
                  <div class="bg-orange-400 h-full transition-all duration-1000" style="width: ${pct(s.potassium)}%"></div>
                </div>
              </div>
              ${!hasData ? `<p class="text-[10px] text-gray-400 text-center pt-2 font-semibold">${currentLang === 'bn' ? 'ডেটা ইনপুট করুন' : 'Input soil data to populate'}</p>` : ''}
            </div>
          </div>

          <!-- Fertilizer Suggestion Widget -->
          <div class="glass-card p-6 rounded-3xl flex flex-col justify-between group hover:shadow-lg transition-all duration-300">
            <div>
              <h3 class="text-sm font-extrabold uppercase text-[var(--text-main)] tracking-wider mb-2">${t('colFertilizer')} ${t('preview')}</h3>
              <p class="text-[11px] text-[var(--text-muted)] leading-relaxed mb-4">${t('fertiPreviewSubtitle')}</p>
              
              <!-- Content pill -->
              ${hasData ? `
              <div class="p-3.5 rounded-2xl bg-emerald-500/5 dark:bg-emerald-500/2 border border-emerald-500/10 flex items-center gap-3">
                <div class="w-9 h-9 rounded-xl bg-emerald-500/10 flex items-center justify-center text-emerald-500 shrink-0">
                  <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19.428 15.428a2 2 0 00-1.022-.547l-2.387-.477a6 6 0 00-3.86.517l-.318.158a6 6 0 01-3.86.517L6.05 15.21a2 2 0 00-1.806.547"></path>
                  </svg>
                </div>
                <div>
                  <h4 class="text-xs font-bold text-[var(--text-main)]">${currentLang === 'bn' ? window.mockData.fertilizerRules.nitrogenDeficit.nameBn : window.mockData.fertilizerRules.nitrogenDeficit.nameEn}</h4>
                  <span class="text-[9px] font-bold text-emerald-500 mt-0.5 block uppercase tracking-widest">${t('fertilizerQty')}: ${currentLang === 'bn' ? window.mockData.fertilizerRules.nitrogenDeficit.qtyBn : window.mockData.fertilizerRules.nitrogenDeficit.qtyEn}</span>
                </div>
              </div>
              ` : `
              <div class="p-3.5 rounded-2xl bg-gray-100/50 dark:bg-gray-800/20 border border-gray-200/50 dark:border-gray-700/30 text-center">
                <p class="text-xs text-[var(--text-muted)] font-semibold">🌿 ${currentLang === 'bn' ? 'ডেটা দিলে সুপারিশ আসবে' : 'Recommendation appears after data input'}</p>
              </div>
              `}
            </div>
            
            <button id="db-fertilizer-view-btn" class="w-full mt-4 py-2.5 text-center text-xs font-bold text-emerald-500 hover:text-emerald-600 transition-colors">
              ${t('btnDetails')} (${t('navFertilizer')}) →
            </button>
          </div>

        </div>

      </div>

      <!-- Right 1 Column: Crop Suggestions & System Alert Feed -->
      <div class="space-y-6">
        
        <!-- Crop Suggestion Card -->
        <div class="glass-card p-6 rounded-3xl">
          <div class="flex justify-between items-center mb-4">
            <div>
              <h3 class="text-sm font-extrabold uppercase text-[var(--text-main)] tracking-wider">${t('cropSuggestPreview')}</h3>
              <p class="text-[10px] text-[var(--text-muted)] font-medium mt-0.5">${currentLang === 'bn' ? 'বর্তমান মাটির উপযোগী সেরা ফসল' : 'Top compatible crops for current soil'}</p>
            </div>
            <button id="db-recom-view-btn" class="text-xs text-emerald-500 hover:text-emerald-600 font-bold transition-colors">${t('btnDetails')}</button>
          </div>
          
          <div class="space-y-3">
            ${topCrops.map((crop, idx) => {
              const name = currentLang === 'bn' ? (crop.nameBn || crop.nameEn) : (crop.nameEn || crop.nameBn);
              const season = currentLang === 'bn' ? (crop.seasonBn || crop.seasonEn || 'অনুকূল') : (crop.seasonEn || 'Optimal');
              const isTop1 = (idx === 0);
              const score = crop.score || crop.compatibility || 85;
              const imgUrl = window.getCropImageUrl ? window.getCropImageUrl(crop) : (crop.image || 'images/crops/default.jpg');
              
              return `
                <div class="p-3 rounded-2xl ${isTop1 ? 'bg-emerald-500/10 border-2 border-emerald-500/50 shadow-md shadow-emerald-500/10' : 'bg-gray-100/50 dark:bg-emerald-950/5 border border-[var(--border-card)]'} flex items-center justify-between hover:border-emerald-500/40 hover:shadow-md hover:-translate-y-0.5 transition-all duration-200 cursor-pointer" data-crop-card-id="${crop.id}">
                  <div class="flex items-center gap-3">
                    <div class="relative w-12 h-12 rounded-xl overflow-hidden shrink-0 shadow-sm border border-black/10">
                      <img class="w-full h-full object-cover" src="${imgUrl}" alt="${name}" onerror="this.onerror=null;this.src='images/crops/default.jpg';">
                      ${isTop1 ? `<div class="absolute top-0 right-0 bg-amber-400 text-black text-[8px] font-black px-1 rounded-bl shadow">★ #1</div>` : `<div class="absolute top-0 right-0 bg-black/60 text-white text-[7px] font-mono font-bold px-1 rounded-bl">#${idx + 1}</div>`}
                    </div>
                    <div>
                      <div class="flex items-center gap-1.5 flex-wrap">
                        <h4 class="text-xs font-extrabold text-[var(--text-main)]">${name}</h4>
                        ${isTop1 ? `<span class="px-1.5 py-0.5 rounded text-[8px] font-black bg-emerald-500 text-white uppercase tracking-wider">${currentLang === 'bn' ? 'সেরা পছন্দ' : 'BEST MATCH'}</span>` : ''}
                      </div>
                      <span class="text-[9px] text-[var(--text-muted)] font-bold uppercase tracking-widest mt-0.5 block">${season}</span>
                    </div>
                  </div>
                  <div class="text-right shrink-0">
                    <span class="text-xs font-black text-emerald-500 block">${score}%</span>
                    <span class="text-[8px] text-[var(--text-muted)] font-bold block uppercase tracking-wider">${t('confidence')}</span>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>

        <!-- Weather summary card -->
        <div class="glass-card p-6 rounded-3xl group hover:shadow-lg transition-all duration-300">
          <h3 class="text-sm font-extrabold uppercase text-[var(--text-main)] tracking-wider mb-3.5">${t('navWeather')} ${t('preview')}</h3>
          <div class="flex items-center justify-between p-3.5 rounded-2xl bg-gradient-to-br from-emerald-500/10 to-teal-400/5 border border-emerald-500/10">
            <div class="flex items-center gap-3">
              <span class="text-2xl text-emerald-500 animate-pulse">☀️</span>
              <div>
                <h4 class="text-xs font-bold text-[var(--text-main)]">${currentLang === 'bn' ? window.mockData.weatherForecast[0].dayBn : window.mockData.weatherForecast[0].dayEn} ${t('forecast')}</h4>
                <span class="text-[10px] text-[var(--text-muted)] leading-relaxed mt-0.5 block">${currentLang === 'bn' ? window.mockData.weatherForecast[0].condBn : window.mockData.weatherForecast[0].condEn}</span>
              </div>
            </div>
            <div class="text-right">
              <span class="text-sm font-black text-[var(--text-main)] block">${window.mockData.weatherForecast[0].tempMax}°C</span>
              <span class="text-[9px] text-[var(--text-muted)] font-bold block uppercase tracking-widest">${t('rain')}: ${window.mockData.weatherForecast[0].rainProb}%</span>
            </div>
          </div>
          <button id="db-weather-view-btn" class="w-full mt-3.5 py-2.5 text-center text-xs font-bold text-emerald-500 hover:text-emerald-600 transition-colors">
            ${t('btnWeatherStation')}
          </button>
        </div>

        <!-- Recent Alerts widget -->
        <div class="glass-card p-6 rounded-3xl">
          <div class="flex justify-between items-center mb-4">
            <h3 class="text-sm font-extrabold uppercase text-[var(--text-main)] tracking-wider">${t('recentAlertsTitle')}</h3>
            <button id="db-alerts-view-btn" class="text-xs text-emerald-500 hover:text-emerald-600 font-bold transition-colors">${t('btnDetails')}</button>
          </div>
          
          <div class="space-y-3">
            ${unreadAlerts.length === 0 ? `
              <div class="text-center py-6 text-xs text-[var(--text-muted)] font-semibold leading-relaxed">
                🎉 ${t('noAlerts')}
              </div>
            ` : unreadAlerts.map(alert => {
              const bgBadge = alert.type === 'danger' ? 'bg-red-500/10 border-red-500/20' : 'bg-amber-500/10 border-amber-500/20';
              const text = currentLang === 'bn' ? alert.messageBn : alert.messageEn;
              return `
                <div class="p-3 rounded-2xl ${bgBadge} border flex items-center justify-between gap-2.5 text-[11px]">
                  <p class="text-[var(--text-main)] font-semibold leading-relaxed">${text}</p>
                  <button data-dismiss-alert-id="${alert.id}" class="p-0.5 rounded hover:bg-gray-200/50 dark:hover:bg-emerald-950/20 text-[var(--text-muted)] hover:text-rose-500 transition-colors shrink-0">
                    ✕
                  </button>
                </div>
              `;
            }).join('')}
          </div>
        </div>

      </div>

    </div>
  `;

  // Attach navigation triggers
  container.querySelector('#db-recom-view-btn').addEventListener('click', () => window.appState.setPage('recommendation'));
  container.querySelector('#db-fertilizer-view-btn').addEventListener('click', () => window.appState.setPage('fertilizer'));
  container.querySelector('#db-weather-view-btn').addEventListener('click', () => window.appState.setPage('weather'));
  container.querySelector('#db-alerts-view-btn').addEventListener('click', () => window.appState.setPage('alerts'));

  // Go to live test button (no-data banner)
  const gotoLiveTestBtn = container.querySelector('#db-goto-livetest');
  if (gotoLiveTestBtn) {
    gotoLiveTestBtn.addEventListener('click', () => window.appState.setPage('livetest'));
  }

  // Attach Crop detail modal triggers
  container.querySelectorAll('[data-crop-card-id]').forEach(card => {
    card.addEventListener('click', () => {
      const id = card.getAttribute('data-crop-card-id');
      const crop = (window.mockData.cropsDb && window.mockData.cropsDb.find(c => c.id === id)) || topCrops.find(c => c.id === id);
      if (crop) {
        window.appState.openModal('cropDetail', { crop });
      } else {
        window.appState.setPage('recommendation');
      }
    });
  });

  // Individual Alert Dismiss Trigger
  container.querySelectorAll('[data-dismiss-alert-id]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.getAttribute('data-dismiss-alert-id');
      window.appState.dismissAlert(id);
      renderDashboardPage(container); // Repaint
    });
  });

  // Manual dashboard refreshing trigger
  const refreshBtn = container.querySelector('#db-refresh-btn');
  const refreshIcon = container.querySelector('#refresh-icon');
  const refreshText = container.querySelector('#refresh-text');
  
  refreshBtn.addEventListener('click', () => {
    refreshBtn.disabled = true;
    refreshIcon.classList.add('animate-spin');
    refreshText.innerText = t('btnRefreshing');
    
    setTimeout(() => {
      refreshBtn.disabled = false;
      refreshIcon.classList.remove('animate-spin');
      refreshText.innerText = t('btnRefresh');
      
      // Only randomize if data exists
      if (window.appState.sensors.moisture !== null) {
        window.appState.updateSensor('moisture', +(window.appState.sensors.moisture + (Math.random() - 0.5) * 2).toFixed(1));
        window.appState.updateSensor('temperature', +(window.appState.sensors.temperature + (Math.random() - 0.5) * 1).toFixed(1));
        window.appState.updateSensor('ph', +(window.appState.sensors.ph + (Math.random() - 0.5) * 0.1).toFixed(2));
        window.appState.triggerToast('success', 'IoT Telemetry data updated successfully!', 'আইওটি টেলিমিত্রি তথ্য সফলভাবে আপডেট করা হয়েছে!');
      } else {
        window.appState.triggerToast('warning', 'No sensor data yet. Input data via Live Soil Test.', 'এখনো ডেটা নেই। Live Soil Test এ ডেটা দিন।');
      }
      renderDashboardPage(container); // Repaint
    }, 1200);
  });

  // Mount Chart.js line charts (only if data exists)
  if (hasData) {
    initDashboardCharts();
  }
}

function initDashboardCharts() {
  const ctx = document.getElementById('dashboard-main-chart');
  if (!ctx) return;

  // Use raw data history logs
  const logs = [...window.mockData.historyLogs].slice(0, 10).reverse();
  const labels = logs.map(l => l.date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
  const moistureData = logs.map(l => l.moisture);
  const tempData = logs.map(l => l.temperature);

  const isDark = window.appState.theme === 'dark';
  const textColor = isDark ? '#9ca3af' : '#6b7280';
  const gridColor = isDark ? 'rgba(52, 211, 153, 0.05)' : 'rgba(16, 185, 129, 0.08)';

  // Destroy previous charts instances to prevent memory leak / overlap
  if (window.dbChartInstance) {
    window.dbChartInstance.destroy();
  }

  // Renders the combined dual-axis Chart.js line plot
  window.dbChartInstance = new Chart(ctx, {
    type: 'line',
    data: {
      labels: labels,
      datasets: [
        {
          label: window.appState.language === 'bn' ? 'মাটির আর্দ্রতা (%)' : 'Moisture (%)',
          data: moistureData,
          borderColor: '#3b82f6',
          backgroundColor: 'rgba(59, 130, 246, 0.05)',
          borderWidth: 3,
          tension: 0.4,
          fill: true,
          yAxisID: 'y'
        },
        {
          label: window.appState.language === 'bn' ? 'তাপমাত্রা (°C)' : 'Temperature (°C)',
          data: tempData,
          borderColor: '#f97316',
          backgroundColor: 'transparent',
          borderWidth: 2,
          tension: 0.4,
          borderDash: [5, 5],
          yAxisID: 'y1'
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          labels: {
            color: textColor,
            font: { family: 'Inter', size: 10, weight: 'bold' }
          }
        },
        tooltip: {
          mode: 'index',
          intersect: false,
          padding: 10,
          cornerRadius: 12
        }
      },
      scales: {
        x: {
          grid: { color: gridColor },
          ticks: { color: textColor, font: { size: 9 } }
        },
        y: {
          type: 'linear',
          display: true,
          position: 'left',
          grid: { color: gridColor },
          ticks: { color: textColor, font: { size: 9 } },
          min: 15,
          max: 95
        },
        y1: {
          type: 'linear',
          display: true,
          position: 'right',
          grid: { drawOnChartArea: false },
          ticks: { color: textColor, font: { size: 9 } },
          min: 10,
          max: 45
        }
      }
    }
  });
}

window.renderDashboardPage = renderDashboardPage;
