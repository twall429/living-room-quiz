/* Living Room Quiz: the TV page. This page runs the whole game; phones connect to it directly. */
(function () {
  const { esc, creature, cleanName, cleanCode, LETTERS } = LRQ;
  const $ = sel => document.querySelector(sel);
  const stage = $('#stage'), editorEl = $('#editor'), modalEl = $('#modal'), msgEl = $('#msg');

  const REVEAL_MS = 7000, BOARD_MS = 8000;

  /* ---------- saved things (kept in this browser on the TV) ---------- */
  const store = {
    get(k, d) { try { const v = localStorage.getItem('lrq-' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('lrq-' + k, JSON.stringify(v)); } catch (e) { /* storage full or blocked */ } },
    del(k) { try { localStorage.removeItem('lrq-' + k); } catch (e) {} }
  };
  let questions = store.get('questions', null);
  let roster = store.get('roster', []);             // saved player names people can tap
  let auto = store.get('auto', true);                // "Move on by itself"
  let room = cleanCode(store.get('room', '')) || newCode();
  store.set('room', room);

  function newCode() { return String(1000 + Math.floor(Math.random() * 9000)); }

  /* ---------- game state ---------- */
  const G = {
    phase: 'lobby',
    players: new Map(),      // pid -> { pid, name, score, prevScore, gained, conn }
    list: [], qi: -1, q: null,
    endsAt: 0, answers: new Map(), counts: [], winners: [],
    timer: null, auto: null, ticker: null
  };

  const connected = () => [...G.players.values()].filter(p => p.conn);
  function rankOf(p, key) {
    key = key || 'score';
    let r = 1;
    for (const o of G.players.values()) if (o[key] > p[key]) r++;
    return r;
  }
  function sorted(key) {
    return [...G.players.values()].sort((a, b) => b[key] - a[key] || a.name.localeCompare(b.name));
  }

  /* ---------- connection to phones (PeerJS / WebRTC) ---------- */
  let peer = null, peerReady = false, idTries = 0;

  function startPeer() {
    if (peer) { try { peer.destroy(); } catch (e) {} }
    peerReady = false; renderStatus();
    peer = new Peer(LRQ.PREFIX + room, LRQ.peerOptions());
    const mine = peer;
    peer.on('open', () => { if (peer !== mine) return; peerReady = true; idTries = 0; renderStatus(); });
    peer.on('connection', conn => {
      conn.on('data', d => { conn.lastSeen = Date.now(); try { handle(conn, d); } catch (e) { console.error(e); } });
      conn.on('close', () => dropped(conn));
      conn.on('error', () => dropped(conn));
    });
    peer.on('disconnected', () => {
      if (peer !== mine || mine.destroyed) return;
      peerReady = false; renderStatus();
      setTimeout(() => { if (peer === mine && !mine.destroyed && mine.disconnected) mine.reconnect(); }, 1500);
    });
    peer.on('error', err => {
      if (peer !== mine) return;
      if (err.type === 'unavailable-id') {
        // The code is still held (often by this TV before a refresh). Wait and retry, then ask for a new code.
        if (idTries++ < 6) { setTimeout(() => { if (peer === mine) startPeer(); }, 2500); renderStatus('Reconnecting…'); }
        else renderStatus('Code "' + room + '" is in use somewhere else. Pick a new code below.');
        return;
      }
      if (mine.destroyed) { setTimeout(() => { if (peer === mine) startPeer(); }, 4000); }
      renderStatus('No internet connection. Trying again…');
    });
  }

  // Both sides send a small "still here" message, so a dead phone or lost signal is noticed quickly.
  setInterval(() => {
    if (!peer) return;
    for (const c of Object.values(peer.connections || {}).flat()) {
      if (!c.open) continue;
      if (c.lastSeen && Date.now() - c.lastSeen > 10000) { dropped(c); try { c.close(); } catch (e) {} } else send(c, { t: 'beat' });
    }
  }, 3000);

  function send(conn, msg) { try { if (conn && conn.open) conn.send(msg); } catch (e) { /* phone went away */ } }
  function playerFor(conn) { for (const p of G.players.values()) if (p.conn === conn) return p; return null; }
  function byName(name) { const n = name.toLowerCase(); for (const p of G.players.values()) if (p.name.toLowerCase() === n) return p; return null; }

  function rosterView() {
    const names = roster.slice();
    for (const p of G.players.values()) if (!names.some(n => n.toLowerCase() === p.name.toLowerCase())) names.push(p.name);
    return names.map(n => { const p = byName(n); return { name: n, taken: !!(p && p.conn) }; });
  }

  function attach(p, conn) {
    if (p.conn && p.conn !== conn) { const old = p.conn; p.conn = null; send(old, { t: 'replaced' }); setTimeout(() => { try { old.close(); } catch (e) {} }, 300); }
    p.conn = conn;
  }

  function handle(conn, m) {
    if (!m || typeof m !== 'object') return;
    const me = playerFor(conn);
    if (m.t === 'hello') {
      const p = m.pid && G.players.get(String(m.pid));
      if (p) { attach(p, conn); send(conn, { t: 'joined', pid: p.pid, name: p.name }); sendState(p); refreshPeople(); }
      else send(conn, { t: 'pick', names: rosterView() });
    } else if (m.t === 'join') {
      const name = cleanName(m.name);
      if (!name) return send(conn, { t: 'nope', why: 'Please type a name.', names: rosterView() });
      let p = byName(name);
      const pid = String(m.pid || '').slice(0, 64) || LRQ.randomId();
      if (p && p.conn && p.conn !== conn && p.pid !== pid) return send(conn, { t: 'nope', why: `Someone is already playing as ${p.name}.`, names: rosterView() });
      if (me && me !== p) me.conn = null;            // this phone was someone else a moment ago
      if (p) {
        if (p.pid !== pid && !G.players.has(pid)) { G.players.delete(p.pid); p.pid = pid; G.players.set(pid, p); }
      } else {
        if (G.players.size >= LRQ.MAX_PLAYERS) return send(conn, { t: 'nope', why: 'The game is full (40 players).', names: rosterView() });
        const id = G.players.has(pid) ? LRQ.randomId() : pid;
        p = { pid: id, name, score: 0, prevScore: 0, gained: 0, conn: null };
        G.players.set(id, p);
      }
      if (!roster.some(n => n.toLowerCase() === name.toLowerCase())) { roster.push(name); store.set('roster', roster); }
      attach(p, conn);
      send(conn, { t: 'joined', pid: p.pid, name: p.name });
      sendState(p);
      refreshPeople(); saveGame();
    } else if (m.t === 'answer') {
      if (!me || G.phase !== 'question' || m.qi !== G.qi || G.answers.has(me.pid)) { if (me) sendState(me); return; }
      const c = Number(m.choice);
      if (!Number.isInteger(c) || c < 0 || c >= G.q.options.length) return;
      G.answers.set(me.pid, c);
      sendState(me);
      updateCount();
      checkAllIn();
    } else if (m.t === 'leave') {
      if (me) { if (G.phase === 'lobby' && !me.score) G.players.delete(me.pid); else me.conn = null; refreshPeople(); checkAllIn(); }
      send(conn, { t: 'pick', names: rosterView() });
    }
  }

  function dropped(conn) {
    const p = playerFor(conn);
    if (!p) return;
    p.conn = null;
    refreshPeople();
    setTimeout(checkAllIn, 1500);   // give a flaky phone a moment to come back
  }

  function removePlayer(pid) {
    const p = G.players.get(pid);
    if (!p) return;
    send(p.conn, { t: 'kicked' });
    G.players.delete(pid);
    G.answers.delete(pid);
    refreshPeople(); saveGame(); checkAllIn();
  }

  /* What each phone is told. The right answer is only included once results are showing. */
  function stateFor(p) {
    const s = { t: 'state', phase: G.phase, me: { name: p.name, score: p.score, rank: rankOf(p), of: G.players.size } };
    if (G.phase === 'question' && G.q) {
      s.q = { qi: G.qi, n: G.qi + 1, total: G.list.length, type: G.q.type, text: G.q.text, options: G.q.options, seconds: G.q.seconds, remaining: Math.max(0, G.endsAt - Date.now()) };
      s.choice = G.answers.has(p.pid) ? G.answers.get(p.pid) : null;
    } else if (G.phase === 'reveal' || G.phase === 'board') {
      s.q = { qi: G.qi, n: G.qi + 1, total: G.list.length, type: G.q.type, text: G.q.text, options: G.q.options };
      s.choice = G.answers.has(p.pid) ? G.answers.get(p.pid) : null;
      s.winners = G.winners; s.gained = p.gained;
    } else if (G.phase === 'final') {
      s.top = sorted('score').slice(0, 3).map(o => ({ name: o.name, score: o.score, rank: rankOf(o) }));
    }
    return s;
  }
  function sendState(p) { send(p.conn, stateFor(p)); }
  function broadcast() { for (const p of G.players.values()) sendState(p); }

  /* ---------- running the game ---------- */
  function playableList() { return (questions || []).map(LRQ.playable).filter(Boolean).slice(0, LRQ.MAX_QUESTIONS); }

  function clearTimers() { clearTimeout(G.timer); clearTimeout(G.auto); clearInterval(G.ticker); G.timer = G.auto = G.ticker = null; }

  function startGame() {
    const list = playableList();
    if (!list.length) return say('Add some questions first.');
    if (!G.players.size) return say('Wait for at least one player to join.');
    for (const p of G.players.values()) { p.score = 0; p.prevScore = 0; p.gained = 0; }
    G.list = list; G.qi = -1;
    nextQuestion();
  }

  function nextQuestion() {
    clearTimers();
    if (G.qi + 1 >= G.list.length) return finish();
    G.qi++;
    G.q = G.list[G.qi];
    G.answers = new Map(); G.counts = []; G.winners = [];
    for (const p of G.players.values()) { p.prevScore = p.score; p.gained = 0; }
    G.phase = 'question';
    G.endsAt = Date.now() + G.q.seconds * 1000;
    G.timer = setTimeout(reveal, G.q.seconds * 1000);
    broadcast(); render();
    G.ticker = setInterval(tick, 200);
  }

  function tick() {
    if (G.phase !== 'question') return;
    const left = Math.max(0, Math.ceil((G.endsAt - Date.now()) / 1000));
    const t = $('#timer');
    if (t) { t.textContent = left; t.classList.toggle('low', left <= 5); }
  }

  function checkAllIn() {
    if (G.phase !== 'question') return;
    const on = connected();
    if (on.length && on.every(p => G.answers.has(p.pid))) { clearTimeout(G.timer); G.timer = setTimeout(reveal, 600); }
  }

  function reveal() {
    if (G.phase !== 'question') return;
    clearTimers();
    const counts = G.q.options.map(() => 0);
    for (const c of G.answers.values()) counts[c]++;
    G.counts = counts;
    if (G.q.type === 'right') G.winners = [G.q.correct];
    else { const max = Math.max(...counts); G.winners = max > 0 ? counts.map((c, i) => c === max ? i : -1).filter(i => i >= 0) : []; }
    for (const p of G.players.values()) {
      const c = G.answers.get(p.pid);
      p.gained = c !== undefined && G.winners.includes(c) ? 1 : 0;
      p.score += p.gained;               // every point is worth exactly one
    }
    G.phase = 'reveal';
    broadcast(); render(); saveGame();
    if (auto) G.auto = setTimeout(showBoard, REVEAL_MS);
  }

  function showBoard() {
    clearTimers();
    G.phase = 'board';
    broadcast(); render(); saveGame();
    if (auto) G.auto = setTimeout(nextQuestion, BOARD_MS);
  }

  function finish() {
    clearTimers();
    G.phase = 'final';
    store.del('game');
    broadcast(); render();
  }

  function playAgain() {
    clearTimers();
    for (const p of G.players.values()) { p.score = 0; p.prevScore = 0; p.gained = 0; }
    G.phase = 'lobby'; G.qi = -1; G.q = null;
    store.del('game');
    broadcast(); render();
  }

  function advance() {
    if (G.phase === 'lobby') startGame();
    else if (G.phase === 'question') reveal();
    else if (G.phase === 'reveal') showBoard();
    else if (G.phase === 'board') nextQuestion();
  }

  /* If the TV page is refreshed mid-game, offer to carry on where it left off. */
  function saveGame() {
    if (G.phase === 'lobby' && G.qi < 0) return;
    store.set('game', { at: Date.now(), qi: G.phase === 'question' ? G.qi - 1 : G.qi, list: G.list, players: [...G.players.values()].map(p => ({ pid: p.pid, name: p.name, score: p.score })) });
  }
  let saved = store.get('game', null);
  if (saved && (Date.now() - saved.at > 4 * 3600 * 1000 || !saved.list || saved.qi + 1 >= saved.list.length)) { saved = null; store.del('game'); }
  if (saved) for (const s of saved.players) G.players.set(s.pid, { pid: s.pid, name: s.name, score: s.score, prevScore: s.score, gained: 0, conn: null });

  function resumeGame() {
    G.list = saved.list; G.qi = saved.qi;
    saved = null;
    nextQuestion();
  }

  /* ---------- drawing the TV ---------- */
  function joinBase() { return location.origin + location.pathname.replace(/tv\.html$/, '').replace(/tv$/, ''); }
  function joinUrl() { return joinBase() + '?g=' + encodeURIComponent(room); }
  function prettyBase() { return joinBase().replace(/^https?:\/\//, '').replace(/\/$/, ''); }

  function qrSvg(text) {
    const q = qrcode(0, 'M'); q.addData(text); q.make();
    return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
  }

  let statusText = '';
  function renderStatus(t) {
    statusText = t || (peerReady ? 'Ready for players' : 'Connecting…');
    const el = $('#status'); if (el) el.textContent = statusText;
  }

  function chips() {
    const ps = [...G.players.values()];
    if (!ps.length) return `<div class="empty"><div class="wiggle">${creature('waiting', '7rem')}</div>Nobody yet. Scan the code to join!</div>`;
    return ps.map(p => `<div class="chip pop ${p.conn ? '' : 'off'}">${creature(p.name, '2.6rem')}<span>${esc(p.name)}</span><button class="x" data-remove="${esc(p.pid)}" title="Remove ${esc(p.name)}" aria-label="Remove ${esc(p.name)}">✕</button></div>`).join('');
  }

  function refreshPeople() {
    if (G.phase === 'lobby') {
      const g = $('#grid'); if (g) g.innerHTML = chips();
      const c = $('#pcount'); if (c) c.textContent = G.players.size;
    } else if (G.phase === 'question') updateCount();
  }

  function updateCount() {
    const el = $('#answered'); if (!el) return;
    el.innerHTML = `${G.answers.size} of ${connected().length}<small>answered</small>`;
  }

  function autoToggle() {
    return `<label class="toggle"><input type="checkbox" id="auto" ${auto ? 'checked' : ''}> Move on by itself</label>`;
  }

  function render() {
    document.body.className = G.phase === 'question' || G.phase === 'reveal' ? (G.q.type === 'right' ? 'yellow' : 'pink') : 'blue';
    if (G.phase === 'lobby') renderLobby();
    else if (G.phase === 'question') renderQuestion();
    else if (G.phase === 'reveal') renderReveal();
    else if (G.phase === 'board') renderBoard();
    else if (G.phase === 'final') renderFinal();
    if (location.protocol === 'file:') renderStatus('Open this from the website, not as a file.');
  }

  function renderLobby() {
    const n = playableList().length;
    const total = (questions || []).length;
    stage.innerHTML = `
      <div class="bar"><div class="logo">Living Room Quiz</div><div class="grow"></div><span class="status" id="status">${esc(statusText)}</span></div>
      <div class="lobby">
        <div class="card join">
          <h2>Join on your phone</h2>
          <div id="qr">${qrSvg(joinUrl())}</div>
          <div class="url">${esc(prettyBase())}</div>
          <div>and enter this code</div>
          <div class="code" style="font-size:${Math.min(4.4, 34 / room.length).toFixed(2)}rem;letter-spacing:${room.length > 6 ? 0 : .3}rem">${esc(room)}</div>
        </div>
        <div class="card players">
          <h2><span id="pcount">${G.players.size}</span> playing</h2>
          <div class="grid" id="grid">${chips()}</div>
        </div>
      </div>
      <div class="bar">
        <button data-act="edit">✏️ Edit questions</button>
        <button data-act="names">Names</button>
        <button data-act="code">Change code</button>
        ${autoToggle()}
        <div class="grow"></div>
        ${saved ? `<button class="yellow" data-act="resume">Carry on (question ${saved.qi + 2} of ${saved.list.length})</button>` : ''}
        <button class="go" data-act="start" ${n ? '' : 'disabled'}>${n ? `Start game · ${n} question${n === 1 ? '' : 's'}` : (total ? 'No finished questions yet' : 'Add questions to start')}</button>
      </div>`;
  }

  function optTiles(extra) {
    const many = G.q.options.length > 4 ? 'many' : '';
    return `<div class="opts ${many}">${G.q.options.map((o, i) => extra(o, i)).join('')}</div>`;
  }

  function renderQuestion() {
    const left = Math.max(0, Math.ceil((G.endsAt - Date.now()) / 1000));
    stage.innerHTML = `
      <div class="qhead"><span class="tag">Question ${G.qi + 1} of ${G.list.length}</span><span class="tag">${G.q.type === 'right' ? 'Right answer' : 'Crowd: pick the popular one'}</span><div class="grow"></div><button class="small" data-act="next">End question</button></div>
      <div class="card qtext pop">${esc(G.q.text)}</div>
      <div class="qmid"><div class="timer" id="timer">${left}</div><div class="count" id="answered"></div></div>
      ${optTiles((o, i) => `<div class="opt a${i} pop" style="animation-delay:${i * 70}ms"><span class="letter">${LETTERS[i]}</span><span class="txt">${esc(o)}</span></div>`)}`;
    updateCount();
  }

  function renderReveal() {
    const votes = Math.max(1, G.answers.size);
    const right = G.q.type === 'right';
    let head;
    if (right) { const got = [...G.players.values()].filter(p => p.gained).length; head = got ? `${got} got it right!` : 'Nobody got that one!'; }
    else if (!G.winners.length) head = 'No answers this time';
    else head = G.winners.length > 1 ? "It's a tie!" : 'The crowd has spoken!';
    stage.innerHTML = `
      <div class="qhead"><span class="tag">Question ${G.qi + 1} of ${G.list.length}</span><div class="grow"></div>${autoToggle()}<button class="go" data-act="next">Leaderboard →</button></div>
      <div class="card qtext">${esc(G.q.text)}</div>
      <div class="banner pop">${esc(head)}</div>
      ${optTiles((o, i) => {
        const win = G.winners.includes(i);
        return `<div class="opt a${i} ${win ? 'win' : 'lose'}"><span class="fill" data-w="${Math.round(100 * (G.counts[i] || 0) / votes)}"></span><span class="letter">${LETTERS[i]}</span><span class="txt">${esc(o)}</span>${win ? '<span class="tick">✓</span>' : ''}<span class="votes">${G.counts[i] || 0}</span></div>`;
      })}`;
    requestAnimationFrame(() => requestAnimationFrame(() => stage.querySelectorAll('.fill').forEach(f => { f.style.width = f.dataset.w + '%'; })));
  }

  function renderBoard() {
    const last = G.qi + 1 >= G.list.length;
    stage.innerHTML = `
      <div class="qhead"><div class="logo">Leaderboard</div><div class="grow"></div>${autoToggle()}<button class="go" data-act="next">${last ? 'Final results →' : 'Next question →'}</button></div>
      <div class="board" id="board"></div>`;
    const board = $('#board');
    const MAX = 10;
    const now = sorted('score'), before = sorted('prevScore');
    const show = now.slice(0, MAX);
    const H = board.clientHeight || 600;
    const rowH = Math.min((H - (now.length > MAX ? 40 : 0)) / Math.max(show.length, 5), 90);
    const gap = Math.min(12, rowH * .16);
    show.forEach((p, i) => {
      const from = before.indexOf(p);
      const el = document.createElement('div');
      el.className = 'row' + (rankOf(p) === 1 && p.score > 0 ? ' r1' : '');
      el.style.height = (rowH - gap) + 'px';
      el.style.fontSize = Math.min(rowH * .42, 34) + 'px';
      el.style.top = Math.min(from, MAX) * rowH + 'px';
      if (from >= MAX) el.style.opacity = 0;
      el.innerHTML = `<span class="rank">${rankOf(p, 'prevScore')}</span>${creature(p.name, (rowH - gap) * .8 + 'px')}<span class="nm">${esc(p.name)}</span>${p.gained ? '<span class="plus pop" style="animation-delay:.4s">+1</span>' : ''}<span class="sc">${p.prevScore}</span>`;
      board.appendChild(el);
      setTimeout(() => {
        el.style.top = i * rowH + 'px'; el.style.opacity = 1;
        el.querySelector('.rank').textContent = rankOf(p);
        el.querySelector('.sc').textContent = p.score;
      }, 900);
    });
    if (now.length > MAX) { const m = document.createElement('div'); m.className = 'more'; m.textContent = `and ${now.length - MAX} more. Check your phone for your place.`; board.appendChild(m); }
    if (!now.length) board.innerHTML = '<div class="empty" style="color:#fff">No players</div>';
  }

  function renderFinal() {
    const all = sorted('score');
    const [a, b, c] = all;
    const step = (p, cls) => p ? `<div class="step ${cls} pop">${creature(p.name, '8rem')}<div class="nm">${esc(p.name)}</div><div class="block"><div class="place">${rankOf(p)}</div><div class="pts">${p.score} point${p.score === 1 ? '' : 's'}</div></div></div>` : '';
    const rest = all.slice(3, 13).map(p => `${rankOf(p)}. ${esc(p.name)} (${p.score})`).join(' &nbsp; ');
    stage.innerHTML = `
      <div class="qhead"><div class="logo">Final results</div><div class="grow"></div><button class="go" data-act="again">Play again</button></div>
      <div class="podium">${step(b, 'p2')}${step(a, 'p1')}${step(c, 'p3')}</div>
      <div class="rest">${rest}</div>`;
  }

  /* ---------- question editor ---------- */
  function saveQuestions() { store.set('questions', questions); }

  function openEditor() {
    if (!questions) questions = [];
    editorEl.classList.remove('hidden');
    renderEditor();
  }

  function closeEditor() { editorEl.classList.add('hidden'); editorEl.innerHTML = ''; if (G.phase === 'lobby') renderLobby(); }

  function problem(q) {
    if (LRQ.playable(q)) return '';
    if (!q.text.trim()) return 'Needs a question. It will be skipped.';
    if (q.options.filter(o => o.trim()).length < 2) return 'Needs at least 2 answers. It will be skipped.';
    return 'Mark the correct answer. It will be skipped until you do.';
  }

  function renderEditor(focus) {
    const n = playableList().length;
    editorEl.innerHTML = `<div class="inner">
      <div class="bar"><h1>Questions</h1><span class="status">${questions.length} added, ${n} ready to play</span><div class="grow"></div><button class="go" data-act="done">Done</button></div>
      <div class="tools">
        <button class="small" data-act="add-popular">+ Crowd question</button>
        <button class="small" data-act="add-right">+ Right-answer question</button>
        <button class="small" data-act="paste">Paste a list</button>
        <button class="small" data-act="export">Save to a file</button>
        <button class="small" data-act="import">Load from a file</button>
        ${questions.length ? '<button class="small warn" data-act="delall">Delete all</button>' : ''}
      </div>
      ${questions.map((q, i) => `
      <div class="card qcard ${q.type === 'right' ? 'right' : 'popular'}" data-i="${i}">
        <div class="qrow"><span class="num">${i + 1}</span>
          <select data-f="type"><option value="popular" ${q.type !== 'right' ? 'selected' : ''}>Crowd</option><option value="right" ${q.type === 'right' ? 'selected' : ''}>Right answer</option></select>
          <label>Seconds <input type="number" min="5" max="120" data-f="seconds" value="${esc(q.seconds)}" style="width:5.2rem"></label>
          <div class="grow"></div>
          <button class="small" data-act="up" ${i === 0 ? 'disabled' : ''} aria-label="Move up">↑</button>
          <button class="small" data-act="down" ${i === questions.length - 1 ? 'disabled' : ''} aria-label="Move down">↓</button>
          <button class="small warn" data-act="del" aria-label="Delete question">Delete</button>
        </div>
        <div class="qrow"><textarea rows="2" data-f="text" placeholder="Type the question" maxlength="300">${esc(q.text)}</textarea></div>
        ${q.options.map((o, j) => `<div class="orow"><span class="letter a${j}">${LETTERS[j]}</span><input type="text" data-f="opt" data-j="${j}" value="${esc(o)}" placeholder="Answer ${j + 1}" maxlength="120">
          ${q.type === 'right' ? `<label><input type="radio" name="c${i}" data-f="correct" data-j="${j}" ${q.correct === j ? 'checked' : ''}> Correct</label>` : ''}
          <button class="small" data-act="delopt" data-j="${j}" ${q.options.length <= 2 ? 'disabled' : ''} aria-label="Remove answer">✕</button></div>`).join('')}
        <div class="qrow"><button class="small" data-act="addopt" ${q.options.length >= LRQ.MAX_OPTIONS ? 'disabled' : ''}>+ Answer</button><span class="warnline">${esc(problem(q))}</span></div>
      </div>`).join('')}
      ${questions.length > 3 ? '<div class="tools"><button class="small" data-act="add-popular">+ Crowd question</button><button class="small" data-act="add-right">+ Right-answer question</button></div>' : ''}
    </div>`;
    if (focus != null) { const t = editorEl.querySelector(`.qcard[data-i="${focus}"] textarea`); if (t) { t.scrollIntoView({ block: 'center' }); t.focus(); } }
  }

  function refreshCard(i) {
    const card = editorEl.querySelector(`.qcard[data-i="${i}"]`); if (!card) return;
    card.querySelector('.warnline').textContent = problem(questions[i]);
    const s = editorEl.querySelector('.status'); if (s) s.textContent = `${questions.length} added, ${playableList().length} ready to play`;
  }

  editorEl.addEventListener('input', e => {
    const card = e.target.closest('.qcard'); if (!card) return;
    const i = +card.dataset.i, q = questions[i], f = e.target.dataset.f;
    if (f === 'text') q.text = e.target.value.replace(/\s*\n\s*/g, ' ');
    else if (f === 'opt') q.options[+e.target.dataset.j] = e.target.value;
    else if (f === 'correct') q.correct = +e.target.dataset.j;
    else if (f === 'seconds') { const v = parseInt(e.target.value, 10); q.seconds = isNaN(v) ? 20 : Math.max(5, Math.min(120, v)); }
    else return;
    saveQuestions(); refreshCard(i);
  });
  editorEl.addEventListener('change', e => {
    const card = e.target.closest('.qcard'); if (!card) return;
    const i = +card.dataset.i, q = questions[i];
    if (e.target.dataset.f === 'type') { q.type = e.target.value; if (q.type !== 'right') q.correct = null; saveQuestions(); renderEditor(); }
    if (e.target.dataset.f === 'seconds') e.target.value = q.seconds;
  });
  editorEl.addEventListener('click', e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const act = b.dataset.act;
    const card = b.closest('.qcard'); const i = card ? +card.dataset.i : -1; const q = questions[i];
    if (act === 'done') return closeEditor();
    if (act === 'add-popular' || act === 'add-right') {
      if (questions.length >= LRQ.MAX_QUESTIONS) return say('That is the most questions a game can have (200).');
      questions.push({ type: act === 'add-right' ? 'right' : 'popular', text: '', options: ['', '', '', ''], correct: null, seconds: 20 });
      saveQuestions(); return renderEditor(questions.length - 1);
    }
    if (act === 'paste') return pasteModal();
    if (act === 'export') return exportFile();
    if (act === 'import') return importFile();
    if (act === 'delall') { if (confirm('Delete every question? This cannot be undone.')) { questions = []; saveQuestions(); renderEditor(); } return; }
    if (!q) return;
    if (act === 'del') { if (!q.text.trim() || confirm('Delete this question?')) { questions.splice(i, 1); } }
    else if (act === 'up' && i > 0) { [questions[i - 1], questions[i]] = [questions[i], questions[i - 1]]; }
    else if (act === 'down' && i < questions.length - 1) { [questions[i + 1], questions[i]] = [questions[i], questions[i + 1]]; }
    else if (act === 'addopt') { if (q.options.length < LRQ.MAX_OPTIONS) q.options.push(''); }
    else if (act === 'delopt') {
      const j = +b.dataset.j;
      if (q.options.length > 2) { q.options.splice(j, 1); if (q.correct === j) q.correct = null; else if (q.correct > j) q.correct--; }
    } else return;
    saveQuestions(); renderEditor();
  });

  function pasteModal() {
    modalEl.innerHTML = `<div class="modal"><div class="card"><h2>Paste a list</h2>
      <div>One question, then its answers, each on its own line. Leave a blank line between questions. Put * in front of the right answer. No * makes it a crowd question.</div>
      <textarea id="pasteText" placeholder="Who would survive longest on a desert island?&#10;Sam&#10;Jess&#10;Mike&#10;&#10;What is the capital of Australia?&#10;Sydney&#10;*Canberra&#10;Perth"></textarea>
      <div class="bar"><button class="go" id="pasteAdd">Add these questions</button><button id="modalClose">Cancel</button></div></div></div>`;
    $('#pasteText').focus();
    $('#pasteAdd').onclick = () => {
      const list = LRQ.parseList($('#pasteText').value);
      if (!list.length) return say('No questions found. Check the format above.');
      const room = LRQ.MAX_QUESTIONS - questions.length;
      questions.push(...list.slice(0, room)); saveQuestions(); closeModal(); renderEditor();
      say(`Added ${Math.min(list.length, room)} question${list.length === 1 ? '' : 's'}.`);
    };
    $('#modalClose').onclick = closeModal;
  }
  function closeModal() { modalEl.innerHTML = ''; }

  function exportFile() {
    const blob = new Blob([JSON.stringify(questions, null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'questions.json'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  function importFile() {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,application/json';
    inp.onchange = async () => {
      try {
        const list = cleanList(JSON.parse(await inp.files[0].text()));
        if (!list.length) return say('No questions in that file.');
        if (questions.length && !confirm(`Replace your ${questions.length} questions with the ${list.length} in this file?`)) return;
        questions = list; saveQuestions(); renderEditor(); say(`Loaded ${list.length} questions.`);
      } catch (e) { say('That file is not a questions file.'); }
    };
    inp.click();
  }
  function cleanList(arr) {
    return (Array.isArray(arr) ? arr : []).slice(0, LRQ.MAX_QUESTIONS).filter(q => q && typeof q === 'object').map(q => ({
      type: q.type === 'right' ? 'right' : 'popular', text: String(q.text || ''),
      options: (Array.isArray(q.options) ? q.options : []).slice(0, LRQ.MAX_OPTIONS).map(o => String(o == null ? '' : o)),
      correct: Number.isInteger(q.correct) ? q.correct : null,
      seconds: Math.max(5, Math.min(120, parseInt(q.seconds, 10) || 20))
    }));
  }

  /* ---------- names and code ---------- */
  function namesModal() {
    modalEl.innerHTML = `<div class="modal"><div class="card"><h2>Names to tap</h2>
      <div>These names show on phones so people can tap theirs. New names are added when someone types one.</div>
      <div class="names">${roster.map((n, i) => `<span class="chip">${creature(n, '2rem')}<span>${esc(n)}</span><button class="x" data-rn="${i}" aria-label="Remove ${esc(n)}">✕</button></span>`).join('') || '<i>No names yet.</i>'}</div>
      <div class="bar"><input id="newName" maxlength="16" placeholder="Add a name"><button class="go" id="addName">Add</button><div class="grow"></div><button id="modalClose">Done</button></div></div></div>`;
    const add = () => { const n = cleanName($('#newName').value); if (n && !roster.some(r => r.toLowerCase() === n.toLowerCase())) { roster.push(n); store.set('roster', roster); } namesModal(); $('#newName').focus(); pushRoster(); };
    $('#addName').onclick = add;
    $('#newName').onkeydown = e => { if (e.key === 'Enter') add(); };
    $('#modalClose').onclick = closeModal;
    modalEl.querySelectorAll('[data-rn]').forEach(b => b.onclick = () => { roster.splice(+b.dataset.rn, 1); store.set('roster', roster); namesModal(); pushRoster(); });
  }
  // Phones still choosing a name get the updated list.
  function pushRoster() {
    if (!peer) return;
    const conns = Object.values(peer.connections || {}).flat();
    for (const c of conns) if (c.open && !playerFor(c)) send(c, { t: 'pick', names: rosterView() });
  }

  function codeModal() {
    modalEl.innerHTML = `<div class="modal"><div class="card"><h2>Game code</h2>
      <div>Use a random number, or pick your own code. If you pick your own, the link stays the same every time, so you can save it in your group chat.</div>
      <input id="codeIn" maxlength="24" value="${esc(room)}" autocapitalize="none" placeholder="e.g. wall-family">
      <div>Letters, numbers and dashes only.</div>
      <div class="bar"><button class="go" id="codeSave">Save</button><button id="codeRand">Random number</button><div class="grow"></div><button id="modalClose">Cancel</button></div></div></div>`;
    const set = c => { c = cleanCode(c); if (!c) return say('Type a code first.'); room = c; store.set('room', room); idTries = 0; closeModal(); renderLobby(); startPeer(); };
    $('#codeSave').onclick = () => set($('#codeIn').value);
    $('#codeRand').onclick = () => set(newCode());
    $('#modalClose').onclick = closeModal;
  }

  /* ---------- controls ---------- */
  let msgTimer;
  function say(t) { msgEl.textContent = t; msgEl.classList.remove('hidden'); clearTimeout(msgTimer); msgTimer = setTimeout(() => msgEl.classList.add('hidden'), 3500); }

  stage.addEventListener('click', e => {
    const x = e.target.closest('[data-remove]');
    if (x) return removePlayer(x.dataset.remove);
    const b = e.target.closest('[data-act]'); if (!b) return;
    const act = b.dataset.act;
    if (act === 'edit') openEditor();
    else if (act === 'names') namesModal();
    else if (act === 'code') codeModal();
    else if (act === 'start') { saved = null; startGame(); }
    else if (act === 'resume') resumeGame();
    else if (act === 'next') advance();
    else if (act === 'again') playAgain();
  });
  stage.addEventListener('change', e => {
    if (e.target.id !== 'auto') return;
    auto = e.target.checked; store.set('auto', auto);
    clearTimeout(G.auto);
    if (auto && G.phase === 'reveal') G.auto = setTimeout(showBoard, REVEAL_MS);
    if (auto && G.phase === 'board') G.auto = setTimeout(nextQuestion, BOARD_MS);
  });
  document.addEventListener('keydown', e => {
    if (!editorEl.classList.contains('hidden') || modalEl.innerHTML) return;
    if (/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(document.activeElement.tagName) && e.key === ' ') return;
    if ((e.key === ' ' || e.key === 'ArrowRight') && G.phase !== 'lobby') { e.preventDefault(); advance(); }
  });
  window.addEventListener('beforeunload', e => { if (G.phase !== 'lobby' && G.phase !== 'final') { e.preventDefault(); e.returnValue = ''; } });

  /* ---------- go ---------- */
  async function init() {
    if (questions === null) {
      // First time on this TV: use questions.json from the website, if there is one.
      try { const r = await fetch('questions.json', { cache: 'no-store' }); questions = r.ok ? cleanList(await r.json()) : []; } catch (e) { questions = []; }
    }
    renderStatus();
    render();
    if (typeof Peer === 'undefined') return renderStatus('Could not load. Check the internet connection and refresh.');
    startPeer();
    LRQ.keepAwake();
  }
  init();
})();
