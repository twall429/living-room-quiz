/* Living Room Quiz: the backup route.
   Some Wi-Fi networks and browsers block direct links between devices. When that happens, the game's small messages
   go through free public message relays (MQTT over secure WebSockets). Each message goes through all of them and
   duplicates are ignored, so the game works as long as any one relay is up. Messages are encrypted with a key made
   from the game code, because anything on a public relay could be seen by others. */
(function () {
  const enc = new TextEncoder(), dec = new TextDecoder();
  const RELAYS = [
    { url: 'wss://public.cloud.shiftr.io', user: 'public', pass: 'public' },
    { url: 'wss://broker.emqx.io:8084/mqtt' },
    { url: 'wss://broker.hivemq.com:8884/mqtt' }
  ];
  function relays() {
    const ports = new URLSearchParams(location.search).get('mq');       // local relays, for testing only
    return ports && location.hostname === 'localhost' ? ports.split(',').map(n => ({ url: 'ws://localhost:' + Number(n) })) : RELAYS;
  }

  /* ---------- encryption ---------- */
  const secrets = {};
  function secretFor(code) {
    return secrets[code] || (secrets[code] = (async () => {
      const base = await crypto.subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveBits']);
      const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(LRQ.PREFIX), iterations: 200000 }, base, 384));
      return {
        key: await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']),
        topic: 'living-room-quiz/' + Array.from(bits.slice(32), b => b.toString(16).padStart(2, '0')).join('')
      };
    })());
  }
  async function seal(key, m) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(m))));
    const all = new Uint8Array(12 + data.length); all.set(iv); all.set(data, 12);
    return all;
  }
  async function unseal(key, all) {
    return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12) }, key, all.slice(12))));
  }

  /* ---------- the few parts of MQTT 3.1.1 the game needs ---------- */
  function text(s) { const b = enc.encode(s); return [b.length >> 8, b.length & 255, ...b]; }
  function packet(head, body) {
    const len = []; let n = body.length;
    do { let x = n % 128; n = Math.floor(n / 128); if (n) x |= 128; len.push(x); } while (n);
    const out = new Uint8Array(1 + len.length + body.length);
    out[0] = head; out.set(len, 1); out.set(body, 1 + len.length);
    return out;
  }
  // will: { topic, bytes } is sent by the relay itself if this device vanishes.
  function Mqtt(at, topic, on, will) {
    let buf = new Uint8Array(0), ping = null, ended = false, ready = false;
    const ws = new WebSocket(at.url, 'mqtt');
    ws.binaryType = 'arraybuffer';
    const slow = setTimeout(() => { if (!ready) end(); }, 9000);
    function end() {
      if (ended) return; ended = true;
      clearInterval(ping); clearTimeout(slow);
      try { ws.close(); } catch (e) {}
      on.close();
    }
    ws.onclose = ws.onerror = end;
    ws.onopen = () => ws.send(packet(0x10, [...text('MQTT'), 4, 2 | (at.user ? 0xC0 : 0) | (will ? 4 : 0), 0, 60, ...text('lrq' + LRQ.randomId().slice(0, 18)),
      ...(will ? [...text(will.topic), will.bytes.length >> 8, will.bytes.length & 255, ...will.bytes] : []), ...(at.user ? [...text(at.user), ...text(at.pass)] : [])]));
    ws.onmessage = e => {
      if (ended) return;
      const more = new Uint8Array(e.data), all = new Uint8Array(buf.length + more.length);
      all.set(buf); all.set(more, buf.length); buf = all;
      // One WebSocket message can hold several packets, or part of one.
      for (;;) {
        let len = 0, i = 1, mult = 1, b;
        do { if (i >= buf.length) return; b = buf[i++]; len += (b & 127) * mult; mult *= 128; } while (b & 128);
        if (buf.length < i + len) return;
        const type = buf[0] >> 4, body = buf.slice(i, i + len);
        buf = buf.slice(i + len);
        if (type === 2) { if (body[1] !== 0) return end(); ws.send(packet(0x82, [0, 1, ...text(topic), 0])); }
        else if (type === 9) { ready = true; clearTimeout(slow); ping = setInterval(() => ws.send(new Uint8Array([0xC0, 0])), 25000); on.ready(); }
        else if (type === 3) on.message(body.slice(2 + (body[0] << 8 | body[1])));
      }
    };
    return {
      publish(to, bytes) {
        if (!ready || ended || ws.readyState !== 1) return;
        const t = text(to), body = new Uint8Array(t.length + bytes.length);
        body.set(t); body.set(bytes, t.length);
        ws.send(packet(0x30, body));
      },
      end
    };
  }

  /* All relays together. Each one reconnects by itself. `will(i)` makes the "relay i lost me" message. */
  function Multi(topic, on, will) {
    const list = relays(), mqs = list.map(() => null), up = new Set();
    let stopped = false;
    async function open(i) {
      if (stopped) return;
      const w = will ? await will(i) : null;
      if (stopped) return;
      try {
        const mine = mqs[i] = Mqtt(list[i], topic, {
          ready() { up.add(i); on.ready(i); },
          close() { if (mqs[i] !== mine && mqs[i]) return; mqs[i] = null; up.delete(i); if (!stopped) { on.down(i); setTimeout(() => open(i), 2500); } },
          message(bytes) { on.message(bytes, i); }
        }, w);
      } catch (e) { setTimeout(() => open(i), 5000); }
    }
    list.forEach((_, i) => open(i));
    return {
      up,
      publish(to, bytes) { mqs.forEach(m => { if (m) m.publish(to, bytes); }); },
      refresh() { mqs.slice().forEach(m => { if (m) m.end(); }); },
      stop() { stopped = true; mqs.slice().forEach(m => { if (m) m.end(); }); }
    };
  }

  // Remembers which numbered messages have arrived, so copies from other relays are ignored.
  function once() {
    const seen = new Set(); let top = 0;
    return n => { if (!Number.isInteger(n) || n <= top - 500 || seen.has(n)) return false; seen.add(n); if (n > top) top = n; if (seen.size > 1000) seen.forEach(x => { if (x <= top - 500) seen.delete(x); }); return true; };
  }

  // A connection that works like a PeerJS one: open, send, close, on.
  function connection(sendRaw, onClosed) {
    const on = {}; let out = Promise.resolve(), n = 0;
    const c = {
      relay: true, open: true, fresh: once(),
      on(e, f) { (on[e] = on[e] || []).push(f); },
      emit(e, x) { (on[e] || []).forEach(f => f(x)); },
      send(m) { const k = ++n; out = out.then(() => sendRaw(m, k)).catch(() => {}); },
      ended() { if (!c.open) return; c.open = false; onClosed(); c.emit('close'); },
      close() { if (!c.open) return; c.send({ t: 'bye' }); c.ended(); }
    };
    return c;
  }

  /* The host's end: stays connected and hands over each new phone or TV through onConnection. */
  LRQ.RelayHost = function (code, opts) {
    const conns = new Map(), gone = new Set();
    let net = null, stopped = false, inbox = Promise.resolve();

    (async () => {
      const { key, topic } = await secretFor(code);
      if (stopped) return;
      net = Multi(topic + '/host', {
        ready() { opts.onReady([...conns.values()]); },
        down() { opts.onDown(); },
        message(bytes, i) { inbox = inbox.then(() => receive(key, topic, bytes, i)).catch(e => console.error(e)); }
      });
    })().catch(e => console.error(e));

    async function receive(key, topic, bytes, i) {
      let m; try { m = await unseal(key, bytes); } catch (e) { return; }       // not from this game
      const id = m && typeof m.s === 'string' && /^[0-9a-f]{24}$/.test(m.s) ? m.s : null, d = m && m.d;
      if (!id || !d || stopped || gone.has(id)) return;
      let c = conns.get(id);
      if (d.t === 'lost') { if (c) { c.via.delete(d.i); if (!c.via.size) c.ended(); } return; }   // one relay lost it
      if (!c) {
        if (d.t === 'beat') {        // it thinks it's connected but this page was refreshed: tell it to start again
          const b = await seal(key, { n: Date.now(), d: { t: 'bye' } }); if (net) net.publish(topic + '/' + id, b);
        }
        if (d.t !== 'hello' && d.t !== 'watch') return;      // new devices always start with a greeting
        c = connection(async (x, n) => { const b = await seal(key, { n, d: x }); if (net) net.publish(topic + '/' + id, b); }, () => { conns.delete(id); gone.add(id); });
        c.via = new Set(); conns.set(id, c); opts.onConnection(c);
      }
      c.via.add(i);
      if (!c.fresh(m.n)) return;
      if (d.t === 'bye') return c.ended();
      c.emit('data', d);
    }
    return {
      get ready() { return !!net && net.up.size > 0; },
      refresh() { if (net) net.refresh(); },
      stop() { stopped = true; [...conns.values()].forEach(c => c.close()); setTimeout(() => { if (net) net.stop(); }, 500); }
    };
  };

  /* A phone's or TV's end. "open" fires once it can talk to a relay.
     Its greeting is repeated until the host answers, because the host may still be connecting. */
  LRQ.RelayGuest = function (code) {
    const id = LRQ.randomId();
    let net = null, keys = null, inbox = Promise.resolve(), opened = false, top = 0, heard = false, greeting = null;
    const c = connection(async (d, n) => { const b = await seal(keys.key, { s: id, n, d }); if (net) net.publish(keys.topic + '/host', b); },
      () => { clearInterval(again); setTimeout(() => { if (net) net.stop(); }, 300); });
    const plainSend = c.send;
    c.send = m => {
      if (!heard) { if (m.t === 'beat') return; if (!greeting) greeting = m; }
      plainSend(m);
    };
    const again = setInterval(() => { if (heard) clearInterval(again); else if (greeting) plainSend(greeting); }, 1500);
    (async () => {
      keys = await secretFor(code);
      if (!c.open) return;
      net = Multi(keys.topic + '/' + id, {
        ready() { if (!opened) { opened = true; c.emit('open'); } },
        down() { if (opened && !net.up.size) c.ended(); },
        message(bytes) {
          inbox = inbox.then(async () => {
            let m; try { m = await unseal(keys.key, bytes); } catch (e) { return; }
            if (!c.open || !m.d || !c.fresh(m.n)) return;
            heard = true;
            if (m.d.t === 'bye') return c.ended();
            // Screens are full snapshots, so one that arrives after a newer one is out of date.
            if (m.d.t === 'state' || m.d.t === 'view') { if (m.n < top) return; top = m.n; }
            c.emit('data', m.d);
          }).catch(e => console.error(e));
        }
      }, async i => ({ topic: keys.topic + '/host', bytes: await seal(keys.key, { s: id, d: { t: 'lost', i } }) }));
    })().catch(() => c.ended());
    return c;
  };
})();
