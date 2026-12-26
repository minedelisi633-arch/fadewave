/* FadeWave — 12-views.js
   gezinme, oynatıcı arayüzü, döngü, klavye kısayolları
   app.js'ten bölündü; dosya sırası index.html'deki script sırasıdır (paylaşılan global kapsam). */

/* --------------------------- 15. Gezinme / görünüm ---------------------- */
const ALL_VIEWS = ['discover', 'playlists', 'library', 'local', 'liked', 'downloads', 'recent'];
function setView(name) {
  if (!ALL_VIEWS.includes(name)) name = 'discover';
  if (state.selMode) exitSelMode();          // görünüm değişince seçim biter
  state.view = name;
  ALL_VIEWS.forEach(v => { $('#view-' + v).hidden = v !== name; });
  $$('.nav-item').forEach(b => {
    const match = b.dataset.view === name &&
      (b.dataset.view !== 'library' || (b.dataset.filter || 'all') === state.libFilter);
    b.classList.toggle('is-active', match);
  });
  /* satırlar gizliyken atlanmıştı: görünüme geçerken tazele */
  if (name === 'playlists') renderPlaylists();
  else { renderSidePlaylists();                // yan menü vurgusu görünüme göre tazelenir
         if (name === 'library') renderLibrary();
         else if (name === 'local') renderLocalView();
         else if (name === 'liked' || name === 'downloads' || name === 'recent') renderAllLists();
         else if (name === 'discover' && !state.query) renderCurated(); }
  closeSidebar();
}
function closeSidebar() {
  $('#sidebar').classList.remove('is-open');
  $('#sidebar-scrim').hidden = true;
  const m = $('#btn-menu');
  if (m) m.setAttribute('aria-expanded', 'false');
  if (typeof fwGuardSync === 'function') fwGuardSync();
}

/* Yerel dosyalar artık ayrı görünüm: kütüphane filtresiyle karışmaz. */
function renderLocalView() {
  const list = $('#local-list'), box = $('#local-state'), sum = $('#local-summary');
  if (!list) return;
  const items = allLibrary().filter(t => t.source === 'local');
  const cnt = $('#nav-count-local');
  if (cnt) cnt.textContent = String(items.length);
  if (sum) sum.textContent = `${items.length} dosya · ${fmt(items.reduce((a, t) => a + (+t.duration || 0), 0))}`;
  if (!items.length) {
    list.innerHTML = '';
    if (box) {
      box.hidden = false;
      box.innerHTML = `<i data-lucide="folder-open"></i><strong>Henüz yerel dosya yok</strong>Yukarıdaki alana dosya sürükle ya da tıklayıp seç — ses dosyası cihazında kalır, sunucuya gitmez.`;
    }
    icons();
    return;
  }
  if (box) box.hidden = true;
  renderRowsInto(list, items, 'library');
  icons();
}

function bindNav() {
  $('#nav').addEventListener('click', e => {
    const item = e.target.closest('.nav-item');
    if (!item) return;
    if (item.dataset.view === 'library' && item.dataset.filter) {
      state.libFilter = item.dataset.filter;
    }
    if (item.dataset.view === 'playlists') closePlaylist(true);   // menü = liste ızgarası
    setView(item.dataset.view);
  });
  $('#btn-menu').addEventListener('click', () => {
    if (typeof window.syncSideToggleLabel === 'function') window.syncSideToggleLabel();
    const open = $('#sidebar').classList.toggle('is-open');
    $('#sidebar-scrim').hidden = !open;
    $('#btn-menu').setAttribute('aria-expanded', String(open));
    if (typeof fwGuardSync === 'function') fwGuardSync();
  });
  $('#sidebar-scrim').addEventListener('click', closeSidebar);
  /* Telefon çekmecesi Esc ile de kapanır (modal/fullplayer Esc'siyle çakışmaz). */
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && $('#sidebar').classList.contains('is-open')) closeSidebar();
  });
  /* Yerel dosyalar görünümünün kendi düğmeleri (kütüphanedeki eşdeğerlerini kullanır) */
  const dzLocal = $('#dropzone-local');
  if (dzLocal) dzLocal.addEventListener('click', () => $('#file-input').click());
  const clrLocal = $('#btn-local-clear');
  if (clrLocal) clrLocal.addEventListener('click', () => {
    const base = $('#btn-clear-local');
    if (base) base.click();
  });
  $('#btn-queue').addEventListener('click', () => { closePlaylist(true); setView('playlists'); });
}

/* ------------------------------ 16. Player UI --------------------------- */
function resetPlayer() {
  resumePos = 0; resumeKey = '';   // askıda kalmış "kaldığı yer" olmasın (disk kaydı korunur)
  ytSesStop();
  ytAutoWanted = false;
  audio.pause(); audio.removeAttribute('src');
  try { ytAudio.pause(); ytAudio.removeAttribute('src'); } catch (e) {}
  bgIntent = false; bgStop();
  if (ytPlayer && ytReady) { try { ytPlayer.stopVideo(); } catch (e) {} }
  state.playing = false; state.index = -1;
  setPlaying(false);
  $('#pl-title').textContent = 'Çalan parça yok';
  $('#pl-artist').textContent = 'Keşfet\'ten bir şey çal';
  $('#pl-art').innerHTML = '<i data-lucide="music-2"></i>';
  $('#pl-source').hidden = true;
  $('#btn-open-yt').hidden = true;
  $('#seek').style.setProperty('--p', 0);
  $('#time-cur').textContent = '0:00';
  $('#time-dur').textContent = '0:00';
  uiReset();                                  // çizim önbelleğini de sıfırla
  $('#lyrics-bg').style.backgroundImage = '';
  $('#lyrics-meta').innerHTML = `<div class="lyrics-meta-title">Henüz bir şey çalmıyor</div><div class="lyrics-meta-artist">LRCLIB ve Netease üzerinden zaman damgalı sözler</div>`;
  $('#lyrics-lines').innerHTML = `<p class="lyrics-hint">Bir parça seçtiğinde sözler burada, satır satır seninle birlikte aksın.</p>`;
  $('#lyrics-source').textContent = '';
  lyrics.lines = []; lyrics.plain = ''; lyrics.active = -1;
  lyrics.req++;
  updatePlayerActions();
  broadcastPopout();
  icons();
}

/* -------------------- Tam oynatıcı (mobil mini bardan) -------------------- */
let fpOpen = false;
const fpMQ = matchMedia('(max-width: 900px)');

function openFullPlayer() {
  const el = $('#fullplayer');
  if (!el) return;
  /* kapanış animasyonu sürerken yeniden açılırsa: bekleyen gizleme iptal */
  clearTimeout(el._closeTimer);
  el.classList.remove('is-closing');
  fpOpen = true;
  el.hidden = false;
  el.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
  ui.fpPct = ui.fpSec = ui.fpDsec = -1;      // açılışta ilk değerler yazılsın
  syncFullPlayer();
  vizStart();                                // canvas görselleştirici
  ambStart();                                // kapak renginden ambiyans tuvali
  scheduleFrame();
  if (typeof fwGuardSync === 'function') fwGuardSync();   // Android geri tuşu bekçisi
}
function closeFullPlayer() {
  const el = $('#fullplayer');
  if (!el || !fpOpen) return;
  fpLyClose();                               // söz katmanı da kapansın
  fpListsClose();                            // liste paneli de kapansın
  fpOpen = false;                            // tekrar girişleri hemen keser
  if (typeof fwGuardSync === 'function') fwGuardSync();
  el.setAttribute('aria-hidden', 'true');
  /* Pahalı döngüler animasyon BAŞLARKEN durur: 180 ms boyunca
     canvas/viz rAF'i boşuna çalışmaz. */
  vizStop();
  ambStop();
  if (!document.querySelector('.modal:not([hidden])')) document.body.style.overflow = '';
  clearTimeout(el._closeTimer);
  if (REDUCE_MOTION()) { el.classList.remove('is-closing'); el.hidden = true; return; }
  /* Kısa çıkış animasyonu bitince gizle (modal ile aynı desen, aynı süre).
     transitionend yerine sabit süre: hızlı aç/kapada kaçırılan olay
     paneli açık bırakmasın. */
  el.classList.add('is-closing');
  el._closeTimer = setTimeout(() => {
    el.classList.remove('is-closing');
    el.hidden = true;
  }, 180);
}
/* --- Tam ekranda çalma listeleri ---------------------------------------
   Tek düğme → alttan açılan panel: yerel listeler + bağlı cihazın listeleri.
   Satıra dokunmak listeyi olduğu gibi çalar; oynatıcı açık kalır. */
let fpListId = '', fpListRemote = false;

function fpListsFind() {
  if (!fpListId) return null;
  const arr = fpListRemote ? (state.remotePlaylists || []) : (state.playlists || []);
  return arr.find(p => p.id === fpListId) || null;
}
function fpListsShowRoot() { fpListId = ''; fpListRemote = false; renderFpLists(); }
function fpListsOpenPlaylist(id, isRemote) {
  fpListId = String(id || '');
  fpListRemote = !!isRemote;
  if (!fpListsFind()) { fpListId = ''; fpListRemote = false; }
  renderFpLists();
  const body = $('#fp-lists-body');
  if (body) body.scrollTop = 0;
}
/* Tam ekran paneli: liste → parçalar. Panel kapanmadan liste gezilir,
   parçaya dokunmak onu çalar; oynatıcı açık kalır. */
function renderFpLists() {
  const body = $('#fp-lists-body');
  if (!body) return;
  const head = $('#fp-lists-title');
  /* Uzak listeler yalnız kumandada gösterilir: ana cihaz (oynatıcı) karşı
     cihazın listelerini listelemez. */
  const local = state.playlists || [];
  const remote = iAmMaster() ? [] : (state.remotePlaylists || []);
  const peer = typeof peerLabel === 'function' ? peerLabel() : 'Bağlı cihaz';
  const cur = fpListsFind();
  if (fpListId && !cur) { fpListId = ''; fpListRemote = false; }

  if (cur) {
    if (head) head.textContent = cur.name;
    const items = cur.items || [];
    const nowKey = current() ? current().key : '';
    const rows = items.map((t, i) => {
      const on = !!nowKey && t && t.key === nowKey;
      return `<button type="button" class="fp-track-row${on ? ' is-playing' : ''}" data-fpt="${i}">
      <span class="fpt-n">${on ? '<i data-lucide="volume-2"></i>' : (i + 1)}</span>
      <span class="fpt-main"><b>${esc(t.title || 'Parça')}</b><span>${esc(t.artist || '')}</span></span>
      <span class="fpt-dur">${fmt(+t.duration || 0)}</span>
    </button>`;
    }).join('');
    body.innerHTML = `<div class="fpl-nav">
      <button type="button" class="fpl-back" data-fpl-back><i data-lucide="chevron-left"></i> Listeler</button>
      <button type="button" class="fpl-playall" data-fpl-play="${esc(cur.id)}" data-fpl-remote="${fpListRemote ? '1' : ''}"><i data-lucide="play"></i> Tümünü çal</button>
    </div>
    <p class="fpl-meta">${items.length} parça${fpListRemote ? ' · ' + esc(peer) : ''}</p>
    ${rows || '<p class="fp-lists-empty">Bu liste boş.</p>'}`;
    icons();
    return;
  }

  if (head) head.textContent = 'Çalma listeleri';
  const row = (p, isRemote) => {
    const first = (p.items || [])[0];
    const th = p.cover || (first ? coverUrl(first) : '');
    return `<button type="button" class="fp-list-row" data-fpl="${esc(p.id)}" data-fpl-remote="${isRemote ? '1' : ''}">
      <span class="fpl-cover">${th ? `<img src="${esc(th)}" alt="" loading="lazy" decoding="async" onerror="this.remove()">` : '<i data-lucide="music-2"></i>'}</span>
      <span class="fpl-name">${esc(p.name)}</span>
      <span class="fpl-sub">${(p.items || []).length}</span>
      <i class="fpl-chev" data-lucide="chevron-right"></i>
    </button>`;
  };
  let html = '';
  if (local.length) html += '<p class="fp-lists-group">Bu cihaz</p>' + local.map(p => row(p, false)).join('');
  if (remote.length) html += `<p class="fp-lists-group">${esc(peer)} Listeleri</p>` + remote.map(p => row(p, true)).join('');
  if (!html) html = '<p class="fp-lists-empty">Henüz çalma listesi yok — yan menüdeki <b>+</b> ile oluştur.</p>';
  body.innerHTML = html;
  icons();
}
/* Panel açıkken çalan parçanın satırını işaretle (tam DOM kurmadan) */
function fpListsSyncPlaying() {
  const body = $('#fp-lists-body');
  const p = fpListsFind();
  if (!body || !p) return;
  const nowKey = current() ? current().key : '';
  const items = p.items || [];
  const rows = body.querySelectorAll('.fp-track-row');
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const on = !!nowKey && !!items[i] && items[i].key === nowKey;
    if (row.classList.contains('is-playing') === on) continue;
    row.classList.toggle('is-playing', on);
    const n = row.querySelector('.fpt-n');
    if (n) n.innerHTML = on ? '<i data-lucide="volume-2"></i>' : String(i + 1);
  }
  icons();
}
function fpListsOpen() {
  const panel = $('#fp-lists-panel');
  if (!panel) return;
  /* Panel her açılışta çalan listenin parçalarıyla gelir; çalan bir liste
     yoksa (kütüphane, arama, sıra) listelerin kökü gösterilir. */
  const src = state.srcList;
  const nowKey = current() ? current().key : '';
  fpListId = src ? String(src.id || '') : '';
  fpListRemote = !!(src && src.remote);
  const p = fpListsFind();
  const fits = !!p && !(fpListRemote && iAmMaster()) &&
    (!nowKey || (p.items || []).some(t => t && t.key === nowKey));
  if (!fits) { fpListId = ''; fpListRemote = false; }
  renderFpLists();
  panel.hidden = false;
  const b = $('#fp-lists'); if (b) b.setAttribute('aria-pressed', 'true');
}
function fpListsClose() {
  const panel = $('#fp-lists-panel');
  if (!panel || panel.hidden) return;
  panel.hidden = true;
  const b = $('#fp-lists'); if (b) b.setAttribute('aria-pressed', 'false');
}
/* Panel açıkken kaynak liste değişirse (kumandada ana cihaz yeni bir liste
   oynattıysa) panel o listeye kendiliğinden geçer. */
function fpListsFollowSource() {
  const panel = $('#fp-lists-panel');
  if (!panel || panel.hidden) return;
  const src = state.srcList;
  if (!src) return;
  if (fpListId && fpListsFind()) { fpListsSyncPlaying(); return; }
  fpListsOpenPlaylist(src.id, !!src.remote);
}
function fpListsToggle() {
  const panel = $('#fp-lists-panel');
  if (!panel) return;
  if (panel.hidden) fpListsOpen(); else fpListsClose();
}
function fpListsPlay(btn) {
  if (!btn) return;
  /* “Tümünü çal” düğmesi data-fpl-play, liste satırı data-fpl taşır; ikisi de
     bu işleyiciye düşüyor — eskiden yalnız data-fpl okunduğu için kimlik
     boş kalıyor ve liste dolu olsa da “Liste boş” hatası çıkıyordu. */
  const id = btn.dataset.fplPlay || btn.dataset.fpl;
  const isRemote = btn.dataset.fplRemote === '1';
  const p = id
    ? (isRemote
      ? (state.remotePlaylists || []).find(x => x.id === id)
      : (typeof findPlaylist === 'function' ? findPlaylist(id) : null))
    : null;
  if (!id || !p) { toast('Liste bulunamadı', 'err'); return; }
  if (!(p.items || []).length) { toast('Liste boş', 'err'); return; }
  state.srcList = { id: p.id, remote: isRemote };
  playTrack(p.items[0], p.items.slice());
  toast(`“${p.name}” oynatılıyor` + (isRemote ? ` · ${peerLabel()}` : ''));
  fpListsSyncPlaying();
}
/* Tam ekran panelindeki satırdan tek parça çal (kuyruk listenin tamamı) */
function fpListsPlayAt(i) {
  const p = fpListsFind();
  const items = (p && p.items) || [];
  const t = items[i];
  if (!t) return;
  if (p) state.srcList = { id: p.id, remote: fpListRemote };
  playTrack(t, items.slice());
  fpListsSyncPlaying();
}
function updateFullPlayIcon() {
  const b = $('#fp-play');
  if (b) b.innerHTML = `<i data-lucide="${state.playing ? 'pause' : 'play'}"></i>`;
  icons();
}
function syncFullPlayer() {
  const t = current();
  if (!t) return;
  $('#fp-title').textContent = t.title;
  $('#fp-artist').textContent = t.artist;
  fpLyMeta();
  const art = $('#fp-art');
  const th = coverUrl(t);
  art.innerHTML = th
    ? `<img src="${IMG_PH}" data-src="${esc(th)}" decoding="async" alt="" onerror="this.remove()">`
    : artPh(t);
  ambFor(t);                                 // kapaktan ambiyans rengi çıkar
  const liked = state.likes.some(x => x.key === t.key);
  const lb = $('#fp-like');
  lb.classList.toggle('is-active', liked);
  lb.innerHTML = `<i data-lucide="heart"></i><span>${liked ? 'Beğenildi' : 'Beğen'}</span>`;
  syncTransportUI();
  syncFullVolume();
  updateFullPlayIcon();
  if (fpListId) fpListsSyncPlaying();   // liste paneli açıksa çalan satırı işaretle
}

function bindFullPlayer() {
  $('#btn-fullplayer').addEventListener('click', e => { e.stopPropagation(); openFullPlayer(); });
  /* mini bardaki şarkı bilgisine dokunmak da paneli açar */
  $('.pl-now').addEventListener('click', () => { if (fpMQ.matches) openFullPlayer(); });
  $('#fp-close').addEventListener('click', closeFullPlayer);
  $('#fp-play').addEventListener('click', togglePlay);
  $('#fp-next').addEventListener('click', () => goNext());
  $('#fp-prev').addEventListener('click', goPrev);
  $('#fp-shuffle').addEventListener('click', toggleShuffle);
  $('#fp-repeat').addEventListener('click', cycleRepeat);
  /* FadeWave Connect'i tam ekrandan aç (modal tam oynatıcının üstünde açılır) */
  const fc = $('#fp-connect');
  if (fc) fc.addEventListener('click', () => openConnect());
  /* Tam ekranda çalma listeleri paneli */
  const fl = $('#fp-lists');
  if (fl) fl.addEventListener('click', fpListsToggle);
  const flc = $('#fp-lists-close');
  if (flc) flc.addEventListener('click', fpListsClose);
  const flb = $('#fp-lists-body');
  if (flb) flb.addEventListener('click', e => {
    const back = e.target.closest('[data-fpl-back]');
    if (back) { fpListsShowRoot(); return; }
    const all = e.target.closest('[data-fpl-play]');
    if (all) { fpListsPlay(all); return; }
    const track = e.target.closest('[data-fpt]');
    if (track) { fpListsPlayAt(+track.dataset.fpt); return; }
    const row = e.target.closest('[data-fpl]');
    if (row) fpListsOpenPlaylist(row.dataset.fpl, row.dataset.fplRemote === '1');
  });
  /* Ses: mute · −5 · sürgü · +5 (kumandadaysa komut ana cihaza gider) */
  const fv = $('#fp-volume');
  if (fv) {
    fv.addEventListener('input', e => userSetVolume(+e.target.value));
    fv.addEventListener('change', e => userSetVolume(+e.target.value));
  }
  const fm = $('#fp-mute');
  if (fm) fm.addEventListener('click', userToggleMute);
  const vd = $('#fp-voldn');
  if (vd) vd.addEventListener('click', () => userSetVolume(clamp(state.volume - 5, 0, 100)));
  const vu = $('#fp-volup');
  if (vu) vu.addEventListener('click', () => userSetVolume(clamp(state.volume + 5, 0, 100)));
  $('#fp-like').addEventListener('click', () => { toggleLike(); syncFullPlayer(); });
  $('#fp-download').addEventListener('click', () => downloadTrack(current(), $('#fp-download')));
  $('#fp-share').addEventListener('click', e => {
    const r = (e.currentTarget || $('#fp-share')).getBoundingClientRect();
    openShareMenu(r.left, r.bottom + 6);
  });
  /* Tam ekran oynatıcıda sözler PANELİ değil, oynatıcının üstündeki
     tam ekran söz katmanını açar (yan panel topbar'dan erişilir). */
  $('#fp-lyrics').addEventListener('click', () => fpLyToggle());
  $('#fp-queue').addEventListener('click', () => { closeFullPlayer(); closePlaylist(true); setView('playlists'); });
  $('#fp-mini').addEventListener('click', () => { closeFullPlayer(); openPopout(); });
  $('#fp-eq').addEventListener('click', () => {
    closeFullPlayer();
    openSettings();
    const g = $('#eq-group'); if (g) g.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
  $('#fp-seek').addEventListener('input', e => {
    const d = activeDur();
    e.target.style.setProperty('--p', e.target.value / 10);
    $('#fp-cur').textContent = fmt((e.target.value / 1000) * d);
  });
  $('#fp-seek').addEventListener('change', e => {
    const d = activeDur();
    if (d) seekTo((e.target.value / 1000) * d);
  });
  /* Esc ile kapat */
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !fpOpen) return;
    const lp = $('#fp-lists-panel');
    if (lp && !lp.hidden) { fpListsClose(); return; }   // önce liste paneli kapanır
    closeFullPlayer();
  });
}

function renderNow() {
  const t = current();
  if (!t) return;
  $('#pl-title').textContent = t.title;
  $('#pl-artist').textContent = t.artist;
  const th = coverUrl(t);
  const art = $('#pl-art');
  if (th) art.innerHTML = `<img src="${IMG_PH}" data-src="${esc(th)}" decoding="async" alt="">`;
  else art.innerHTML = artPh(t);
  const badge = $('#pl-source');
  badge.hidden = false;
  badge.textContent = t.source === 'local' ? 'yerel' : 'youtube';
  badge.classList.toggle('local', t.source === 'local');
  $('#btn-open-yt').hidden = t.source !== 'youtube';
  $('#lyrics-bg').style.backgroundImage = th ? `url("${th}")` : '';
  document.title = `${t.title} · ${t.artist} — FadeWave`;
  updateMediaSession(t);
  updatePlayerActions();
  broadcastPopout();
  if (fpOpen) syncFullPlayer();
  icons();
}

function toggleShuffle() {
  /* Oynatıcı ben değilsem komut ana cihaza gider; oradan gelen durum
     paketi bu düğmeyi de tazeler (tek gerçek kaynak). */
  if (!iAmMaster() && remote({ t: 'shuffle' })) {
    toast(state.shuffle ? 'Karıştırma kapatılıyor…' : 'Karıştırma açılıyor…');
    return;
  }
  state.shuffle = !state.shuffle;
  store.set('shuffle', state.shuffle);
  resetShuffleBag();               // açılışta çalan parçadan yeni bir karışım kur
  syncTransportUI();
  pushHostState();                 // kumandadaki düğme de aynı anda dönsün
  toast(state.shuffle ? 'Karıştırma açık — her parça bir kez çalar, sonra yeniden karışır' : 'Karıştırma kapalı — liste sırayla çalar');
}
function cycleRepeat() {
  if (!iAmMaster() && remote({ t: 'repeat' })) {
    toast('Tekrar modu ana cihazda değiştiriliyor…');
    return;
  }
  state.repeat = state.repeat === 'off' ? 'all' : state.repeat === 'all' ? 'one' : 'off';
  store.set('repeat', state.repeat);
  syncTransportUI();
  pushHostState();
  toast(state.repeat === 'off' ? 'Tekrar kapalı' : state.repeat === 'all' ? 'Listeyi tekrarla' : 'Parçayı tekrarla');
}

function updateMediaSession(t) {
  if (!('mediaSession' in navigator)) return;
  try {
    /* Kapak varsa onu sun (YouTube için büyük sürümü de ekle), yoksa uygulama
       ikonu — kilit ekranı/medya kontrolü hiçbir koşulda boş kalmasın */
    const art = [];
    const th = coverUrl(t);
    if (th) {
      art.push({ src: th, sizes: '512x512', type: t.source === 'local' ? 'image/webp' : 'image/jpeg' });
      if (t.videoId && /ytimg|youtube/.test(th)) {
        art.push({ src: `https://i.ytimg.com/vi/${t.videoId}/hqdefault.jpg`, sizes: '480x360', type: 'image/jpeg' });
      }
    }
    art.push({ src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' });
    art.push({ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' });
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.title, artist: t.artist, album: 'FadeWave', artwork: art
    });
  } catch (e) {}
  updatePositionState();
}

function bindPlayer() {
  /* Hover ön hazırlaması: satır/kart üzerine gelince akış URL'si çözülür.
     Tek delege dinleyici (liste başına dinleyici yok) + 140 ms gecikme. */
  document.addEventListener('pointerover', e => {
    const el = e.target && e.target.closest ? e.target.closest('.row[data-key], .card[data-idx]') : null;
    if (!el) return;
    let t = null;
    if (el.classList.contains('card')) t = state.results[+el.dataset.idx];
    else { const list = ctxList(el.dataset.ctx); t = list && list[+el.dataset.idx]; }
    if (t) ytPrefetchSoon(t);
  }, { passive: true });
  $('#btn-play').addEventListener('click', togglePlay);
  $('#btn-eq').addEventListener('click', () => {
    openSettings();
    const g = $('#eq-group');
    if (g) g.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
  $('#btn-mini').addEventListener('click', () => openPopout());
  $('#btn-share').addEventListener('click', e => openShareMenu(e.clientX || innerWidth / 2, e.clientY || innerHeight / 2));
  $('#btn-like').addEventListener('click', () => toggleLike());
  $('#btn-download').addEventListener('click', () => downloadTrack(current(), $('#btn-download')));
  $('#btn-next').addEventListener('click', () => goNext());
  $('#btn-prev').addEventListener('click', goPrev);
  $('#btn-shuffle').addEventListener('click', toggleShuffle);
  $('#btn-repeat').addEventListener('click', cycleRepeat);
  /* ses: uzaktan kumandadaysa ana cihazın sesini, değilse kendi sesimizi değiştirir */
  $('#btn-mute').addEventListener('click', userToggleMute);
  $('#volume').addEventListener('input', e => userSetVolume(+e.target.value));
  $('#btn-lyrics').addEventListener('click', () => toggleLyrics());
  $('#btn-lyrics-close').addEventListener('click', () => toggleLyrics(false));
  $('#btn-lyrics-refresh').addEventListener('click', () => { const t = lyricsTrack(); if (t) loadLyrics(t, true); else toast('Önce bir parça çal', 'err'); });
  $('#lyrics-lines').addEventListener('scroll', () => {
    if (programmaticScroll) return;             // bizim animasyon kendi işini yapsın
    lastUserScroll = Date.now();
    if (lyrics.follow) return;                  // takip açıkken kaydırma olayı = iş yok
    /* kullanıcı aktif satırın kendisine döndüyse takip sessizce geri açılsın
       (getBoundingClientRect yok: merkez önbellekten okunur) */
    if (lyricsActiveNearCenter()) setLyricsFollow(true);
  }, { passive: true });
  /* kullanıcı niyeti (tekerlek / dokunma / kaydırma çubuğu) takibi bırakır.
     Dinleyici TÜM panelde: masaüstünde tekerlek başlığın/metenin üzerindeyken
     de takip bırakılsın — yoksa ekranda kaydırma isteği aktif satıra geri
     çekiliyormuş gibi hissedilir. */
  ['wheel', 'touchstart', 'pointerdown'].forEach(ev =>
    $('#lyrics-panel').addEventListener(ev, () => {
      /* active >= 0 şartı YOK: şarkının girişinde (ilk zaman damgası henüz
         gelmedi) veya senkronize satır daha oluşmadan kullanıcı kaydırırsa
         takip yine bırakılmalı — yoksa ilk satır gelince görünüm geri zıplar. */
      if (lyrics.lines.length) setLyricsFollow(false);
    }, { passive: true }));
  $('#lyrics-lines').addEventListener('keydown', e => {
    if (!['PageDown', 'PageUp', 'Home', 'End', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
    setLyricsFollow(false);
  });
  $('#lyrics-follow').addEventListener('click', () => setLyricsFollow(true));

  $('#seek').addEventListener('input', e => {
    const d = activeDur();
    e.target.style.setProperty('--p', e.target.value / 10);
    $('#time-cur').textContent = fmt((e.target.value / 1000) * d);
  });
  $('#seek').addEventListener('change', e => {
    const d = activeDur();
    if (d) seekTo((e.target.value / 1000) * d);
  });
  /* Sürükleme sırasında çizim çubuğa geri yazmasın (parmak altında titreme) */
  document.addEventListener('pointerdown', e => {
    if (e.target && e.target.closest && e.target.closest('#seek, #fp-seek')) seekDragging = true;
  }, true);
  const endSeekDrag = () => { seekDragging = false; };
  document.addEventListener('pointerup', endSeekDrag, true);
  document.addEventListener('pointercancel', endSeekDrag, true);

  $('#btn-clear-playlist').addEventListener('click', () => {
    if (!state.queue.length) return;
    state.queue = []; resetPlayer(); saveQueue(); renderPlaylist(); toast('Çalma listesi boşaltıldı');
  });
  $('#btn-shuffle-all').addEventListener('click', () => {
    if (state.queue.length < 2) return;
    for (let i = state.queue.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1));[state.queue[i], state.queue[j]] = [state.queue[j], state.queue[i]]; }
    state.index = 0; saveQueue(); renderPlaylist(); loadCurrent(true); toast('Liste karıştırıldı');
  });
  $('#btn-clear-local').addEventListener('click', async () => {
    if (!state.library.length) return;
    if (!await confirmDialog({ title: 'Tüm yerel dosyaları sil', text: 'Tüm yerel dosyalar silinsin mi? Bu işlem geri alınamaz.' })) return;
    objUrls.forEach(u => URL.revokeObjectURL(u)); objUrls.clear();
    coverUrls.forEach(u => URL.revokeObjectURL(u)); coverUrls.clear();
    await DB.clear().catch(() => {});
    state.library = [];
    state.queue = state.queue.filter(t => t.source !== 'local');
    state.playlists.forEach(p => { p.items = p.items.filter(t => t.source !== 'local'); });
    savePlaylists();
    saveQueue(); renderLibrary(); renderPlaylist(); renderPlaylists();
    if (state.activePlaylist) renderPlaylistDetail();
    toast('Yerel kütüphane temizlendi');
  });

  /* YouTube ses akışı düşerse (süre doldu / tünel kapandı): iframe'e hemen
     dönme — önce KALDIĞI KONUMDAN diğer adaya, taze çözümlemeye ve blob
     yedeğine geç. Yalnız hepsi biterse iframe'e dönülür. */
  const onMediaError = el => {
    if (el !== ytAudio || !ytSes.active) return;      // yalnız ses akışı hata verirse
    if (ytSes.trying || ytSes.rec) return;            // aday denemesi sırasında beklenen hata
    const t = current();
    if (!t || !ytSesOn(t)) return;
    ytRecover();
  };
  /* Her iki eleman da aynı olayları taşır: hangisi çalarsa arayüz ondan boyanır.
     Aday denemesi/kurtarma sırasında gelen play-pause olayları arayüzü
     yanlış yönlendirmesin (başarıda setPlaying zaten açıkça çağrılır). */
  [audio, ytAudio].forEach(el => {
    el.addEventListener('play', () => {
      if (el === ytAudio && (ytSes.trying || ytSes.rec)) return;
      /* Uzaktan kumanda: bu cihazda ses çıkmaz. Kaçak bir yerel oynatma
         ana cihazın "çalıyor" durumunu yanlış göstermesin diye kesilir. */
      if (remoteMode && state.paired && !iAmMaster()) { try { el.pause(); } catch (e) {} return; }
      setPlaying(true);
    });
    el.addEventListener('pause', () => {
      if (el === ytAudio && (ytSes.trying || ytSes.rec)) return;
      if (!el.ended) setPlaying(false);
    });
    el.addEventListener('ended', handleEnded);
    el.addEventListener('error', () => onMediaError(el));
  });
  /* Kurtarma sırasında konum kaybı olmasın: son bilinen konum sürekli saklanır.
     Kritik ayrıntı: kaynak düştüğünde eleman 'emptied' + timeupdate(0) gönderir;
     BU SIFIRLAMA lastPos'u ezmesin diye konum yalnızca kaynak geçerliyken yazılır
     (aksiye kurtarma her zaman 0. saniyeden başlardı). */
  ytAudio.addEventListener('emptied', () => { if (ytSes.active) ytSes.srcAlive = false; });
  /* Ses GERÇEKTEN başlar başlamaz arayüz "çalıyor"a geçsin: doğrulama
     (ytPlayStable) bitene kadar oynatma simgesi "play" kalıp boş bekleme
     hissi vermesin. */
  ytAudio.addEventListener('playing', () => {
    if (!ytSes.active || state.playing) return;
    bgIntent = true;
    setPlaying(true);
  });
  ytAudio.addEventListener('timeupdate', () => {
    if (ytSes.active && ytSes.srcAlive) ytSes.lastPos = ytAudio.currentTime || 0;
  });

  if ('mediaSession' in navigator) {
    /* Her eylem ayrı ayrı korunur: desteklenmeyen bir eylem (bazı
       tarayıcılarda seekbackward/stop) kayıt zincirini kesmesin */
    const ms = (name, fn) => { try { navigator.mediaSession.setActionHandler(name, fn); } catch (e) {} };
    ms('play', play);
    ms('pause', pause);
    ms('previoustrack', goPrev);
    ms('nexttrack', () => goNext());
    /* Konum okumaları kumandada ANA CİHAZIN saatinden gelir; yerel eleman
       boş olduğu için 0'dan hesaplanan seek komutu yanlış olurdu. */
    ms('seekto', e => { if (e.seekTime != null) seekTo(e.seekTime); });
    ms('seekbackward', e => seekTo(Math.max(0, uiPosition() - (e.seekOffset || 10))));
    ms('seekforward', e => seekTo(Math.min(uiDuration() || uiPosition() + 3600, uiPosition() + (e.seekOffset || 10))));
    ms('stop', pause);
    try { navigator.mediaSession.playbackState = 'paused'; } catch (e) {}
  }
}

/* ------------------------------ 17. Döngü -------------------------------- */
/* İki katman:
   1) setInterval(tick, 250) → seyrek/ağır işler: sayaçlar, kilit ekranı,
      konum örneği (oynatıcıdan okuma) ve uzaktan durum paketleri.
   2) requestAnimationFrame  → ÇİZİM: ilerleme çubuğu ve saat iki örnek
      arasında doğrusal kaydırılır (60fps), söz vurgusu aynı karede güncellenir.
      Yazım yalnızca değer gerçekten değişince yapılır: 250 ms'de bir aynı
      değeri yazan style/textContent çağrıları ve buna bağlı stillama/sayfa
      boyama turu kalmadı. */
let seekDragging = false;   // kullanıcı ilerleme çubuğunu sürüklüyor
const ui = { pos: 0, dur: 0, ts: 0, playing: false,
             pct: -1, cur: '', sec: -1, dsec: -1, durTxt: '',
             fpPct: -1, fpSec: -1, fpDsec: -1, mp: -1 };

function uiSample(pos, dur, playing) {
  const now = performance.now();
  const p = Math.max(0, +pos || 0), d = Math.max(0, +dur || 0);
  /* Oynatma sürerken konum ASLA geri gitmez. Kaynak bir örnek geride gelebilir
     (YouTube timeupdate ~250 ms, peer paketi 1 sn + ağ gecikmesi); bu geri
     yazım çubuğu titretir. Yalnız gerçek geri sarma (>0.75 sn) uygulanır. */
  if (ui.playing && playing && ui.ts && ui.pos > 0 && Math.abs(ui.dur - d) < 0.01) {
    const est = ui.pos + (now - ui.ts) / 1000;
    if (Math.abs(p - est) <= 0.75) {
      ui.pos = est; ui.ts = now; ui.dur = d;
      return;
    }
  }
  ui.pos = p; ui.dur = d; ui.playing = !!playing; ui.ts = now;
}
/* İki örnek arasında doğrusal kaydırma — oynatıcıdan ek okuma yapmadan */
function uiNow() {
  if (!ui.playing || !ui.dur) return ui.pos;
  const t = ui.pos + (performance.now() - ui.ts) / 1000;
  return t > ui.dur ? ui.dur : t;
}
function uiReset() {
  ui.pos = ui.dur = 0; ui.playing = false; ui.ts = performance.now();
  if (typeof hostClock !== 'undefined') { hostClock.ts = 0; hostClock.pos = 0; hostClock.dur = 0; hostClock.rate = 1; }
  ui.pct = -1; ui.cur = ui.durTxt = '';
  ui.sec = ui.dsec = -1;
  ui.fpPct = -1; ui.fpSec = -1; ui.fpDsec = -1;
  if (ui.mp !== -1) { ui.mp = -1; const pl = $('#player'); if (pl) pl.style.removeProperty('--mp'); }
}

let rafPending = false, rafWatchdog = 0, rafHealthy = true;
/* Kare aralığı tavanı. Önceden 8 ms (= 125 kare/sn) idi: 60 Hz bir ekranda
   karelerin yarısı hiç görünmeden hesaplanıyordu. Çalan parça varken tavan
   16 ms (60 fps, ekranla aynı), duraklamışken 60 ms (~16 fps) — ilerleme çubuğu
   duruyorken saniyede 60 kez yazım yapmanın anlamı yok (mobilde CPU/pil). */
const FRAME_CAP_MS = 16;
const FRAME_CAP_IDLE_MS = 60;
/* Söz okunurken ana döngü 30 fps'e iner: vurgu satır sınırında zaten
   güncellenir, ilerleme çubuğu da akıcı kalır; kare başına DOM yazımı yarıya düşer. */
const frameCapMs = () => (!state.playing ? FRAME_CAP_IDLE_MS
  : (typeof fpLyr !== 'undefined' && fpLyr.open ? 33 : FRAME_CAP_MS));
/* Kare takvimi: birincil requestAnimationFrame (vsync), yedek zamanlayıcı.
   rAF sağlıksa yedek 60 ms'de bir sadece güvenlik için bakar; rAF durmuşsa
   (pencere arka planda/örtülü, ortam kısıtı, hata) yedek 16 ms'ye düşer →
   sözler her koşulda ~60fps güncellenir (eski 250 ms yedek = 4fps donukluk). */
function scheduleFrame() {
  if (rafPending) return;
  /* Zaman kapısı: boyamadan hemen sonra gelen devam çağrıları YALNIZ zamanlayıcıyla
     ilerlesin. rAF'i kare gövdesinin içinden kaydedersek rAF drain'ini aynı görevde
     boşaltan ortamlar bu zinciri anında çalıştırır → saniyede 200.000+ kareye ulaşan
     boş döngü, CPU %39 ve masaüstünde ciddi kasma. rAF yalnız FRAME_CAP_MS'lik
     sessizlikten sonra kaydedilir; boyamayı izleyen her devam kapak zamanlayıcısına
     düşer (tasks kuyruklandığı için kırılamaz). */
  const since = performance.now() - lastPaintAt;
  const cap = frameCapMs();
  rafPending = true;
  if (since < cap) {
    if (!rafCapTimer) {
      rafCapTimer = setTimeout(() => {
        rafCapTimer = 0;
        rafPending = false;
        scheduleFrame();
      }, Math.max(1, cap - since));
    }
    if (!rafWatchdog) {
      rafWatchdog = setTimeout(() => {
        rafWatchdog = 0;
        if (!rafPending) return;
        rafHealthy = false;
        rafPending = false;
        paintFrame();
      }, 16);
    }
    return;
  }
  try {
    requestAnimationFrame(() => { rafHealthy = true; paintFrame(); });
  } catch (e) { rafHealthy = false; }
  if (!rafWatchdog) {
    const delay = rafHealthy ? 60 : 16;
    rafWatchdog = setTimeout(() => {
      rafWatchdog = 0;
      if (!rafPending) return;
      if (rafHealthy) rafHealthy = false;      // rAF cevap vermedi → yedek devralıyor
      rafPending = false;
      paintFrame();
    }, delay);
  }
}
let lastPaintAt = 0, rafCapTimer = 0, xfLastCheck = 0;
/* Kare gövdesi asla zinciri kırmaz: tek istisna yedek zamanlayıcıya düşer */
function paintFrame() {
  rafPending = false;
  try { paintBody(); } catch (e) { /* tek hata kare akışını öldürmesin */ }
  if (current()) scheduleFrame();                // parça varken akış sürer
}
/* Kapsayıcı içinde: 125fps tavanı + gövde */
function paintBody() {
  /* Kare tavanı: erken gelişte hiç boyanmaz; devamı scheduleFrame'in zaman
     kapısı kurar (gövdeden rAF kaydedilmez — bkz. scheduleFrame).
     Sekme görünmüyorken tek bir DOM işlemi bile yapılmaz: arka planda
     boyanan ilerleme çubuğu/söz vurgusu mobilde doğrudan pil harcamasıdır.
     Görünür olunca ilk tick (250 ms) ya da görünürlük olayı hemen tazeler. */
  const nowT = performance.now();
  if (document.hidden) { lastPaintAt = nowT; return; }
  if (nowT - lastPaintAt < frameCapMs()) return;
  lastPaintAt = nowT;
  /* Crossfade kapısı: yalnız açıkken ve ~8/sn (iki sayı okuması) */
  if (xfCfg.on && state.playing && nowT - xfLastCheck > 120) {
    xfLastCheck = nowT;
    try { xfCheck(); } catch (e) {}
  }
  const t = current();
  if (t) {
    const pos = uiNow(), dur = ui.dur;
    /* 1) SÖZLER ÖNCE: yalnız eşik aşıldığında çalışır; çalıştığında da
          tüm okumalar (offset/clientHeight) yazımlardan ÖNCE yapılır →
          okuma-yazma arasında zorlanan layout (forced reflow) kalmaz. */
    if (lyrics.lines.length && (pos >= lyNextT || pos < lyPrevT)) tickLyrics(false, pos);

    /* 2) İLERLEME + SAAT: korumalı yazım (saniye değişmedikçe dize üretilmez) */
    const pct = dur ? clamp(Math.round((pos / dur) * 1000), 0, 1000) : 0;
    const seek = $('#seek');
    if (seekDragging || document.activeElement === seek) {   // kullanıcı sürüklerken dokunma
      ui.pct = -1; ui.cur = ''; ui.sec = -1;
    } else {
      if (pct !== ui.pct) { ui.pct = pct; seek.value = pct; seek.style.setProperty('--p', pct / 10); }
      const sec = Math.floor(pos);
      if (sec !== ui.sec) {
        ui.sec = sec;
        const cur = fmt(pos);
        if (cur !== ui.cur) { ui.cur = cur; $('#time-cur').textContent = cur; }
      }
      const dsec = Math.floor(dur);
      if (dsec !== ui.dsec) {
        ui.dsec = dsec;
        const dt = fmt(dur);
        if (dt !== ui.durTxt) { ui.durTxt = dt; $('#time-dur').textContent = dt; }
      }
    }
    /* 2b) TAM OYNATICI (mobil): yalnız panel açıksa ve değer değişince yaz */
    if (fpOpen) {
      const fsv = $('#fp-seek');
      if (!seekDragging && document.activeElement !== fsv && pct !== ui.fpPct) {
        ui.fpPct = pct; fsv.value = pct; fsv.style.setProperty('--p', pct / 10);
      }
      const fsec = Math.floor(pos);
      if (fsec !== ui.fpSec) { ui.fpSec = fsec; $('#fp-cur').textContent = fmt(pos); }
      const fdsec = Math.floor(dur);
      if (fdsec !== ui.fpDsec) { ui.fpDsec = fdsec; $('#fp-dur').textContent = fmt(dur); }
    }
    /* 2c) mobil mini bardaki ince ilerleme çizgisi (--mp) */
    if (pct !== ui.mp) {
      ui.mp = pct;
      const pl = $('#player');
      if (pl) pl.style.setProperty('--mp', pct / 10);
    }

  }
}

let tickN = 0;
function tick() {
  tickN++;
  statsTick();
  /* EQ grafiği askıda kalırsa (tarayıcı politikası) yerel ses sessizleşmesin */
  if (state.playing && acx && acx.state === 'suspended' && tickN % 4 === 0) resumeEq();                           // Wrapped: dinleme süresi sayacı (oynatıcı cihazda)
  if (connRole === 'guest') { tickGuest(); return; }   // kumandada saat paket + yerel extrapolation
  const t = current();
  if (!t) { uiReset(); return; }
  uiSample(getPosition(), getDuration(), state.playing);   // yalnız ÖRNEK al
  if (state.playing && tickN % 4 === 0) updatePositionState();   // kilit ekranı ilerlemesi (~1/sn)
  if (state.playing && tickN % 20 === 0) saveLastPos();          // son konum (~5 sn)
  scheduleFrame();                              // çizim rAF'ta, örtük ve korumalı
}
/* Kumandada ana cihazın saatinden örnek alınır; çizim paintFrame'de yapılır */
function tickGuest() {
  const s = lastHostState;
  if (!s) return;
  const dur = guestDur(s);
  if (!dur) return;                              // süre bilinmiyor: hatalı süre gösterme
  uiSample(hostClockNow(), dur, !!s.playing);
  scheduleFrame();
}
setInterval(tick, 250);
/* Konum, sekme kapanırken/gizlenirken de yazılsın (5 sn'lik turu beklemeden) */
window.addEventListener('pagehide', saveLastPos);
document.addEventListener('visibilitychange', () => { if (document.hidden) saveLastPos(); });

/* --------------------- Çevrimdışı durum göstergesi ---------------------- */
let wasOffline = null;
function updateOfflineUI(announce) {
  const off = !navigator.onLine;
  const pill = $('#off-pill');
  if (pill && pill.hidden !== !off) { pill.hidden = !off; icons(); }
  /* Çevrimdışıyken indirilmemiş YouTube satırları görsel olarak ayrılır
     (soluk + "offline yok" rozeti) — indirilenler/yerel öne çıkar. */
  document.body.classList.toggle('is-offline', off);
  if (announce) renderAllLists();
  if (announce && wasOffline !== null && wasOffline !== off) {
    if (off) toast('İnternet kesildi — çevrimdışı mod (yerel müzik ve kayıtlı sözler hazır)', 'err');
    else {
      toast('İnternet geri geldi');
      if (state.query && state.view === 'discover' && !$('#discover-grid').hidden) runSearch(state.query);   // yarım kalan aramayı dene
    }
  }
  wasOffline = off;
}
function bindOffline() {
  window.addEventListener('offline', () => updateOfflineUI(true));
  window.addEventListener('online', () => updateOfflineUI(true));
  updateOfflineUI(false);
}

/* ---------------------------- 18. Klavye / PWA -------------------------- */
/* PC kısayolları — Ayarlar → Klavye kısayolları bölümündeki rehberle birebir.
   Kurallar: yazı alanlarında ve açık modal varken susar (Esc modala kalır),
   Ctrl/Alt/Meta kombinasyonlarına dokunmaz (tarayıcı kısayolları bozulmaz). */
const KEY_VIEWS = { '1': 'discover', '2': 'liked', '3': 'playlists', '4': 'library', '5': 'downloads', '6': 'recent' };

function focusSearch() {
  const el = $('#search-input');
  if (!el) return;
  el.focus();
  try { el.select(); } catch (e) {}
}

function showShortcuts() {
  openSettings();
  const g = $('#kbd-group');
  if (g) g.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function bindKeys() {
  document.addEventListener('keydown', e => {
    const mod = e.ctrlKey || e.metaKey;
    /* Ctrl+K / Ctrl+K → arama (yazı alanında da çalışır) */
    if (mod && !e.altKey && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); focusSearch(); return; }

    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable) return;
    if (mod || e.altKey) return;                       // tarayıcı kısayollarına karışma
    if (document.querySelector('.modal:not([hidden])')) return;   // modal açık: kısayollar susar

    const k = e.key;
    const kk = k.length === 1 ? k.toLowerCase() : k;

    if (k === ' ' || kk === 'k') { e.preventDefault(); togglePlay(); }
    else if (k === 'ArrowRight') { e.preventDefault(); seekTo(Math.min(uiDuration(), uiPosition() + (e.shiftKey ? 15 : 5))); }
    else if (k === 'ArrowLeft') { e.preventDefault(); seekTo(Math.max(0, uiPosition() - (e.shiftKey ? 15 : 5))); }
    /* ses tuşları kumandada ana cihazı sürer (yerel ses elemanı boş) */
    else if (k === 'ArrowUp' || k === '+') { e.preventDefault(); userSetVolume(clamp(state.volume + 5, 0, 100)); }
    else if (k === 'ArrowDown' || k === '-') { e.preventDefault(); userSetVolume(clamp(state.volume - 5, 0, 100)); }
    else if (kk === 'n') { e.preventDefault(); goNext(); }
    else if (kk === 'p') { e.preventDefault(); goPrev(); }
    else if (kk === 'l') { e.preventDefault(); if (fpOpen) fpLyToggle(); else toggleLyrics(); }
    else if (kk === 'm') { e.preventDefault(); userToggleMute(); }
    else if (kk === 'f') { e.preventDefault(); fpOpen ? closeFullPlayer() : openFullPlayer(); }
    else if (kk === 'q') { e.preventDefault(); const b = $('#btn-queue'); if (b) b.click(); }
    else if (kk === 's') { e.preventDefault(); toggleShuffle(); }
    else if (kk === 'r') { e.preventDefault(); cycleRepeat(); }
    else if (kk === 'e') { e.preventDefault(); const b = $('#btn-eq'); if (b) b.click(); }
    else if (k === '/') { e.preventDefault(); focusSearch(); }
    else if (k === '?') { e.preventDefault(); showShortcuts(); }
    else if (KEY_VIEWS[k]) { e.preventDefault(); setView(KEY_VIEWS[k]); }
  });
}

function bindDnd() {
  const overlay = $('#drop-overlay');
  let depth = 0;
  const hasFiles = e => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  window.addEventListener('dragenter', e => { if (!hasFiles(e)) return; e.preventDefault(); depth++; overlay.hidden = false; $('#dropzone').classList.add('is-over'); });
  window.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) { overlay.hidden = true; $('#dropzone').classList.remove('is-over'); } });
  window.addEventListener('drop', async e => {
    if (!hasFiles(e)) return;
    e.preventDefault(); depth = 0; overlay.hidden = true; $('#dropzone').classList.remove('is-over');
    await addFiles(e.dataTransfer.files);
  });
  $('#dropzone').addEventListener('click', () => $('#file-input').click());
  $('#file-input').addEventListener('change', e => { addFiles(e.target.files); e.target.value = ''; });
}

/* Sürüm göstergesi: sol altta "v1.1 · v62". Kurulu sürüm sayfadaki sabittir;
   güncellik `version.json` üzerinden ağdan (önbelleğe takılmadan) sorulur ve
   daha yeni bir sürüm yayındaysa ipucu "sayfayı yenile" der. */
const FW_BUILD = 'v76';
function renderBuildVersion() {
  const el = $('#fw-version');
  if (!el) return;
  el.textContent = 'v1.1 · ' + FW_BUILD;
  el.title = 'Yüklü sürüm: ' + FW_BUILD;
  fetch('version.json', { cache: 'no-store' })
    .then(r => (r.ok ? r.json() : null))
    .then(d => {
      const latest = d && typeof d.build === 'string' ? d.build : '';
      if (!latest) return;
      if (latest === FW_BUILD) {
        el.title = 'Yüklü sürüm: ' + FW_BUILD + ' (güncel)';
      } else {
        el.title = 'Yüklü sürüm: ' + FW_BUILD + ' — yayında ' + latest +
          ' var, sayfayı yenile';
      }
    })
    .catch(() => {});
}

/* Eski PWA altyapısı kaldırıldı. Tarayıcıda/WebView'de kalmış kayıtlı service
   worker'ları ve kabuk cache'lerini bir kez temizle. Şarkılar IndexedDB'de
   (DB) durur; burada yalnız Cache API'deki eski kopyalar silinir. */
function cleanupLegacySW() {
  let purge = () => Promise.resolve();
  if (window.caches && caches.keys) {
    purge = caches.keys()
      .then(keys => Promise.all(keys.filter(k => /^fadewave-/.test(k))
        .map(k => caches.delete(k).catch(() => false))))
      .catch(() => {});
  }
  if (!('serviceWorker' in navigator)) { purge(); return; }

  const hadController = !!navigator.serviceWorker.controller;
  let reloadOnce = false;
  if (hadController) {
    try {
      reloadOnce = !sessionStorage.getItem('fw.swPurged');
      if (reloadOnce) sessionStorage.setItem('fw.swPurged', '1');
    } catch (e) {}
  }
  const unreg = navigator.serviceWorker.getRegistrations()
    .then(regs => Promise.all(regs.map(r => r.unregister().catch(() => false))))
    .catch(() => {});
  Promise.all([unreg, purge]).then(() => {
    /* Sayfa hâlâ eski service worker'dan servis ediliyorsa bir kez ağdan
       yükle: takılı kalan eski kabuk hemen gitsin. */
    if (reloadOnce) location.reload();
  });
}

/* ------------------ Android geri tuşu: kaplamayı kapat ------------------
   Açık bir kaplama (modal / tam ekran oynatıcı / telefon çekmecesi) varken
   geçmişe bir "bekçi" girdisi eklenir. Geri basıldığında (popstate) yalnız
   en üstteki kaplama kapanır, uygulamadan çıkılmaz. Kaplama kendi düğmesiyle
   kapanırsa bekçi girdisi sessizce geri alınır; böylece bir sonraki geri
   basışı boşa gitmez. */
let fwBackGuard = false;
let fwBackQuiet = 0;

function fwTopOverlay() {
  const modals = $$('.modal').filter(m => !m.hidden && !m.classList.contains('is-closing'));
  if (modals.length) return modals[modals.length - 1];
  if (typeof fpOpen !== 'undefined' && fpOpen) return $('#fullplayer');
  const sb = $('#sidebar');
  if (sb && sb.classList.contains('is-open')) return sb;
  return null;
}

function fwGuardSync() {
  const top = fwTopOverlay();
  if (top && !fwBackGuard) {
    fwBackGuard = true;
    try { history.pushState({ fwOverlay: 1 }, ''); }
    catch (e) { fwBackGuard = false; }
  } else if (!top && fwBackGuard) {
    fwBackGuard = false;
    fwBackQuiet++;
    try { history.back(); }
    catch (e) { fwBackQuiet = Math.max(0, fwBackQuiet - 1); }
  }
}

function fwCloseTopOverlay() {
  const top = fwTopOverlay();
  if (!top) return false;
  if (top.id === 'confirm-modal') { confirmClose(false); return true; }
  if (top.classList.contains('modal')) { hideModal(top); releaseScrollLock(); return true; }
  if (top.id === 'fullplayer') { closeFullPlayer(); return true; }
  if (top.id === 'sidebar') { closeSidebar(); return true; }
  return false;
}

function bindBackNav() {
  window.addEventListener('popstate', () => {
    if (fwBackQuiet > 0) { fwBackQuiet--; return; }   // kendi sessiz geri alışımız
    fwBackGuard = false;                              // bekçi girdisi tüketildi
    fwCloseTopOverlay();
    /* Altta başka kaplama kaldıysa yeni bekçi girdisi ekle. */
    if (fwTopOverlay()) {
      fwBackGuard = true;
      try { history.pushState({ fwOverlay: 1 }, ''); }
      catch (e) { fwBackGuard = false; }
    }
  });
  fwGuardSync();
}

