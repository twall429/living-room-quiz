/* Living Room Quiz: the phone page. It only shows what the TV sends and sends back taps. */
(function () {
  const { esc, creature, cleanName, cleanCode, LETTERS } = LRQ;
  const app = document.getElementById('app'), net = document.getElementById('net');

  const mem = {
    get(k) { try { return localStorage.getItem('lrq-phone-' + k) || ''; } catch (e) { return ''; } },
    set(k, v) { try { localStorage.setItem('lrq-phone-' + k, v); } catch (e) { /* private mode: fine */ } }
  };
  // One id per phone, so a refresh or lost signal comes back as the same player.
  let pid = mem.get('pid');
  if (!pid) { pid = LRQ.randomId(); mem.set('pid', pid); }

  let code = cleanCode(new URLSearchParams(location.search).get('g'));
  let peer = null, conn = null, attempt = 0, retry = null, watchdog = null;
  let view = 'code', names = [], state = null, endsAt = 0, stopped = false, sentFor = -1, lastBeat = 0;

  /* ---------- connection ---------- */
  function connect() {
    clearTimeout(retry); clearTimeout(watchdog);
    const n = ++attempt;             // anything from an older attempt is ignored
    if (peer) { try { peer.destroy(); } catch (e) {} }
    conn = null; stopped = false;
    if (typeof Peer === 'undefined') return showCode('Could not load the game. Check your internet and refresh.');
    if (!state && view !== 'pick') { view = 'wait'; screen('Finding the game…', 'Code ' + code); }
    peer = new Peer(LRQ.peerOptions());
    peer.on('open', () => {
      if (n !== attempt) return;
      const c = conn = peer.connect(LRQ.PREFIX + code, { reliable: true });
      c.on('open', () => { if (n === attempt) { lastBeat = Date.now(); c.send({ t: 'hello', pid }); } });
      c.on('data', m => { if (n === attempt) { clearTimeout(watchdog); lastBeat = Date.now(); net.classList.add('hidden'); onMsg(m); } });
      c.on('close', () => { if (n === attempt) again(); });
    });
    peer.on('error', e => {
      if (n !== attempt) return;
      if (e.type === 'peer-unavailable' && !state) { stop(); showCode(`No game found with code "${code}". Check the TV and try again.`); }
      else again();
    });
    watchdog = setTimeout(() => { if (n === attempt) again(); }, 12000);
  }
  function again() {
    if (stopped) return;
    if (state || view === 'pick') net.classList.remove('hidden');
    else if (view === 'wait') screen('Still trying…', 'Make sure your phone is on the same Wi-Fi as the TV.', true);
    clearTimeout(retry); clearTimeout(watchdog);
    retry = setTimeout(connect, 1500);
  }
  function stop() { stopped = true; attempt++; clearTimeout(retry); clearTimeout(watchdog); if (peer) { try { peer.destroy(); } catch (e) {} } conn = null; net.classList.add('hidden'); }
  function send(m) { if (conn && conn.open) { conn.send(m); return true; } return false; }

  // The TV sends a small "still here" message every few seconds. If they stop, reconnect.
  setInterval(() => {
    if (stopped || !conn || !conn.open) return;
    if (lastBeat && Date.now() - lastBeat > 12000) connect(); else send({ t: 'beat' });
  }, 3000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !stopped && code && view !== 'code' && (!conn || !conn.open || Date.now() - lastBeat > 6000)) connect();
  });

  function onMsg(m) {
    if (!m || typeof m !== 'object' || m.t === 'beat') return;
    if (m.t === 'pick') { state = null; names = m.names || []; if (view !== 'new') showPick(); }
    else if (m.t === 'nope') { state = null; names = m.names || []; showPick(m.why); }
    else if (m.t === 'joined') { pid = m.pid; mem.set('pid', pid); }
    else if (m.t === 'kicked') { state = null; pid = LRQ.randomId(); mem.set('pid', pid); send({ t: 'hello', pid }); }
    else if (m.t === 'replaced') { stop(); state = null; view = 'wait'; screen('Playing somewhere else', 'This player was opened in another tab or phone.', true, 'Play here instead'); }
    else if (m.t === 'state') {
      state = m;
      if (m.phase === 'question') endsAt = Date.now() + m.q.remaining; else sentFor = -1;
      view = 'game'; draw();
    }
  }

  /* ---------- joining ---------- */
  function showCode(err) {
    view = 'code'; state = null; document.body.className = 'blue';
    app.innerHTML = `<div class="mid"><div class="wiggle">${creature('hello', '6rem')}</div><div class="big">Living Room Quiz</div>
      <form class="card panel" id="f"><h2>Enter the code on the TV</h2>
      <input id="code" value="${esc(code)}" maxlength="24" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" aria-label="Game code">
      ${err ? `<div class="err" role="alert">${esc(err)}</div>` : ''}<button class="go">Join</button></form>
      <a class="btn yellow" href="tv.html">📺 This is the TV</a></div>`;
    document.getElementById('f').onsubmit = e => {
      e.preventDefault();
      const c = cleanCode(document.getElementById('code').value); if (!c) return;
      code = c; history.replaceState(null, '', '?g=' + encodeURIComponent(code)); view = 'wait'; connect();
    };
  }

  function showPick(err) {
    view = 'pick'; document.body.className = 'blue';
    if (!names.length) return showNew(err);
    app.innerHTML = `<div class="mid"><div class="big">Who are you?</div><div class="card panel">
      ${err ? `<div class="err" role="alert">${esc(err)}</div>` : ''}
      <div class="names">${names.map((n, i) => `<button data-i="${i}" ${n.taken ? 'disabled' : ''}>${creature(n.name, '3.6rem')}<span>${esc(n.name)}</span>${n.taken ? '<small>already playing</small>' : ''}</button>`).join('')}</div>
      <button class="yellow" id="new">I'm not on the list</button></div></div>`;
    app.querySelectorAll('[data-i]').forEach(b => { b.onclick = () => join(names[+b.dataset.i].name); });
    document.getElementById('new').onclick = () => showNew();
  }

  function showNew(err) {
    view = 'new'; document.body.className = 'blue';
    app.innerHTML = `<div class="mid"><div class="big">What's your name?</div><form class="card panel" id="f">
      <input id="name" maxlength="${LRQ.MAX_NAME}" autocomplete="off" aria-label="Your name">
      ${err ? `<div class="err" role="alert">${esc(err)}</div>` : ''}<button class="go">Join the game</button>
      ${names.length ? '<button type="button" id="back">Back to the list</button>' : ''}</form></div>`;
    document.getElementById('f').onsubmit = e => { e.preventDefault(); const n = cleanName(document.getElementById('name').value); if (n) join(n); };
    const b = document.getElementById('back'); if (b) b.onclick = () => showPick();
    document.getElementById('name').focus();
  }

  function join(name) { if (!send({ t: 'join', pid, name })) { view = 'pick'; connect(); } }

  function screen(big, sub, button, label) {
    document.body.className = 'blue';
    app.innerHTML = `<div class="mid"><div class="wiggle">${creature('waiting', '6rem')}</div><div class="big">${esc(big)}</div><div class="sub">${esc(sub)}</div>
      ${button ? `<button id="b1">${esc(label || 'Change code')}</button>` : ''}</div>`;
    if (button) document.getElementById('b1').onclick = () => { if (label) connect(); else { stop(); showCode(); } };
  }

  /* ---------- playing ---------- */
  function header(time) {
    const me = state.me;
    return `<div class="card top">${creature(me.name, '2.2rem')}<span class="nm">${esc(me.name)}</span>${time ? '<span class="time" id="time"></span>' : `<span>${me.score} pt${me.score === 1 ? '' : 's'}</span>`}</div>`;
  }
  const place = n => { const t = n % 100, s = n % 10; return n + (t > 10 && t < 14 ? 'th' : s === 1 ? 'st' : s === 2 ? 'nd' : s === 3 ? 'rd' : 'th'); };
  const points = n => `${n} point${n === 1 ? '' : 's'}`;

  function draw() {
    const s = state, me = s.me, q = s.q;
    document.body.className = s.phase === 'question' || s.phase === 'reveal' ? (q.type === 'right' ? 'yellow' : 'pink') : 'blue';
    let html;
    if (s.phase === 'lobby') {
      html = `<div class="mid"><div class="wiggle">${creature(me.name, '9rem')}</div><div class="big">You're in, ${esc(me.name)}!</div><div class="sub">Watch the TV. The game starts soon.</div></div><button class="link" id="leave">That's not me</button>`;
    } else if (s.phase === 'question') {
      const picked = s.choice != null ? s.choice : (sentFor === q.qi ? s.pending : null);
      const locked = picked != null;
      html = header(true) + `<div class="card q">${esc(q.text)}</div>
        <div class="answers ${q.options.length > 5 ? 'short' : ''}">${q.options.map((o, i) => `<button class="a${i} ${picked === i ? 'mine' : ''}" data-c="${i}" ${locked ? 'disabled' : ''}><span class="letter">${LETTERS[i]}</span><span>${esc(o)}</span></button>`).join('')}</div>
        <div class="sub" style="text-align:center" role="status">${locked ? 'Answer locked in!' : q.type === 'right' ? 'Pick the right answer' : 'Pick what you think most people will pick'}</div>`;
    } else if (s.phase === 'reveal') {
      const win = (s.winners || []).map(i => q.options[i]).join(' / ');
      html = header() + `<div class="mid"><div class="pop">${creature(me.name, '8rem')}</div><div class="big pop">${s.gained ? '+1 point' : 'No point'}</div>
        <div class="sub">${s.choice == null ? "You didn't answer. " : ''}${win ? (q.type === 'right' ? 'Right answer: ' : 'Most popular: ') + esc(win) : 'Nobody answered.'}</div></div>`;
    } else if (s.phase === 'board') {
      html = `<div class="mid">${creature(me.name, '8rem')}<div class="big">${place(me.rank)} of ${me.of}</div><div class="sub">${points(me.score)}</div></div>`;
    } else {
      html = `<div class="mid"><div class="wiggle">${creature(me.name, '9rem')}</div><div class="big">${me.rank === 1 && me.score > 0 ? 'You won!' : `You came ${place(me.rank)}`}</div><div class="sub">${points(me.score)}</div></div>`;
    }
    app.innerHTML = html;
    app.querySelectorAll('[data-c]').forEach(b => { b.onclick = () => answer(+b.dataset.c); });
    const l = document.getElementById('leave');
    if (l) l.onclick = () => { pid = LRQ.randomId(); mem.set('pid', pid); send({ t: 'leave' }); };
    tick();
  }

  function answer(c) {
    if (!state || state.phase !== 'question' || state.choice != null || sentFor === state.q.qi) return;
    if (!send({ t: 'answer', qi: state.q.qi, choice: c })) { net.classList.remove('hidden'); return connect(); }
    sentFor = state.q.qi; state.pending = c; draw();
  }

  function tick() { const t = document.getElementById('time'); if (t) t.textContent = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000)); }
  setInterval(tick, 250);

  LRQ.keepAwake();
  if (code) connect(); else showCode();
})();
