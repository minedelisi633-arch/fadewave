/* FadeWave — 17-smart.js
   Akıllı listeler: mevcut veriden (stats, likes, downloads) türetilir,
   ayrı bir depolama gerektirmez. Liste açılmaz, doğrudan sıraya yüklenir. */

const SMART_DEFS = [
  { id: 'top', icon: 'flame', title: 'En çok dinlenen', sub: 'Dinleme süresine göre ilk 40' },
  { id: 'month', icon: 'calendar-days', title: 'Son 30 gün', sub: 'Bu ay en çok çaldıkların' },
  { id: 'nodl', icon: 'wifi-off', title: 'Offline’sız beğeniler', sub: 'Henüz cihaza indirilmemiş beğeniler' }
];

/* Anahtar → parça sözlüğü: akıllı listeler yalnız bu cihazda var olan
   parçaları gösterebilir (yerel dosya başka cihazda çalmaz). */
function smartIndex() {
  const map = new Map();
  const add = t => { if (t && t.key && !map.has(t.key)) map.set(t.key, cleanTrack(t)); };
  allLibrary().forEach(add);
  (state.likes || []).forEach(add);
  (state.downloads || []).forEach(add);
  (state.recent || []).forEach(add);
  (state.playlists || []).forEach(p => (p.items || []).forEach(add));
  (state.queue || []).forEach(add);
  return map;
}

function smartTracks(id) {
  const map = smartIndex();
  if (id === 'top') {
    statsLoad();
    const sum = statsSum();
    return Object.entries(sum.songs || {})
      .sort((a, b) => (b[1].sec || 0) - (a[1].sec || 0))
      .map(([k]) => map.get(k)).filter(Boolean).slice(0, 40);
  }
  if (id === 'month') {
    statsLoad();
    const cut = dayKey(new Date(Date.now() - 30 * 864e5));
    const acc = {};
    Object.entries(stats.days || {}).forEach(([k, d]) => {
      if (k < cut) return;
      Object.entries(d.songs || {}).forEach(([tk, s]) => {
        acc[tk] = (acc[tk] || 0) + (+s.sec || 0) + (+s.p || 0) * 20;
      });
    });
    return Object.entries(acc).sort((a, b) => b[1] - a[1])
      .map(([k]) => map.get(k)).filter(Boolean).slice(0, 40);
  }
  if (id === 'nodl') {
    return (state.likes || []).filter(t => t && t.key && !offlineRec(t)).slice(0, 60);
  }
  return [];
}

function playSmart(id) {
  const list = smartTracks(id);
  if (!list.length) {
    toast(id === 'nodl' ? 'Tüm beğeniler zaten cihazda' : 'Bu liste için henüz yeterli dinleme yok', 'err');
    return;
  }
  state.queue = list.map(cleanTrack);
  state.index = 0;
  saveQueue();
  loadCurrent(true);
  renderPlaylist();
  toast(`${SMART_DEFS.find(d => d.id === id).title} · ${list.length} parça`);
}

function renderSmart() {
  const box = $('#smart-grid');
  if (!box) return;
  const rows = SMART_DEFS.map(def => {
    const n = smartTracks(def.id).length;
    return `<button class="smart-card" data-smart="${def.id}" title="${esc(def.title)} — çal">
      <span class="smart-ico"><i data-lucide="${def.icon}"></i></span>
      <span class="smart-txt"><b>${esc(def.title)}</b><small>${esc(def.sub)}${n ? ` · ${n} parça` : ''}</small></span>
    </button>`;
  }).join('');
  box.innerHTML = rows;
}

function bindSmart() {
  const box = $('#smart-grid');
  if (box) {
    box.addEventListener('click', e => {
      const b = e.target.closest('[data-smart]');
      if (b) playSmart(b.dataset.smart);
    });
  }
  /* Liste görünümü her çizildiğinde akıllı sayaçlar da tazelenir. */
  const base = renderPlaylists;
  renderPlaylists = function () {
    base.apply(this, arguments);
    try { renderSmart(); } catch (e) {}
  };
}
