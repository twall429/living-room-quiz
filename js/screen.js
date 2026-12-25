/* Living Room Quiz: draws the big screen from a snapshot of the game.
   The host page passes its buttons in `ui`; the TV page passes none, so it only shows. */
(function () {
  const { esc, creature, LETTERS } = LRQ;

  LRQ.Screen = function (stage, ui) {
    ui = ui || {};
    const part = (name, arg) => ui[name] ? ui[name](arg) : '';
    const $ = sel => stage.querySelector(sel);
    let v = null, key = '', endsAt = 0;

    const rankOf = (p, k) => 1 + v.players.filter(o => o[k || 'score'] > p[k || 'score']).length;
    const sorted = k => v.players.slice().sort((a, b) => b[k] - a[k] || a.name.localeCompare(b.name));

    // Redraws only when the game has moved on, so animations don't replay on small updates.
    function draw(next, force) {
      v = next;
      if (v.phase === 'question') endsAt = Date.now() + v.remaining;
      const k = [v.phase, v.qi, v.room].join('|');
      if (!force && k === key) return update();
      if (k !== key) window.scrollTo(0, 0);
      key = k;
      document.body.className = v.phase === 'question' || v.phase === 'reveal' ? (v.q.type === 'right' ? 'yellow' : 'pink') : 'blue';
      ({ lobby, question, reveal, board, final })[v.phase]();
    }

    function update() {
      if (v.phase === 'lobby') { $('#grid').innerHTML = chips(); $('#pcount').textContent = v.players.length; }
      else if (v.phase === 'question') count();
    }
    function count() { $('#answered').innerHTML = `${v.answered} of ${v.players.filter(p => p.on).length}<small>answered</small>`; }

    function tick() {
      const t = v && v.phase === 'question' && $('#timer'); if (!t) return;
      const left = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
      t.textContent = left; t.classList.toggle('low', left <= 5);
    }
    setInterval(tick, 200);

    function chips() {
      if (!v.players.length) return `<div class="empty"><div class="wiggle">${creature('waiting', '7rem')}</div>Nobody yet. Scan the code to join!</div>`;
      return v.players.map(p => `<div class="chip pop ${p.on ? '' : 'off'}">${creature(p.name, '2.6rem')}<span>${esc(p.name)}</span>${part('remove', p) || '&nbsp;'}</div>`).join('');
    }

    function qr(text) {
      const q = qrcode(0, 'M'); q.addData(text); q.make();
      return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
    }

    function lobby() {
      const base = location.origin + location.pathname.replace(/[^/]*$/, '');
      stage.innerHTML = `
        <div class="bar"><div class="logo">Living Room Quiz</div><div class="grow"></div>${part('status')}</div>
        <div class="lobby">
          <div class="card join">
            <h2>Join on your phone</h2>
            <div id="qr">${qr(base + '?g=' + encodeURIComponent(v.room))}</div>
            <div class="url">${esc(base.replace(/^https?:\/\//, '').replace(/\/$/, ''))}</div>
            <div>and enter this code</div>
            <div class="code" style="font-size:${Math.min(4.4, 34 / v.room.length).toFixed(2)}rem;letter-spacing:${v.room.length > 6 ? 0 : .3}rem">${esc(v.room)}</div>
            ${part('hint')}
          </div>
          <div class="card players">
            <h2><span id="pcount">${v.players.length}</span> playing</h2>
            <div class="grid" id="grid">${chips()}</div>
          </div>
        </div>${part('lobbyBar')}`;
    }

    function tiles(tile) {
      return `<div class="opts ${v.q.options.length > 4 ? 'many' : ''}">${v.q.options.map(tile).join('')}</div>`;
    }

    function question() {
      stage.innerHTML = `
        <div class="qhead"><span class="tag">Question ${v.qi + 1} of ${v.total}</span><span class="tag">${v.q.type === 'right' ? 'Right answer' : 'Crowd: pick the popular one'}</span><div class="grow"></div>${part('controls', v)}</div>
        <div class="card qtext pop">${esc(v.q.text)}</div>
        <div class="qmid"><div class="timer" id="timer"></div><div class="count" id="answered"></div></div>
        ${tiles((o, i) => `<div class="opt a${i} pop" style="animation-delay:${i * 70}ms"><span class="letter">${LETTERS[i]}</span><span class="txt">${esc(o)}</span></div>`)}`;
      tick(); count();
    }

    function reveal() {
      const got = v.players.filter(p => p.gained).length;
      const head = v.q.type === 'right' ? (got ? `${got} got it right!` : 'Nobody got that one!')
        : !v.winners.length ? 'No answers this time' : v.winners.length > 1 ? "It's a tie!" : 'The crowd has spoken!';
      stage.innerHTML = `
        <div class="qhead"><span class="tag">Question ${v.qi + 1} of ${v.total}</span><div class="grow"></div>${part('controls', v)}</div>
        <div class="card qtext">${esc(v.q.text)}</div>
        <div class="banner pop">${esc(head)}</div>
        ${tiles((o, i) => {
          const win = v.winners.includes(i), n = v.counts[i] || 0;
          return `<div class="opt a${i} ${win ? 'win' : 'lose'}"><span class="fill" data-w="${Math.round(100 * n / Math.max(1, v.answered))}"></span><span class="letter">${LETTERS[i]}</span><span class="txt">${esc(o)}</span>${win ? '<span class="tick">✓</span>' : ''}<span class="votes">${n}</span></div>`;
        })}`;
      requestAnimationFrame(() => requestAnimationFrame(() => stage.querySelectorAll('.fill').forEach(f => { f.style.width = f.dataset.w + '%'; })));
    }

    function board() {
      stage.innerHTML = `
        <div class="qhead"><div class="logo">Leaderboard</div><div class="grow"></div>${part('controls', v)}</div>
        <div class="board" id="board"></div>`;
      const el = $('#board'), MAX = 10;
      const now = sorted('score'), before = sorted('prevScore'), show = now.slice(0, MAX);
      const rowH = Math.min(((el.clientHeight || 600) - (now.length > MAX ? 40 : 0)) / Math.max(show.length, 5), 90);
      const gap = Math.min(12, rowH * .16);
      show.forEach((p, i) => {
        const from = before.indexOf(p), rank = rankOf(p);
        const row = document.createElement('div');
        row.className = 'row' + (rank === 1 && p.score > 0 ? ' r1' : '');
        row.style.height = (rowH - gap) + 'px';
        row.style.fontSize = Math.min(rowH * .42, 34) + 'px';
        row.style.top = Math.min(from, MAX) * rowH + 'px';
        if (from >= MAX) row.style.opacity = 0;
        row.innerHTML = `<span class="rank">${rankOf(p, 'prevScore')}</span>${creature(p.name, (rowH - gap) * .8 + 'px')}<span class="nm">${esc(p.name)}</span>${p.gained ? '<span class="plus pop" style="animation-delay:.4s">+1</span>' : ''}<span class="sc">${p.prevScore}</span>`;
        el.appendChild(row);
        setTimeout(() => {
          row.style.top = i * rowH + 'px'; row.style.opacity = 1;
          row.querySelector('.rank').textContent = rank;
          row.querySelector('.sc').textContent = p.score;
        }, 900);
      });
      if (now.length > MAX) { const m = document.createElement('div'); m.className = 'more'; m.textContent = `and ${now.length - MAX} more. Check your phone for your place.`; el.appendChild(m); }
    }

    function final() {
      const all = sorted('score');
      const step = (p, cls) => p ? `<div class="step ${cls} pop">${creature(p.name, '8rem')}<div class="nm">${esc(p.name)}</div><div class="block"><div class="place">${rankOf(p)}</div><div class="pts">${p.score} point${p.score === 1 ? '' : 's'}</div></div></div>` : '';
      stage.innerHTML = `
        <div class="qhead"><div class="logo">Final results</div><div class="grow"></div>${part('controls', v)}</div>
        <div class="podium">${step(all[1], 'p2')}${step(all[0], 'p1')}${step(all[2], 'p3')}</div>
        <div class="rest">${all.slice(3, 13).map(p => `${rankOf(p)}. ${esc(p.name)} (${p.score})`).join(' &nbsp; ')}</div>`;
    }

    return { draw };
  };
})();
