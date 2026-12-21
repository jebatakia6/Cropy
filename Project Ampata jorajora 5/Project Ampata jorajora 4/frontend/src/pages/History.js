// Data History Archive view — Connected to real SQLite database (soil_data.db via /api/history)
function renderHistoryPage(container) {
  if (!container) return;

  const t = window.i18n.t;
  const currentLang = window.appState.language;

  // Initialize sorting/filtering/fetching local state inside window context
  if (!window.historyState) {
    window.historyState = {
      logs: [],
      isLoading: false,
      isLoaded: false,
      error: null,
      searchQuery: '',
      sortColumn: 'date',
      sortAsc: false,
      filterMoisture: 'all', // all, low (<40), medium (40-60), high (>60)
      filterPh: 'all',       // all, acidic (<6.0), neutral (6.0-7.0), alkaline (>7.0)
      currentPage: 1,
      rowsPerPage: 8
    };
  }

  const state = window.historyState;

  // Fetch real database records if not yet loaded or requested
  if (!state.isLoaded && !state.isLoading) {
    state.isLoading = true;
    state.error = null;

    // Display smooth loading spinner
    container.className = "space-y-6 fade-in";
    container.innerHTML = `
      <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 class="text-2xl lg:text-3xl font-extrabold text-[var(--text-main)] tracking-tight">
            ${t('historyTitle')}
          </h1>
          <p class="text-xs text-[var(--text-muted)] font-medium mt-1 leading-relaxed">
            ${t('historyDesc')}
          </p>
        </div>
      </div>
      <div class="glass-card rounded-3xl p-16 border border-[var(--border-card)] flex flex-col items-center justify-center space-y-4 text-center">
        <div class="w-10 h-10 border-4 border-emerald-500 border-t-transparent rounded-full animate-spin"></div>
        <p class="text-sm font-bold text-[var(--text-main)]">
          ${currentLang === 'bn' ? 'ডাটাবেজ থেকে মাটির ইতিহাস লোড হচ্ছে...' : 'Loading sensor logs from soil_data.db...'}
        </p>
        <p class="text-xs text-[var(--text-muted)]">
          ${currentLang === 'bn' ? 'অনুগ্রহ করে অপেক্ষা করুন' : 'Please wait while we fetch historical sensor records'}
        </p>
      </div>
    `;

    const fetchHistory = async () => {
      try {
        let result;
        if (window.soilApi && typeof window.soilApi.getHistory === 'function') {
          result = await window.soilApi.getHistory();
        } else {
          const apiBase = (window.soilApi && window.soilApi.apiBase) ? window.soilApi.apiBase : window.location.origin;
          const resp = await fetch(apiBase + '/api/history');
          const data = await resp.json();
          result = { ok: resp.ok, data };
        }

        if (result && result.ok && result.data && Array.isArray(result.data.logs)) {
          state.logs = result.data.logs.map(item => ({
            ...item,
            date: item.date ? new Date(item.date) : new Date()
          }));
          state.isLoaded = true;
          state.isLoading = false;
          state.error = null;
        } else {
          state.isLoaded = true;
          state.isLoading = false;
          state.error = (result && result.error) || 'Failed to fetch history logs from server.';
        }
      } catch (err) {
        state.isLoaded = true;
        state.isLoading = false;
        state.error = err.message || 'Network error connecting to backend.';
      } finally {
        renderHistoryPage(container);
      }
    };

    fetchHistory();
    return;
  }

  // Work with real fetched data
  let logs = [...state.logs];

  // 1. Process Search Query on real data
  if (state.searchQuery) {
    const q = state.searchQuery.toLowerCase();
    logs = logs.filter(l => {
      const cropEn = (l.recommendedCropEn || '').toLowerCase();
      const cropBn = (l.recommendedCropBn || '').toLowerCase();
      const fertEn = (l.fertilizerAdviceEn || '').toLowerCase();
      const fertBn = (l.fertilizerAdviceBn || '').toLowerCase();
      const statusEn = (l.statusEn || '').toLowerCase();
      const statusBn = (l.statusBn || '').toLowerCase();
      const loc = (l.location || '').toLowerCase();
      const notes = (l.notes || '').toLowerCase();

      return cropEn.includes(q) || cropBn.includes(q) ||
             fertEn.includes(q) || fertBn.includes(q) ||
             statusEn.includes(q) || statusBn.includes(q) ||
             loc.includes(q) || notes.includes(q);
    });
  }

  // 2. Process Moisture filters on real data
  if (state.filterMoisture !== 'all') {
    if (state.filterMoisture === 'low') logs = logs.filter(l => l.moisture < 40);
    else if (state.filterMoisture === 'medium') logs = logs.filter(l => l.moisture >= 40 && l.moisture <= 60);
    else if (state.filterMoisture === 'high') logs = logs.filter(l => l.moisture > 60);
  }

  // 3. Process pH filters on real data
  if (state.filterPh !== 'all') {
    if (state.filterPh === 'acidic') logs = logs.filter(l => l.ph < 6.0);
    else if (state.filterPh === 'neutral') logs = logs.filter(l => l.ph >= 6.0 && l.ph <= 7.0);
    else if (state.filterPh === 'alkaline') logs = logs.filter(l => l.ph > 7.0);
  }

  // 4. Process Sorting
  logs.sort((a, b) => {
    let col = state.sortColumn;
    if (col === 'recommendedCrop') col = currentLang === 'bn' ? 'recommendedCropBn' : 'recommendedCropEn';
    else if (col === 'fertilizerAdvice') col = currentLang === 'bn' ? 'fertilizerAdviceBn' : 'fertilizerAdviceEn';
    else if (col === 'status') col = currentLang === 'bn' ? 'statusBn' : 'statusEn';

    let valA = a[col];
    let valB = b[col];

    if (state.sortColumn === 'date') {
      valA = a.date instanceof Date ? a.date.getTime() : new Date(a.date).getTime();
      valB = b.date instanceof Date ? b.date.getTime() : new Date(b.date).getTime();
    }

    if (valA < valB) return state.sortAsc ? -1 : 1;
    if (valA > valB) return state.sortAsc ? 1 : -1;
    return 0;
  });

  // 5. Process Pagination
  const totalEntries = logs.length;
  const totalPages = Math.ceil(totalEntries / state.rowsPerPage) || 1;

  if (state.currentPage > totalPages) state.currentPage = totalPages;
  if (state.currentPage < 1) state.currentPage = 1;

  const startIndex = totalEntries === 0 ? 0 : (state.currentPage - 1) * state.rowsPerPage;
  const endIndex = Math.min(startIndex + state.rowsPerPage, totalEntries);
  const paginatedLogs = logs.slice(startIndex, endIndex);

  container.className = "space-y-6 fade-in";
  container.innerHTML = `
    <!-- Top Row: Headers and Export Actions -->
    <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
      <div>
        <h1 class="text-2xl lg:text-3xl font-extrabold text-[var(--text-main)] tracking-tight">
          ${t('historyTitle')}
        </h1>
        <p class="text-xs text-[var(--text-muted)] font-medium mt-1 leading-relaxed">
          ${t('historyDesc')}
        </p>
      </div>

      <div class="flex items-center gap-2.5 self-start sm:self-auto">
        <!-- Refresh Button -->
        <button id="history-refresh-btn" class="flex items-center gap-2 px-3.5 py-2.5 bg-[var(--bg-secondary)] border border-[var(--border-card)] text-[var(--text-muted)] hover:text-emerald-500 rounded-xl text-xs font-bold transition-smooth shadow-sm hover:border-emerald-500/40 active:scale-95 focus:outline-none" title="${currentLang === 'bn' ? 'পুনরায় ডাটাবেজ থেকে লোড করুন' : 'Refresh database records'}">
          <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"></path></svg>
          <span class="hidden sm:inline">${currentLang === 'bn' ? 'রিফ্রেশ' : 'Refresh'}</span>
        </button>

        <!-- CSV Export Button -->
        <button id="history-export-btn" class="flex items-center gap-2 px-4 py-2.5 bg-emerald-500 text-white rounded-xl text-xs font-bold hover:bg-emerald-600 shadow-lg shadow-emerald-500/10 hover:shadow-emerald-500/20 active:scale-98 transition-smooth focus:outline-none">
          <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"></path></svg>
          <span>${t('btnExportCSV')}</span>
        </button>
      </div>
    </div>

    <!-- Interactive Filtering & Search Utility Row -->
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 bg-gray-200/30 dark:bg-emerald-950/10 p-4 rounded-3xl border border-[var(--border-card)]">
      <!-- Search Input -->
      <div class="relative">
        <span class="absolute inset-y-0 left-0 pl-3.5 flex items-center text-gray-400">
          🔍
        </span>
        <input id="hist-search" type="text" value="${escapeHtml(state.searchQuery)}" placeholder="${t('searchPlaceholder')}" class="w-full pl-10 pr-4 py-3 rounded-2xl border border-[var(--border-card)] bg-[var(--bg-secondary)] text-[var(--text-main)] text-xs focus:outline-none focus:ring-1 focus:ring-emerald-500 transition-smooth placeholder-gray-400/60">
      </div>

      <!-- Moisture Filter Dropdown -->
      <div>
        <select id="hist-filter-moisture" class="w-full px-4 py-3 rounded-2xl border border-[var(--border-card)] bg-[var(--bg-secondary)] text-[var(--text-main)] text-xs focus:outline-none focus:ring-1 focus:ring-emerald-500 transition-smooth">
          <option value="all" ${state.filterMoisture === 'all' ? 'selected' : ''}>${t('historySearchMoistureAll')}</option>
          <option value="low" ${state.filterMoisture === 'low' ? 'selected' : ''}>${t('historySearchMoistureDry')}</option>
          <option value="medium" ${state.filterMoisture === 'medium' ? 'selected' : ''}>${t('historySearchMoistureOptimal')}</option>
          <option value="high" ${state.filterMoisture === 'high' ? 'selected' : ''}>${t('historySearchMoistureWet')}</option>
        </select>
      </div>

      <!-- pH Filter Dropdown -->
      <div>
        <select id="hist-filter-ph" class="w-full px-4 py-3 rounded-2xl border border-[var(--border-card)] bg-[var(--bg-secondary)] text-[var(--text-main)] text-xs focus:outline-none focus:ring-1 focus:ring-emerald-500 transition-smooth">
          <option value="all" ${state.filterPh === 'all' ? 'selected' : ''}>${t('historySearchPhAll')}</option>
          <option value="acidic" ${state.filterPh === 'acidic' ? 'selected' : ''}>${t('historySearchPhAcidic')}</option>
          <option value="neutral" ${state.filterPh === 'neutral' ? 'selected' : ''}>${t('historySearchPhNeutral')}</option>
          <option value="alkaline" ${state.filterPh === 'alkaline' ? 'selected' : ''}>${t('historySearchPhAlkaline')}</option>
        </select>
      </div>

      <!-- Clear parameters button -->
      <button id="hist-clear-filters-btn" class="w-full py-3 rounded-2xl border border-[var(--border-card)] text-[var(--text-muted)] hover:text-emerald-500 hover:bg-emerald-500/5 transition-smooth text-xs font-bold focus:outline-none">
        ✕ ${t('historyResetFilters')}
      </button>
    </div>

    <!-- Error Banner if any -->
    ${state.error ? `
      <div class="p-4 bg-amber-500/10 border border-amber-500/30 rounded-2xl text-xs text-amber-500 flex items-center justify-between">
        <div class="flex items-center gap-2">
          <span>⚠️</span>
          <span>${state.error}</span>
        </div>
        <button id="hist-retry-btn" class="underline font-bold hover:text-amber-400">
          ${currentLang === 'bn' ? 'আবার চেষ্টা করুন' : 'Retry'}
        </button>
      </div>
    ` : ''}

    <!-- Main Table View -->
    <div class="glass-card rounded-3xl overflow-hidden border border-[var(--border-card)]">
      <div class="overflow-x-auto">
        <table class="w-full text-left text-xs whitespace-nowrap">
          <thead class="bg-gray-100/50 dark:bg-emerald-950/20 text-[var(--text-muted)] font-extrabold uppercase border-b border-[var(--border-card)]/50">
            <tr>
              <th data-sort="date" class="px-6 py-4 cursor-pointer hover:text-emerald-500 transition-colors select-none">
                ${t('colDate')} ${renderSortArrow('date', state)}
              </th>
              <th data-sort="moisture" class="px-6 py-4 cursor-pointer hover:text-emerald-500 transition-colors select-none text-center">
                ${t('colMoisture')} ${renderSortArrow('moisture', state)}
              </th>
              <th data-sort="ph" class="px-6 py-4 cursor-pointer hover:text-emerald-500 transition-colors select-none text-center">
                ${t('colPH')} ${renderSortArrow('ph', state)}
              </th>
              <th data-sort="temperature" class="px-6 py-4 cursor-pointer hover:text-emerald-500 transition-colors select-none text-center">
                ${t('colTemp')} ${renderSortArrow('temperature', state)}
              </th>
              <th data-sort="recommendedCrop" class="px-6 py-4 cursor-pointer hover:text-emerald-500 transition-colors select-none">
                ${t('colCrop')} ${renderSortArrow('recommendedCrop', state)}
              </th>
              <th class="px-6 py-4">${t('colFertilizer')}</th>
              <th class="px-6 py-4 text-center">${t('colStatus')}</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[var(--border-card)]/40 font-semibold text-[var(--text-main)]">
            ${paginatedLogs.length === 0 ? `
              <tr>
                <td colspan="7" class="px-6 py-16 text-center text-[var(--text-muted)]">
                  <div class="flex flex-col items-center justify-center space-y-2">
                    <span class="text-3xl opacity-60">📂</span>
                    <p class="font-bold text-sm text-[var(--text-main)]">
                      ${currentLang === 'bn' ? 'কোনো হিস্ট্রি লগ পাওয়া যায়নি' : 'No records found'}
                    </p>
                    <p class="text-xs text-[var(--text-muted)] max-w-sm">
                      ${state.searchQuery || state.filterMoisture !== 'all' || state.filterPh !== 'all'
                        ? (currentLang === 'bn' ? 'বর্তমান ফিল্টারের সাথে মিলে এমন কোনো লগ পাওয়া যায়নি। ফিল্টার রিসেট করে দেখুন।' : 'No logs match your current filter settings. Try resetting filters.')
                        : (currentLang === 'bn' ? 'ডাটাবেজে এখনো কোনো রেকর্ড নেই। ড্যাশবোর্ড থেকে নতুন টেস্ট জমা দিন।' : 'No records stored in database yet. Submit a new soil test to start logging.')}
                    </p>
                  </div>
                </td>
              </tr>
            ` : paginatedLogs.map(log => {
              const statusEn = log.statusEn || 'Connected';
              const isGreen = statusEn === 'Connected' || statusEn.includes('Manual') || statusEn.includes('IoT');
              const bgStatus = isGreen
                ? 'bg-emerald-500/10 text-emerald-500 dark:text-emerald-400 border-emerald-500/20'
                : 'bg-amber-500/10 text-amber-500 dark:text-amber-400 border-amber-500/20';

              const crop = currentLang === 'bn' ? (log.recommendedCropBn || log.recommendedCropEn) : (log.recommendedCropEn || log.recommendedCropBn);
              const fertilizer = currentLang === 'bn' ? (log.fertilizerAdviceBn || log.fertilizerAdviceEn) : (log.fertilizerAdviceEn || log.fertilizerAdviceBn);
              const statusText = currentLang === 'bn' ? (log.statusBn || log.statusEn) : (log.statusEn || log.statusBn);

              const d = log.date instanceof Date ? log.date : new Date(log.date);
              const dateFormatted = !isNaN(d.getTime())
                ? `${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                : String(log.date || 'N/A');

              return `
                <tr class="hover:bg-emerald-500/5 transition-colors">
                  <td class="px-6 py-4.5 text-[var(--text-muted)] font-medium">
                    ${dateFormatted}
                  </td>
                  <td class="px-6 py-4.5 text-center text-blue-500 font-bold">${log.moisture}%</td>
                  <td class="px-6 py-4.5 text-center text-emerald-500 font-bold">${log.ph}</td>
                  <td class="px-6 py-4.5 text-center text-orange-500 font-bold">${log.temperature}°C</td>
                  <td class="px-6 py-4.5 font-bold text-[var(--text-main)]">${crop || '—'}</td>
                  <td class="px-6 py-4.5 text-[var(--text-muted)] max-w-xs truncate" title="${fertilizer || ''}">${fertilizer || '—'}</td>
                  <td class="px-6 py-4.5 text-center">
                    <span class="px-2.5 py-1 rounded-lg border text-[10px] font-bold ${bgStatus}">
                      ${statusText || 'Connected'}
                    </span>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>

      <!-- Pagination Controls Footer -->
      <div class="px-6 py-4 border-t border-[var(--border-card)]/50 flex items-center justify-between text-xs text-[var(--text-muted)] flex-col sm:flex-row gap-3">
        <div>
          ${totalEntries === 0 ? (currentLang === 'bn' ? 'মোট ০ টি রেকর্ড' : '0 records') : `
            ${t('pagShowing')} <strong class="text-[var(--text-main)]">${startIndex + 1}</strong> ${t('pagTo')} <strong class="text-[var(--text-main)]">${endIndex}</strong> ${t('pagOf')} <strong class="text-[var(--text-main)]">${totalEntries}</strong> ${t('pagEntries')}
          `}
        </div>
        <div class="flex items-center gap-1.5">
          <button id="hist-prev" class="px-3.5 py-2 rounded-xl border border-[var(--border-card)] hover:bg-emerald-500/5 transition-smooth font-bold focus:outline-none" ${state.currentPage <= 1 ? 'disabled style="opacity: 0.5; cursor: not-allowed;"' : ''}>
            ${t('historyPrevious')}
          </button>
          ${Array.from({ length: totalPages }).map((_, idx) => {
            const pageNum = idx + 1;
            // Only render nearby pages if many
            if (totalPages > 7 && Math.abs(pageNum - state.currentPage) > 2 && pageNum !== 1 && pageNum !== totalPages) {
              if (pageNum === 2 || pageNum === totalPages - 1) {
                return '<span class="px-1 text-gray-400">...</span>';
              }
              return '';
            }
            const isActive = state.currentPage === pageNum;
            return `
              <button data-page-btn="${pageNum}" class="w-8 h-8 rounded-xl border border-[var(--border-card)] font-bold transition-smooth focus:outline-none ${
                isActive ? 'bg-emerald-500 text-white border-emerald-500 shadow-md' : 'hover:bg-emerald-500/5'
              }">${pageNum}</button>
            `;
          }).join('')}
          <button id="hist-next" class="px-3.5 py-2 rounded-xl border border-[var(--border-card)] hover:bg-emerald-500/5 transition-smooth font-bold focus:outline-none" ${state.currentPage >= totalPages ? 'disabled style="opacity: 0.5; cursor: not-allowed;"' : ''}>
            ${t('historyNext')}
          </button>
        </div>
      </div>
    </div>
  `;

  // Attach search handler
  const searchInput = container.querySelector('#hist-search');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      state.currentPage = 1;
      renderHistoryPage(container);
    });
  }

  // Attach filter dropdown changes
  const moistureSelect = container.querySelector('#hist-filter-moisture');
  if (moistureSelect) {
    moistureSelect.addEventListener('change', (e) => {
      state.filterMoisture = e.target.value;
      state.currentPage = 1;
      renderHistoryPage(container);
    });
  }

  const phSelect = container.querySelector('#hist-filter-ph');
  if (phSelect) {
    phSelect.addEventListener('change', (e) => {
      state.filterPh = e.target.value;
      state.currentPage = 1;
      renderHistoryPage(container);
    });
  }

  // Attach clear filter
  const clearBtn = container.querySelector('#hist-clear-filters-btn');
  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      state.searchQuery = '';
      state.filterMoisture = 'all';
      state.filterPh = 'all';
      state.currentPage = 1;
      renderHistoryPage(container);
    });
  }

  // Attach retry on error
  const retryBtn = container.querySelector('#hist-retry-btn');
  if (retryBtn) {
    retryBtn.addEventListener('click', () => {
      state.isLoaded = false;
      renderHistoryPage(container);
    });
  }

  // Attach refresh data button
  const refreshBtn = container.querySelector('#history-refresh-btn');
  if (refreshBtn) {
    refreshBtn.addEventListener('click', () => {
      state.isLoaded = false;
      renderHistoryPage(container);
    });
  }

  // Attach dynamic table header sorting
  container.querySelectorAll('[data-sort]').forEach(th => {
    th.addEventListener('click', () => {
      const col = th.getAttribute('data-sort');
      if (state.sortColumn === col) {
        state.sortAsc = !state.sortAsc;
      } else {
        state.sortColumn = col;
        state.sortAsc = false;
      }
      renderHistoryPage(container);
    });
  });

  // Attach pagination clicks
  const prevBtn = container.querySelector('#hist-prev');
  if (prevBtn) {
    prevBtn.addEventListener('click', () => {
      if (state.currentPage > 1) {
        state.currentPage--;
        renderHistoryPage(container);
      }
    });
  }

  const nextBtn = container.querySelector('#hist-next');
  if (nextBtn) {
    nextBtn.addEventListener('click', () => {
      if (state.currentPage < totalPages) {
        state.currentPage++;
        renderHistoryPage(container);
      }
    });
  }

  container.querySelectorAll('[data-page-btn]').forEach(btn => {
    btn.addEventListener('click', () => {
      const page = +btn.getAttribute('data-page-btn');
      if (page && page !== state.currentPage) {
        state.currentPage = page;
        renderHistoryPage(container);
      }
    });
  });

  // Export CSV of currently displayed (filtered) real data
  const exportBtn = container.querySelector('#history-export-btn');
  if (exportBtn) {
    exportBtn.addEventListener('click', () => {
      if (logs.length === 0) {
        window.appState.triggerToast(
          'warning',
          'No records available to export with current filters.',
          'বর্তমান ফিল্টারে এক্সপোর্ট করার মতো কোনো ডাটা পাওয়া যায়নি।'
        );
        return;
      }

      try {
        const headers = [
          'ID',
          'Date',
          'Time',
          'Location',
          'Moisture (%)',
          'Soil pH',
          'Temperature (°C)',
          'Nitrogen (N mg/kg)',
          'Phosphorus (P mg/kg)',
          'Potassium (K mg/kg)',
          'Recommended Crop',
          'Fertilizer Advice',
          'Status'
        ];

        const escapeCsv = (val) => {
          if (val === null || val === undefined) return '""';
          const str = String(val).replace(/"/g, '""');
          return `"${str}"`;
        };

        const rows = logs.map(l => {
          const d = l.date instanceof Date ? l.date : new Date(l.date);
          const dateStr = !isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : 'N/A';
          const timeStr = !isNaN(d.getTime()) ? d.toTimeString().slice(0, 8) : 'N/A';
          const crop = currentLang === 'bn' ? (l.recommendedCropBn || l.recommendedCropEn) : (l.recommendedCropEn || l.recommendedCropBn);
          const fertilizer = currentLang === 'bn' ? (l.fertilizerAdviceBn || l.fertilizerAdviceEn) : (l.fertilizerAdviceEn || l.fertilizerAdviceBn);
          const status = currentLang === 'bn' ? (l.statusBn || l.statusEn) : (l.statusEn || l.statusBn);

          return [
            escapeCsv(l.id),
            escapeCsv(dateStr),
            escapeCsv(timeStr),
            escapeCsv(l.location || 'Main Field'),
            escapeCsv(l.moisture),
            escapeCsv(l.ph),
            escapeCsv(l.temperature),
            escapeCsv(l.nitrogen !== null && l.nitrogen !== undefined ? l.nitrogen : ''),
            escapeCsv(l.phosphorus !== null && l.phosphorus !== undefined ? l.phosphorus : ''),
            escapeCsv(l.potassium !== null && l.potassium !== undefined ? l.potassium : ''),
            escapeCsv(crop),
            escapeCsv(fertilizer),
            escapeCsv(status)
          ].join(',');
        });

        // Add UTF-8 Byte Order Mark (\uFEFF) so Excel & spreadsheet apps open UTF-8 without garbling
        const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\r\n');
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const timestamp = new Date().toISOString().slice(0, 10);
        a.href = url;
        a.download = `cropy_soil_history_${timestamp}.csv`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        window.appState.triggerToast(
          'success',
          `Successfully exported ${logs.length} soil records to CSV!`,
          `${logs.length} টি মাটির তথ্য সম্বলিত CSV ফাইল সফলভাবে ডাউনলোড করা হয়েছে!`
        );
      } catch (err) {
        console.error('CSV Export Error:', err);
        window.appState.triggerToast(
          'error',
          'Failed to export CSV: ' + err.message,
          'CSV এক্সপোর্ট করতে সমস্যা হয়েছে: ' + err.message
        );
      }
    });
  }
}

function renderSortArrow(col, state) {
  if (state.sortColumn !== col) return '<span class="text-gray-400 opacity-30">⇅</span>';
  return state.sortAsc ? '▲' : '▼';
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

window.renderHistoryPage = renderHistoryPage;