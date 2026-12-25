/* Living Room Quiz: helpers shared by the host, TV and phone pages. */
(function () {
  const LRQ = {};

  // Every game's connection id starts with this, so our codes never clash with other PeerJS users.
  LRQ.PREFIX = 'living-room-quiz-v1-';
  LRQ.MAX_NAME = 16;
  LRQ.MAX_PLAYERS = 40;
  LRQ.MAX_QUESTIONS = 200;
  LRQ.MAX_OPTIONS = 7;
  LRQ.BEAT_MS = 4000;        // how often devices say "still here"
  LRQ.QUIET_MS = 13000;      // how long a silence means the connection is gone
  LRQ.LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];

  // Usernames and questions are always shown as plain text, never as HTML.
  LRQ.esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  };

  LRQ.cleanName = function (s) {
    return String(s || '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, LRQ.MAX_NAME);
  };

  // Game codes: digits, or a home-made room name made of letters, digits and dashes.
  LRQ.cleanCode = function (s) {
    return String(s || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24);
  };

  LRQ.hash = function (s) {
    let h = 2166136261;
    s = String(s).toLowerCase();
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  };

  LRQ.randomId = function () {
    const a = new Uint8Array(12);
    crypto.getRandomValues(a);
    return Array.from(a, b => b.toString(16).padStart(2, '0')).join('');
  };

  // A little cartoon creature for each player, picked from their name.
  const BODY = ['#ff6b6b', '#ffa94d', '#ffd43b', '#69db7c', '#38d9a9', '#4dabf7', '#9775fa', '#f783ac', '#a9e34b', '#63e6be', '#ff8787', '#74c0fc'];
  LRQ.creature = function (name, size) {
    const h = LRQ.hash(name || '?');
    const color = BODY[h % BODY.length];
    const shape = (h >>> 4) % 4;
    const top = (h >>> 7) % 4;
    const eyes = (h >>> 10) % 3;
    const mouth = (h >>> 12) % 3;
    const ink = '#15121f';
    let body;
    if (shape === 0) body = `<circle cx="50" cy="56" r="34"/>`;
    else if (shape === 1) body = `<rect x="18" y="24" width="64" height="64" rx="20"/>`;
    else if (shape === 2) body = `<path d="M50 18 C80 18 86 50 86 66 C86 84 70 90 50 90 C30 90 14 84 14 66 C14 50 20 18 50 18Z"/>`;
    else body = `<path d="M16 88 L16 50 C16 28 32 20 50 20 C68 20 84 28 84 50 L84 88 L72 80 L61 88 L50 80 L39 88 L28 80Z"/>`;
    let extra = '';
    if (top === 0) extra = `<path d="M34 28 L28 8 L44 22Z M66 28 L72 8 L56 22Z" fill="${color}" stroke="${ink}" stroke-width="5" stroke-linejoin="round"/>`;
    else if (top === 1) extra = `<path d="M40 24 L36 8 M60 24 L64 8" stroke="${ink}" stroke-width="5" stroke-linecap="round"/><circle cx="36" cy="7" r="5" fill="${ink}"/><circle cx="64" cy="7" r="5" fill="${ink}"/>`;
    else if (top === 2) extra = `<path d="M38 22 Q50 2 62 22" fill="none" stroke="${ink}" stroke-width="5" stroke-linecap="round"/>`;
    let eyeSvg;
    if (eyes === 0) eyeSvg = `<circle cx="39" cy="52" r="9" fill="#fff" stroke="${ink}" stroke-width="4"/><circle cx="61" cy="52" r="9" fill="#fff" stroke="${ink}" stroke-width="4"/><circle cx="41" cy="54" r="4" fill="${ink}"/><circle cx="63" cy="54" r="4" fill="${ink}"/>`;
    else if (eyes === 1) eyeSvg = `<circle cx="50" cy="50" r="13" fill="#fff" stroke="${ink}" stroke-width="4"/><circle cx="52" cy="52" r="6" fill="${ink}"/>`;
    else eyeSvg = `<path d="M32 52 Q39 44 46 52 M54 52 Q61 44 68 52" fill="none" stroke="${ink}" stroke-width="5" stroke-linecap="round"/>`;
    let mouthSvg;
    if (mouth === 0) mouthSvg = `<path d="M40 68 Q50 78 60 68" fill="none" stroke="${ink}" stroke-width="5" stroke-linecap="round"/>`;
    else if (mouth === 1) mouthSvg = `<path d="M40 66 Q50 82 60 66Z" fill="${ink}" stroke="${ink}" stroke-width="3" stroke-linejoin="round"/><path d="M45 67 L45 72 M55 67 L55 72" stroke="#fff" stroke-width="3"/>`;
    else mouthSvg = `<ellipse cx="50" cy="71" rx="6" ry="5" fill="${ink}"/>`;
    const s = size ? `style="width:${size};height:${size}"` : '';
    return `<span class="creature" ${s}><svg viewBox="0 0 100 100" aria-hidden="true">${extra}<g fill="${color}" stroke="${ink}" stroke-width="5" stroke-linejoin="round">${body}</g>${eyeSvg}${mouthSvg}</svg></span>`;
  };

  // Keep the screen awake where the browser allows it.
  LRQ.keepAwake = function () {
    let lock = null;
    async function get() {
      try { if ('wakeLock' in navigator && document.visibilityState === 'visible' && !lock) { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); } } catch (e) { /* not allowed: fine */ }
    }
    document.addEventListener('visibilitychange', get);
    document.addEventListener('click', get, { once: true });
    get();
  };

  // "Paste a list": a blank line separates questions, * marks the right answer.
  LRQ.parseList = function (text) {
    const out = [];
    const blocks = String(text || '').replace(/\r/g, '').split(/\n\s*\n/);
    for (const b of blocks) {
      const lines = b.split('\n').map(l => l.trim()).filter(Boolean);
      if (lines.length < 2) continue;
      const q = { type: 'popular', text: lines[0], options: [], correct: null, seconds: 20 };
      for (const line of lines.slice(1, 1 + LRQ.MAX_OPTIONS)) {
        if (line.startsWith('*')) {
          if (q.correct === null) { q.correct = q.options.length; q.type = 'right'; }
          q.options.push(line.slice(1).trim());
        } else q.options.push(line);
      }
      out.push(q);
    }
    return out;
  };

  // Tidy one question; returns null if it can't be played yet.
  LRQ.playable = function (q) {
    if (!q || typeof q.text !== 'string' || !q.text.trim()) return null;
    const type = q.type === 'right' ? 'right' : 'popular';
    const opts = [];
    let correct = null;
    (Array.isArray(q.options) ? q.options : []).forEach((o, i) => {
      const t = String(o == null ? '' : o).trim();
      if (!t || opts.length >= LRQ.MAX_OPTIONS) return;
      if (type === 'right' && q.correct === i) correct = opts.length;
      opts.push(t);
    });
    if (opts.length < 2) return null;
    if (type === 'right' && correct === null) return null;
    let seconds = Math.round(Number(q.seconds) || 20);
    seconds = Math.max(5, Math.min(120, seconds));
    return { type, text: q.text.trim(), options: opts, correct: type === 'right' ? correct : null, seconds };
  };

  // Uses PeerJS's free public service to introduce phones and TVs to the host. On localhost only, ?ps=PORT uses a local one for testing.
  LRQ.peerOptions = function () {
    const port = Number(new URLSearchParams(location.search).get('ps'));
    if (port && location.hostname === 'localhost') return { host: 'localhost', port, path: '/', secure: false, config: { iceServers: [] } };
    return {};
  };

  /* A phone's or TV's connection to the host. It keeps itself alive and reconnects by itself.
     opts: hello() -> first message, onMsg(m), onLost() -> trying again, onMissing() -> true to give up on this code */
  LRQ.Link = function (opts) {
    let peer = null, conn = null, attempt = 0, retry = null, watchdog = null, stopped = true, lastBeat = 0, code = '';
    let useRelay = typeof RTCPeerConnection === 'undefined';      // some TVs can't make direct links at all

    function connect() {
      clearTimeout(retry); clearTimeout(watchdog);
      const n = ++attempt;             // anything from an older attempt is ignored
      drop(); stopped = false;

      function use(c) {
        conn = c;
        const mine = () => n === attempt && c === conn;
        c.on('open', () => { if (mine()) { lastBeat = Date.now(); c.send(opts.hello()); } });
        c.on('data', m => {
          if (!mine()) return;
          clearTimeout(watchdog); lastBeat = Date.now();
          if (m && typeof m === 'object') opts.onMsg(m);
        });
        c.on('close', () => { if (mine()) again(); });
      }
      function missing() { if (opts.onMissing()) stop(); else again(); }

      // First choice: a direct link. If it isn't open quickly, use the relay from then on.
      function direct() {
        peer = new Peer(LRQ.peerOptions());
        peer.on('open', () => { if (n === attempt && !conn) use(peer.connect(LRQ.PREFIX + code, { reliable: true })); });
        peer.on('error', e => {
          if (n !== attempt || peer === null) return;
          if (e.type === 'peer-unavailable') missing();         // also while the relay is still waiting for an answer
          else if (!conn || (!conn.open && !conn.relay)) relay();
        });
        watchdog = setTimeout(() => { if (n === attempt && !(conn && conn.open)) relay(); }, 4000);
      }
      function relay() {
        useRelay = true;
        clearTimeout(watchdog);
        conn = null;
        use(LRQ.RelayGuest(code));
        const c = conn;
        c.on('data', () => { if (c === conn && peer) { const p = peer; peer = null; try { p.destroy(); } catch (e) {} } });
        // Reached the relay but the host never answered: there is no game with this code.
        c.on('open', () => { clearTimeout(watchdog); watchdog = setTimeout(() => { if (n === attempt && c === conn) missing(); }, 11000); });
        watchdog = setTimeout(() => { if (n === attempt && c === conn) again(); }, 14000);
      }
      if (useRelay) relay(); else direct();
    }
    function drop() {
      const c = conn, p = peer; conn = null; peer = null;
      if (c && c.relay) c.close();
      if (p) { try { p.destroy(); } catch (e) {} }
    }
    function again() {
      if (stopped) return;
      attempt++;
      opts.onLost();
      clearTimeout(retry); clearTimeout(watchdog);
      retry = setTimeout(connect, 1500);
    }
    function stop() { stopped = true; attempt++; clearTimeout(retry); clearTimeout(watchdog); drop(); }
    function send(m) { if (conn && conn.open) { conn.send(m); return true; } return false; }

    // Both sides send a small "still here" message. If the host goes quiet, reconnect.
    setInterval(() => {
      if (stopped || !conn || !conn.open) return;
      if (lastBeat && Date.now() - lastBeat > LRQ.QUIET_MS) { opts.onLost(); connect(); } else send({ t: 'beat' });
    }, LRQ.BEAT_MS);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && !stopped && (!conn || !conn.open || Date.now() - lastBeat > LRQ.BEAT_MS * 2)) connect();
    });

    return { start(c) { code = c; connect(); }, again: connect, stop, send };
  };
  LRQ.canConnect = () => typeof Peer !== 'undefined' && typeof WebSocket !== 'undefined' && !!(window.crypto && crypto.subtle);

  window.LRQ = LRQ;
})();
