// ============================================================
// ManualInputModal — Global floating "Input Soil Data" button
// Opens from ANY page. Saves data directly to appState.sensors
// so Dashboard, Recommendation, etc. all reflect it instantly.
// ============================================================

function initManualInputModal() {
  // Avoid double-init
  if (document.getElementById('manual-input-fab')) return;

  const lang = () => window.appState.language;
  const L = (en, bn) => lang() === 'bn' ? bn : en;

  // ── Floating Action Button ──────────────────────────────────
  const fab = document.createElement('button');
  fab.id = 'manual-input-fab';
  fab.title = 'Input Soil Data Manually';
  fab.className = [
    'fixed bottom-6 right-6 z-[200]',
    'w-14 h-14 rounded-full',
    'bg-emerald-500 hover:bg-emerald-600 active:scale-95',
    'text-white shadow-2xl shadow-emerald-500/40',
    'flex items-center justify-center',
    'transition-all duration-200',
    'border-2 border-white/20',
  ].join(' ');
  fab.innerHTML = `
    <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5"
        d="M12 4v16m8-8H4"/>
    </svg>
  `;
  document.body.appendChild(fab);

  // ── Modal overlay ──────────────────────────────────────────
  const overlay = document.createElement('div');
  overlay.id = 'manual-input-overlay';
  overlay.className = 'fixed inset-0 z-[300] hidden items-center justify-center p-4 bg-black/60 backdrop-blur-sm';
  overlay.innerHTML = `
    <div id="manual-input-modal"
      class="w-full max-w-lg bg-[var(--bg-primary)] border border-[var(--border-card)]
             rounded-3xl shadow-2xl p-6 space-y-5 fade-in">

      <!-- Header -->
      <div class="flex items-center justify-between">
        <div>
          <h2 class="text-lg font-extrabold text-[var(--text-main)] tracking-tight">
            🌱 <span id="mim-title">Input Soil Data</span>
          </h2>
          <p class="text-[11px] text-[var(--text-muted)] mt-0.5" id="mim-subtitle">
            Enter values manually — Dashboard & Recommendation update instantly
          </p>
        </div>
        <button id="mim-close"
          class="w-8 h-8 rounded-xl border border-[var(--border-card)] flex items-center justify-center
                 text-[var(--text-muted)] hover:text-red-400 hover:border-red-400/30 transition-colors text-sm font-bold">
          ✕
        </button>
      </div>

      <!-- Inputs Grid -->
      <div class="grid grid-cols-2 gap-4">

        <!-- Moisture -->
        <div>
          <label class="block text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wider mb-1.5" id="mim-lbl-moisture">
            Soil Moisture (%)
          </label>
          <input id="mim-moisture" type="number" min="0" max="100" step="0.1" placeholder="e.g. 45"
            class="w-full px-3.5 py-2.5 rounded-xl border border-[var(--border-card)]
                   bg-transparent text-[var(--text-main)] text-sm
                   focus:outline-none focus:ring-1 focus:ring-emerald-500 transition-smooth"/>
        </div>

        <!-- pH -->
        <div>
          <label class="block text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wider mb-1.5" id="mim-lbl-ph">
            Soil pH
          </label>
          <input id="mim-ph" type="number" min="3" max="10" step="0.01" placeholder="e.g. 6.5"
            class="w-full px-3.5 py-2.5 rounded-xl border border-[var(--border-card)]
                   bg-transparent text-[var(--text-main)] text-sm
                   focus:outline-none focus:ring-1 focus:ring-emerald-500 transition-smooth"/>
        </div>

        <!-- Temperature -->
        <div>
          <label class="block text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wider mb-1.5" id="mim-lbl-temp">
            Temperature (°C)
          </label>
          <input id="mim-temperature" type="number" min="0" max="60" step="0.1" placeholder="e.g. 28"
            class="w-full px-3.5 py-2.5 rounded-xl border border-[var(--border-card)]
                   bg-transparent text-[var(--text-main)] text-sm
                   focus:outline-none focus:ring-1 focus:ring-emerald-500 transition-smooth"/>
        </div>

        <!-- Health Score (auto-computed, but overrideable) -->
        <div>
          <label class="block text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wider mb-1.5" id="mim-lbl-health">
            Health Score (%) <span class="text-emerald-500 font-normal normal-case" id="mim-health-auto">(auto)</span>
          </label>
          <input id="mim-health" type="number" min="0" max="100" step="1" placeholder="Auto-calculated"
            class="w-full px-3.5 py-2.5 rounded-xl border border-[var(--border-card)]
                   bg-transparent text-[var(--text-muted)] text-sm
                   focus:outline-none focus:ring-1 focus:ring-emerald-500 transition-smooth"/>
        </div>

        <!-- Nitrogen -->
        <div>
          <label class="block text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wider mb-1.5">
            N – Nitrogen (mg/kg)
          </label>
          <input id="mim-nitrogen" type="number" min="0" max="300" step="1" placeholder="e.g. 50"
            class="w-full px-3.5 py-2.5 rounded-xl border border-[var(--border-card)]
                   bg-transparent text-[var(--text-main)] text-sm
                   focus:outline-none focus:ring-1 focus:ring-emerald-500 transition-smooth"/>
        </div>

        <!-- Phosphorus -->
        <div>
          <label class="block text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wider mb-1.5">
            P – Phosphorus (mg/kg)
          </label>
          <input id="mim-phosphorus" type="number" min="0" max="300" step="1" placeholder="e.g. 35"
            class="w-full px-3.5 py-2.5 rounded-xl border border-[var(--border-card)]
                   bg-transparent text-[var(--text-main)] text-sm
                   focus:outline-none focus:ring-1 focus:ring-emerald-500 transition-smooth"/>
        </div>

        <!-- Potassium -->
        <div class="col-span-2">
          <label class="block text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wider mb-1.5">
            K – Potassium (mg/kg)
          </label>
          <input id="mim-potassium" type="number" min="0" max="300" step="1" placeholder="e.g. 55"
            class="w-full px-3.5 py-2.5 rounded-xl border border-[var(--border-card)]
                   bg-transparent text-[var(--text-main)] text-sm
                   focus:outline-none focus:ring-1 focus:ring-emerald-500 transition-smooth"/>
        </div>

      </div>

      <!-- Preview bar (live feedback) -->
      <div id="mim-preview" class="hidden p-3.5 rounded-2xl bg-emerald-500/5 border border-emerald-500/15 text-[11px] text-[var(--text-muted)] flex flex-wrap gap-3">
      </div>

      <!-- Action buttons -->
      <div class="flex gap-3 pt-1">
        <button id="mim-clear" class="px-4 py-2.5 rounded-xl border border-[var(--border-card)] text-[var(--text-muted)] hover:text-red-400 hover:border-red-400/30 text-xs font-bold transition-colors">
          🗑 Clear
        </button>
        <button id="mim-save" class="flex-1 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-extrabold transition-colors shadow-lg shadow-emerald-500/20 flex items-center justify-center gap-2">
          <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M5 13l4 4L19 7"/>
          </svg>
          <span id="mim-save-label">Save to Dashboard</span>
        </button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  // ── Helpers ────────────────────────────────────────────────
  function getVal(id) {
    const v = parseFloat(document.getElementById(id)?.value);
    return isNaN(v) ? null : v;
  }

  function computeHealth(moisture, ph, nitrogen, phosphorus, potassium) {
    // Simple agronomic score: each factor contributes 20 pts
    let score = 0;
    // Moisture: optimal 30-70%
    if (moisture !== null) score += moisture >= 30 && moisture <= 70 ? 20 : moisture >= 20 && moisture <= 85 ? 12 : 5;
    // pH: optimal 6.0-7.2
    if (ph !== null) score += ph >= 6.0 && ph <= 7.2 ? 20 : ph >= 5.5 && ph <= 8.0 ? 12 : 5;
    // Nitrogen: optimal 40-80
    if (nitrogen !== null) score += nitrogen >= 40 && nitrogen <= 80 ? 20 : nitrogen >= 20 && nitrogen <= 120 ? 12 : 5;
    // Phosphorus: optimal 25-60
    if (phosphorus !== null) score += phosphorus >= 25 && phosphorus <= 60 ? 20 : phosphorus >= 10 && phosphorus <= 90 ? 12 : 5;
    // Potassium: optimal 30-70
    if (potassium !== null) score += potassium >= 30 && potassium <= 70 ? 20 : potassium >= 15 && potassium <= 100 ? 12 : 5;
    return Math.min(100, Math.max(0, score));
  }

  function updatePreview() {
    const moisture    = getVal('mim-moisture');
    const ph          = getVal('mim-ph');
    const temperature = getVal('mim-temperature');
    const nitrogen    = getVal('mim-nitrogen');
    const phosphorus  = getVal('mim-phosphorus');
    const potassium   = getVal('mim-potassium');

    const preview = document.getElementById('mim-preview');
    const healthInput = document.getElementById('mim-health');

    const anyFilled = [moisture, ph, temperature, nitrogen, phosphorus, potassium].some(v => v !== null);
    if (!anyFilled) { preview.classList.add('hidden'); return; }
    preview.classList.remove('hidden');

    // Auto-compute health score
    const autoHealth = computeHealth(moisture, ph, nitrogen, phosphorus, potassium);
    if (!healthInput.value) {
      healthInput.placeholder = `${autoHealth} (auto)`;
    }

    const pills = [
      moisture    !== null ? `<span class="px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-500 font-bold">💧 ${moisture}%</span>` : '',
      ph          !== null ? `<span class="px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-500 font-bold">🧪 pH ${ph}</span>` : '',
      temperature !== null ? `<span class="px-2 py-0.5 rounded-full bg-orange-500/10 text-orange-500 font-bold">🌡 ${temperature}°C</span>` : '',
      nitrogen    !== null ? `<span class="px-2 py-0.5 rounded-full bg-gray-500/10 text-[var(--text-main)] font-bold">N ${nitrogen}</span>` : '',
      phosphorus  !== null ? `<span class="px-2 py-0.5 rounded-full bg-gray-500/10 text-[var(--text-main)] font-bold">P ${phosphorus}</span>` : '',
      potassium   !== null ? `<span class="px-2 py-0.5 rounded-full bg-gray-500/10 text-[var(--text-main)] font-bold">K ${potassium}</span>` : '',
    ].filter(Boolean).join('');
    preview.innerHTML = `<span class="font-bold text-[var(--text-main)] mr-1">Preview:</span> ${pills}`;
  }

  // ── Open / Close ───────────────────────────────────────────
  function updateModalLabels() {
    const isBn = lang() === 'bn';
    const setT = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
    setT('mim-title', isBn ? 'মাটির উপাত্ত ইনপুট' : 'Input Soil Data');
    setT('mim-subtitle', isBn ? 'ম্যানুয়ালি মাটির উপাত্ত লিখুন — ড্যাশবোর্ড ও ফসল সুপারিশ তাৎক্ষণিক আপডেট হবে' : 'Enter values manually — Dashboard & Recommendation update instantly');
    setT('mim-lbl-moisture', isBn ? 'মাটির আর্দ্রতা (%)' : 'Soil Moisture (%)');
    setT('mim-lbl-ph', isBn ? 'মাটির pH মাত্রা' : 'Soil pH');
    setT('mim-lbl-temp', isBn ? 'মাটির তাপমাত্রা (°C)' : 'Soil Temperature (°C)');
    setT('mim-lbl-health', isBn ? 'মাটির স্বাস্থ্য স্কোর' : 'Health Score (%)');
    setT('mim-save-label', isBn ? 'ড্যাশবোর্ডে সংরক্ষণ করুন' : 'Save to Dashboard');
    const clr = document.getElementById('mim-clear');
    if (clr) clr.textContent = isBn ? '🗑 মুছে ফেলুন' : '🗑 Clear';
  }

  function openModal() {
    updateModalLabels();
    // Pre-fill from existing sensor state
    const s = window.appState.sensors;
    const set = (id, val) => { if (val !== null && val !== undefined) document.getElementById(id).value = val; };
    set('mim-moisture',    s.moisture);
    set('mim-ph',          s.ph);
    set('mim-temperature', s.temperature);
    set('mim-health',      s.healthScore);
    set('mim-nitrogen',    s.nitrogen);
    set('mim-phosphorus',  s.phosphorus);
    set('mim-potassium',   s.potassium);
    updatePreview();
    overlay.classList.remove('hidden');
    overlay.classList.add('flex');
    document.getElementById('mim-moisture').focus();
  }

  function closeModal() {
    overlay.classList.add('hidden');
    overlay.classList.remove('flex');
  }

  // ── Save ───────────────────────────────────────────────────
  function saveData() {
    const moisture    = getVal('mim-moisture');
    const ph          = getVal('mim-ph');
    const temperature = getVal('mim-temperature');
    const nitrogen    = getVal('mim-nitrogen');
    const phosphorus  = getVal('mim-phosphorus');
    const potassium   = getVal('mim-potassium');
    let   healthScore = getVal('mim-health');

    // Need at least moisture, pH, temp
    if (moisture === null || ph === null || temperature === null) {
      window.appState.triggerToast('warning',
        'Please fill in at least Moisture, pH and Temperature.',
        'অন্তত আর্দ্রতা, pH ও তাপমাত্রা পূরণ করুন।'
      );
      return;
    }

    // Auto-compute health if blank
    if (healthScore === null) {
      healthScore = computeHealth(moisture, ph, nitrogen, phosphorus, potassium);
    }

    // Push to global state & run centralized alert evaluation
    window.appState.evaluateManualInput({
      moisture,
      ph,
      temperature,
      nitrogen,
      phosphorus,
      potassium
    });
    window.appState.sensors.healthScore = healthScore;
    window.appState.sensors.connection  = 'connected';

    // Broadcast so Navbar/Sidebar re-render (if they listen)
    if (window.appState.broadcast) {
      window.appState.broadcast('sensorUpdate', window.appState.sensors);
    }

    // If currently on dashboard — repaint it
    const mainContent = document.getElementById('main-content');
    if (mainContent && window.appState.activePage === 'dashboard' && window.renderDashboardPage) {
      window.renderDashboardPage(mainContent);
    }

    // Also pre-fill Recommendation form if visible
    const moistureInput = document.getElementById('input-moisture');
    if (moistureInput) {
      moistureInput.value = moisture;
      const phI = document.getElementById('input-ph');       if (phI) phI.value = ph;
      const tI  = document.getElementById('input-temp');     if (tI)  tI.value  = temperature;
      const nI  = document.getElementById('input-n');        if (nI && nitrogen !== null)   nI.value  = nitrogen;
      const pI  = document.getElementById('input-p');        if (pI && phosphorus !== null) pI.value  = phosphorus;
      const kI  = document.getElementById('input-k');        if (kI && potassium !== null)  kI.value  = potassium;
    }

    closeModal();
    window.appState.triggerToast('success',
      `Soil data saved! Moisture ${moisture}%, pH ${ph}, Temp ${temperature}°C`,
      `মাটির তথ্য সংরক্ষিত! আর্দ্রতা ${moisture}%, pH ${ph}, তাপ ${temperature}°C`
    );
  }

  // ── Event listeners ────────────────────────────────────────
  fab.addEventListener('click', openModal);
  document.getElementById('mim-close').addEventListener('click', closeModal);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) closeModal(); });

  // Live preview on every input change
  ['mim-moisture','mim-ph','mim-temperature','mim-nitrogen','mim-phosphorus','mim-potassium']
    .forEach(id => document.getElementById(id).addEventListener('input', updatePreview));

  document.getElementById('mim-save').addEventListener('click', saveData);

  document.getElementById('mim-clear').addEventListener('click', () => {
    ['mim-moisture','mim-ph','mim-temperature','mim-health','mim-nitrogen','mim-phosphorus','mim-potassium']
      .forEach(id => { document.getElementById(id).value = ''; });
    document.getElementById('mim-preview').classList.add('hidden');
  });

  // Keyboard shortcut: Escape closes
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !overlay.classList.contains('hidden')) closeModal();
  });

  // Hide FAB when modal is open (avoid z-index clash)
  const fabObserver = new MutationObserver(() => {
    fab.style.display = overlay.classList.contains('hidden') ? '' : 'none';
  });
  fabObserver.observe(overlay, { attributes: true, attributeFilter: ['class'] });
}

window.initManualInputModal = initManualInputModal;
