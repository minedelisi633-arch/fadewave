/* FadeWave — 16-room.js
   Çoklu cihaz odası (2+ cihaz).
   1:1 model korunur: `conn` birincil kanal olmaya devam eder, tüm mevcut
   komut/durum mantığı onun üzerinden çalışır. Ek cihazlar `roomConns`
   haritasında tutulur, aynı PIN ile bağlanır ve aynı durum paketini alır.
   Böylece 1400 satırlık mevcut Connect mantığı yeniden yazılmadan oda
   davranışı eklenir. */

const ROOM_MAX = 6;                       // birincil + 5 ek cihaz
let roomConns = new Map();                // id → { conn, name, mob, at }

function roomRoomCount() {
  return (conn && conn.open ? 1 : 0) + roomConns.size;
}

function roomSendOne(c, data) {
  if (!c || !c.open) return false;
  try { c.send(data); return true; } catch (e) { return false; }
}

/* Ana cihaz, durumu odadaki TÜM cihazlara yayınlar. Birincil kanal
   pushHostState içinde gönderilir; buradan yalnız ek cihazlar beslenir. */
function roomBroadcast(statePacket) {
  if (!roomConns.size || !statePacket) return;
  roomConns.forEach(rec => roomSendOne(rec.conn, statePacket));

  /* Ek cihaz bağlamak için: ana cihazda yeni bir DataConnection geldiğinde
     çağrılır (startHost içindeki peer.on('connection')). */
}

function addRoomGuest(c) {
  if (!c) return;
  if (roomConns.size + 1 >= ROOM_MAX) {
    try { c.close(); } catch (e) {}
    toast(`Oda dolu — en fazla ${ROOM_MAX} cihaz bağlanabilir`, 'err');
    return;
  }
  const id = c.peer || ('room-' + Math.random().toString(36).slice(2, 8));
  const rec = { conn: c, name: 'Cihaz', mob: false, at: Date.now() };
  roomConns.set(id, rec);

  c.on('open', () => {
    roomSendOne(c, { t: 'hello-ack', room: true, pin: hostPin, host: devName() });
    if (iAmMaster()) roomSendOne(c, buildHostState());
    roomRender();
    renderDevices();
    toast('Odaya bir cihaz katıldı');
    icons();
  });

  c.on('data', d => {
    if (!d || typeof d !== 'object') return;
    rec.at = Date.now();
    lastRxAt = Date.now();

    if (d.t === 'hb') { roomSendOne(c, { t: 'hb', n: ++hbN }); return; }
    if (d.t === 'hb-ask') { roomSendOne(c, buildHostState()); return; }
    if (d.t === 'hello') {
      if (d.dev) rec.name = String(d.dev).slice(0, 24);
      if (d.mob != null) rec.mob = !!d.mob;
      roomRender();
      roomSendOne(c, buildHostState());
      return;
    }
    if (d.t === 'state' || d.t === 'audio' || d.t === 'hbr') return;

    /* Komutlar YALNIZ oynatıcı cihazda çalışır; sonuç tüm odaya yayılır. */
    if (iAmMaster()) onGuestCommand(d);
    roomSendOne(c, buildHostState());
  });

  const drop = () => {
    if (!roomConns.has(id)) return;
    roomConns.delete(id);
    roomRender();
    renderDevices();
    if (connRole === 'host') pairStatus(`Oda · ${roomRoomCount()} cihaz bağlı`, 'ok');
  };
  c.on('close', drop);
  c.on('error', drop);
}

/* Eşleşme biterken oda da temizlenir. */
function roomReset() {
  roomConns.forEach(rec => { try { rec.conn.close(); } catch (e) {} });
  roomConns.clear();
  roomRender();
}

/* --- Oda görünümü (Connect modalı) --- */
function roomRender() {
  const box = $('#room-list'), cnt = $('#room-count');
  if (!box) return;
  if (!connRole) {
    box.innerHTML = '';
    if (cnt) cnt.textContent = 'Bağlantı yok';
    return;
  }
  const items = [{
    name: `${devName()} · bu cihaz`,
    self: true,
    playing: iAmMaster() ? !!state.playing : (!!state.playing && remoteMode)
  }];
  if (conn && conn.open) {
    items.push({ name: peerDevName || 'Eşleşen cihaz', playing: !iAmMaster() && !remoteMode && !!state.playing });
  }
  roomConns.forEach(rec => items.push({ name: rec.name, playing: false }));

  box.innerHTML = items.map(it => `
    <span class="room-chip${it.self ? ' is-self' : ''}${it.playing ? ' is-playing' : ''}">
      <i data-lucide="${it.self ? 'monitor' : (it.mob ? 'smartphone' : 'tablet')}"></i>${esc(it.name)}
    </span>`).join('');
  if (cnt) cnt.textContent = `${items.length} cihaz · oda`;
  icons();
}

function bindRoom() {
  roomRender();
  /* Oda sayısı/etiketleri 5 sn'de bir tazelenir (yeni cihaz adı gecikmesin). */
  setInterval(() => { if (connRole) roomRender(); }, 5000);
}
