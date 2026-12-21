// Weather Forecast Page View  (district based; ported from the "jeba" project)
//
// Data comes from  GET /api/weather?city=<District>  on the Flask backend:
//   * Open-Meteo (free, no API key)  or  OpenWeatherMap (if OPENWEATHER_API_KEY is set)
//   * 30-minute server-side cache
//   * If NO weather service can be reached the backend returns a clearly flagged
//     "estimate" and this page shows an amber warning. No fake numbers are shown
//     as if they were real, and when the backend itself is offline we show an error.
function renderWeatherPage(container) {
  if (!container) return;

  const t = window.i18n.t;
  const lang = window.appState.language;
  const L = (en, bn) => (lang === 'bn' ? bn : en);

  const DISTRICTS = ['Dhaka', 'Chittagong', 'Rajshahi', 'Khulna', 'Barishal', 'Sylhet',
                     'Rangpur', 'Mymensingh', 'Bogura', 'Comilla', 'Jessore', 'Dinajpur'];
  const DISTRICT_BN = {
    Dhaka: 'ঢাকা', Chittagong: 'চট্টগ্রাম', Rajshahi: 'রাজশাহী', Khulna: 'খুলনা', Barishal: 'বরিশাল',
    Sylhet: 'সিলেট', Rangpur: 'রংপুর', Mymensingh: 'ময়মনসিংহ', Bogura: 'বগুড়া', Comilla: 'কুমিল্লা',
    Jessore: 'যশোর', Dinajpur: 'দিনাজপুর'
  };
  const COND_BN = {
    'Clear Sky': 'পরিষ্কার আকাশ', 'Clear': 'পরিষ্কার আকাশ', 'Mainly Clear': 'প্রায় পরিষ্কার',
    'Partly Cloudy': 'আংশিক মেঘলা', 'Scattered Clouds': 'বিক্ষিপ্ত মেঘ', 'Clouds': 'মেঘলা', 'Overcast': 'ঘন মেঘলা',
    'Fog': 'কুয়াশা', 'Mild Haze': 'হালকা কুয়াশা', 'Haze': 'ধোঁয়াশা', 'Mist': 'কুয়াশা',
    'Light Drizzle': 'হালকা গুঁড়ি বৃষ্টি', 'Drizzle': 'গুঁড়ি বৃষ্টি', 'Heavy Drizzle': 'ঘন গুঁড়ি বৃষ্টি',
    'Light Rain': 'হালকা বৃষ্টি', 'Rain': 'বৃষ্টি', 'Heavy Rain': 'ভারী বৃষ্টি',
    'Light Rain Showers': 'হালকা বৃষ্টির ঝাপটা', 'Rain Showers': 'বৃষ্টির ঝাপটা', 'Heavy Rain Showers': 'ভারী বৃষ্টির ঝাপটা',
    'Thunderstorm': 'বজ্রসহ বৃষ্টি', 'Thunderstorm with Hail': 'শিলাবৃষ্টিসহ বজ্রঝড়', 'Humid & Breezy': 'আর্দ্র ও দমকা হাওয়া'
  };
  const condText = (c) => (lang === 'bn' ? (COND_BN[c] || c) : c);
  const distText = (d) => (lang === 'bn' ? (DISTRICT_BN[d] || d) : d);

  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

  function icon(cond) {
    const c = String(cond || '').toLowerCase();
    if (c.includes('thunder') || c.includes('storm')) return '⛈️';
    if (c.includes('rain') || c.includes('shower') || c.includes('drizzle')) return '🌧️';
    if (c.includes('snow')) return '❄️';
    if (c.includes('fog') || c.includes('haze') || c.includes('mist')) return '🌫️';
    if (c.includes('partly') || c.includes('scattered') || c.includes('mainly')) return '⛅';
    if (c.includes('cloud') || c.includes('overcast')) return '☁️';
    return '☀️';
  }

  // remember the chosen district while the user navigates around
  let district = window._weatherDistrict || 'Dhaka';
  let reqId = 0;

  container.className = 'space-y-6 fade-in';
  container.innerHTML = `
    <div class="flex flex-col md:flex-row md:items-end justify-between gap-4">
      <div>
        <h1 class="text-2xl lg:text-3xl font-extrabold text-[var(--text-main)] tracking-tight">${t('weatherTitle')}</h1>
        <p class="text-xs text-[var(--text-muted)] font-medium mt-1 leading-relaxed max-w-2xl">
          ${L('Temperature, humidity, rain probability and the next 24 hours for Bangladesh districts, to plan irrigation and field work.',
              'বাংলাদেশের জেলাভিত্তিক তাপমাত্রা, আর্দ্রতা, বৃষ্টির সম্ভাবনা ও আগামী ২৪ ঘণ্টার পূর্বাভাস, সেচ ও মাঠের কাজ পরিকল্পনার জন্য।')}
        </p>
      </div>
      <div class="flex items-center gap-2.5">
        <div class="flex items-center gap-2 px-3 py-2 rounded-xl border border-[var(--border-card)] glass-card">
          <span>📍</span>
          <select id="wx-district" class="bg-transparent text-[var(--text-main)] text-xs font-bold focus:outline-none cursor-pointer">
            ${DISTRICTS.map(d => `<option value="${d}" ${d === district ? 'selected' : ''} class="text-black">${esc(distText(d))} ${L('District', 'জেলা')}</option>`).join('')}
          </select>
        </div>
        <button id="wx-refresh" class="px-4 py-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-500 text-xs font-bold transition-smooth">
          🔄 ${L('Refresh', 'রিফ্রেশ')}
        </button>
      </div>
    </div>

    <div id="wx-banner" class="hidden"></div>
    <div id="wx-current" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"></div>
    <div id="wx-advice"></div>
    <div id="wx-forecast" class="glass-card p-6 rounded-3xl"></div>
  `;

  const $ = (id) => container.querySelector('#' + id);

  function skeleton() {
    $('wx-current').innerHTML = [1, 2, 3, 4].map(() => `
      <div class="glass-card p-5 rounded-3xl flex items-center gap-4">
        <div class="w-12 h-12 rounded-2xl skeleton-shimmer shrink-0"></div>
        <div class="flex-1 space-y-2"><div class="h-3 w-1/2 rounded skeleton-shimmer"></div><div class="h-6 w-3/4 rounded skeleton-shimmer"></div></div>
      </div>`).join('');
    $('wx-advice').innerHTML = '';
    $('wx-forecast').innerHTML = `
      <div class="h-5 w-48 rounded skeleton-shimmer mb-5"></div>
      <div class="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
        ${Array.from({ length: 8 }).map(() => '<div class="min-h-[150px] rounded-2xl skeleton-shimmer"></div>').join('')}
      </div>`;
  }

  function showBanner(kind, html) {
    const b = $('wx-banner');
    const styles = {
      ok:   'bg-emerald-500/10 border-emerald-500/20 text-emerald-400',
      warn: 'bg-amber-500/10 border-amber-500/30 text-amber-400',
      err:  'bg-red-500/10 border-red-500/30 text-red-400'
    };
    b.className = `p-3 rounded-xl border text-xs font-semibold flex items-start gap-2 ${styles[kind]}`;
    b.innerHTML = html;
  }

  function card(emoji, bg, label, value, sub) {
    return `
      <div class="glass-card p-5 rounded-3xl flex items-center gap-4">
        <div class="w-12 h-12 rounded-2xl ${bg} flex items-center justify-center shrink-0 text-xl">${emoji}</div>
        <div class="min-w-0">
          <span class="text-[9px] font-bold text-[var(--text-muted)] uppercase tracking-wider block">${label}</span>
          <span class="text-2xl font-black text-[var(--text-main)] block mt-0.5">${value}</span>
          <span class="text-[9px] text-[var(--text-muted)] block mt-0.5 truncate">${sub}</span>
        </div>
      </div>`;
  }

  function render(w) {
    // ---- banner: be explicit about where the numbers come from
    const updated = new Date(w.updated_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (w.is_estimate) {
      showBanner('warn', `<span>⚠️</span><span><strong>${L('ESTIMATE, not a real forecast.', 'আনুমানিক ডেটা, আসল পূর্বাভাস নয়।')}</strong>
        ${L('No weather service could be reached (check your internet connection). These are rough climate averages for the district.',
            'কোনো আবহাওয়া সার্ভিসে সংযোগ করা যায়নি (ইন্টারনেট সংযোগ দেখুন)। এগুলো জেলার গড় জলবায়ু অনুযায়ী মোটামুটি মান।')}
        ${(w.errors && w.errors.length) ? `<span class="opacity-70">(${esc(w.errors.join('; '))})</span>` : ''}</span>`);
    } else {
      showBanner('ok', `<span class="w-2 h-2 mt-1 rounded-full bg-emerald-400 animate-ping shrink-0"></span>
        <span>${L('Live weather data', 'লাইভ আবহাওয়া ডেটা')} — ${esc(w.source_label)} · ${w.cached ? L('served from 30-min cache', '৩০ মিনিটের ক্যাশ থেকে') : L('freshly fetched', 'এইমাত্র আনা হয়েছে')} · ${updated}</span>`);
    }

    // ---- current cards
    const wind = (w.wind_speed_kmh === null || w.wind_speed_kmh === undefined) ? '—' : `${w.wind_speed_kmh} km/h`;
    $('wx-current').innerHTML =
      card(icon(w.condition), 'bg-orange-500/10 text-orange-500', t('airTemperature'), `${w.temperature}°C`, esc(condText(w.condition)) + ' · ' + esc(distText(w.city))) +
      card('🌧️', 'bg-blue-500/10 text-blue-500', t('rainChance'), `${w.rainfall_probability}%`, L('Highest chance in next 24 h', 'আগামী ২৪ ঘণ্টায় সর্বোচ্চ সম্ভাবনা')) +
      card('💧', 'bg-teal-500/10 text-teal-400', t('humidity'), `${w.humidity}%`, L('Relative humidity', 'আপেক্ষিক আর্দ্রতা')) +
      card('💨', 'bg-gray-500/10 text-gray-400', t('windSpeed'), wind, L('Updated', 'হালনাগাদ') + ' ' + updated);

    // ---- irrigation notice
    const high = Number(w.rainfall_probability) > 40;
    $('wx-advice').innerHTML = `
      <div class="glass-card p-4 rounded-2xl flex items-start gap-3 ${high ? 'border border-blue-500/30' : ''}">
        <span class="text-lg">${high ? '☔' : '🚜'}</span>
        <p class="text-xs font-semibold text-[var(--text-main)] leading-relaxed">
          ${high
            ? L(`High chance of rain (${w.rainfall_probability}%). Consider delaying pump irrigation to save fuel and avoid waterlogging.`,
                `বৃষ্টির সম্ভাবনা বেশি (${w.rainfall_probability}%)। জ্বালানি সাশ্রয় ও জলাবদ্ধতা এড়াতে পাম্পে সেচ পিছিয়ে দেওয়ার কথা ভাবুন।`)
            : L('Low chance of rain. Rely on your scheduled tube-well / pump irrigation to keep the field at capacity.',
                'বৃষ্টির সম্ভাবনা কম। জমির আর্দ্রতা ঠিক রাখতে নির্ধারিত সময়ে নলকূপ/পাম্পে সেচ দিন।')}
        </p>
      </div>`;

    // ---- 24h forecast, 3-hour slots
    const fc = w.forecast || [];
    const slots = fc.map((f) => {
      const [d, tm] = String(f.datetime).split(' ');
      const dateLabel = d ? d.slice(5) : '';
      const timeLabel = tm ? tm.slice(0, 5) : f.datetime;
      const wet = Number(f.rainfall_probability) > 40;
      return `
        <div class="p-3 rounded-2xl border ${wet ? 'bg-blue-500/5 border-blue-500/20' : 'bg-gray-100/50 dark:bg-emerald-950/5 border-[var(--border-card)]'} text-center flex flex-col items-center justify-between gap-2 hover:border-emerald-500/30 transition-smooth min-h-[150px]">
          <div>
            <span class="text-[9px] text-[var(--text-muted)] block font-bold">${esc(dateLabel)}</span>
            <span class="text-xs font-black text-[var(--text-main)]">${esc(timeLabel)}</span>
          </div>
          <div class="text-2xl" title="${esc(condText(f.condition))}">${icon(f.condition)}</div>
          <div class="text-sm font-black text-[var(--text-main)]">${f.temperature}°C</div>
          <div class="space-y-1 text-[10px]">
            <span class="block px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-500 font-bold">${f.rainfall_probability}% ${L('rain', 'বৃষ্টি')}</span>
            <span class="block text-[var(--text-muted)]">${f.humidity}% ${L('hum', 'আর্দ্র')}</span>
          </div>
        </div>`;
    }).join('');

    $('wx-forecast').innerHTML = `
      <div class="mb-5">
        <h3 class="text-sm font-extrabold uppercase text-[var(--text-main)] tracking-wider">
          ${L('Next 24 hours · 3-hour intervals', 'আগামী ২৪ ঘণ্টা · ৩ ঘণ্টা অন্তর')}
          ${w.is_estimate ? `<span class="text-amber-400 text-[10px] normal-case font-bold">(${L('estimate', 'আনুমানিক')})</span>` : ''}
        </h3>
        <p class="text-[10px] text-[var(--text-muted)] mt-0.5">${L('Times are Bangladesh time (UTC+6)', 'সময় বাংলাদেশ সময় (UTC+৬)')}</p>
      </div>
      ${slots
        ? `<div class="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">${slots}</div>`
        : `<p class="text-xs text-[var(--text-muted)] py-4 text-center">${L('No interval forecast available.', 'কোনো ঘণ্টাভিত্তিক পূর্বাভাস নেই।')}</p>`}
    `;
  }

  async function load(refresh) {
    const my = ++reqId;
    skeleton();
    $('wx-banner').className = 'hidden';
    $('wx-refresh').disabled = true;

    const res = await window.soilApi.getCityWeather(district, refresh);
    if (my !== reqId || !document.body.contains(container)) return; // user switched district / page meanwhile
    $('wx-refresh').disabled = false;

    if (res.ok) {
      render(res.data);
    } else {
      $('wx-current').innerHTML = '';
      $('wx-advice').innerHTML = '';
      $('wx-forecast').innerHTML = '';
      const offline = res.status === 0;
      showBanner('err', `<span>⛔</span><span><strong>${offline
        ? L('Backend is not reachable.', 'ব্যাকেন্ডের সাথে সংযোগ হচ্ছে না।')
        : L('Could not load weather.', 'আবহাওয়া লোড করা যায়নি।')}</strong>
        ${offline ? L('Start it with', 'এটি চালু করুন:') + ' <code>python app.py</code>' : esc(res.error)}</span>`);
    }
  }

  $('wx-district').addEventListener('change', (e) => {
    district = e.target.value;
    window._weatherDistrict = district;
    load(false);
  });
  $('wx-refresh').addEventListener('click', () => load(true));

  load(false);
}

window.renderWeatherPage = renderWeatherPage;
