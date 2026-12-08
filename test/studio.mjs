// studio tier - real pointer and key events

import { launchChrome, connect } from './_cdp.mjs';
import { createServer } from 'http';
import { pathToFileURL, fileURLToPath } from 'url';
import { dirname, join } from 'path';

let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('  ✗', m); } };
const here = dirname(fileURLToPath(import.meta.url));
const pbUrl = pathToFileURL(join(here, '..', 'patchbay.html')).href;

const unfurls = []; // mock quest server: link cards ask it for page meta
const qs = createServer((req, res) => { res.setHeader('access-control-allow-origin', '*'); if (req.url.startsWith('/unfurl')) { unfurls.push(req.url); res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ title: 'Example Page', description: 'about it' })); } res.statusCode = 404; res.end(); });
await new Promise(r => qs.listen(0, '127.0.0.1', r));
const qsBase = `http://127.0.0.1:${qs.address().port}`;

const { pageWsUrl, cleanup } = await launchChrome();
const { ws, send, waitEvent } = await connect(pageWsUrl);
await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
const uncaught = [];
ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.method === 'Runtime.exceptionThrown') uncaught.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text); });
const js = async expr => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) return { threw: r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text };
  return r.result?.result?.value;
};
const frames = () => js('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))');

// modifiers bitmask: alt 1, ctrl 2, meta 4, shift 8
const ALT = 1, CTRL = 2, SHIFT = 8;
const mouse = (type, x, y, mod = 0, button = 'left', clickCount = 1) => send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : button, buttons: 0, clickCount, modifiers: mod });
const hover = async (x, y, mod = 0) => { await mouse('mouseMoved', x, y, mod); await frames(); };
const click = async (x, y, mod = 0, button = 'left') => { await mouse('mouseMoved', x, y, mod); await mouse('mousePressed', x, y, mod, button); await mouse('mouseReleased', x, y, mod, button); await frames(); };
const press = async (x, y, mod = 0) => { await mouse('mouseMoved', x, y, mod); await mouse('mousePressed', x, y, mod); };
const moveTo = async (x0, y0, x1, y1, mod = 0, steps = 6) => { for (let i = 1; i <= steps; i++) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0 + (x1 - x0) * i / steps, y: y0 + (y1 - y0) * i / steps, button: 'left', buttons: 1, modifiers: mod }); await js('new Promise(r => requestAnimationFrame(r))'); } };
const drag = async (x0, y0, x1, y1, mod = 0) => { await press(x0, y0, mod); await moveTo(x0, y0, x1, y1, mod); await mouse('mouseReleased', x1, y1, mod); await frames(); };
const KEYS = { Tab: 9, Enter: 13, Escape: 27, ' ': 32, Backspace: 8, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, '[': 219, ']': 221, '?': 191 };
const key = async (k, mod = 0) => {
  const vk = KEYS[k] ?? k.toUpperCase().charCodeAt(0), code = /^[0-9]$/.test(k) ? 'Digit' + k : /^[a-z]$/i.test(k) ? 'Key' + k.toUpperCase() : k === ' ' ? 'Space' : k === '?' ? 'Slash' : k;
  const text = k.length === 1 && !(mod & CTRL) ? k : undefined;
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers: mod, text });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers: mod });
  await frames();
};

const helpers = () => {
  const pb = document.querySelector('scv-patchbay'), kit = customElements.get('scv-patchbay').kit;
  window.T = {
    pb, kit,
    nodes: () => [...pb.querySelectorAll('scv-logic')],
    node(type, x, y, attrs = {}) { const n = document.createElement('scv-logic'); n.dataset.type = type; n.style.left = x + 'px'; n.style.top = y + 'px'; for (const k in attrs) n.setAttribute(k, attrs[k]); pb.append(n); return n; },
    item(html, x, y) { const it = document.createElement('scv-item'); it.style.left = x + 'px'; it.style.top = y + 'px'; it.innerHTML = html; pb.append(it); return it; },
    comp(name, body, into = pb) { const t = document.createElement('template'); t.setAttribute('data-scv-comp', name); t.innerHTML = body; return kit.addComponent(into, t); },
    shadow: sel => pb.shadowRoot.querySelector(sel),
    frame: () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
  };
  return true;
};
const fresh = async () => { await send('Page.navigate', { url: pbUrl }); await waitEvent('Page.loadEventFired'); await js(`(${helpers.toString()})()`); await frames(); };
const run = async (name, fn) => { // fn: async () => [pass, detail], may drive real input between page calls
  try { const r = await fn(); ok(Array.isArray(r) && r[0] === true, `${name} (${JSON.stringify(r?.[1] ?? r)})`); }
  catch (e) { ok(false, `${name} - threw ${e.message}`); }
};

try {
  // modes

  await fresh();
  await run('opens in edit mode with nodes shown', async () => {
    const r = await js(`(() => { const n = T.node('clock', 100, 100); return [T.pb.mode, getComputedStyle(n).display]; })()`);
    return [r[0] === 'edit' && r[1] === 'flex', r];
  });
  await run('tab switches to use mode, nodes and cables hidden', async () => {
    await key('Tab');
    const r = await js(`[T.pb.mode, getComputedStyle(T.nodes()[0]).display, getComputedStyle(T.shadow('.cables')).display]`);
    await key('Tab');
    return [r.join() === 'use,none,none', r];
  });
  await run('component shadows get hover outline only while editing', async () => {
    const r = await js(`(async () => { const tag = T.comp('hv1', '<b>x</b>'); const it = T.item('<' + tag + ' data-scv-id="h"></' + tag + '>', 400, 400); await T.frame();
      const sr = it.firstElementChild.shadowRoot, edit = sr.adoptedStyleSheets.length; T.pb.setMode('use'); const use = sr.adoptedStyleSheets.length; T.pb.setMode('edit'); return [edit, use]; })()`);
    return [r[0] === 1 && r[1] === 0, r];
  });

  // spawn

  await fresh();
  await run('digit spawns its node at pointer, 0 is quest', async () => {
    await hover(300, 300); await key('0'); await key('Escape'); await hover(400, 300); await key('1'); await key('Escape');
    const r = await js(`T.nodes().map(n => n.dataset.type + '@' + n.style.left + ',' + n.style.top)`);
    return [r.join() === 'quest@284px,284px,clock@384px,284px', r];
  });
  await run('spawned node stays closed, space arms chain from it in chain color', async () => {
    await hover(500, 300); await key('8'); await key(' ');
    const r = await js(`[T.nodes().at(-1).states.has('expanded'), T.nodes().at(-1).states.has('chained'), getComputedStyle(T.shadow('.temp')).display !== 'none']`);
    await key('Escape'); const off = await js(`T.nodes().at(-1).states.has('chained')`); await key('z', CTRL);
    return [r.join() === 'false,true,true' && off === false, { r, off }];
  });
  await run('spawn is one undo step', async () => {
    await key('z', CTRL);
    const r = await js(`T.nodes().map(n => n.dataset.type)`);
    return [r.join() === 'quest', r];
  });

  // node gestures

  await fresh();
  await run('click triggers node, one undo step', async () => {
    await js(`T.node('accumulator', 200, 200)`); await frames();
    await click(216, 216); const v = await js(`T.nodes()[0].getAttribute('value')`);
    await key('z', CTRL); const u = await js(`T.nodes()[0].getAttribute('value')`);
    return [v === '1' && u === null, [v, u]];
  });
  await run('right click cycles mode, undoable', async () => {
    await js(`T.node('clock', 400, 200)`); await frames();
    await click(416, 216, 0, 'right'); const m = await js(`T.nodes()[1].getAttribute('mode')`);
    await key('z', CTRL); const u = await js(`T.nodes()[1].getAttribute('mode')`);
    return [m === 'offbeat' && u === null, [m, u]];
  });
  await run('drag node onto node wires them, undo unwires', async () => {
    await drag(216, 216, 416, 216);
    const w = await js(`[T.nodes()[0].getAttribute('data-scv-emits'), T.nodes()[1].getAttribute('data-scv-receives')]`);
    await key('z', CTRL);
    const u = await js(`[T.nodes()[0].getAttribute('data-scv-emits'), T.nodes()[1].getAttribute('data-scv-receives')]`);
    return [w[0] && w[0] === w[1] && u[0] === null && u[1] === null, { w, u }];
  });
  await run('drag from output anchor to input anchor wires those ports, cut removes only that token', async () => {
    const at = await js(`(async () => {
      T.kit.defineNode(T.pb, { name: 'st-port', inputs: [{ name: 'i1' }, { name: 'i2' }], outputs: [{ name: 'o1' }, { name: 'o2' }] });
      const a = window.__pa = T.node('st-port', 300, 650), b = window.__pbn = T.node('st-port', 520, 650); await T.frame();
      const c = el => { const r = el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; };
      return [...c(a.shadowRoot.querySelector('.port[data-port="o2"]')), ...c(b.shadowRoot.querySelector('.port[data-port="i2"]'))];
    })()`);
    await drag(at[0], at[1], at[2], at[3]);
    const wired = await js(`(() => { T.pb.wire(window.__pa, window.__pbn, 'o2', 'i1'); return [window.__pa.getAttribute('data-scv-emits'), window.__pbn.getAttribute('data-scv-receives'), T.pb.cables().filter(c => c.src === window.__pa).map(c => c.sp + '>' + c.tp).sort().join()]; })()`);
    await frames();
    const mid = await js(`(() => { const p = [...T.pb.shadowRoot.querySelectorAll('.cable')].find(p => p._cable?.src === window.__pa && p._cable.tp === 'i2'), m = p.getPointAtLength(p.getTotalLength() / 2), q = new DOMPoint(m.x, m.y).matrixTransform(p.getScreenCTM()); return [q.x, q.y]; })()`);
    await click(mid[0], mid[1]);
    const left = await js(`(() => { const r = window.__pbn.getAttribute('data-scv-receives'); [window.__pa, window.__pbn].forEach(n => n.remove()); return r; })()`);
    const ch = wired?.[0]?.split('@')[0];
    return [wired?.[0] === ch + '@o2' && wired[1] === ch + '@i2 ' + ch + '@i1' && wired[2] === 'o2>i1,o2>i2' && left === ch + '@i1', { wired, left }];
  });
  await run('wire dropped on empty canvas offers nodes, choice spawns and wires - pending line becomes cable', async () => {
    await drag(216, 216, 600, 500);
    await js(`window.__pending = [...T.pb.shadowRoot.querySelectorAll('.temp')].find(p => p.style.display !== 'none')`);
    const items = await js(`T.pb.menu()`);
    const at = await js(`(() => { const b = [...T.pb.shadowRoot.querySelectorAll('.menu button')].find(b => b.firstChild.textContent === '[node] - gate'), r = b.getBoundingClientRect(); return [r.x + 10, r.y + 5]; })()`);
    await click(at[0], at[1]);
    const r = await js(`(() => { const g = T.nodes().find(n => n.dataset.type === 'gate'); return g && [g.style.left, g.getAttribute('data-scv-receives') === T.nodes()[0].getAttribute('data-scv-emits')]; })()`);
    await frames();
    const one = await js(`[[...T.pb.shadowRoot.querySelectorAll('.temp')].filter(p => p.style.display !== 'none').length, window.__pending?.classList.contains('cable'), window.__pending?.isConnected]`);
    return [items?.includes('[node] - gate') && r && r[0] === '584px' && r[1] === true && one.join() === '0,true,true', { items: items?.length, r, one }];
  });
  await run('ctrl-drag moves node, alt lands glyph on dot', async () => {
    await drag(216, 216, 263, 251, CTRL | ALT);
    const r = await js(`[parseFloat(T.nodes()[0].style.left), parseFloat(T.nodes()[0].style.top)]`);
    return [(r[0] + 16 - 12) % 24 === 0 && (r[1] + 16 - 12) % 24 === 0 && r[0] !== 200, r];
  });
  await run('ctrl-click toggles selection', async () => {
    await js(`T.pb.select([])`);
    await click(416, 216, CTRL); const a = await js(`T.pb.selection().length`);
    await click(416, 216, CTRL); const b = await js(`T.pb.selection().length`);
    return [a === 1 && b === 0, [a, b]];
  });
  await run('ctrl-double-click opens node input', async () => {
    await mouse('mouseMoved', 416, 216, CTRL);
    for (const n of [1, 2]) { await mouse('mousePressed', 416, 216, CTRL, 'left', n); await mouse('mouseReleased', 416, 216, CTRL, 'left', n); }
    await frames();
    const r = await js(`[T.nodes()[1].states.has('expanded'), T.nodes()[1].states.has('selected')]`);
    return [r.join() === 'true,true', r];
  });
  await run('enter opens selected node', async () => {
    await key('Escape');
    await js(`(() => { const n = T.node('variable', 600, 100); T.pb.select([n]); })()`); await frames();
    await key('Enter');
    const r = await js(`T.nodes().at(-1).states.has('expanded')`);
    return [r === true, r];
  });
  await run('plain click never opens node', async () => {
    await js(`T.node('mutator', 700, 100)`); await frames();
    await click(716, 116); await click(716, 116);
    const r = await js(`T.nodes().at(-1).states.has('expanded')`);
    return [r === false, r];
  });

  // items

  await fresh();
  await js(`(() => { const tag = T.comp('pad', '<style>button{width:60px;height:30px}</style><button class="go">go</button><b class="out">0</b>'); T.item('<' + tag + ' data-scv-id="p1"></' + tag + '>', 100, 400); T.item('<' + tag + ' data-scv-id="p2"></' + tag + '>', 300, 400); T.node('accumulator', 600, 400); })()`);
  await frames();
  await run('drag inside component wires from element under pointer', async () => {
    const at = await js(`(() => { const r = T.pb.querySelector('[data-scv-id=p1]').shadowRoot.querySelector('.go').getBoundingClientRect(); return [r.x + 10, r.y + 10]; })()`);
    await drag(at[0], at[1], 616, 416);
    const r = await js(`[T.pb.querySelector('[data-scv-id=p1]').shadowRoot.querySelector('.go').getAttribute('data-scv-emits'), T.nodes()[0].getAttribute('data-scv-receives')]`);
    return [r[0] && r[0] === r[1], r];
  });
  await run('wire started on text inside button leaves from button', async () => {
    const at = await js(`(() => { const tag = T.comp('bt1', '<button class="b"><span class="s">press me</span></button>'); T.item('<' + tag + ' data-scv-id="bt"></' + tag + '>', 100, 600); return new Promise(r => requestAnimationFrame(() => { const q = T.pb.querySelector('[data-scv-id=bt]').shadowRoot.querySelector('.s').getBoundingClientRect(); r([q.x + 5, q.y + 5]); })); })()`);
    await drag(at[0], at[1], 616, 416);
    const r = await js(`(() => { const sr = T.pb.querySelector('[data-scv-id=bt]').shadowRoot; return [!!sr.querySelector('.b').getAttribute('data-scv-emits'), sr.querySelector('.s').hasAttribute('data-scv-emits')]; })()`);
    await key('z', CTRL); await js(`T.pb.querySelector('[data-scv-id=bt]').parentElement.remove()`); await frames();
    return [r.join() === 'true,false', r];
  });
  await run('click selects item alone, shift adds', async () => {
    await click(130, 420); const a = await js(`T.pb.selection().length`);
    await click(330, 420, SHIFT); const b = await js(`T.pb.selection().length`);
    await click(130, 420); const c = await js(`T.pb.selection().length`);
    return [a === 1 && b === 2 && c === 1, [a, b, c]];
  });
  await run('ctrl-drag moves selection together, one undo step', async () => {
    await click(330, 420, SHIFT);
    await drag(130, 420, 180, 470, CTRL);
    const m = await js(`[...T.pb.querySelectorAll('scv-item')].map(i => i.style.left + ',' + i.style.top)`);
    await key('z', CTRL);
    const u = await js(`[...T.pb.querySelectorAll('scv-item')].map(i => i.style.left + ',' + i.style.top)`);
    return [m.join() === '150px,450px,350px,450px' && u.join() === '100px,400px,300px,400px', { m, u }];
  });
  await run('selection frame takes a size that only arrives later, and follows a resize', async () => {
    const r = await js(`(async () => { const b = () => T.pb.shadowRoot.querySelector('.box');
      const it = document.createElement('scv-item'); it.style.left = '1400px'; it.style.top = '1400px';
      it.innerHTML = '<p style="margin:0;padding:20px 30px;background:#252727">late</p>';
      T.pb.append(it); T.pb.select([it]); // selected in the same tick - its size is not measured yet
      await new Promise(x => requestAnimationFrame(() => requestAnimationFrame(x)));
      const blind = [b().style.width, b().style.height]; // no measurement yet - a square, never a point
      await new Promise(x => setTimeout(x, 300));
      const fresh = [b().style.width, Math.round(it.getBoundingClientRect().width) + 'px'];
      it.querySelector('p').style.padding = '60px 90px'; // a selected item that grows
      await new Promise(x => setTimeout(x, 300));
      const grown = [b().style.width, Math.round(it.getBoundingClientRect().width) + 'px'];
      T.pb.select([]); it.remove();
      return { blind, fresh, grown }; })()`);
    const near = ([a, b]) => Math.abs(parseFloat(a) - parseFloat(b)) < 1.5;
    return [r.blind.join() === '40px,40px' && near(r.fresh) && near(r.grown), r]; // the observer learns the size after the paint - it has to repaint
  });
  await run('a stopped cascade reddens the wires leaving its emitter, and clears on the next clean one', async () => {
    const r = await js(`(async () => {
      const ring = ['r1', 'r2', 'r3'];
      const made = ring.map((ch, i) => T.node('mutator', 1200 + i * 60, 1200, { value: 'v',
        'data-scv-emits': ch, 'data-scv-receives': ring.filter((_, j) => j !== i).join(' ') }));
      await T.frame();
      T.pb.setMode('use'); window.__got = 0;
      T.pb.addEventListener('scv-overload', e => window.__ov.push({ reason: e.detail.reason, why: e.detail._why, mine: made.includes(e.detail.node), err: e.detail.node?._errored, st: e.detail.node?.states?.has('error') })); made.forEach(n => { const o = n.receive.bind(n); n.receive = (...a) => { window.__got++; return o(...a); }; });
      T.pb.routeSend('r1', '1');
      const atOnce = made.filter(n => n.states.has('stalled')); // read before a frame - a clock tick must not be what decides this
      await T.frame(); await T.frame();
      const float = atOnce[0]?.shadowRoot?.querySelector('.float')?.textContent || ''; // showFloat writes on a frame
      const hot = () => [...T.pb.shadowRoot.querySelectorAll('.cable.hot')].length;
      const stopped = { hot: hot(), blamed: atOnce.length, stillBlamed: made.filter(n => n.states.has('stalled')).length, float };
      made[1].removeAttribute('data-scv-receives'); made[2].removeAttribute('data-scv-receives'); // break the ring for real, then send the same channel again
      await T.frame(); T.pb.routeSend('r1', '3'); await T.frame(); await T.frame();
      const after = { hot: hot(), blamed: made.filter(n => n.states.has('stalled')).length };
      made.forEach(n => n.remove()); T.pb.setMode('edit'); await T.frame();
      return { stopped, after }; })()`);
    return [r.stopped.blamed === 1 && r.stopped.hot > 0 && r.stopped.float === 'infinite loop' && r.after.blamed === 0 && r.after.hot === 0, r];
  });

  await run('clicking the wire that closed a loop clears that red, another loop stays red', async () => {
    const r = await js(`(async () => {
      const pair = (x, y, a, b) => [T.node('mutator', x, y, { value: 'v', 'data-scv-emits': a, 'data-scv-receives': b }), T.node('mutator', x + 120, y + 60, { value: 'v', 'data-scv-emits': b, 'data-scv-receives': a })];
      const red = () => window.__made.filter(n => n.states.has('stalled')).length, hot = () => T.pb.shadowRoot.querySelectorAll('.cable.hot').length;
      window.__red = red; window.__hot = hot;
      for (const [x, y] of [[700, 120], [300, 560], [800, 560], [100, 120], [500, 250]]) { // earlier tests leave items about - find where a click lands on the cable
        const one = pair(x, y, 'l1', 'l2'), two = pair(x, y + 140, 'm1', 'm2'); window.__made = [...one, ...two];
        await T.frame(); T.pb.setMode('use');
        const warn = console.warn; console.warn = () => {};
        try { T.pb.routeSend('l1', 1); T.pb.routeSend('m1', 1); } finally { console.warn = warn; }
        T.pb.setMode('edit'); await T.frame(); await T.frame();
        for (const p of [...T.pb.shadowRoot.querySelectorAll('.cable')].filter(p => one.includes(p._cable?.src))) for (let t = 0.05; t < 1; t += 0.05) { // a point the hit test gives to this pair's cable
          const m = p.getPointAtLength(p.getTotalLength() * t), q = new DOMPoint(m.x, m.y).matrixTransform(p.getScreenCTM());
          if (one.includes(T.pb.shadowRoot.elementFromPoint(q.x, q.y)?._cable?.src)) return { before: [red(), hot()], at: [q.x, q.y] };
        }
        window.__made.forEach(n => n.remove()); await T.frame();
      }
      return null; })()`);
    if (!r) return [false, 'no clear spot for the cable'];
    await click(r.at[0], r.at[1]); await frames();
    const after = await js(`(() => { const a = [window.__red(), window.__hot(), !window.__made[0].getAttribute('data-scv-receives') || !window.__made[1].getAttribute('data-scv-receives')]; window.__made.forEach(n => n.remove()); return a; })()`); // [2]: whichever of the pair's two cables the click hit
    return [r.before[0] === 2 && r.before[1] === 2 && after[0] === 1 && after[1] === 1 && after[2] === true, { before: r.before, after }]; // one red ring and its one cable left - that loop still closed
  });

  await run('a host sending past the per-task limit is stopped without wiping another node\'s red', async () => {
    const r = await js(`(async () => {
      const a = T.node('mutator', 1500, 900, { value: 'v', 'data-scv-emits': 'k1', 'data-scv-receives': 'k2' }), b = T.node('mutator', 1620, 960, { value: 'v', 'data-scv-emits': 'k2', 'data-scv-receives': 'k1' });
      await T.frame(); T.pb.setMode('use'); const quiet = console.warn, said = []; console.warn = m => said.push(String(m));
      try { T.pb.routeSend('k1', 1); await T.frame(); await T.frame();
        const hot = () => T.pb.shadowRoot.querySelectorAll('.cable.hot').length, before = hot();
        for (let i = 0; i < 10001; i++) T.pb.routeSend('nowhere', i); // a host's own loop - one task, no node to blame
        await T.frame(); await T.frame();
        return { before, after: hot(), said: said.filter(m => /too many values on nowhere/.test(m)).length };
      } finally { console.warn = quiet; T.pb.setMode('edit'); a.remove(); b.remove(); } })()`);
    return [r.before === 1 && r.after === 1 && r.said === 1, r];
  });

  await run('corner diamond scales item, alt in whole cells, undo', async () => {
    await click(130, 420);
    const c = await js(`(() => { const r = T.shadow('.corner[data-c="se"]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    await drag(c[0], c[1], c[0] + 40, c[1] + 20, ALT);
    const s = await js(`(() => { const i = T.pb.querySelector('scv-item'); return [parseFloat(i.style.scale), T.pb.geometry(i).w, i.style.left]; })()`);
    await key('z', CTRL);
    const u = await js(`T.pb.querySelector('scv-item').style.scale`);
    return [s[0] > 1 && Math.abs(s[1] / 24 - Math.round(s[1] / 24)) < 0.01 && s[2] === '100px' && u === '', { s, u }];
  });
  await run('shift-drag border edge crops, undo', async () => {
    const b = await js(`T.pb.geometry(T.pb.querySelector('scv-item'))`);
    await drag(b.x + b.w - 2, b.y + b.h - 9, b.x + b.w - 22, b.y + b.h - 9, SHIFT); // off the cable leaving this item
    const r = await js(`[T.pb.querySelector('[data-scv-id=p1]').style.clipPath, T.pb.geometry(T.pb.querySelector('scv-item')).w]`);
    await key('z', CTRL);
    const u = await js(`T.pb.querySelector('[data-scv-id=p1]').style.clipPath`);
    return [/^inset\(0px 2\d(\.\d+)?px 0px 0px\)$/.test(r[0]) && Math.abs(r[1] - (b.w - 20)) < 1 && u === '', { r, u, w: b.w }];
  });
  await run('[ and ] change z-order', async () => {
    await click(130, 420); await key(']'); await key(']'); const up = await js(`T.pb.querySelector('scv-item').style.zIndex`);
    await key('['); const down = await js(`T.pb.querySelector('scv-item').style.zIndex`);
    return [up === '3' && down === '2', [up, down]];
  });
  await run('arrows nudge 1, shift 10, alt to grid, one undo each', async () => {
    await key('ArrowRight'); const a = await js(`T.pb.querySelector('scv-item').style.left`);
    await key('ArrowRight', SHIFT); const b = await js(`T.pb.querySelector('scv-item').style.left`);
    await key('ArrowRight', ALT); const c = await js(`T.pb.querySelector('scv-item').style.left`);
    await key('z', CTRL); const u = await js(`T.pb.querySelector('scv-item').style.left`);
    return [a === '101px' && b === '111px' && c === '132px' && u === '111px', [a, b, c, u]];
  });
  await run('held arrow keeps moving, whole hold is one undo step', async () => {
    const before = await js(`T.pb.querySelector('scv-item').style.left`);
    for (let i = 0; i < 4; i++) await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, autoRepeat: i > 0 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 }); await frames();
    const held = await js(`T.pb.querySelector('scv-item').style.left`);
    await key('z', CTRL); const u = await js(`T.pb.querySelector('scv-item').style.left`);
    return [parseFloat(held) === parseFloat(before) + 4 && u === before, [before, held, u]];
  });
  await run('backspace deletes selection, undo restores dom order', async () => {
    await click(130, 420); await click(330, 420, SHIFT);
    const before = await js(`[...T.pb.children].map(c => c.localName + (c.firstElementChild?.dataset.scvId || ''))`);
    await key('Backspace'); const gone = await js(`T.pb.querySelectorAll('scv-item').length`);
    await key('z', CTRL);
    const after = await js(`[...T.pb.children].map(c => c.localName + (c.firstElementChild?.dataset.scvId || ''))`);
    return [gone === 0 && before.join() === after.join(), { gone, before, after }];
  });

  // lasso

  await run('lasso selects units it touches, click on empty clears', async () => {
    await key('Escape');
    await drag(80, 380, 250, 470);
    const a = await js(`T.pb.selection().map(u => u.firstElementChild?.dataset.scvId || u.dataset.type)`);
    await click(900, 700); const b = await js(`T.pb.selection().length`);
    return [a.join() === 'p1' && b === 0, [a, b]];
  });
  await run('alt lasso takes what it touches out of the selection, keeps the rest', async () => {
    await js(`T.pb.select(T.pb.querySelectorAll('scv-item, scv-logic').length ? [...T.pb.children].filter(u => u.localName === 'scv-item' || u.localName === 'scv-logic') : [])`);
    const before = await js(`T.pb.selection().length`);
    await press(80, 380, ALT); await moveTo(80, 380, 250, 470, ALT); await mouse('mouseReleased', 250, 470, ALT); await frames();
    const after = await js(`T.pb.selection().map(u => u.firstElementChild?.dataset.scvId || u.dataset.type)`);
    await click(900, 700);
    return [before > 1 && after.length === before - 1 && !after.includes('p1'), { before, after }];
  });

  // cables

  await fresh();
  await js(`(() => { const a = T.node('accumulator', 100, 100), b = T.node('accumulator', 400, 100), c = T.node('accumulator', 100, 400), d = T.node('accumulator', 400, 400); T.pb.wire(a, b); T.pb.wire(c, d); })()`);
  await frames();
  await run('one cable per wire, wired state on sources', async () => {
    const r = await js(`[T.pb.shadowRoot.querySelectorAll('.cable').length, T.nodes().map(n => n.states.has('wired'))]`);
    return [r[0] === 2 && r[1].join() === 'true,false,true,false', r];
  });
  await run('moving node rewrites only its own cables', async () => {
    await js(`(() => { const ps = [...T.pb.shadowRoot.querySelectorAll('.cable')]; window.__paths = ps; window.__writes = ps.map(() => 0); new MutationObserver(rs => rs.forEach(r => { const i = ps.indexOf(r.target); if (i >= 0) window.__writes[i]++; })).observe(T.shadow('.cables'), { subtree: true, attributes: true, attributeFilter: ['d'] }); })()`);
    await drag(116, 116, 156, 146, CTRL);
    const r = await js(`[window.__writes, [...T.pb.shadowRoot.querySelectorAll('.cable')].every((p, i) => p === window.__paths[i])]`);
    return [r[0][0] > 0 && r[0][1] === 0 && r[1], r];
  });
  await run('hovered cable reddens its source ring', async () => {
    const at = await js(`(() => { const p = T.pb.shadowRoot.querySelector('.cable'), q = p.getPointAtLength(p.getTotalLength() * 0.4); return [q.x, q.y]; })()`);
    await hover(at[0], at[1]); const on = await js(`T.nodes()[0].states.has('danger')`);
    await hover(900, 700); const off = await js(`T.nodes()[0].states.has('danger')`);
    return [on === true && off === false, [on, off]];
  });
  await run('click on cable cuts it, undo restores', async () => {
    await js(`T.nodes()[3].setAttribute('data-scv-action', 'increment:' + T.nodes()[2].getAttribute('data-scv-emits'))`); await frames();
    const at = await js(`(() => { const p = [...T.pb.shadowRoot.querySelectorAll('.cable')].find(p => p._cable.tgt === T.nodes()[3]), l = p.getTotalLength(), q = p.getPointAtLength(l * 0.4); return [q.x, q.y]; })()`);
    await click(at[0], at[1]); const one = await js(`[T.nodes()[3].getAttribute('data-scv-receives'), !!T.nodes()[3].getAttribute('data-scv-action')]`);
    await click(at[0], at[1]); const two = await js(`[T.nodes()[3].getAttribute('data-scv-action'), T.nodes()[2].states.has('wired')]`);
    await key('z', CTRL); await key('z', CTRL); const back = await js(`!!T.nodes()[3].getAttribute('data-scv-receives')`);
    return [one[0] === null && one[1] === true && two[0] === null && two[1] === false && back === true, { one, two, back }];
  });
  await run('route flashes each cable once per frame', async () => {
    await js(`(async () => { [...T.pb.querySelectorAll('scv-logic')].forEach(n => n.remove()); let prev = T.node('accumulator', 100, 600); for (let i = 1; i < 5; i++) { const n = T.node('accumulator', 100 + i * 150, 600); T.pb.wire(prev, n); prev = n; } await new Promise(r => setTimeout(r, 450)); })()`);
    const r = await js(`(async () => { T.nodes()[0].trigger(); T.nodes()[0].trigger(); await T.frame(); return [...T.pb.shadowRoot.querySelectorAll('.cable')].map(p => p.getAnimations().length); })()`);
    return [r.length === 4 && r.every(n => n === 1), r];
  });
  await run('emitting node ring flashes with its cable', async () => {
    const r = await js(`(async () => { await new Promise(r => setTimeout(r, 450)); T.nodes()[1].trigger(); await T.frame(); return T.nodes().map(n => n.getAnimations().length); })()`);
    return [r[1] === 1 && r[0] === 0, r];
  });
  await run('fast routing restarts flash, never stacks', async () => {
    const r = await js(`(async () => { for (let i = 0; i < 5; i++) { T.nodes()[0].trigger(); await T.frame(); } return [...T.pb.shadowRoot.querySelectorAll('.cable')].map(p => p.getAnimations().length).concat(T.nodes()[0].getAnimations().length); })()`);
    return [r.every(n => n === 1), r];
  });
  await run('dimmed cable flashing stays in palette range - never yellow', async () => {
    const r = await js(`(async () => {
      const a = T.pb.spawn('accumulator', 300, 520), b = T.pb.spawn('gate', 500, 520), other = T.pb.spawn('gate', 700, 520); T.pb.wire(a, b); T.pb.select([other]);
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      T.pb.routeSend(a.getAttribute('data-scv-emits'), 1); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const p = [...T.pb.shadowRoot.querySelectorAll('.cable')].find(c => c.classList.contains('dim') && c.getAnimations().length), an = p?.getAnimations().at(-1);
      an?.pause(); if (an) an.currentTime = 150; const stroke = p && getComputedStyle(p).stroke;
      [a, b, other].forEach(n => n.remove()); T.pb.select([]);
      return stroke;
    })()`);
    const ok = typeof r === 'string' && (/^rgb/.test(r) || (m => m && +m[1] <= 1 && Math.abs(+m[2]) < .5 && Math.abs(+m[3]) < .5)(r.match(/^oklab\(([-\d.]+) ([-\d.]+) ([-\d.]+)/)));
    return [ok, r];
  });
  await run('pulse flashes solid like data, input easing into cable color', async () => {
    const r = await js(`(async () => { const [a] = T.nodes(); T.pb.routeSend(a.getAttribute('data-scv-emits'), T.kit.pulse()); await T.frame(); const k = [...T.pb.shadowRoot.querySelectorAll('.cable')][0].getAnimations().at(-1).effect.getKeyframes(); return [k[0].strokeDasharray ?? null, k[0].stroke, k[1].stroke]; })()`);
    return [r?.[0] === null && r[1] === 'var(--input)' && r[2] === 'var(--cs, var(--cable))', r];
  });

  // inner ends

  await fresh();
  await js(`(() => { const tag = T.comp('pad2', '<style>button{width:60px;height:30px;margin:20px}</style><button class="go">go</button>'); T.item('<' + tag + ' data-scv-id="p"></' + tag + '>', 100, 300); const n = T.node('accumulator', 500, 300); T.pb.wire(T.pb.querySelector('[data-scv-id=p]').shadowRoot.querySelector('.go'), n); })()`);
  await frames();
  await run('cable leaves inner element, drag reads no layout', async () => {
    const start = await js(`(() => { const d = T.pb.cables()[0].d.split(' '), r = T.pb.querySelector('[data-scv-id=p]').shadowRoot.querySelector('.go').getBoundingClientRect(); return [+d[1], +d[2], r.x + r.width / 2, r.y + r.height / 2]; })()`);
    await press(105, 305, CTRL);
    await js(`(() => { window.__reads = 0; const g = Element.prototype.getBoundingClientRect; Element.prototype.getBoundingClientRect = function () { window.__reads++; return g.call(this); }; })()`);
    await moveTo(105, 305, 205, 355, CTRL); await mouse('mouseReleased', 205, 355, CTRL); await frames();
    const reads = await js(`window.__reads`);
    const near = Math.hypot(start[0] - start[2], start[1] - start[3]) < 40;
    const baked = await js(`T.pb.querySelector('scv-item').style.translate`);
    return [near && reads === 0 && baked === '', { start, reads, baked }];
  });
  await run('routed text never measures inside frame callback', async () => {
    const r = await js(`(async () => {
      const out = T.pb.querySelector('[data-scv-id=p]').shadowRoot.querySelector('.go'), n = T.nodes()[0];
      out.setAttribute('data-scv-receives', 'txt'); n.setAttribute('data-scv-emits', 'txt'); await T.frame(); await T.frame();
      let inFrame = false, frameReads = 0; const raf = window.requestAnimationFrame, g = Element.prototype.getBoundingClientRect;
      window.requestAnimationFrame = cb => raf(t => { inFrame = true; try { cb(t); } finally { inFrame = false; } });
      Element.prototype.getBoundingClientRect = function () { if (inFrame) frameReads++; return g.call(this); };
      for (let i = 0; i < 10; i++) { T.pb.routeSend('txt', 'value ' + 'x'.repeat(i)); await T.frame(); }
      window.requestAnimationFrame = raf; Element.prototype.getBoundingClientRect = g;
      return frameReads;
    })()`);
    return [r === 0, r];
  });
  await run('cable end follows inner element as it grows', async () => {
    const r = await js(`(async () => {
      const out = T.pb.querySelector('[data-scv-id=p]').shadowRoot.querySelector('.go'), n = T.node('accumulator', 500, 600);
      out.style.width = 'auto'; out.setAttribute('data-scv-emits', 'fromout'); n.setAttribute('data-scv-receives', 'fromout'); await T.frame(); await T.frame();
      T.pb.routeSend('txt', 'a much longer label than before'); await T.frame(); await T.frame(); await T.frame();
      const c = T.pb.cables().find(c => c.src === out), q = out.getBoundingClientRect(), d = c.d.split(' ');
      return [+d[1], q.x + q.width / 2];
    })()`);
    return [Math.abs(r[0] - r[1]) < 2, r];
  });

  // hover and selection dimming

  await fresh();
  await js(`(() => { const a = T.node('accumulator', 100, 100), b = T.node('accumulator', 300, 100); T.node('accumulator', 500, 100); T.pb.wire(a, b); })()`);
  await frames();
  await run('hover dims units not wired to hovered one', async () => {
    await hover(116, 116);
    const r = await js(`T.nodes().map(n => n.states.has('dimmed'))`);
    await hover(900, 700);
    const off = await js(`T.nodes().map(n => n.states.has('dimmed'))`);
    return [r.join() === 'false,false,true' && off.every(x => !x), { r, off }];
  });
  await run('selection dims the rest', async () => {
    await click(516, 116, CTRL);
    const r = await js(`T.nodes().map(n => n.states.has('dimmed'))`);
    return [r.join() === 'true,true,false', r];
  });
  await run('tooltip labels wire end under pointer', async () => {
    await key('Escape'); await hover(116, 116);
    const r = await js(`[T.shadow('.tip').hidden, T.shadow('.tip').textContent]`);
    return [r[0] === false && r[1] === 'accumulator', r];
  });

  // node input

  await fresh();
  await run('committed node edit is one undo step', async () => {
    await hover(300, 300); await key('1'); await js(`T.nodes()[0].expand(true)`);
    await key('Backspace'); await key('Backspace'); await key('Backspace'); await key('Backspace');
    await key('5'); await key('Enter');
    const v = await js(`T.nodes()[0].getAttribute('value')`);
    await key('Escape'); await js(`T.pb.shadowRoot.querySelector('.layer').focus()`);
    await key('z', CTRL); const u = await js(`T.nodes()[0]?.getAttribute('value')`);
    await key('y', CTRL); const r = await js(`T.nodes()[0]?.getAttribute('value')`);
    return [v === '5' && u === null && r === '5', [v, u, r]];
  });
  await run('typing in node input never deletes node', async () => {
    const r = await js(`T.nodes().length`);
    return [r === 1, r];
  });
  await run('undo keeps last 50 steps', async () => {
    await js(`(() => { for (let i = 0; i < 60; i++) T.pb.spawn('gate', 10 * i, 600); })()`);
    for (let i = 0; i < 55; i++) await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90, modifiers: CTRL });
    await frames();
    const r = await js(`T.nodes().filter(n => n.dataset.type === 'gate').length`);
    return [r === 10, r];
  });

  // escape, menu, chain

  await fresh();
  await js(`(() => { T.node('accumulator', 200, 200); T.node('accumulator', 500, 200); })()`);
  await frames();
  await run('escape mid-drag puts unit back', async () => {
    await press(216, 216, CTRL); await moveTo(216, 216, 316, 316, CTRL);
    await key('Escape'); await mouse('mouseReleased', 316, 316, CTRL); await frames();
    const r = await js(`T.nodes()[0].style.left + ',' + T.nodes()[0].style.top`);
    return [r === '200px,200px', r];
  });
  await run('right click on canvas lists mode, nodes and three saves', async () => {
    await click(900, 600, 0, 'right');
    const r = await js(`[...T.pb.shadowRoot.querySelectorAll('.menu button')].map(b => b.textContent)`);
    await key('Escape'); const closed = await js(`!T.pb.shadowRoot.querySelector('.menu')`);
    return [r[0] === '[mode] - use' && r.includes('[node] - clock') && r.includes('[node] - quest') && r.slice(-3).join() === '[save] - quine (keeps editing),[save] - canvas (infinite, no editing),[save] - publish (document, no editing)' && closed, { r, closed }];
  });
  // scv-menu - a host shapes the menu or takes it over

  await run('host listener adds an item: it shows, runs and closes the menu', async () => {
    await js(`(() => { window.__ran = 0; window.__off = new AbortController();
      T.pb.addEventListener('scv-menu', e => e.detail.items.push(
        { id: 'host:mine', label: '[host] - mine', fn: () => { window.__ran++; } },
        { id: 'host:dressed', label: '[save] - mine', fn() {} }), { signal: window.__off.signal }); })()`);
    await click(900, 600, 0, 'right');
    const shown = await js(`T.pb.menu()`);
    await js(`[...T.pb.shadowRoot.querySelectorAll('.menu button')].find(b => b.textContent === '[host] - mine').click()`);
    const after = await js(`[window.__ran, !T.pb.shadowRoot.querySelector('.menu')]`);
    return [shown.at(-2) === '[host] - mine' && after[0] === 1 && after[1], { shown: shown.slice(-2), ran: after[0], closed: after[1] }];
  });

  await run('host item carries no class, built-ins keep their colours', async () => {
    await click(900, 600, 0, 'right');
    const r = await js(`(() => { const b = [...T.pb.shadowRoot.querySelectorAll('.menu button')], by = t => b.find(x => x.textContent.startsWith(t));
      return [by('[mode]').className, by('[save] - quine').className, by('[node]').className, by('[host]').className, by('[save] - mine').className]; })()`);
    await key('Escape');
    return [r && r[0] === 'mode' && r[1] === 'save' && r[2] === '' && r[3] === '' && r[4] === '', r]; // [4]: a host item wearing a built-in label stays unstyled - the class comes from the id
  });

  await run('items removed by id are gone', async () => {
    await js(`(() => { window.__off.abort(); window.__off = new AbortController();
      T.pb.addEventListener('scv-menu', e => { for (let i = e.detail.items.length - 1; i >= 0; i--) if (e.detail.items[i].id.startsWith('save:')) e.detail.items.splice(i, 1); }, { signal: window.__off.signal }); })()`);
    await click(900, 600, 0, 'right');
    const r = await js(`T.pb.menu()`);
    await key('Escape');
    return [r.length > 0 && !r.some(l => l.startsWith('[save]')), { left: r.length, saves: r.filter(l => l.startsWith('[save]')) }];
  });

  await run('preventDefault shows no menu and still blocks the browser one', async () => {
    await js(`(() => { window.__off.abort(); window.__off = new AbortController(); window.__dflt = null;
      T.pb.addEventListener('scv-menu', e => e.preventDefault(), { signal: window.__off.signal });
      T.pb.addEventListener('contextmenu', e => { window.__dflt = e.defaultPrevented; }, { signal: window.__off.signal }); })()`);
    await click(900, 600, 0, 'right');
    const r = await js(`[!T.pb.shadowRoot.querySelector('.menu'), window.__dflt]`);
    return [r && r[0] === true && r[1] === true, { noMenu: r && r[0], browserBlocked: r && r[1] }];
  });

  await run('wire kind fires on the wire-drop menu, with node items and the drop point', async () => {
    await js(`(() => { window.__off.abort(); window.__off = new AbortController(); window.__seen = [];
      T.pb.addEventListener('scv-menu', e => window.__seen.push({ kind: e.detail.kind, x: Math.round(e.detail.x), y: Math.round(e.detail.y), target: e.detail.target?.localName ?? null, ids: e.detail.items.map(i => i.id).slice(0, 2) }), { signal: window.__off.signal }); })()`);
    await press(216, 216); await moveTo(216, 216, 820, 560); await mouse('mouseReleased', 820, 560); await frames();
    const r = await js(`window.__seen`);
    await key('Escape');
    return [r.length === 1 && r[0].kind === 'wire' && r[0].target === null && r[0].ids.every(i => i.startsWith('node:')) && r[0].x > 0, r];
  });

  await run('a node sends node kind with itself as target - left alone, its mode cycles with no menu', async () => {
    await js(`(() => { window.__seen = []; window.__gate = T.node('gate', 700, 300); })()`); // its own node - a right click cycles the mode, which would edit a shared one
    await frames();
    await click(716, 316, 0, 'right');
    const onNode = await js(`[window.__seen.at(-1)?.kind, window.__seen.at(-1)?.target, !T.pb.shadowRoot.querySelector('.menu'), window.__gate.getAttribute('mode')]`);
    await js(`window.__gate.remove()`);
    await click(900, 600, 0, 'right');
    const empty = await js(`window.__seen.at(-1)`);
    await key('Escape');
    return [onNode[0] === 'node' && onNode[1] === 'scv-logic' && onNode[2] === true && onNode[3] === 'once' && empty.kind === 'canvas' && empty.target === null, { onNode, empty }];
  });

  await run('a host dresses a node menu: its items join the cycle, which still works; taking the cycle out leaves only the host', async () => {
    const at = await js(`(async () => { window.__off.abort(); window.__off = new AbortController(); window.__inspect = 0; window.__gate = T.node('gate', 700, 300);
      T.pb.addEventListener('scv-menu', e => { if (e.detail.kind !== 'node') return;
        if (window.__solo) e.detail.items.splice(0, e.detail.items.length);
        e.detail.items.push({ id: 'host:inspect', label: '[host] - inspect', fn: () => { window.__inspect = e.detail.target === window.__gate ? 1 : -1; } });
      }, { signal: window.__off.signal }); await T.frame(); return 1; })()`);
    await click(716, 316, 0, 'right');
    const shown = await js(`T.pb.menu()`);
    await js(`[...T.pb.shadowRoot.querySelectorAll('.menu button')].find(b => b.textContent === '[mode] - next').click()`);
    const cycled = await js(`[window.__gate.getAttribute('mode'), !T.pb.shadowRoot.querySelector('.menu')]`);
    await js(`window.__solo = true`);
    await click(716, 316, 0, 'right');
    const solo = await js(`T.pb.menu()`);
    await js(`[...T.pb.shadowRoot.querySelectorAll('.menu button')].find(b => b.textContent === '[host] - inspect').click()`);
    const r = await js(`(() => { const r = [window.__inspect, window.__gate.getAttribute('mode')]; window.__gate.remove(); window.__solo = false; window.__off.abort(); return r; })()`);
    return [JSON.stringify(shown) === JSON.stringify(['[mode] - next', '[host] - inspect']) && cycled[0] === 'once' && cycled[1] && JSON.stringify(solo) === JSON.stringify(['[host] - inspect']) && r[0] === 1 && r[1] === 'once',
      { shown, cycled, solo, inspect: r }];
  });

  await run('preventDefault on a node menu neither cycles nor opens', async () => {
    await js(`(() => { window.__off = new AbortController(); window.__gate = T.node('gate', 700, 300);
      T.pb.addEventListener('scv-menu', e => { if (e.detail.kind === 'node') e.preventDefault(); }, { signal: window.__off.signal }); return 1; })()`);
    await frames();
    await click(716, 316, 0, 'right');
    const r = await js(`(() => { const r = [window.__gate.getAttribute('mode'), !T.pb.shadowRoot.querySelector('.menu')]; window.__gate.remove(); window.__off.abort(); return r; })()`);
    return [r[0] === null && r[1] === true, r];
  });

  await run('a host suppressing the wire menu finishes the wire from detail.from', async () => {
    await js(`(() => { window.__off.abort(); window.__off = new AbortController(); window.__drop = null; window.__spawned = null;
      T.pb.addEventListener('scv-menu', e => { if (e.detail.kind !== 'wire') return; // a host with its own spawn list takes the drop over
        e.preventDefault();
        const n = window.__spawned = T.node('gate', Math.round(e.detail.x), Math.round(e.detail.y));
        T.pb.wire(e.detail.from, n);
        window.__drop = { own: e.detail.from === window.__src, reverse: e.detail.reverse, fwd: !!n.getAttribute('data-scv-receives') && n.getAttribute('data-scv-receives') === e.detail.from.getAttribute('data-scv-emits') };
      }, { signal: window.__off.signal });
      window.__src = T.node('clock', 860, 540); window.__cables = T.pb.shadowRoot.querySelectorAll('.cable').length; })()`);
    await frames();
    await press(876, 556); await moveTo(876, 556, 1040, 700); await mouse('mouseReleased', 1040, 700); await frames();
    const r = await js(`(() => { const d = window.__drop, noMenu = !T.pb.shadowRoot.querySelector('.menu');
      const drawn = T.pb.shadowRoot.querySelectorAll('.cable').length - window.__cables;
      const hanging = [...T.pb.shadowRoot.querySelectorAll('.temp')].filter(p => p.style.display !== 'none').length;
      [window.__src, window.__spawned].forEach(n => n?.remove()); return { d, noMenu, drawn, hanging }; })()`);
    return [r.d && r.d.own === true && r.d.reverse === false && r.d.fwd === true && r.noMenu === true && r.drawn === 1 && r.hanging === 0, r];
  });

  await run('ctrl at the drop sets reverse and the host wires the other way round', async () => {
    await js(`(() => { window.__off.abort(); window.__off = new AbortController(); window.__drop = null; window.__spawned = null;
      T.pb.addEventListener('scv-menu', e => { if (e.detail.kind !== 'wire') return;
        e.preventDefault();
        const n = window.__spawned = T.node('gate', Math.round(e.detail.x), Math.round(e.detail.y));
        e.detail.reverse ? T.pb.wire(n, e.detail.from) : T.pb.wire(e.detail.from, n); // without reverse a host wires every reversed drop backwards
        window.__drop = { reverse: e.detail.reverse, back: !!n.getAttribute('data-scv-emits') && window.__src.getAttribute('data-scv-receives') === n.getAttribute('data-scv-emits'), fwd: !!n.getAttribute('data-scv-receives') };
      }, { signal: window.__off.signal });
      window.__src = T.node('clock', 860, 540); })()`);
    await frames();
    await press(876, 556); await moveTo(876, 556, 1040, 700, CTRL); await mouse('mouseReleased', 1040, 700, CTRL); await frames();
    const r = await js(`(() => { const d = window.__drop; [window.__src, window.__spawned].forEach(n => n?.remove()); return d; })()`);
    return [r && r.reverse === true && r.back === true && r.fwd === false, r];
  });

  await run('a host that suppresses the wire menu and wires nothing leaves no dashed line', async () => {
    await js(`(() => { window.__off.abort(); window.__off = new AbortController();
      T.pb.addEventListener('scv-menu', e => { if (e.detail.kind === 'wire') e.preventDefault(); }, { signal: window.__off.signal });
      window.__src = T.node('clock', 860, 540); })()`);
    await frames();
    await press(876, 556); await moveTo(876, 556, 1040, 700); await mouse('mouseReleased', 1040, 700); await frames();
    const r = await js(`(() => { const hanging = [...T.pb.shadowRoot.querySelectorAll('.temp')].filter(p => p.style.display !== 'none').length;
      window.__src.remove(); return hanging; })()`); // only the suppressed branch's cleanup clears it - wire() never ran
    return [r === 0, { hanging: r }];
  });

  await run('an armed chain is a pending wire on the canvas menu too, suppressing it ends the chain', async () => {
    await js(`(() => { window.__off.abort(); window.__off = new AbortController(); window.__drop = []; window.__before = T.nodes();
      T.pb.addEventListener('scv-menu', e => { if (!e.detail.from) return; // no pending wire - the built-in menu is what a host wants here
        e.preventDefault();
        const f = e.detail.from, n = T.node('gate', Math.round(e.detail.x), Math.round(e.detail.y));
        e.detail.reverse ? T.pb.wire(n, f) : T.pb.wire(f, n);
        window.__drop.push({ kind: e.detail.kind, armed: f === window.__armed, reverse: e.detail.reverse,
          wired: e.detail.reverse ? !!n.getAttribute('data-scv-emits') && f.getAttribute('data-scv-receives') === n.getAttribute('data-scv-emits')
                                  : !!n.getAttribute('data-scv-receives') && n.getAttribute('data-scv-receives') === f.getAttribute('data-scv-emits') });
      }, { signal: window.__off.signal }); })()`);
    const armAndDrop = async (x, y, mod, dx, dy) => { // each drop spawns a node at the drop point, so no two reuse one
      await hover(x, y); await key('2'); await key(' '); // space arms a chain from the node just spawned
      await js(`window.__armed = T.nodes().find(n => n.states.has('chained')) || null`);
      await click(dx, dy, mod, 'right'); await frames();
      await hover(x - 40, y + 40); // a live chain redraws its line on the next move
      return js(`[window.__drop.at(-1), T.nodes().some(n => n.states.has('chained')), [...T.pb.shadowRoot.querySelectorAll('.temp')].filter(p => p.style.display !== 'none').length]`);
    };
    const fwd = await armAndDrop(1000, 300, 0, 820, 560);
    const rev = await armAndDrop(1000, 420, CTRL, 940, 560);
    await click(880, 680, 0, 'right'); // nothing armed - from is undefined, so the host stands aside
    const plain = await js(`[window.__drop.length, (T.pb.menu() || []).length]`);
    await key('Escape');
    await js(`(() => { T.nodes().filter(n => !window.__before.includes(n)).forEach(n => n.remove()); return 1; })()`);
    const good = r => r[0] && r[0].kind === 'canvas' && r[0].armed === true && r[0].wired === true && r[1] === false && r[2] === 0;
    return [good(fwd) && fwd[0].reverse === false && good(rev) && rev[0].reverse === true && plain[0] === 2 && plain[1] > 3, { fwd, rev, plain }];
  });

  await run('a dropped wire tells the host its port, and detail.wire finishes it there, either way round', async () => {
    const drop = async (mod, x1, y1) => {
      const at = await js(`(async () => { window.__off.abort(); window.__off = new AbortController(); window.__drop = null;
        T.kit.defineNode(T.pb, { name: 'st-port', inputs: [{ name: 'i1' }, { name: 'i2' }], outputs: [{ name: 'o1' }, { name: 'o2' }] });
        const src = window.__src = T.node('st-port', 860, 540); await T.frame();
        T.pb.addEventListener('scv-menu', e => { if (e.detail.kind !== 'wire') return;
          e.preventDefault();
          const n = window.__spawned = T.node('accumulator', Math.round(e.detail.x), Math.round(e.detail.y));
          window.__drop = { port: e.detail.port, ch: e.detail.wire(n) }; // the host only says where - the studio finishes the wire it started
        }, { signal: window.__off.signal });
        const r = src.shadowRoot.querySelector('.port[data-port="o2"]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
      await press(at[0], at[1]); await moveTo(at[0], at[1], x1, y1, mod); await mouse('mouseReleased', x1, y1, mod); await frames(); // reverse is read at the drop - ctrl at the press moves the node
      return js(`(() => { const d = window.__drop, r = { ...d, src: [window.__src.getAttribute('data-scv-emits'), window.__src.getAttribute('data-scv-receives')], n: [window.__spawned?.getAttribute('data-scv-emits'), window.__spawned?.getAttribute('data-scv-receives')],
        hanging: [...T.pb.shadowRoot.querySelectorAll('.temp')].filter(p => p.style.display !== 'none').length };
        [window.__src, window.__spawned].forEach(n => n?.remove()); return r; })()`);
    };
    const fwd = await drop(0, 1040, 700), rev = await drop(CTRL, 1040, 700);
    const ok1 = fwd.port === 'o2' && fwd.src[0] === fwd.ch + '@o2' && fwd.n[1] === fwd.ch && fwd.hanging === 0;
    const ok2 = rev.port === 'i1' && rev.src[1] === rev.ch + '@i1' && rev.n[0] === rev.ch && rev.hanging === 0;
    return [ok1 && ok2, { fwd, rev }];
  });

  await run('an armed chain finished by detail.wire wires like a built-in item and ends the chain', async () => {
    await js(`(() => { window.__off.abort(); window.__off = new AbortController(); window.__drop = null; window.__before = T.nodes();
      T.pb.addEventListener('scv-menu', e => { if (!e.detail.from) return;
        const f = e.detail.from; // a host item, not a takeover - built-in menu still opens
        e.detail.items.unshift({ id: 'host:gate', label: '[host] - gate', fn: () => { const n = T.node('gate', Math.round(e.detail.x), Math.round(e.detail.y)); window.__drop = { port: e.detail.port, ch: e.detail.wire(n), wired: n.getAttribute('data-scv-receives') === f.getAttribute('data-scv-emits') }; } });
      }, { signal: window.__off.signal }); })()`);
    await hover(1000, 300); await key('2'); await key(' ');
    await click(820, 560, 0, 'right');
    await js(`[...T.pb.shadowRoot.querySelectorAll('.menu button')].find(b => b.textContent === '[host] - gate').click()`);
    await hover(960, 340);
    const r = await js(`(() => { const r = { ...window.__drop, chained: T.nodes().some(n => n.states.has('chained')), hanging: [...T.pb.shadowRoot.querySelectorAll('.temp')].filter(p => p.style.display !== 'none').length };
      T.nodes().filter(n => !window.__before.includes(n)).forEach(n => n.remove()); window.__off.abort(); return r; })()`);
    return [r.port === '' && !!r.ch && r.wired === true && r.chained === false && r.hanging === 0, r];
  });

  await run('a reassigned items array is honoured - the studio reads it back after dispatch', async () => {
    await js(`(() => { window.__off.abort(); window.__off = new AbortController();
      T.pb.addEventListener('scv-menu', e => { e.detail.items = [{ id: 'host:only', label: '[host] - only', fn() {} }]; }, { signal: window.__off.signal }); })()`);
    await click(900, 600, 0, 'right');
    const r = await js(`T.pb.menu()`);
    await key('Escape');
    return [r && r.join() === '[host] - only', r]; // mutate-in-place is the contract; this is the defence behind it
  });

  await run('two listeners compose in registration order', async () => {
    await js(`(() => { window.__off.abort(); window.__off = new AbortController(); const sig = window.__off.signal;
      T.pb.addEventListener('scv-menu', e => e.detail.items.push({ id: 'host:a', label: '[host] - a', fn() {} }), { signal: sig });
      T.pb.addEventListener('scv-menu', e => e.detail.items.push({ id: 'host:b', label: '[host] - b', fn() {} }), { signal: sig }); })()`);
    await click(900, 600, 0, 'right');
    const r = await js(`T.pb.menu().slice(-2)`);
    await key('Escape');
    return [r.join() === '[host] - a,[host] - b', r];
  });

  await run('a throwing item is logged and the menu still closes', async () => {
    await js(`(() => { window.__off.abort(); window.__off = new AbortController();
      T.pb.addEventListener('scv-menu', e => e.detail.items.push({ id: 'host:boom', label: '[host] - boom', fn: () => { throw new Error('boom'); } }), { signal: window.__off.signal }); })()`);
    await click(900, 600, 0, 'right');
    await js(`[...T.pb.shadowRoot.querySelectorAll('.menu button')].find(b => b.textContent === '[host] - boom').click()`);
    const closed = await js(`!T.pb.shadowRoot.querySelector('.menu')`);
    return [closed === true, { closed }];
  });

  await run('a throwing listener leaves the built-in menu working', async () => {
    await js(`(() => { window.__off.abort(); window.__off = new AbortController(); const sig = window.__off.signal;
      T.pb.addEventListener('scv-menu', () => { throw new Error('listener boom'); }, { signal: sig });
      T.pb.addEventListener('scv-menu', e => e.detail.items.push({ id: 'host:after', label: '[host] - after', fn() {} }), { signal: sig }); })()`);
    await click(900, 600, 0, 'right');
    const r = await js(`T.pb.menu()`);
    await key('Escape');
    const seen = uncaught.filter(u => /listener boom/.test(u)).length; // the browser reports it and carries on - that is the point
    uncaught.length = 0;
    return [r && r.length > 3 && r.at(-1) === '[host] - after' && seen === 1, { n: r && r.length, last: r && r.at(-1), reported: seen }];
  });

  await run('every built-in item has a stable id, unchanged across opens', async () => {
    await js(`(() => { window.__off.abort(); window.__off = new AbortController(); window.__ids = [];
      T.pb.addEventListener('scv-menu', e => window.__ids.push(e.detail.items.map(i => i.id).join()), { signal: window.__off.signal }); })()`);
    await click(900, 600, 0, 'right'); await key('Escape');
    await click(880, 580, 0, 'right'); await key('Escape');
    const r = await js(`window.__ids`);
    const first = (r[0] || '').split(',');
    return [r[0] === r[1] && first[0] === 'mode' && first.filter(i => i.startsWith('node:')).length >= 10 && first.slice(-3).join() === 'save:quine,save:canvas,save:publish' && first.every(Boolean),
      { same: r[0] === r[1], head: first.slice(0, 3), tail: first.slice(-3) }];
  });

  await run('tab switches the focused patchbay only - nested or parent, whatever mode the other is in', async () => {
    const r = await js(`(async () => {
      const it = document.createElement('scv-item'); it.style.left = '600px'; it.style.top = '420px';
      const inner = document.createElement('scv-patchbay'); inner.style.cssText = 'width:220px;height:140px'; it.append(inner); T.pb.append(it);
      await T.frame(); await T.frame(); inner.setMode('use'); T.pb.setMode('use');
      const tab = () => inner.shadowRoot.querySelector('.layer').dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, composed: true, cancelable: true }));
      tab(); const once = [inner.mode, T.pb.mode];
      tab(); const twice = [inner.mode, T.pb.mode];
      T.pb.setMode('edit'); tab(); const parentEditing = [inner.mode, T.pb.mode]; // parent in edit must not switch along
      tab(); const bothEditing = [inner.mode, T.pb.mode]; inner.setMode('edit'); // child leaving edit must not take the parent with it
      T.pb.shadowRoot.querySelector('.layer').dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, composed: true, cancelable: true }));
      const onParent = [inner.mode, T.pb.mode];
      T.pb.setMode('edit'); it.remove(); return { once, twice, parentEditing, bothEditing, onParent }; })()`);
    return [r.once.join() === 'edit,use' && r.twice.join() === 'use,use' && r.parentEditing.join() === 'edit,edit' && r.bothEditing.join() === 'use,edit' && r.onParent.join() === 'edit,use', r];
  });

  await run('a nested patchbay menu never reaches its parent listener', async () => {
    await js(`(() => { window.__off.abort(); window.__off = new AbortController(); window.__outer = 0;
      T.pb.addEventListener('scv-menu', () => { window.__outer++; }, { signal: window.__off.signal });
      const it = document.createElement('scv-item'); it.style.left = '600px'; it.style.top = '420px';
      const inner = document.createElement('scv-patchbay'); inner.id = 'inner'; inner.style.cssText = 'width:220px;height:140px';
      it.append(inner); T.pb.append(it); return 1; })()`);
    await frames(); await frames();
    const r = await js(`(() => { const inner = document.getElementById('inner'); inner.setMode?.('edit');
      const b = inner.getBoundingClientRect();
      inner.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, composed: true, cancelable: true, clientX: b.left + 110, clientY: b.top + 70 }));
      return [window.__outer, !!inner.shadowRoot.querySelector('.menu'), !!T.pb.shadowRoot.querySelector('.menu')]; })()`);
    await js(`window.__off.abort(); document.getElementById('inner').closest('scv-item').remove()`);
    return [r && r[0] === 0 && r[1] === true && r[2] === false, { outerFired: r && r[0], innerOpened: r && r[1], outerOpened: r && r[2] }];
  });

  await run('space chains last spawned into clicked node', async () => {
    await hover(700, 500); await key('2');
    await key(' '); await click(216, 216);
    const r = await js(`[T.nodes().at(-1).getAttribute('data-scv-emits'), T.nodes()[0].getAttribute('data-scv-receives'), T.nodes()[0].getAttribute('value')]`);
    return [r[0] && r[0] === r[1] && r[2] === null, r];
  });
  await run('ctrl+digit while chained spawns reversed wire', async () => {
    await key(' '); await hover(700, 650); await key('3', CTRL);
    const r = await js(`(() => { const v = T.nodes().at(-1), prev = T.nodes().at(-2); return [v.dataset.type, v.getAttribute('data-scv-emits') && v.getAttribute('data-scv-emits') === prev.getAttribute('data-scv-receives')?.split(' ').at(-1)]; })()`);
    return [r[0] === 'variable' && r[1] === true, r];
  });
  await run('ctrl+0 prevented only while chained', async () => {
    const r = await js(`(() => { const l = T.pb.shadowRoot.querySelector('.layer'), k = () => { const e = new KeyboardEvent('keydown', { key: '0', ctrlKey: true, bubbles: true, composed: true, cancelable: true }); l.dispatchEvent(e); return e.defaultPrevented; }; const free = k(); T.pb.spawn('gate', 50, 50); l.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, composed: true, cancelable: true })); return [free, k()]; })()`);
    return [r[0] === false && r[1] === true, r];
  });

  await fresh();
  await run('? toggles intro, escape closes it', async () => {
    await key('?', SHIFT); const on = await js(`T.shadow('.intro').classList.contains('open')`);
    await key('Escape'); const off = await js(`T.shadow('.intro').classList.contains('open')`);
    return [on === true && off === false, [on, off]];
  });
  await run('ctrl+a and save see nested patchbay as one item', async () => {
    const r = await js(`(async () => {
      const it = document.createElement('scv-item'); it.style.cssText = 'left:900px;top:600px';
      it.innerHTML = '<scv-patchbay style="width:120px;height:80px"><scv-logic data-type="gate" style="left:10px;top:10px"></scv-logic></scv-patchbay>';
      T.pb.append(it); const inner = it.querySelector('scv-patchbay'); inner.setMode('use');
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      T.pb.shadowRoot.querySelector('.layer').focus();
      T.pb.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, composed: true }));
      const sel = T.pb.selection(), html = await (await T.pb.save('quine')).text();
      const saved = html.slice(html.indexOf('<scv-patchbay style="width:120px'), html.indexOf('</scv-patchbay>', html.indexOf('<scv-patchbay style="width:120px')));
      T.pb.select([]); it.remove();
      return [sel.includes(it), sel.some(u => inner.contains(u)), /shadowrootmode/.test(saved), /data-type="gate"/.test(saved)];
    })()`);
    return [r?.join() === 'true,false,false,true', r];
  });
  await run('open key list blurs canvas, click outside closes it', async () => {
    await key('?', SHIFT); const on = await js(`T.shadow('.blur').classList.contains('on')`);
    await click(20, 700); const r = await js(`[T.shadow('.blur').classList.contains('on'), T.shadow('.intro').classList.contains('open')]`);
    return [on === true && r.join() === 'false,false', { on, r }];
  });

  // focus

  await fresh();
  await run('keys reach focused patchbay only', async () => {
    await js(`(() => { const p = document.createElement('scv-patchbay'); p.id = 'second'; document.body.append(p); T.pb.shadowRoot.querySelector('.layer').focus(); })()`);
    await hover(300, 300); await key('2');
    const r = await js(`[T.pb.querySelectorAll('scv-logic').length, document.getElementById('second').querySelectorAll('scv-logic').length]`);
    return [r.join() === '1,0', r];
  });

  // background

  await fresh();
  await run('background picker sets saved background, undoable', async () => {
    const at = await js(`(() => { const r = T.shadow('.bg button').getBoundingClientRect(); return [r.x + 8, r.y + 8]; })()`);
    await click(at[0], at[1]);
    await js(`T.shadow('.bg input').value = '#203040'`);
    await key('Enter');
    const set = await js(`T.pb.style.getPropertyValue('--background-sunk')`);
    await js(`T.pb.shadowRoot.querySelector('.layer').focus()`); await key('z', CTRL);
    const u = await js(`T.pb.style.getPropertyValue('--background-sunk')`);
    return [set === '#203040' && u === '', [set, u]];
  });

  // off-screen

  await fresh();
  await run('far item skipped, restored before it reaches screen', async () => {
    await js(`T.item('<p data-scv-id="far" style="width:100px;height:50px;margin:0">far</p>', 3000, 100)`); await frames(); await frames();
    const far = await js(`T.pb.querySelector('scv-item').states.has('far')`);
    await js(`T.pb.setView(-1300, 0)`); await frames(); await frames(); // still off screen, inside margin
    const near = await js(`[T.pb.querySelector('scv-item').states.has('far'), T.pb.querySelector('scv-item').getBoundingClientRect().left > innerWidth]`);
    return [far === true && near[0] === false && near[1] === true, { far, near }];
  });

  // save

  await run('save carries no studio chrome', async () => {
    await js(`(() => { const a = T.node('accumulator', 100, 100), b = T.node('accumulator', 300, 100); T.pb.wire(a, b); T.pb.select([a]); })()`); await frames();
    const r = await js(`(async () => { const t = await (await T.pb.save('quine')).text(); const body = t.slice(t.indexOf('<scv-patchbay'), t.indexOf('</scv-patchbay>')); return [/class="(cable|box|corner|lasso|tip|menu)/.test(body), /selected|dimmed|wired/.test(body)]; })()`);
    return [r.join() === 'false,false', r];
  });

  // import - paste, drop, duplicate share one path

  await fresh();
  const copied = await js(`(async () => {
    const t = document.createElement('template'); t.setAttribute('data-scv-comp', 'meter'); t.innerHTML = '<b data-scv-slot="n">0</b><script>host.ok = 1;<\\/script>'; T.kit.addComponent(T.pb, t);
    T.kit.addNodeSource(T.pb, "defineNode({ name: 'twice', icon: '2', onReceive(v, ctx) { ctx.emit(v * 2); } })");
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));
    const ref = await T.kit.asset.put(new Blob([png], { type: 'image/png' }));
    const m = T.item('<scv-meter data-scv-id="m"></scv-meter>', 100, 100), i1 = T.item('<img data-scv-id="a" data-scv-src="' + ref + '">', 200, 100), i2 = T.item('<img data-scv-id="b" data-scv-src="' + ref + '">', 250, 100);
    const n = T.node('twice', 300, 300), out = T.node('accumulator', 500, 300), far = T.node('accumulator', 700, 300);
    await T.frame(); m.firstElementChild.shadowRoot.querySelector('b').textContent = '7';
    T.pb.wire(m.firstElementChild, n); T.pb.wire(n, out); far.setAttribute('data-scv-receives', 'btc'); n.setAttribute('data-scv-emits', n.getAttribute('data-scv-emits') + ' btc');
    T.pb.select([m, i1, i2, n, out]);
    return (await T.pb.copy()).text();
  })()`);
  await run('copy is mini save: items, defs and each asset once', async () => {
    const c = copied;
    return [c.includes('<scv-patchbay>') && c.includes('data-scv-comp="meter"') && c.includes("name: 'twice'") && (c.match(/type="scv\/asset"/g) || []).length === 1 && c.includes('shadowrootmode') && !c.includes('blob:'), c.length];
  });
  await fresh();
  await js(`(() => { const a = T.node('accumulator', 50, 50); a.setAttribute('data-scv-receives', 'clash'); })()`);
  await run('paste in another window brings defs, slot data and assets', async () => {
    const r = await js(`(async () => { T.pb.import(${JSON.stringify(copied)}, { at: { x: 600, y: 400 } }); await T.frame(); await T.frame();
      const m = T.pb.querySelector('scv-meter'), img = T.pb.querySelector('img');
      return [m?.shadowRoot?.querySelector('b')?.textContent, m?.ok, T.pb.querySelector('scv-logic[data-type=twice]')?.shadowRoot.querySelector('.dot').textContent, img?.src.slice(0, 5)]; })()`);
    return [r.join() === '7,1,2,blob:', r];
  });
  await run('pasted wires keep their pairs, one-ended named channel kept', async () => {
    const r = await js(`(() => { const m = T.pb.querySelector('scv-meter'), n = T.pb.querySelector('scv-logic[data-type=twice]'), out = T.nodes().at(-1);
      return [m.getAttribute('data-scv-emits') === n.getAttribute('data-scv-receives'), 0, n.getAttribute('data-scv-emits').split(' ').includes('btc'), n.getAttribute('data-scv-emits').split(' ')[0] === out.getAttribute('data-scv-receives')]; })()`);
    return [r[0] === true && r[2] === true && r[3] === true, r];
  });
  await run('paste lands centred on pointer, selected, one undo step', async () => {
    const r = await js(`[T.pb.selection().length, (() => { const us = T.pb.selection(); return [us.reduce((s, u) => s + parseFloat(u.style.left), 0) / us.length, us.reduce((s, u) => s + parseFloat(u.style.top), 0) / us.length].map(Math.round); })()]`);
    await key('z', CTRL); const after = await js(`T.pb.querySelectorAll('scv-item, scv-logic').length`);
    await key('y', CTRL);
    return [r[0] === 5 && r[1].join() === '600,400' && after === 1, { r, after }];
  });
  await run('colliding channel re-minted on paste', async () => {
    const r = await js(`(() => { T.pb.import('<scv-patchbay><scv-logic data-type="gate" data-scv-emits="clash" style="left:0px;top:0px"></scv-logic></scv-patchbay>', { at: { x: 50, y: 600 } }); return T.nodes().at(-1).getAttribute('data-scv-emits'); })()`);
    return [r && r !== 'clash', r];
  });
  await run('pasted harvest runs no pasted code, saves executable def', async () => {
    const r = await js(`(async () => {
      const def = "window.__ran = 1;\\nif(!customElements.get('scv-hx1')){\\ncustomElements.define('scv-hx1', class extends HTMLElement {\\nconstructor() {\\nsuper();\\nif (this.shadowRoot) return;\\nthis.attachShadow({mode: 'open'}).innerHTML = \\\`<p onclick=\\"window.__ran=2\\">harvested</p><script>window.__ran=3<\\\\/script>\\\`;\\n}\\n});\\n}";
      T.pb.import('<scv-hx1 data-scv-component></scv-hx1><script data-scv-def>' + def + '<\\/script>', { at: { x: 100, y: 600 } }); await T.frame();
      const el = T.pb.querySelector('scv-hx1'); el.shadowRoot.querySelector('p')?.click();
      const saved = await (await T.pb.save('publish')).text();
      return [window.__ran ?? null, el.shadowRoot.textContent, /<script data-scv-def>[\\s\\S]*scv-hx1/.test(saved)];
    })()`);
    return [r[0] === null && r[1] === 'harvested' && r[2] === true, r];
  });
  await run('other version of a component already on page is refused with a note', async () => {
    const r = await js(`(async () => {
      const b = document.createElement('scv-patchbay'); b.style.cssText = 'position:fixed;left:0;top:0;width:300px;height:200px'; document.body.append(b); await T.frame();
      const tag = T.comp('dup', '<i>one</i>'), it = T.item('<scv-dup data-scv-id="d1"></scv-dup>', 100, 900); await T.frame();
      const out = b.import('<template data-scv-comp="dup"><i>two</i></template>');
      const r = [out.length, b.shadowRoot.querySelector('.tip')?.textContent, it.firstElementChild.shadowRoot.textContent, T.kit.compsOf(b).join()];
      const same = b.import('<template data-scv-comp="dup"><i>one</i></template>'); // same version shared
      r.push(same.length, T.kit.compsOf(b).join(), T.kit.compsOf(T.pb).join());
      b.remove(); return r;
    })()`);
    return [r.slice(0, 6).join('|') === '0|dup already on page as another version|one||1|scv-dup' && r[6].split(',').includes('scv-dup'), r];
  });
  await run('paste registers types into receiving patchbay, source keeps its own', async () => {
    const r = await js(`(async () => {
      const b = document.createElement('scv-patchbay'); b.style.cssText = 'position:fixed;left:0;top:0;width:300px;height:200px'; document.body.append(b); await T.frame();
      T.kit.addNodeSource(T.pb, "defineNode({ name: 'pasty', icon: 'P', onReceive(v, ctx) { ctx.emit(v + '!'); } })");
      const n = T.node('pasty', 100, 950); T.pb.select([n]);
      const before = b.nodeType('pasty');
      b.import(await (await T.pb.copy()).text(), { at: { x: 20, y: 20 } });
      const placed = b.querySelector('scv-logic[data-type="pasty"]');
      const r = [before, b.nodeType('pasty')?.icon, !!b.querySelector(':scope > script[data-scv-node]'), placed?.def.name, T.pb.nodeType('pasty')?.icon];
      b.remove(); return r;
    })()`);
    return [r.join() === ',P,true,pasty,P', r];
  });
  await run('pasted nested patchbay keeps its types, receiver never learns them', async () => {
    const r = await js(`(async () => {
      const b = document.createElement('scv-patchbay'); b.style.cssText = 'position:fixed;left:0;top:0;width:300px;height:200px'; document.body.append(b); await T.frame();
      const it = T.item('', 100, 1000), inner = document.createElement('scv-patchbay'); it.firstElementChild?.remove(); it.append(inner);
      T.kit.addNodeSource(inner, "defineNode({ name: 'deep', icon: 'D' })");
      const n = document.createElement('scv-logic'); n.dataset.type = 'deep'; inner.append(n); await T.frame();
      T.pb.select([it]);
      const out = b.import(await (await T.pb.copy()).text(), { at: { x: 20, y: 20 } }), copy = out[0]?.querySelector('scv-patchbay');
      const r = [b.nodeType('deep'), copy?.nodeType('deep')?.icon, copy?.querySelector('scv-logic')?.def.name];
      b.remove(); return r;
    })()`);
    return [r.join() === ',D,deep', r];
  });
  await run('pasted nested patchbay keeps only real node scripts - forged ones never kept or run', async () => {
    const r = await js(`(async () => {
      window.__forged = 0;
      const nested = '<script data-scv-node>window.__forged = 1; defineNode({ name: "forged-a" })<\\/script><script type="module" data-scv-node>window.__forged = 2; defineNode({ name: "forged-b" })<\\/script><script type="scv/node" data-scv-node data-x-mark>defineNode({ name: "kept", icon: "K" })<\\/script><scv-logic data-type="kept"></scv-logic>';
      const top = '<script data-scv-node data-x-mark>defineNode({ name: "top-untyped" })<\\/script>'; // file's own def - runs, typed or not
      const out = T.pb.import('<scv-patchbay><scv-item style="left:0px;top:0px"><scv-patchbay>' + nested + '</scv-patchbay></scv-item></scv-patchbay>' + top, { at: { x: 100, y: 1100 } });
      await T.frame();
      const inner = out[0]?.querySelector('scv-patchbay');
      const stored = [inner?.querySelector(':scope > script'), [...T.pb.children].find(c => c.localName === 'script' && c.textContent.includes('top-untyped'))]; // fresh and inert: runtime's two attributes only
      return [window.__forged, inner && [...inner.children].filter(c => c.localName === 'script').length, inner?.nodeType('forged-a'), inner?.nodeType('forged-b'), inner?.nodeType('kept')?.icon, inner?.querySelector('scv-logic')?.def.name, T.pb.nodeType('kept'),
        stored.map(e => e && [...e.attributes].map(a => a.name + '=' + a.value).join(' ')), !!T.pb.nodeType('top-untyped')];
    })()`);
    return [JSON.stringify(r) === JSON.stringify([0, 1, null, null, 'K', 'kept', null, ['type=scv/node data-scv-node=', 'type=scv/node data-scv-node='], true]), r];
  });
  await run('duplicate leaves other instances of its type running', async () => {
    const r = await js(`(async () => {
      window.__runs = 0; window.__inits = 0;
      const t = document.createElement('template'); t.setAttribute('data-scv-comp', 'live1'); t.innerHTML = '<b>x</b><script>window.__runs++;<\\/script>'; T.kit.addComponent(T.pb, t);
      T.kit.addNodeSource(T.pb, "defineNode({ name: 'live2', init() { window.__inits++; } })");
      const a = T.item('<scv-live1 data-scv-id="la"></scv-live1>', 100, 700), b = T.item('<scv-live1 data-scv-id="lb"></scv-live1>', 200, 700), n1 = T.node('live2', 300, 700), n2 = T.node('live2', 400, 700);
      await T.frame(); const bInner = b.firstElementChild.shadowRoot.firstElementChild, runs = window.__runs, inits = window.__inits;
      T.pb.select([a, n1]); await T.pb.duplicate(); await T.frame();
      return [window.__runs - runs, window.__inits - inits, b.firstElementChild.shadowRoot.firstElementChild === bInner];
    })()`);
    return [r.join() === '1,1,true', r];
  });
  await run('pasted markup drops srcdoc, disguised javascript urls and meta refresh', async () => {
    const r = await js(`(async () => {
      T.pb.import('<scv-patchbay><scv-item style="left:0px;top:0px"><div data-scv-id="d"><iframe srcdoc="<script>parent.__ran = 4<\\/script>"></iframe><a href="jav&#x09;ascript:parent.__ran = 5">x</a><meta http-equiv="refresh" content="0;url=#refreshed"></div></scv-item></scv-patchbay>', { at: { x: 900, y: 700 } });
      await new Promise(r => setTimeout(r, 300));
      const d = T.pb.selection()[0].firstElementChild;
      return [d.querySelector('iframe').hasAttribute('srcdoc'), d.querySelector('a').hasAttribute('href'), !!d.querySelector('meta'), location.hash, window.__ran ?? null];
    })()`);
    return [r.join() === 'false,false,false,,', r];
  });
  await run('unrecognized harvest places nothing, says so', async () => {
    const r = await js(`(() => { const n = T.pb.children.length, out = T.pb.import('<scv-odd data-scv-component></scv-odd><script data-scv-def>customElements.define("scv-odd", class extends HTMLElement {})<\\/script>'); return [out.length, T.pb.children.length === n, T.shadow('.tip').textContent]; })()`);
    return [r[0] === 0 && r[1] && r[2] === 'harvest not recognized', r];
  });
  await run('pasted @media harvest becomes container of its own queries', async () => {
    const r = await js(`(async () => {
      const def = "if(!customElements.get('scv-box1')){\\ncustomElements.define('scv-box1', class extends HTMLElement {\\nconstructor() {\\nsuper();\\nif (this.shadowRoot) return;\\nthis.attachShadow({mode: 'open'}).innerHTML = \\\`<style>p{width:150px} @media (max-width: 100px) { p { color: red } }</style><p>box</p>\\\`;\\n}\\n});\\n}";
      T.pb.import('<scv-box1 data-scv-component></scv-box1><script data-scv-def>' + def + '<\\/script>', { at: { x: 800, y: 100 } }); await T.frame(); await T.frame();
      const h = T.pb.querySelector('scv-box1'); return [h.style.containerType, h.style.width, h.shadowRoot.querySelector('style').textContent.includes('@container')];
    })()`);
    return [r.join() === 'inline-size,150px,true', r];
  });
  await run('refused value floats note once in edit mode, never in use', async () => {
    const r = await js(`(() => {
      const tip = T.shadow('.tip'), mk = () => { const d = document.createElement('div'); d.innerHTML = '<button>b</button>'; d.setAttribute('data-scv-receives', 'rf'); T.pb.append(d); return d; };
      T.pb.setMode('use'); mk(); tip.hidden = true; T.pb.routeSend('rf', 1); const use = tip.hidden;
      T.pb.setMode('edit'); T.pb.routeSend('rf', 2); const first = !tip.hidden && tip.textContent;
      tip.hidden = true; T.pb.routeSend('rf', 3); const again = tip.hidden;
      T.pb.querySelectorAll('[data-scv-receives="rf"]').forEach(d => d.remove());
      return [use, first, again];
    })()`);
    return [r[0] === true && r[1] === 'value not written - would wipe its controls' && r[2] === true, r];
  });
  await run('redo rewires inside component rebuilt by undo', async () => {
    const r = await js(`(async () => {
      const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      T.pb.import('<template data-scv-comp="rdw"><p>x</p><script>root.querySelector("p").addEventListener("click", () => {});<\\/script></template>', { at: { x: 600, y: 600 } });
      const item = T.pb.querySelector('scv-rdw').closest('scv-item'), p = () => item.firstElementChild.shadowRoot.querySelector('p');
      const src = T.pb.spawn('gate', 560, 560); T.pb.wire(src, p());
      T.pb.select([item]); T.pb.removeSelection(); await frame(); // gone a frame - teardown, return rebuilds shadow
      T.pb.undo(); await frame(); const back = p().getAttribute('data-scv-receives');
      T.pb.undo(); const unwired = p().getAttribute('data-scv-receives');
      T.pb.redo(); const rewired = p().getAttribute('data-scv-receives');
      [T.pb.querySelector('scv-rdw').closest('scv-item'), src].forEach(u => u.remove());
      return [!!back, unwired, !!rewired];
    })()`);
    return [r[0] && r[1] === null && r[2], r];
  });
  await run('pre-2.0 files refused with note, 2.0 taken', async () => {
    const r = await js(`(() => { const n = T.pb.children.length, a = T.pb.import('<html data-scv-runtime="1.0.0"><body><scv-item><p data-scv-id="o">old</p></scv-item></body></html>'), b = T.pb.import('<div class="comp-wrapper"></div><scv-item><p data-scv-id="c">wrapped</p></scv-item>'), d = T.pb.import('<html data-scv-runtime="1.5.0"><body><scv-item><p data-scv-id="w">wip</p></scv-item></body></html>'), c = T.pb.import('<html data-scv-runtime="2.0.0"><body><scv-item><p data-scv-id="n">new</p></scv-item></body></html>'); return [a.length + b.length + d.length, c.length, T.pb.children.length === n + 1, T.shadow('.tip').textContent]; })()`);
    return [r[0] === 0 && r[1] === 1 && r[2] && r[3] === 'older file, open it directly', r];
  });
  await run('ctrl+d duplicates selection one cell off, wires fresh', async () => {
    await js(`(() => { const [n, out] = [T.pb.querySelector('scv-logic[data-type=twice]'), T.nodes().find(x => x.dataset.type === 'accumulator' && x.getAttribute('data-scv-receives') !== 'clash')]; T.pb.select([n, out]); T.pb.shadowRoot.querySelector('.layer').focus(); })()`);
    const before = await js(`[T.nodes().length, T.pb.querySelector('scv-logic[data-type=twice]').style.left]`);
    await key('d', CTRL); await js('new Promise(r => setTimeout(r, 100))');
    const r = await js(`(() => { const all = T.nodes(), [n2, o2] = all.slice(-2), n = T.pb.querySelector('scv-logic[data-type=twice]'); return [all.length, n2.style.left, n2.getAttribute('data-scv-emits').split(' ')[0] === o2.getAttribute('data-scv-receives'), n2.getAttribute('data-scv-emits').split(' ')[0] !== n.getAttribute('data-scv-emits').split(' ')[0]]; })()`);
    return [r[0] === before[0] + 2 && parseFloat(r[1]) === parseFloat(before[1]) + 24 && r[2] && r[3], { before, r }];
  });
  await run('pasted image goes through asset table', async () => {
    const r = await js(`(async () => { const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), c => c.charCodeAt(0)); const dt = new DataTransfer(); dt.items.add(new File([png, new Uint8Array([1])], 'a.png', { type: 'image/png' }));
      T.pb.shadowRoot.querySelector('.layer').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, composed: true, cancelable: true })); await new Promise(r => setTimeout(r, 100));
      const img = T.pb.selection()[0]?.querySelector('img'); return [img?.dataset.scvSrc?.startsWith('scv-asset:'), img?.src.slice(0, 5)]; })()`);
    return [r.join() === 'true,blob:', r];
  });
  await run('pasted link becomes card, quest server fills it', async () => {
    const r = await js(`(async () => { T.pb.questApi = '${qsBase}'; const dt = new DataTransfer(); dt.setData('text/plain', 'https://example.com/docs/intro.');
      T.pb.shadowRoot.querySelector('.layer').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, composed: true, cancelable: true })); await new Promise(r => setTimeout(r, 300));
      const c = T.pb.querySelector('.scv-link-card'); return [c?.querySelector('.scv-lc-title').textContent, c?.querySelector('.scv-lc-open').getAttribute('href'), c?.hasAttribute('data-scv-lc')]; })()`);
    return [r[0] === 'Example Page' && r[1] === 'https://example.com/docs/intro' && r[2] === true && unfurls.length === 1, { r, unfurls }];
  });
  await run('paste into a typed field stays text', async () => {
    const r = await js(`(() => { const n = T.pb.spawn('clock', 900, 100), i = n.shadowRoot.querySelector('.input'), before = T.pb.children.length; const dt = new DataTransfer(); dt.setData('text/plain', 'https://example.com');
      const e = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, composed: true, cancelable: true }); i.dispatchEvent(e); return [e.defaultPrevented, T.pb.children.length === before]; })()`);
    return [r.join() === 'false,true', r];
  });

  await fresh();
  await run('dropped component file defines type and places first instance', async () => {
    const r = await js(`(async () => { const f = new File(['<template data-scv-comp="dropped"><i>hi</i></template>'], 'dropped.html', { type: 'text/html' }); const dt = new DataTransfer(); dt.items.add(f);
      T.pb.shadowRoot.querySelector('.layer').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, clientX: 300, clientY: 300, bubbles: true, composed: true, cancelable: true })); await new Promise(r => setTimeout(r, 100));
      const el = T.pb.querySelector('scv-dropped'); return [!!el, el?.shadowRoot?.textContent, el?.parentElement.style.left]; })()`);
    return [r[0] === true && r[1] === 'hi' && r[2] === '300px', r];
  });
  await run('dropped node file defines type and spawns it', async () => {
    const r = await js(`(async () => { const f = new File(["<script data-scv-node>defineNode({ name: 'dropnode', icon: 'D' })<\\/script>"], 'n.html', { type: 'text/html' }); const dt = new DataTransfer(); dt.items.add(f);
      T.pb.shadowRoot.querySelector('.layer').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, clientX: 500, clientY: 300, bubbles: true, composed: true, cancelable: true })); await new Promise(r => setTimeout(r, 100));
      const n = T.pb.querySelector('scv-logic[data-type=dropnode]'); return [!!n, n?.shadowRoot.querySelector('.dot').textContent]; })()`);
    return [r.join() === 'true,D', r];
  });

  await run('followed file: save rebuilds instances keeping data, places none, stops when file is gone', async () => {
    const r = await js(`(async () => {
      let text = '<template data-scv-comp="lf"><b data-scv-slot="n">0</b><i>v1</i></template>', at = 1, gone = false, reads = 0;
      const handle = { getFile: async () => { reads++; if (gone) throw new DOMException('gone', 'NotFoundError'); return new File([text], 'lf.html', { lastModified: at }); }, isSameEntry: async o => o === handle };
      T.pb.import(text, { at: { x: 100, y: 700 } }); await T.pb.follow(handle, text);
      const host = T.pb.querySelector('scv-lf'); host.shadowRoot.querySelector('b').textContent = '5';
      await new Promise(r => setTimeout(r, 1200)); const idle = T.pb.querySelectorAll('scv-lf').length;
      text = text.replace('v1', 'v2'); at = 2; await new Promise(r => setTimeout(r, 1300));
      const after = [host.shadowRoot.querySelector('i').textContent, host.shadowRoot.querySelector('b').textContent, T.pb.querySelectorAll('scv-lf').length];
      host.parentElement.remove(); text = text.replace('v2', 'v3'); at = 3; await new Promise(r => setTimeout(r, 1300)); const deleted = T.pb.querySelectorAll('scv-lf').length;
      gone = true; await new Promise(r => setTimeout(r, 1200)); const n = reads; await new Promise(r => setTimeout(r, 1200));
      return [idle, ...after, deleted, reads === n];
    })()`);
    return [r.join() === '1,v2,5,1,0,true', r];
  });

  await run('ctrl+o picks a file like a drop - imported, followed, the browser kept out', async () => {
    await js(`(() => { window.__text = "<script type=\\"scv/node\\" data-scv-node>defineNode({ name: 'picknode', icon: 'P1' })<\\/script>"; window.__at = 1; window.__dflt = null;
      const handle = { getFile: async () => new File([window.__text], 'p.html', { type: 'text/html', lastModified: window.__at }), isSameEntry: async o => o === handle };
      window.showOpenFilePicker = async () => [handle]; // what the browser's own picker hands back
      window.addEventListener('keydown', e => { if (e.key === 'o') window.__dflt = e.defaultPrevented; }, { once: true });
      T.pb.shadowRoot.querySelector('.layer').focus(); return 1; })()`);
    await hover(500, 300); await key('o', CTRL); await js(`new Promise(r => setTimeout(r, 100))`);
    const placed = await js(`[window.__dflt, T.pb.querySelector('scv-logic[data-type=picknode]')?.shadowRoot.querySelector('.dot').textContent]`);
    await js(`(() => { window.__text = window.__text.replace('P1', 'P2'); window.__at = 2; return 1; })()`); // the file saved in an editor
    await js(`new Promise(r => setTimeout(r, 1300))`);
    const followed = await js(`(() => { const n = T.pb.querySelector('scv-logic[data-type=picknode]'), r = n?.shadowRoot.querySelector('.dot').textContent; n?.remove(); delete window.showOpenFilePicker; return r; })()`);
    return [placed[0] === true && placed[1] === 'P1' && followed === 'P2', { prevented: placed[0], placed: placed[1], followed }];
  });

  await run('ctrl+o without a file picker falls back to a file input, which imports', async () => {
    const r = await js(`(async () => {
      const real = HTMLInputElement.prototype.click; window.__input = null;
      HTMLInputElement.prototype.click = function () { if (this.type === 'file') window.__input = this; else real.call(this); };
      try { T.pb.shadowRoot.querySelector('.layer').focus(); T.pb.shadowRoot.querySelector('.layer').dispatchEvent(new KeyboardEvent('keydown', { key: 'o', ctrlKey: true, bubbles: true, composed: true, cancelable: true })); }
      finally { HTMLInputElement.prototype.click = real; }
      const input = window.__input; if (!input) return ['no input'];
      const dt = new DataTransfer(); dt.items.add(new File(["<script type=\\"scv/node\\" data-scv-node>defineNode({ name: 'inputnode', icon: 'I' })<\\/script>"], 'i.html', { type: 'text/html' }));
      input.files = dt.files; input.dispatchEvent(new Event('change')); await new Promise(r => setTimeout(r, 100));
      const n = T.pb.querySelector('scv-logic[data-type=inputnode]'), got = [input.type, input.multiple, !!n]; n?.remove(); return got; })()`);
    return [r.join() === 'file,true,true', r];
  });

  // shortcuts, chrome and canvas details

  await fresh();
  await run('ctrl+shift+z and caps-lock shortcuts still work', async () => {
    await js(`(() => { T.pb.export = kind => { window.__exported = (window.__exported || []).concat(kind); }; T.pb.spawn('gate', 100, 100); })()`);
    await key('z', CTRL); const undone = await js(`T.nodes().length`);
    await key('Z', CTRL | SHIFT); const redone = await js(`T.nodes().length`);
    await key('z', CTRL); await key('Y', CTRL); const capsY = await js(`T.nodes().length`);
    await key('S', CTRL); await key('P', CTRL); await key('i', CTRL);
    return [undone === 0 && redone === 1 && capsY === 1 && (await js(`window.__exported?.join()`)) === 'quine,publish,canvas', { undone, redone, capsY, exported: await js(`window.__exported?.join()`) }];
  });
  await run('ctrl+a selects nothing in use mode', async () => {
    await key('Tab'); await key('a', CTRL); const use = await js(`T.pb.selection().length`);
    await key('Tab'); await key('a', CTRL); const edit = await js(`T.pb.selection().length`);
    return [use === 0 && edit === 1, [use, edit]];
  });
  await run('a long hover label wraps at a quarter of the screen; a short one stays on one line', async () => {
    const r = await js(`(() => { const tip = T.pb.shadowRoot.querySelector('.tip'), was = [tip.hidden, tip.textContent];
      tip.hidden = false; tip.textContent = 'short'; const one = tip.getBoundingClientRect().height;
      tip.textContent = 'a very long node label '.repeat(12); const b = tip.getBoundingClientRect();
      [tip.hidden, tip.textContent] = was; return { one, w: b.width, h: b.height, max: innerWidth * 0.25 }; })()`);
    return [r.w <= r.max + 1 && r.h > r.one * 2, r];
  });
  await run('pb.move moves units by canvas px as one undo step; a shared gesture extends it', async () => {
    const r = await js(`(async () => { const it = T.item('<b data-scv-id="mv">m</b>', 100, 1300), n = T.node('clock', 300, 1300); await T.frame();
      const at = () => [it.style.left, it.style.top, n.style.left, n.style.top].join();
      T.pb.move([it, n], 10, 5); const one = at(); T.pb.undo(); const back = at();
      T.pb.move(it, 4, 0, 'g1'); T.pb.move(it, 4, 0, 'g1'); T.pb.move(it, 4, 0, 'g1'); const dragged = it.style.left; T.pb.undo(); const whole = it.style.left;
      T.pb.redo(); const again = it.style.left; T.pb.undo();
      it.remove(); n.remove(); return [one, back, dragged, whole, again]; })()`);
    return [r[0] === '110px,1305px,310px,1305px' && r[1] === '100px,1300px,300px,1300px' && r[2] === '112px' && r[3] === '100px' && r[4] === '112px', r];
  });
  await run('a middle-drag pan is never a paste; a still middle click still is', async () => {
    const paste = `(() => { const dt = new DataTransfer(); dt.setData('text/plain', 'https://ex.com/pan'); T.pb.shadowRoot.querySelector('.layer').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, composed: true, cancelable: true })); return T.pb.querySelectorAll('.scv-link-card').length; })()`;
    const mid = (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: 'middle', buttons: type === 'mouseReleased' ? 0 : 4, clickCount: 1 });
    const before = await js(`T.pb.querySelectorAll('.scv-link-card').length`);
    await mid('mousePressed', 700, 700); for (let i = 1; i <= 4; i++) await mid('mouseMoved', 700 + i * 20, 700 + i * 10); await mid('mouseReleased', 780, 740);
    const panned = await js(paste);
    await js('new Promise(r => setTimeout(r, 500))');
    await mid('mousePressed', 700, 700); await mid('mouseReleased', 700, 700);
    const still = await js(paste);
    return [panned === before && still === before + 1, [before, panned, still]];
  });
  await run('edit hover tints the innermost element over its own background, ancestors keep theirs', async () => {
    const at = await js(`(async () => { const tag = T.comp('hv2', '<style>.box{background:rgb(200,0,0);padding:20px;display:block;width:120px}.in{background:rgb(0,0,200);display:block}</style><div class="box"><span class="in">inner</span></div>'); const it = T.item('<' + tag + ' data-scv-id="h2"></' + tag + '>', 300, 1100); it.scrollIntoView({ block: 'center' }); await T.frame(); await T.frame();
      const sr = it.firstElementChild.shadowRoot, b = sr.querySelector('.box').getBoundingClientRect(), i = sr.querySelector('.in').getBoundingClientRect(); return [b.x + 5, b.y + 5, i.x + 5, i.y + 5]; })()`);
    const look = `(() => { const sr = T.pb.querySelector('[data-scv-id=h2]').shadowRoot, cs = el => getComputedStyle(sr.querySelector(el)); return [cs('.box').backgroundColor, cs('.box').boxShadow !== 'none', cs('.in').backgroundColor, cs('.in').boxShadow !== 'none'].join('|'); })()`;
    await mouse('mouseMoved', at[2], at[3]); await frames(); const inner = await js(look);
    await mouse('mouseMoved', at[0], at[1]); await frames(); const outer = await js(look);
    const ok = inner === 'rgb(200, 0, 0)|false|rgb(0, 0, 200)|true' && outer === 'rgb(200, 0, 0)|true|rgb(0, 0, 200)|false';
    return [ok, [inner, outer]];
  });
  await run('only http links become cards, and their text stays text', async () => {
    const r = await js(`(async () => { const layer = T.pb.shadowRoot.querySelector('.layer'), paste = t => { const dt = new DataTransfer(); dt.setData('text/plain', t); layer.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, composed: true, cancelable: true })); };
      const before = T.pb.querySelectorAll('.scv-link-card').length;
      ['just words', 'javascript:alert(1)', 'data:text/html,<b>x</b>'].forEach(paste);
      const none = T.pb.querySelectorAll('.scv-link-card').length === before;
      paste('https://ex.com/a"onmouseover="x/<b>y</b>'); await T.frame();
      const c = [...T.pb.querySelectorAll('.scv-link-card')].at(-1);
      return [none, !!c && !c.querySelector('[onmouseover], b') && c.querySelector('.scv-lc-open').getAttribute('href').includes('"onmouseover')]; })()`);
    return [r.join() === 'true,true', r];
  });
  await run('handler inside pasted declarative shadow never runs', async () => {
    const r = await js(`(async () => { T.comp('sh2', '<i>x</i>');
      T.pb.import('<scv-patchbay><scv-item style="left:0px;top:0px"><scv-sh2 data-scv-id="s"><template shadowrootmode="open"><img src="data:," onerror="window.__ran = 1"><i>x</i></template></scv-sh2></scv-item></scv-patchbay>', { at: { x: 500, y: 500 } });
      await new Promise(r => setTimeout(r, 200)); return [window.__ran ?? null, !!T.pb.querySelector('scv-sh2').shadowRoot.querySelector('img')]; })()`);
    return [r.join() === ',true', r];
  });
  await fresh();
  await run('intro lists all ten keyed nodes', async () => {
    const r = await js(`[...T.shadow('.intro .nodes').querySelectorAll('dt')].map(d => d.textContent).join('')`);
    return [r === '1234567890', r];
  });
  await run('bad hex flagged and ignored, light background turns grid dots dark', async () => {
    const at = await js(`(() => { const r = T.shadow('.bg button').getBoundingClientRect(); return [r.x + 8, r.y + 8]; })()`);
    await click(at[0], at[1]); await js(`T.shadow('.bg input').value = 'zzz'`); await key('Enter');
    const bad = await js(`[T.shadow('.bg input').classList.contains('bad'), T.pb.style.getPropertyValue('--background-sunk')]`);
    await js(`T.shadow('.bg input').value = '#f0f0f0'`); await key('Enter');
    const grid = await js(`T.pb.style.getPropertyValue('--background-grid')`);
    return [bad[0] === true && bad[1] === '' && grid.startsWith('rgba(0,0,0'), { bad, grid }];
  });
  await run('grid cell 24px at zoom 1, dots and cells scale with zoom, zoom clamps at 5', async () => {
    const r = await js(`(() => { const g = T.shadow('.grid'), read = () => [g.style.getPropertyValue('--cell'), g.style.getPropertyValue('--dot')]; const one = read(); T.pb.setView(0, 0, 2); const two = read(); T.pb.setZoom(50, 0, 0); const z = T.pb.zoom; T.pb.setView(0, 0, 1); return [one, two, z]; })()`);
    return [r[0].join() === '24px,1px' && r[1].join() === '48px,2px' && r[2] === 5, r];
  });
  await run('spawn, wire, paste, delete and undo cycles leak no listeners or nodes', async () => {
    const cycle = `(async () => { for (let i = 0; i < 12; i++) { const a = T.pb.spawn('accumulator', 100, 100), b = T.pb.spawn('accumulator', 300, 100); T.pb.wire(a, b); T.pb.select([a, b]); await T.pb.duplicate(); await T.frame(); T.pb.select([...T.pb.querySelectorAll('scv-logic')]); T.pb.removeSelection(); T.pb.undo(); T.pb.select([...T.pb.querySelectorAll('scv-logic')]); T.pb.removeSelection(); await T.frame(); } return 1; })()`;
    const counters = async () => { await send('HeapProfiler.enable'); await send('HeapProfiler.collectGarbage'); await js('new Promise(r => setTimeout(r, 100))'); return (await send('Memory.getDOMCounters')).result; };
    await js(cycle); const before = await counters();
    await js(cycle); const after = await counters();
    return [after.jsEventListeners <= before.jsEventListeners && after.nodes <= before.nodes * 1.05, { before, after }];
  });

  // real clipboard - copy and paste editing commands

  await send('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
  await run('real copy and paste round-trip through system clipboard', async () => {
    await js(`(() => { T.pb.select([T.node('comparator', 500, 300)]); T.pb.shadowRoot.querySelector('.layer').focus(); })()`);
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'c', code: 'KeyC', windowsVirtualKeyCode: 67, modifiers: CTRL, commands: ['copy'] });
    await js('new Promise(r => setTimeout(r, 300))');
    await hover(700, 500);
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'v', code: 'KeyV', windowsVirtualKeyCode: 86, modifiers: CTRL, commands: ['paste'] });
    await js('new Promise(r => setTimeout(r, 300))');
    const r = await js(`[...T.pb.querySelectorAll('scv-logic[data-type=comparator]')].map(n => n.style.left)`);
    return [r.length === 2 && r[1] === '700px', r];
  });

  ok(uncaught.length === 0, `no uncaught errors (${uncaught})`);
} catch (e) {
  fails++; console.log('  ✗ studio tier threw:', e.message);
} finally { try { ws.close(); } catch {} cleanup(); qs.close(); }

console.log(fails ? `studio: FAIL (${fails})` : 'studio: PASS');
process.exit(fails ? 1 : 0);
