/* Living Room Quiz: the TV page. It runs none of the game. It only draws what the host sends. */
(function () {
  const { esc, creature, cleanCode } = LRQ;
  const stage = document.getElementById('stage'), net = document.getElementById('net');
  const mem = {
    get() { try { return localStorage.getItem('lrq-tv-code') || ''; } catch (e) { return ''; } },
    set(v) { try { localStorage.setItem('lrq-tv-code', v); } catch (e) { /* fine */ } }
  };
  const given = cleanCode(new URLSearchParams(location.search).get('g'));
  let code = given || cleanCode(mem.get()), showing = false;
  const screen = LRQ.Screen(stage);

  const link = LRQ.Link({
    hello: () => ({ t: 'watch' }),
    onMsg: m => { net.classList.add('hidden'); if (m.t === 'view') { showing = true; mem.set(code); screen.draw(m); } },
    onLost: () => { if (showing) net.classList.remove('hidden'); },
    onMissing: () => { if (showing) return false; form(`No game found with code "${code}". Is the host page open?`); return true; }
  });

  function form(err) {
    document.body.className = 'blue';
    stage.innerHTML = `<div class="tvjoin"><div class="wiggle">${creature('hello', '9rem')}</div><div class="logo">Living Room Quiz</div>
      <form class="card" id="f"><h2>Enter the game code</h2>
      <input id="code" value="${esc(code)}" maxlength="24" autocomplete="off" autocapitalize="none" spellcheck="false" aria-label="Game code">
      ${err ? `<div class="err" role="alert">${esc(err)}</div>` : '<div>It shows on the laptop, iPad or phone hosting the game.</div>'}
      <button class="go">Show the game</button></form></div>`;
    document.getElementById('f').onsubmit = e => {
      e.preventDefault();
      const c = cleanCode(document.getElementById('code').value); if (!c) return;
      code = c; go();
    };
    document.getElementById('code').focus();
  }

  function go() {
    stage.innerHTML = `<div class="tvjoin"><div class="wiggle">${creature('waiting', '9rem')}</div><div class="logo">Finding the game…</div></div>`;
    link.start(code);
  }

  LRQ.keepAwake();
  if (!LRQ.canConnect()) stage.innerHTML = `<div class="tvjoin"><div class="logo">This TV's browser can't connect</div><div class="card" style="padding:1.5rem;font-size:1.4rem">Open the host page on your laptop or iPad and share that screen to the TV instead.</div></div>`;
  else if (given) go();
  else form();
})();
