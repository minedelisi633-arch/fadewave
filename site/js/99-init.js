/* FadeWave — 99-init.js
   açılış: tüm bağlamalar ve ilk yükleme
   app.js'ten bölündü; dosya sırası index.html'deki script sırasıdır (paylaşılan global kapsam). */

/* ------------------------------- 19. Init -------------------------------- */
function init() {
  icons();
  renderThemeGrid();
  applyTheme(store.get('theme', DEFAULT_THEME), false, false);
  /* Vurgu (accent) rengi özelliği kaldırıldı: eski kayıt kaldıysa temizle. */
  if (store.get('accent')) store.del('accent');
  updateKeyOnboarding();
  const dnm = $('#dev-name-input');                 // kayıtlı cihaz adı açılışta gelsin (F5'te de)
  if (dnm) dnm.value = devName();
  state.volume = clamp(store.get('volume', 80), 0, 100);
  state.shuffle = !!store.get('shuffle', false);
  state.repeat = store.get('repeat', 'off');
  audio.volume = state.volume / 100;
  ytAudio.volume = state.volume / 100;
  /* iOS 17+: medya oturumunu "playback" kanalına al — arka planda/kilit
     ekranında ses kesilmesin, yan ses tuşundan da etkilenmesin */
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {}
  $('#volume').value = state.volume;
  $('#volume').style.setProperty('--p', state.volume);
  syncTransportUI();
  updateVolIcon();
  { const rmc = $('#chk-remote-mode'); if (rmc) rmc.checked = remoteMode; }   // mod anahtarı ilk boyamada doğru

  state.saved = (store.get('saved', []) || []).filter(t => t && t.key);
  state.playlists = (store.get('playlists', []) || []).filter(p => p && Array.isArray(p.items));
  state.likes = (store.get('likes', []) || []).filter(t => t && t.key);
  state.recent = (store.get('recent', []) || []).filter(t => t && t.key);
  state.downloads = (store.get('downloads', []) || []).filter(t => t && t.key);
  renderPlaylists();
  renderAllLists();
  renderCurated();          // kişiselleştirilmiş Keşfet (veriler yüklendikten sonra)
  bindSearch();
  bindDiscover();
  bindThemes();
  bindNav();
  bindPlayer();
  bindConnect();
  bindSettings();
  bindBackup();
  bindRoom();
  bindSmart();
  bindSleep();
  bindUndo();
  bindTransfer();
  bindWakeLock();
  if (typeof ytHealthStart === 'function') ytHealthStart();   // sağlayıcı sağlık taraması (boşta)
  bindKeys();
  bindDnd();
  bindLibraryPlaylists();
  bindBlend();               // arkadaşla Blend: davet kodu + uyum skoru
  bindPlaylistDnD();
  bindQueueDnD();
  bindFullPlayer();
  bindFpLyrics();
  bindAmbient();              // pencere boyutu değişince ambiyans tuvali yeniden ölçeklenir
  bindSideMini();             // kenar çubuğu daralt/genişlet
  applySideMini(store.get('sideMini', false), false);
  /* applySideMini simge/etiketi masaüstüne göre yazar; telefonda
     "kapat" etiketine geri çevir (çekmece düğmesi). */
  if (typeof window.syncSideToggleLabel === 'function') window.syncSideToggleLabel();
  bindViewToggles();          // ızgara ↔ liste
  applyAllViewModes();
  bindAccent();               // vurgu rengi seçici
  syncAccentUi();
  bindAppearance();
  bindMetaDialog();
  bindSidePlaylists();
  bindListViews();
  bindPlaylistOffline();     // "Offline'a al": ilerleme + duraklat/iptal
  bindOfflineResume();       // yarım kalan indirme kartı + sekme kapanışında kayıt
  bindSaveEngine();          // indirme klasörü + tek şarkı ilerlemesi + Spotify aktarımı
  requestPersistentStorage(false);   // indirilenler tarayıcı tarafından sessizce silinmesin
  bindSel();
  bindEq();
  bindOffline();              // çevrimdışı rozeti + online/offline olayları
  bindNameDialog();           // uygulama içi ad diyaloğu (yeniden adlandır / oluştur)
  bindConfirm();              // native confirm yerine temalı onay modalı
  bindAudioFx();              // crossfade + görselleştirici ayarları
  bindRecGrid('liked-recs');  // öneri kartları: Beğenilenler + liste sayfası
  bindRecGrid('pl-recs');
  statsLoad();                // Wrapped: dinleme sayaçları açılışta yüklensin
  bindStats();
  poEnsure();                 // açılır oynatıcı kanalı hazır dursun
  bindLyricsUI();
  setLyProvider(store.get('lyProvider', 'auto'));
  applyAppearance();
  applyBg();
  bindTour();
  resetPlayer();
  icons();
  maybeAutoTour();

  DB.all().then(list => {
    /* Aynı depoda iki tür kayıt: kullanıcı dosyaları ve indirilmiş YT sesleri */
    const recs = (list || []).map(r => Object.assign({ source: 'local', key: r.key || ('local:' + r.id) }, r));
    state.library = recs.filter(r => !r.offlineOf);
    state.offline = recs.filter(r => !!r.offlineOf);
    renderLibrary();
    renderAllLists();
    restoreQueue();
    maybeResumeOfflineQueue();   // yarım kalan indirme varsa "Devam et" sun
    renderPlaylist();
    restoreNowPlaying();          // son parça alt çubukta dursun (F5 sonrası)
    backfillCovers();             // eski kayıtların kapakları arka planda
  }).catch(err => {
    console.warn('IndexedDB yok', err);
    renderLibrary(); renderAllLists(); renderPlaylist();
    restoreNowPlaying();
  });

  loadYTScript();
  cleanupLegacySW();         // eski PWA service worker + cache kalıntıları
  renderBuildVersion();      // sol altta v1.1 · v62 (version.json ile güncellik)
  bindBackNav();             // Android geri tuşu: önce açık kaplamayı kapatır

  /* QR ile gelen misafir: #join=<PIN> varsa kumanda modunda otomatik bağlan */
  const jm = /[#&]join=(\d{6})/.exec(location.hash || '');
  if (jm) {
    showConnectMode('guest');
    $('#guest-pin').value = jm[1];
    openConnect();
  }

  /* Kalıcı kumanda oturumu: sayfa yeniden yüklendiyse bağlantı kendiliğinden kurulur */
  if (!jm) maybeResumeSession();

  /* Paylaşılan şarkı bağlantısı (#yt=<id>) */
  bootSharedLink();
}

init();
