// surface tier - every frozen name exists, so a rename fails here instead of breaking hosts

import { launchChrome, connect } from './_cdp.mjs';
import { createServer } from 'http';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('  ✗', m); } };
const here = dirname(fileURLToPath(import.meta.url));
const pbFile = readFileSync(join(here, '..', 'patchbay.html'), 'utf8');
const kernelSrc = readFileSync(join(here, '..', 'kernel.js'), 'utf8');
const part = id => pbFile.match(new RegExp(`<(style|script) id="${id}">[\\s\\S]*?</\\1>`))?.[0] || '';

// in-page mount in every order - no boot call anywhere, element starts itself
const HASH = 'ab'.repeat(16), PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const el = id => `<scv-patchbay id="${id}" style="width:200px;height:100px"><template data-scv-comp="ord"><b>ok</b></template><scv-item><img data-scv-id="i" data-scv-src="scv-asset:${HASH}"></scv-item><scv-item><scv-ord data-scv-id="c"></scv-ord></scv-item></scv-patchbay>`; // image waits on table read, instance on its def
const table = `<script type="scv/asset" data-hash="${HASH}" data-type="image/png">${PNG}</script>`;
const later = id => `<script>setTimeout(() => document.body.insertAdjacentHTML('beforeend', '${el(id)}'), 30)</script>`;
const ORDERS = {
  '/order/pieces-then-element': table + part('scv-runtime-css') + part('scv-runtime') + el('a') + part('scv-canvas') + part('scv-studio'),
  '/order/element-first': table + el('a') + part('scv-runtime-css') + part('scv-runtime') + part('scv-canvas') + part('scv-studio'),
  '/order/studio-before-canvas-element-later': table + part('scv-runtime-css') + part('scv-runtime') + part('scv-studio') + part('scv-canvas') + later('a'),
  '/order/second-added-later': table + part('scv-runtime-css') + part('scv-runtime') + el('a') + part('scv-canvas') + part('scv-studio') + later('b'),
  '/order/shadow-mount': table + part('scv-runtime') + `<div id="host"></div><script>host.attachShadow({ mode: 'open' }).innerHTML = ${JSON.stringify(part('scv-runtime-css') + el('a'))};</script>` + part('scv-canvas') + part('scv-studio'), // style inside host's shadow
  '/order/canvas-studio-before-runtime': table + part('scv-runtime-css') + part('scv-canvas') + part('scv-studio') + part('scv-runtime') + el('a'),
  '/bare': part('scv-runtime') + el('a') + el('b'), // no style block - unthemed
};

// saves from in-page mounts - pieces loaded however host likes, export written by runtime alone
const inner = id => part(id).replace(/^<[^>]+>/, '').replace(/<\/(style|script)>$/, '');
const THEME_CSS = inner('scv-runtime-css');
// hand-added head elements, and the floor stubs - both go in before scv-runtime
const HAND = ['<link rel="stylesheet" href="/pieces/extra.css">', '<script src="/pieces/extra.js"></script>', '<style>.hand { color: rgb(1, 2, 3) }</style>'];
const DROPPED = '<base href="https://example.test/">'; // would repoint every relative url in the saved file
const pbWith = inject => pbFile.replace('<title>patchbay</title>\n', '<title>patchbay</title>\n' + inject + '\n');
const AFTER = ['<style>scv-patchbay { --input: rgb(1, 2, 3) }</style>', '<script>window.__after = typeof customElements.get(\'scv-patchbay\')</script>']; // override after theme, script that needs runtime
const OWN = '<style id="scv-fonts-zz">.zz{}</style><style id="scv-sys-styles">.yy{}</style>'; // what scav puts in head itself
const pbAround = () => pbWith(OWN).replace('</style>\n\n<script id="scv-runtime">', '</style>\n' + AFTER[0] + '\n<script id="scv-runtime">').replace('})()</script>\n</head>', '})()</script>\n' + AFTER[1] + '\n</head>');
const KEPT = '<scv-patchbay><scv-item><div data-scv-id="keep">intact</div></scv-item></scv-patchbay>'; // content the file keeps when the runtime refuses to start
const FLOOR = { // each api the runtime needs, taken away before it reads for it
  getHTML: 'delete Element.prototype.getHTML;',
  states: 'delete ElementInternals.prototype.states;',
  parseHTMLUnsafe: 'delete Document.parseHTMLUnsafe;',
};
const linkedTheme = `<!doctype html><html lang="en" data-scv-runtime="2.0.0"><head><meta charset="UTF-8"><title>linked</title>
<link rel="stylesheet" href="/pieces/theme.css">${HAND[2]}${part('scv-runtime')}</head><body><scv-patchbay></scv-patchbay>${part('scv-canvas')}${part('scv-studio')}</body></html>`; // patchbay file whose theme arrives by link

const PIECES = {
  '/pieces/runtime.js': inner('scv-runtime'), '/pieces/canvas.js': inner('scv-canvas'), '/pieces/studio.js': inner('scv-studio'),
  '/pieces/theme.css': THEME_CSS,
  '/pieces/extra.css': '.hand-sheet { color: rgb(4, 5, 6) }',
  '/pieces/extra.js': 'window.__hand = 1;',
  '/pieces/runtime-probe.js': inner('scv-runtime').replace("'use strict';\n", "'use strict';\nwindow.__probe = '</script></style>';\n"), // only a src file can hold it raw
  '/pieces/theme-probe.css': THEME_CSS + '\n.scv-probe::after { content: "</style>"; }',
  '/pieces/theme-lossy.css': THEME_CSS.replace(/^\s*--danger:[^\n]*\n/m, ''),
};
const src = (rt = 'runtime') => `<script src="/pieces/${rt}.js"></script><script src="/pieces/canvas.js"></script><script src="/pieces/studio.js"></script>`;
const mountEl = '<scv-patchbay id="m" style="width:300px;height:200px"></scv-patchbay>';
const layoutPair = `<scv-patchbay id="d" style="width:300px;height:200px"></scv-patchbay><div id="host"></div><script>host.attachShadow({ mode: 'open' }).innerHTML = ${JSON.stringify(part('scv-runtime-css') + '<scv-patchbay id="s" style="width:300px;height:200px"></scv-patchbay>')};</script>`;
const MOUNTS = {
  '/mount/src': `<link rel="stylesheet" href="/pieces/theme.css">${src()}${mountEl}`,
  '/mount/module': `<link id="scv-runtime-css" rel="stylesheet" href="/pieces/theme.css">${['runtime', 'canvas', 'studio'].map(k => `<script type="module" src="/pieces/${k}.js"></script>`).join('')}${mountEl}`,
  '/mount/shadow': `${src()}<div id="host"></div><script>host.attachShadow({ mode: 'open' }).innerHTML = ${JSON.stringify(part('scv-runtime-css') + mountEl)};</script>`,
  '/mount/probe': `<link rel="stylesheet" href="/pieces/theme-probe.css">${src('runtime-probe')}${mountEl}`,
  '/mount/lossy': `<link rel="stylesheet" href="/pieces/theme-lossy.css">${src()}${mountEl}`,
 '/mount/fonts': `<style>body { font-family: serif; font-size: 23px; line-height: 3; letter-spacing: 4px; text-transform: uppercase; word-spacing: 9px; }</style><link rel="stylesheet" href="/pieces/theme.css">${src()}${mountEl}`, // host text styles that would leak in
  '/mount/layout': `<link rel="stylesheet" href="/pieces/theme.css">${src()}${layoutPair}`, // same patch in document and shadow root - every piece there before mount
  '/mount/layout-late': `<link rel="stylesheet" href="/pieces/theme.css"><script src="/pieces/runtime.js"></script>${layoutPair}<script src="/pieces/canvas.js"></script><script src="/pieces/studio.js"></script>`, // canvas and studio sheets arrive after mount
  '/mount/slow-link': `${src()}${mountEl}<script>document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/pieces/theme-slow.css' }));</script>`, // parsing never waits for it - lands after
  '/mount/slow-link-shadow': `${src()}<div id="host"></div><script>addEventListener('load', () => { host.attachShadow({ mode: 'open' }).innerHTML = '<link rel="stylesheet" href="/pieces/theme-slow.css">${mountEl}'; });</script>`, // mounted after page load, own link still coming
  '/mount/dead-link': `${src()}${mountEl}<link rel="stylesheet" href="/pieces/missing.css">`,
  '/mount/overrides': `<style>scv-patchbay { --background-sunk: rgb(9, 9, 9); }</style><link rel="stylesheet" href="/pieces/theme.css">${src()}<scv-patchbay id="m" style="--text-base: rgb(7, 7, 7); width:300px;height:200px"></scv-patchbay>`,
};
const savedFiles = new Map();

// foreign document: no patchbay file around it, only the named pieces - runtime, then canvas, then studio
const foreign = ids => `<!doctype html><html><head>${part('scv-runtime-css')}${part('scv-runtime')}</head><body><scv-patchbay style="width:200px;height:100px"></scv-patchbay>${ids.map(part).join('')}</body></html>`;
const srv = createServer((req, res) => {
  res.setHeader('content-type', 'text/html');
  const path = req.url.split('?')[0];
  if (path === '/pb') return res.end(pbFile);
  if (path === '/pb/head') return res.end(pbWith(HAND.join('\n') + '\n' + DROPPED));
  if (path === '/pb/head-around') return res.end(pbAround());
  if (path === '/pb/linked-theme') return res.end(linkedTheme);
  if (path.startsWith('/floor/')) { const s = FLOOR[path.slice(7)]; return s ? res.end(pbWith(`<script>${s}</script>`).replace('<scv-patchbay></scv-patchbay>', KEPT)) : void (res.statusCode = 404, res.end()); }
  if (path.startsWith('/floor-bare/')) { // patchbay file with no theme block - the message styles itself from inline token values
    const s = FLOOR[path.slice(12)];
    return s ? res.end(pbWith(`<script>${s}</script>`).replace('<scv-patchbay></scv-patchbay>', KEPT).replace(part('scv-runtime-css'), ''))
      : void (res.statusCode = 404, res.end());
  }
  if (path.startsWith('/floor-host/')) { // same floor, but the patchbay is mounted in someone else's page
    const s = FLOOR[path.slice(12)];
    return s ? res.end(`<!doctype html><html><head><script>${s}</script>${part('scv-runtime-css')}${part('scv-runtime')}</head><body><p id="host-first">host content</p>${mountEl}${part('scv-canvas')}${part('scv-studio')}</body></html>`)
      : void (res.statusCode = 404, res.end());
  }
  if (path === '/mount/head-host') return res.end(`<!doctype html><html><head>${HAND.join('\n')}<link rel="stylesheet" href="/pieces/theme.css">${src()}</head><body>${mountEl}</body></html>`); // host page, not a patchbay file
  if (path === '/runtime') return res.end(foreign([]));
  if (path === '/canvas') return res.end(foreign(['scv-canvas']));
  if (path === '/studio') return res.end(foreign(['scv-canvas', 'scv-studio']));
  if (path === '/page') return res.end('<!doctype html><title>k</title><p id="k">kernel</p>');
  if (ORDERS[path]) return res.end(`<!doctype html><html><head></head><body>${ORDERS[path]}</body></html>`);
  if (path === '/pieces/theme-slow.css') return void setTimeout(() => { res.setHeader('content-type', 'text/css'); res.end(THEME_CSS); }, 800); // lands after parsing ends
  if (PIECES[path]) { res.setHeader('content-type', path.endsWith('.css') ? 'text/css' : 'text/javascript'); return res.end(PIECES[path]); }
  if (MOUNTS[path]) return res.end(`<!doctype html><html><head></head><body>${MOUNTS[path]}</body></html>`);
  if (path === '/mount/xorigin') return res.end(`<!doctype html><html><head></head><body><link rel="stylesheet" href="${other}/pieces/theme.css">${src()}${mountEl}</body></html>`);
  if (path.startsWith('/saved/')) return res.end(savedFiles.get(path.slice(7)) || '');
  res.statusCode = 404; res.end();
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
const xsrv = createServer((req, res) => { res.setHeader('content-type', 'text/css'); res.end(THEME_CSS); }); // other origin, no cors - rules unreadable
await new Promise(r => xsrv.listen(0, '127.0.0.1', r));
const other = `http://127.0.0.1:${xsrv.address().port}`;

const { pageWsUrl, cleanup } = await launchChrome();
const { ws, send, waitEvent } = await connect(pageWsUrl);
await send('Page.enable'); await send('Runtime.enable');
const uncaught = [], warned = [];
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data);
  if (m.method === 'Runtime.exceptionThrown') uncaught.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'warning') warned.push(m.params.args.map(a => a.value ?? a.description).join(' '));
});
const js = async expr => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }))?.result?.result?.value;
const nav = async url => { await send('Page.navigate', { url }); await waitEvent('Page.loadEventFired'); await js('new Promise(r => requestAnimationFrame(() => r()))'); };
const done = () => { try { ws.close(); } catch {} cleanup(); srv.close(); xsrv.close(); };
const PB = `(document.querySelector('scv-patchbay') || document.getElementById('host')?.shadowRoot.querySelector('scv-patchbay'))`;
const saveFrom = (kinds, setup = '') => js(`(async () => { // waits for studio, wires one receiver, saves each kind
  for (let i = 0; i < 100 && typeof ${PB}?.save !== 'function'; i++) await new Promise(r => setTimeout(r, 20));
  const pb = ${PB}; ${setup}
  if (!pb.querySelector('output')) { const it = document.createElement('scv-item'), out = document.createElement('output'); out.setAttribute('data-scv-receives', 'o'); out.dataset.scvId = 'out'; it.append(out); pb.append(it); }
  const r = {}; for (const k of ${JSON.stringify(kinds)}) r[k] = await (await pb.save(k)).text();
  return r;
})()`);
const opened = async (key, text, route = true) => { // saved file on its own - starts, themed, routes
  savedFiles.set(key, text); uncaught.length = 0;
  await nav(`${base}/saved/${key}`);
  return js(`(() => { const pb = document.querySelector('scv-patchbay'); if (${route}) { pb.setMode?.('use'); pb.routeSend('o', 'v'); }
    return { stamp: document.documentElement.dataset.scvRuntime, themed: !!getComputedStyle(pb).getPropertyValue('--background-sunk'), routed: pb.querySelector('output')?.value, studio: typeof pb.save }; })()`);
};

const RUNTIME = ['routeSend', 'onRoute', 'invalidate', 'nodeType'];
const CANVAS = ['setView', 'setZoom'];
const STUDIO = ['import', 'copy', 'duplicate', 'save', 'export', 'spawn', 'wire', 'select', 'selection', 'undo', 'redo', 'move', 'setMode'];
const missing = names => `(() => { const pb = document.querySelector('scv-patchbay'); return ${JSON.stringify(names)}.filter(n => typeof pb[n] !== 'function'); })()`;

try {
  await nav(base + '/pb');
  ok((await js(missing([...RUNTIME, ...CANVAS, ...STUDIO])))?.length === 0, `element methods present (missing ${await js(missing([...RUNTIME, ...CANVAS, ...STUDIO]))})`);
  const misc = await js(`(() => {
    const pb = document.querySelector('scv-patchbay'), P = customElements.get('scv-patchbay');
    pb.questApi = 'http://x.test'; const qa = pb.questApi;
    return {
      qa, use: typeof P.use === 'function', helpers: ['harvestOf', 'defineHarvest', 'defang'].every(n => typeof P.kit[n] === 'function'),
      scripts: ['scv-runtime', 'scv-canvas', 'scv-studio'].filter(id => document.getElementById(id)?.localName === 'script'),
      routeSend: typeof window.routeSend === 'function',
    };
  })()`);
  ok(misc?.qa === 'http://x.test', `questApi reads back what host set (${misc?.qa})`);
  ok(misc?.use, 'static ScvPatchbay.use present');
  ok(misc?.helpers, 'harvest helpers harvestOf, defineHarvest, defang present');
  ok(misc?.scripts?.length === 3, `script ids scv-runtime, scv-canvas, scv-studio stable (found ${misc?.scripts})`);
  ok(misc?.routeSend, 'patchbay file keeps window.routeSend');

  // nodeType: def as registered, ports included, unknown is null, a copy can't rewrite registry
  const nt = await js(`(async () => {
    const pb = document.querySelector('scv-patchbay');
    pb.import('<script data-scv-node>defineNode({ name: "surf-port", inputs: [{ name: "a", type: "text" }], outputs: [{ name: "v" }], kind: "probe", onReceive() {} });<\\/script>', { redefine: true });
    const d = pb.nodeType('surf-port'), clock = pb.nodeType('clock');
    const inputs = JSON.parse(JSON.stringify(d.inputs)), outputs = d.outputs;
    d.kind = 'rewritten'; d.inputs.push({ name: 'x' }); d.inputs[0].name = 'zz';
    const again = pb.nodeType('surf-port'), saved = await (await pb.save('publish')).text();
    return { inputs, outputs, kept: [again.kind, again.inputs.map(p => p.name).join()].join(), clock: clock?.name, unknown: pb.nodeType('no-such'),
      placed: !!pb.querySelector('scv-logic[data-type="surf-port"]'), saved: saved.includes('name: "surf-port"') };
  })()`);
  ok(nt?.inputs?.[0]?.type === 'text' && nt?.outputs?.[0]?.name === 'v', `nodeType gives declared ports with extra fields (${JSON.stringify(nt && { i: nt.inputs, o: nt.outputs })})`);
  ok(nt?.kept === 'probe,a', `nodeType hands a copy, port lists too - registry keeps its def (got ${nt?.kept})`);
  ok(nt && !nt.placed && nt.saved, `import with redefine registers node type without placing one, save keeps it (${JSON.stringify(nt && { p: nt.placed, s: nt.saved })})`);
  ok(nt?.clock === 'clock' && nt?.unknown === null, `nodeType knows built-ins, unknown is null (${JSON.stringify(nt && { c: nt.clock, u: nt.unknown })})`);

  // events hosts listen for - names and detail fields frozen like the methods
  const events = await js(`(async () => {
    const pb = document.querySelector('scv-patchbay'), frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))), quiet = console.warn, got = {};
    pb.addEventListener('scv-menu', e => { got.menu = { keys: Object.keys(e.detail).sort().join(), cancelable: e.cancelable, items: Array.isArray(e.detail.items) && e.detail.items.every(i => i.id && i.label && typeof i.fn === 'function') };
      e.detail.items.push({ id: 'host:surf', label: '[host] - surf', fn() {} }); }, { once: true });
    const b = pb.getBoundingClientRect();
    pb.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, composed: true, cancelable: true, clientX: b.left + 40, clientY: b.top + 40 }));
    got.menu.shown = (pb.menu() || []).includes('[host] - surf');
    pb.addEventListener('scv-menu', e => e.preventDefault(), { once: true });
    pb.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, composed: true, cancelable: true, clientX: b.left + 40, clientY: b.top + 40 }));
    got.menu.refused = !pb.menu();
    const gate = document.createElement('scv-logic'); gate.dataset.type = 'gate'; pb.append(gate); pb.setMode('edit'); await frame();
    pb.addEventListener('scv-menu', e => { got.node = [e.detail.kind, e.detail.target === gate, e.detail.items.map(i => i.id).join()]; e.preventDefault(); }, { once: true });
    const g = gate.getBoundingClientRect(); gate.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, composed: true, cancelable: true, clientX: g.left + 16, clientY: g.top + 16 })); gate.remove();
    const out = document.createElement('output'), it = document.createElement('scv-item'); out.setAttribute('data-scv-receives', 'ev'); it.append(out); pb.append(it);
    document.addEventListener('scv-receive', e => { got.receive = [e.detail, e.channel]; }, { once: true }); // bubbles to the document
    pb.setMode('use'); pb.routeSend('ev', 'v');
    const node = (em, re) => { const n = document.createElement('scv-logic'); n.dataset.type = 'mutator'; n.setAttribute('value', 'v'); n.setAttribute('data-scv-emits', em); n.setAttribute('data-scv-receives', re); pb.append(n); return n; };
    const x = node('lx', 'ly'), y = node('ly', 'lx'), over = [];
    pb.addEventListener('scv-overload', e => over.push({ keys: Object.keys(e.detail).sort().join(), node: e.detail.node === x || e.detail.node === y, reason: e.detail.reason }));
    console.warn = () => {}; try { pb.routeSend('lx', 1); } finally { console.warn = quiet; }
    x.removeAttribute('data-scv-emits'); await frame();
    got.overload = over; pb.setMode('edit'); [x, y, it].forEach(n => n.remove());
    return got;
  })()`);
  ok(events?.menu?.keys === 'from,items,kind,port,reverse,target,wire,x,y' && events.menu.cancelable && events.menu.items, `scv-menu carries items, kind, x, y, target and the pending wire's from, reverse, port, wire (${JSON.stringify(events?.menu)})`);
  ok(events?.menu?.shown && events.menu.refused, `scv-menu: a pushed item shows, preventDefault opens nothing (${JSON.stringify(events?.menu)})`);
  ok(JSON.stringify(events?.node) === '["node",true,"cycle"]', `scv-menu on a node: kind node, the node as target, its mode cycle as the one item (${JSON.stringify(events?.node)})`);
  ok(JSON.stringify(events?.receive) === '["v","ev"]', `scv-receive bubbles to the document with the value and its channel (${JSON.stringify(events?.receive)})`);
  ok(JSON.stringify(events?.overload) === JSON.stringify([{ keys: 'channel,node,reason', node: true, reason: 'infinite loop' }, { keys: 'channel,node,reason', node: true, reason: null }]),
    `scv-overload names node, channel and reason when it stops, the same node with no reason once its wiring is fixed (${JSON.stringify(events?.overload)})`);

  // each script runs standalone in foreign document - runtime routes alone, canvas and studio add their methods
  for (const [path, has, lacks] of [['/runtime', RUNTIME, [...CANVAS, ...STUDIO]], ['/canvas', [...RUNTIME, ...CANVAS], STUDIO], ['/studio', [...RUNTIME, ...CANVAS, ...STUDIO], []]]) {
    uncaught.length = 0;
    await nav(base + path);
    const gone = await js(missing(has)), extra = lacks.length ? (await js(missing(lacks))).length : 0;
    ok(gone?.length === 0, `${path}: methods present (missing ${gone})`);
    ok(extra === lacks.length, `${path}: later pieces' methods absent (${lacks.length - extra} leaked)`);
    const routed = await js(`(() => {
      const pb = document.querySelector('scv-patchbay'), it = document.createElement('scv-item'), out = document.createElement('output');
      out.setAttribute('data-scv-receives', 'surf'); it.append(out); pb.append(it);
      pb.routeSend('surf', 'hi'); return out.value;
    })()`);
    ok(routed === 'hi', `${path}: routes in foreign document (got ${JSON.stringify(routed)})`);
    ok(await js(`typeof window.routeSend === 'undefined'`), `${path}: foreign document gets no window.routeSend`);
    ok(uncaught.length === 0, `${path}: no page errors (${uncaught.join(' | ')})`);
  }

  // in-page mount boots itself in any order, theme guard warns only when style block is missing
  const THEME = 'scv-runtime-css missing - patchbay has no theme';
  for (const path of Object.keys(ORDERS).filter(p => p.startsWith('/order/'))) {
    uncaught.length = 0; warned.length = 0;
    await nav(base + path);
    const ids = path.endsWith('later') ? ['a', 'b'].slice(0, path.includes('second') ? 2 : 1) : ['a'];
    const r = await js(`(async () => {
      for (let i = 0; i < 50 && document.querySelectorAll('scv-patchbay').length < ${ids.length}; i++) await new Promise(r => setTimeout(r, 20));
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      return ${JSON.stringify(ids)}.map(id => {
        const pb = document.getElementById(id) || document.getElementById('host')?.shadowRoot.getElementById(id); if (!pb) return 'missing';
        const gone = ${JSON.stringify([...RUNTIME, ...CANVAS, ...STUDIO])}.filter(n => typeof pb[n] !== 'function');
        pb.setMode?.('use');
        const it = document.createElement('scv-item'), out = document.createElement('output');
        out.setAttribute('data-scv-receives', 'o'); it.append(out); pb.append(it); pb.routeSend('o', id);
        return gone.join() + '|' + out.value + '|' + !!getComputedStyle(pb).getPropertyValue('--background-sunk') + '|' + /^blob:/.test(pb.querySelector('img')?.src || '') + '|' + pb.querySelector('scv-ord')?.shadowRoot?.textContent;
      });
    })()`);
    ok(r?.join() === ids.map(id => `|${id}|true|true|ok`).join(), `${path}: each patchbay booted - pieces' methods, routes, themed, asset read, component defined (${JSON.stringify(r)})`);
    ok(uncaught.length === 0, `${path}: no page errors (${uncaught.join(' | ')})`);
    ok(!warned.some(w => w.includes(THEME)), `${path}: no theme warning with style block (${warned.join(' | ')})`);
  }
  // linked theme still loading when parsing ends - no warning once it applies, a dead link still warns
  for (const [path, warns] of [['/mount/slow-link', 0], ['/mount/slow-link-shadow', 0], ['/mount/dead-link', 1]]) {
    warned.length = 0;
    await nav(base + path);
    const themed = await js(`(async () => { await new Promise(r => setTimeout(r, 1200)); return !!getComputedStyle(${PB}).getPropertyValue('--background-sunk'); })()`);
    const n = warned.filter(w => w.includes(THEME)).length;
    ok(n === warns && themed === !warns, `${path}: ${warns ? 'warns once, unthemed' : 'themed, no warning'} (${n} warnings, themed ${themed})`);
  }

  uncaught.length = 0; warned.length = 0;
  await nav(base + '/bare');
  const bare = await js(`(() => { const pb = document.getElementById('b'), out = document.createElement('output'), it = document.createElement('scv-item');
    out.setAttribute('data-scv-receives', 'o'); it.append(out); pb.append(it); pb.routeSend('o', 'still'); return out.value; })()`);
  ok(warned.filter(w => w.includes(THEME)).length === 1, `no style block: one theme warning for two patchbays (${warned.join(' | ')})`);
  ok(bare === 'still', `no style block: patchbay still routes (${bare})`);

  // moved patchbay boots once, keeps items, node and component state
  await nav(base + '/studio');
  const moved = await js(`(async () => {
    const pb = document.querySelector('scv-patchbay'), kit = customElements.get('scv-patchbay').kit;
    window.__inits = 0; window.__runs = 0; let boots = 0;
    pb.import('<script type="scv/node" data-scv-node>defineNode({ name: "mv-node", init() { window.__inits++; } })<\/script><template data-scv-comp="mv-comp"><b>c</b><script>window.__runs++;<\/script></template>', { at: { x: 10, y: 10 } });
    await new Promise(r => requestAnimationFrame(r));
    const items = pb.children.length, before = [window.__inits, window.__runs], boot = pb._boot; pb._boot = function () { boots++; return boot.call(this); };
    const box = document.createElement('div'); document.body.append(box); box.append(pb);
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const out = document.createElement('output'), it = document.createElement('scv-item'); out.setAttribute('data-scv-receives', 'mv'); it.append(out); pb.append(it); pb.setMode('use'); pb.routeSend('mv', 'here');
    return { boots, same: pb.children.length === items + 1, before, after: [window.__inits, window.__runs], routed: out.value, studio: typeof pb.save };
  })()`);
  ok(moved && moved.boots === 0 && moved.same && moved.routed === 'here' && moved.studio === 'function', `moved patchbay never boots again, keeps items and routing (${JSON.stringify(moved)})`);
  ok(moved && moved.before.join() === '1,1' && moved.after.join() === '1,1', `moved patchbay keeps node and component state - nothing reruns (${JSON.stringify(moved)})`);

  // saves from in-page mounts open as complete files, however host loaded the pieces
  for (const path of ['/mount/src', '/mount/module', '/mount/shadow']) {
    await nav(base + path);
    const saves = await saveFrom(['quine', 'publish']);
    for (const kind of ['quine', 'publish']) {
      const r = await opened(path.slice(7) + '-' + kind, saves?.[kind] || '');
      ok(r?.stamp === '2.0.1' && r.themed && r.routed === 'v' && r.studio === (kind === 'quine' ? 'function' : 'undefined'), `${path} ${kind}: saved file starts on its own, themed, routes, stamped 2.0.0 (${JSON.stringify(r)})`);
      ok(uncaught.length === 0, `${path} ${kind}: saved file opens with no page errors (${uncaught.join(' | ')})`);
    }
  }

  // shadow-root mount lays out like document mount - page sheets reach its root too
  for (const path of ['/mount/layout', '/mount/layout-late']) {
    await nav(base + path);
    const layout = await js(`(async () => {
      const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      for (let i = 0; i < 100 && typeof document.getElementById('host').shadowRoot.getElementById('s')?.save !== 'function'; i++) await new Promise(r => setTimeout(r, 20));
      const look = async pb => {
        pb.setMode('edit');
        const it = document.createElement('scv-item'); it.style.left = '40px'; it.style.top = '30px'; it.innerHTML = '<div data-scv-id="b" style="width:50px;height:20px">x</div>'; pb.append(it);
        const n = document.createElement('scv-logic'); n.dataset.type = 'accumulator'; n.style.left = '120px'; n.style.top = '60px'; pb.append(n);
        await frame();
        const box = pb.getBoundingClientRect(), at = el => { const r = el.getBoundingClientRect(); return [Math.round(r.left - box.left), Math.round(r.top - box.top)]; };
        const out = { item: at(it), node: at(n), edit: getComputedStyle(n).display };
        pb.setMode('use'); await frame(); out.use = getComputedStyle(n).display;
        it.states.add('dimmed'); out.dimmed = getComputedStyle(it).opacity;
        const s = getComputedStyle(pb); out.overflow = s.overflow; out.touch = s.touchAction;
        return out;
      };
      return [await look(document.getElementById('d')), await look(document.getElementById('host').shadowRoot.getElementById('s'))];
    })()`);
    ok(layout && JSON.stringify(layout[1]) === JSON.stringify(layout[0]), `${path}: shadow-root mount lays out like document mount (${JSON.stringify(layout)})`);
    ok(layout?.[1]?.item?.join() === '40,30' && layout[1].edit === 'flex' && layout[1].use === 'none' && layout[1].dimmed === '0.5' && layout[1].overflow === 'hidden' && layout[1].touch === 'none',
      `${path}: shadow-root mount: items placed, nodes shown editing and hidden in use, dimmed at half, patchbay clips and takes touch (${JSON.stringify(layout?.[1])})`);
  }

  // mounted patchbay ignores host's text styles - text item measures same in host and in saved file
  await nav(base + '/mount/fonts');
  const measure = `(() => { const t = ${PB}.querySelector('[data-scv-id="txt"]'), r = t.getBoundingClientRect(), s = getComputedStyle(t); return [Math.round(r.width * 10) / 10, Math.round(r.height * 10) / 10, s.fontFamily, s.lineHeight, s.letterSpacing, s.textTransform, getComputedStyle(${PB}).backgroundColor]; })()`;
  const text = `const t = document.createElement('scv-item'); t.innerHTML = '<div data-scv-id="txt">measured text, twice</div>'; pb.append(t);`;
  const hosted = await saveFrom(['quine'], text), inHost = await js(measure);
  await opened('fonts', hosted?.quine || '', false);
  const inFile = await js(measure);
  ok(inHost && JSON.stringify(inHost) === JSON.stringify(inFile) && inHost[6] !== 'rgba(0, 0, 0, 0)', `text item measures same mounted in styled host and in its saved file, patchbay keeps its background (${JSON.stringify(inHost)} vs ${JSON.stringify(inFile)})`);

  // round trip: in-page save holding text, opened standalone, saved again - same bytes
  await nav(base + '/mount/fonts');
  const first = (await saveFrom(['quine'], text))?.quine;
  await opened('trip', first || '', false); // untouched - a routed value would change what it holds
  const second = (await saveFrom(['quine']))?.quine;
  const at = first && second ? [...first].findIndex((c, i) => c !== second[i]) : -1;
  ok(first && first === second, `save from in-page mount, reopened and saved again, is byte-identical (${first?.length} vs ${second?.length}, first difference ${JSON.stringify(first?.slice(at - 60, at + 40))} / ${JSON.stringify(second?.slice(at - 60, at + 40))})`);

  // patchbay file writes its own blocks back byte for byte
  await nav(base + '/pb');
  const own = await js(`(async () => {
    const pb = document.querySelector('scv-patchbay'), r = {};
    for (const k of ['quine', 'canvas', 'publish']) {
      const t = await (await pb.save(k)).text();
      r[k] = ['scv-runtime-css', 'scv-runtime', 'scv-canvas', 'scv-studio'].map(id => t.includes(document.getElementById(id).outerHTML) ? 1 : 0).join('')
        + (t.includes(document.querySelector('link[rel="icon"]').outerHTML) ? ' icon' : '') + (t.includes('data-scv-runtime="' + document.documentElement.dataset.scvRuntime + '"') ? ' stamp' : '');
    }
    return r;
  })()`);
  ok(own?.quine === '1111 icon stamp' && own?.canvas === '1110 icon stamp' && own?.publish === '1100 icon stamp', `patchbay file saves its blocks byte for byte - nothing sits outside a block's function (${JSON.stringify(own)})`);

  // what the owner added to <head> is theirs - kept in every kind, theme and runtime still last
  await nav(base + '/pb/head');
  const saveKinds = kinds => js(`(async () => {
    const pb = document.querySelector('scv-patchbay'), r = {};
    for (let i = 0; i < 100 && typeof pb.save !== 'function'; i++) await new Promise(r => setTimeout(r, 20));
    for (const k of ${JSON.stringify(kinds)}) r[k] = await (await pb.save(k)).text();
    return r;
  })()`);
  const handSaves = await saveKinds(['quine', 'canvas', 'publish']);
  for (const kind of ['quine', 'canvas', 'publish']) {
    const t = handSaves?.[kind] || '', head = t.slice(0, t.indexOf('</head>'));
    const lost = HAND.filter(h => !head.includes(h));
    ok(lost.length === 0, `${kind}: hand-added link, script and style survive the save (lost ${JSON.stringify(lost)})`);
    ok(head.indexOf(HAND[2]) > 0 && head.indexOf('<style id="scv-runtime-css">') > head.indexOf(HAND[2]) && head.indexOf('<script id="scv-runtime">') > head.indexOf('<style id="scv-runtime-css">'),
      `${kind}: hand-added head sits before the theme, theme before the runtime`);
    ok(!/<base\b/i.test(t), `${kind}: a hand-added <base> is dropped - it would repoint every relative url in the file`);
  }
  const trip1 = handSaves?.quine || '';
  await opened('head-trip', trip1, false); // untouched - a routed value would change what it holds
  const trip2 = (await saveKinds(['quine']))?.quine;
  ok(trip1 && trip1 === trip2, `hand-added head survives save → reopen → save byte-identical (${trip1.length} vs ${trip2?.length})`);

  // head keeps its order - style after theme still overrides, script after runtime still finds it, scav's own never copied
  await nav(base + '/pb/head-around');
  const around = (await saveKinds(['quine']))?.quine || '', aHead = around.slice(0, around.indexOf('</head>'));
  const pos = h => aHead.indexOf(h), theme = pos('<style id="scv-runtime-css">'), runtime = pos('<script id="scv-runtime">');
  ok(theme > 0 && pos(AFTER[0]) > theme && pos(AFTER[0]) < runtime && pos(AFTER[1]) > runtime && !aHead.includes('scv-fonts-zz') && !aHead.includes('scv-sys-styles'),
    `head saved in page order, scav's own head styles left out (theme ${theme}, override ${pos(AFTER[0])}, runtime ${runtime}, script ${pos(AFTER[1])})`);
  await opened('head-around', around, false);
  const aRun = await js(`[getComputedStyle(document.querySelector('scv-patchbay')).getPropertyValue('--input').trim(), window.__after]`);
  ok(aRun?.[0] === 'rgb(1, 2, 3)' && aRun[1] === 'function', `after a save the override still wins and the script still runs after the runtime (${JSON.stringify(aRun)})`);

  // theme carried by a link: inlined once, that link dropped, the rest of the head kept
  await nav(base + '/pb/linked-theme');
  const lt = (await saveKinds(['quine']))?.quine || '';
  const ltHead = lt.slice(0, lt.indexOf('</head>')); // the studio block carries this literal too - head is what counts
  const themeCount = (ltHead.match(/<style id="scv-runtime-css">/g) || []).length;
  ok(themeCount === 1 && ltHead.includes('--scv-theme') && !ltHead.includes('/pieces/theme.css') && ltHead.includes(HAND[2]),
    `linked theme inlined once, its link dropped, other hand-added head kept (${themeCount} themes, link kept ${ltHead.includes('/pieces/theme.css')})`);
  const ltr = await opened('linked-theme', lt, false);
  ok(ltr?.themed && ltr.stamp === '2.0.1' && uncaught.length === 0, `linked theme: saved file opens themed (${JSON.stringify(ltr)} ${uncaught.join(' | ')})`);

  // in-page mount reads none of the host's head, however much the host put there
  await nav(base + '/mount/head-host');
  const hostSave = (await saveFrom(['quine']))?.quine || '';
  const leaked = ['/pieces/extra.css', '/pieces/extra.js', '.hand {'].filter(s => hostSave.includes(s));
  ok(hostSave.length > 1000 && leaked.length === 0, `save from in-page mount carries none of the host's head (leaked ${JSON.stringify(leaked)})`);

  // </script and </style inside a block or theme still save into a file that opens
  await nav(base + '/mount/probe');
  const probe = await opened('probe', (await saveFrom(['quine']))?.quine || '');
  const probed = await js(`(() => { const d = document.createElement('div'); d.className = 'scv-probe'; document.body.append(d); return [window.__probe, getComputedStyle(d, '::after').content]; })()`);
  ok(probe?.themed && probe.routed === 'v' && uncaught.length === 0, `block and theme holding </script and </style save into a file that opens (${JSON.stringify(probe)} ${uncaught.join(' | ')})`);
  ok(probed?.[0] === '</script></style>' && probed?.[1] === '"</style>"', `escaped sequences come back as written (${JSON.stringify(probed)})`);

  // cross-origin theme: save works, one warning, no theme written
  await nav(base + '/mount/xorigin'); warned.length = 0;
  const xo = (await saveFrom(['quine']))?.quine || '';
  ok(warned.filter(w => w.includes('theme not saved - load scv-runtime-css inline or from the same origin')).length === 1 && !xo.slice(0, xo.indexOf('<script id="scv-runtime">')).includes('<style'), `cross-origin theme: one warning, no theme in file (${warned.join(' | ')})`);
  const xr = await opened('xorigin', xo);
  ok(xr?.routed === 'v' && uncaught.length === 0, `cross-origin theme: saved file still opens and routes (${JSON.stringify(xr)})`);

  // token missing from read-back theme is named
  await nav(base + '/mount/lossy'); warned.length = 0;
  await saveFrom(['publish']);
  ok(warned.some(w => /theme read back without --danger$/.test(w)), `read-back theme missing a token warns, naming it (${warned.join(' | ')})`);

  // marker, not selector: host's own sheet styling scv-patchbay never travels - inline override does
  await nav(base + '/mount/overrides');
  const ov = (await saveFrom(['quine']))?.quine || '';
  const ovr = await opened('overrides', ov);
  const tokens = await js(`(() => { const s = getComputedStyle(document.querySelector('scv-patchbay')); return [s.getPropertyValue('--text-base').trim(), s.getPropertyValue('--background-sunk').trim()]; })()`);
  ok(!/rgb\(9, 9, 9\)/.test(ov) && ovr?.themed && tokens?.[1] && tokens[1] !== 'rgb(9, 9, 9)', `host sheet styling scv-patchbay never written into export (${tokens})`);
  ok(tokens?.[0] === 'rgb(7, 7, 7)', `inline override on element travels with save (${tokens})`);

  // an unmounted patchbay is let go - nothing on the page holds it, whatever it carried
  await nav(base + '/mount/src');
  await js(`(async () => {
    for (let i = 0; i < 100 && !document.querySelector('scv-patchbay')?.save; i++) await new Promise(r => setTimeout(r, 20)); // studio up
    window.__gone = []; window.__polls = 0;
    for (let i = 0; i < 4; i++) {
      const pb = document.createElement('scv-patchbay'); pb.style.cssText = 'width:200px;height:100px'; document.body.append(pb);
      pb.import('<template data-scv-comp="gc-comp"><b>c</b><script>host.dataset.ran = 1;<\\/script></template><script type="scv/node" data-scv-node>defineNode({ name: "gc-node" })<\\/script>', { at: { x: 10, y: 10 } });
      const n = document.createElement('scv-logic'); n.dataset.type = 'clock'; n.setAttribute('value', '500'); pb.append(n);
      const it = document.createElement('scv-item'); it.innerHTML = '<div data-scv-id="x">x</div>'; pb.append(it);
      await pb.follow({ getFile: async () => { window.__polls++; return { lastModified: 1, text: async () => '' }; } }, ''); // live reload polling a file
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      window.__gone.push(new WeakRef(pb)); pb.remove();
    }
    await new Promise(r => setTimeout(r, 1300)); window.__pollsAfter = window.__polls; return 1; })()`); // a poll tick sees it gone
  await new Promise(r => setTimeout(r, 2200));
  for (let i = 0; i < 3; i++) { await send('HeapProfiler.collectGarbage'); await new Promise(r => setTimeout(r, 200)); }
  const gc = await js(`[window.__gone.filter(r => r.deref()).length, window.__polls - window.__pollsAfter]`);
  ok(gc?.[0] === 0, `unmounted patchbays are collected - component, node type, clock, items and live reload included (${gc?.[0]} of 4 still held)`);
  ok(gc?.[1] === 0, `live reload stops polling once its patchbay is gone (${gc?.[1]} polls after)`);

  // runtime-only host takes in harvest by hand: def read as data, element defined, its code never runs
  await nav(base + '/runtime');
  const def = "window.__ran = 1;\nif(!customElements.get('scv-surf1')){\ncustomElements.define('scv-surf1', class extends HTMLElement {\nconstructor() {\nsuper();\nif (this.shadowRoot) return;\nthis.attachShadow({mode: 'open'}).innerHTML = `<p onclick=\"window.__ran = 2\">surf</p><script>window.__ran = 3<\/script>`;\n}\n});\n}\n";
  const hv = await js(`(() => {
    const k = customElements.get('scv-patchbay').kit, h = k.harvestOf(${JSON.stringify(def)});
    k.defineHarvest(h);
    const el = document.createElement('scv-surf1'); document.body.append(el); el.shadowRoot.querySelector('p').click();
    return { tag: h.tag, text: el.shadowRoot.textContent, code: /onclick|script/.test(el.shadowRoot.innerHTML), ran: window.__ran ?? 0 };
  })()`);
  ok(hv?.tag === 'scv-surf1' && hv?.text === 'surf', `harvestOf + defineHarvest build harvest in runtime-only host (${JSON.stringify(hv)})`);
  ok(hv && !hv.code && hv.ran === 0, `harvest code never runs - handlers and scripts defanged (${JSON.stringify(hv)})`);

  // defang drops inline-document frames and keeps everything a harvest's fidelity rests on - data: urls are load-bearing everywhere else
  const PX = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
  const FRAMES = [
    '<iframe id="remote" src="https://example.com/e"></iframe>',
    '<iframe id="protorel" src="//example.com/e"></iframe>',
    '<iframe id="aboutblank" src="about:blank"></iframe>',
    '<iframe id="dataframe" src="data:text/html,<b>x</b>"></iframe>',
    '<iframe id="blobframe" src="blob:http://x/y"></iframe>',
    '<iframe id="jsframe" src="javascript:1"></iframe>',
    '<iframe id="relframe" src="inner.html"></iframe>',
    `<img id="dataimg" src="${PX}">`,
    `<img id="setimg" srcset="${PX} 1x, ${PX} 2x" src="${PX}">`,
    `<img id="refimg" data-scv-src="scv-asset:${HASH}">`,
    `<div id="cssbg" style="background-image:url(${PX})"></div>`,
    `<style>@font-face{font-family:f;src:url(${PX})} .q{background:url(${PX})}</style>`,
    `<svg><image id="svgimg" href="${PX}"></image></svg>`,
  ].join('');
  const fid = await js(`(() => {
    const k = customElements.get('scv-patchbay').kit, t = document.createElement('template');
    t.innerHTML = ${JSON.stringify(FRAMES)};
    k.defang(t.content);
    const at = id => t.content.querySelector('#' + id);
    const src = id => at(id)?.getAttribute('src') ?? null;
    return {
      remote: src('remote'), protorel: src('protorel'), about: src('aboutblank'),
      data: src('dataframe'), blob: src('blobframe'), js: src('jsframe'), rel: src('relframe'),
      img: src('dataimg'), srcset: at('setimg')?.getAttribute('srcset') ?? '',
      ref: at('refimg')?.getAttribute('data-scv-src') ?? '',
      cssbg: at('cssbg')?.getAttribute('style') ?? '',
      faces: (t.content.querySelector('style')?.textContent.split('data:image/gif').length ?? 1) - 1, // no regex - a template literal would eat the escaped slash
      svg: at('svgimg')?.getAttribute('href') ?? '',
    };
  })()`);
  ok(fid && fid.remote === 'https://example.com/e' && fid.protorel === '//example.com/e' && fid.about === 'about:blank',
    `defang keeps a frame holding a real remote page - content the owner chose to carry (${JSON.stringify(fid && { remote: fid.remote, protorel: fid.protorel, about: fid.about })})`);
  ok(fid && fid.data === null && fid.blob === null && fid.js === null && fid.rel === null,
    `defang drops inline-document and relative frame srcs, the same allowlist the kernel's purge uses (${JSON.stringify(fid && { data: fid.data, blob: fid.blob, js: fid.js, rel: fid.rel })})`);
  const kept = fid && [fid.img === PX, fid.srcset.split('data:image/gif').length - 1 === 2 && fid.srcset.includes('1x') && fid.srcset.includes('2x'), fid.ref === 'scv-asset:' + HASH,
    /url\(data:image\/gif/.test(fid.cssbg), fid.faces === 2, fid.svg === PX];
  ok(kept && kept.every(Boolean), `data: urls untouched everywhere a harvest needs them - img src, srcset, asset ref, css background, @font-face, svg image (${JSON.stringify(kept)})`);

  // below the 2024 floor: one plain line, the names logged, nothing thrown, markup untouched
  const LINE = 'this file needs a 2024+ browser - its content is intact';
  const FLOOR_GONE = {
    getHTML: `typeof Element.prototype.getHTML !== 'function'`,
    states: `!('states' in ElementInternals.prototype)`,
    parseHTMLUnsafe: `typeof Document.parseHTMLUnsafe !== 'function'`,
  };
  for (const name of Object.keys(FLOOR)) {
    uncaught.length = 0; warned.length = 0;
    await nav(base + '/floor/' + name);
    const r = await js(`(() => ({
      stubbed: ${FLOOR_GONE[name]},
      line: document.getElementById('scv-unsupported')?.textContent || '',
      first: document.body.firstElementChild?.id,
      defined: !!customElements.get('scv-patchbay'),
      kept: document.querySelector('scv-patchbay [data-scv-id="keep"]')?.textContent,
    }))()`);
    ok(r?.stubbed, `floor ${name}: the stub actually took the api away`);
    ok(r?.line === LINE && r?.first === 'scv-unsupported', `floor ${name}: one plain line at the top of body (${JSON.stringify(r)})`);
    ok(r && !r.defined && r.kept === 'intact', `floor ${name}: runtime never starts and the markup is untouched (${JSON.stringify(r)})`);
    ok(warned.filter(w => w.includes(name)).length === 1, `floor ${name}: named once in the log (${warned.join(' | ')})`);
    ok(uncaught.length === 0, `floor ${name}: no page errors (${uncaught.join(' | ')})`);

    // same floor in a host page - the names are logged, but the host's document is not ours to write into
    uncaught.length = 0; warned.length = 0;
    await nav(base + '/floor-host/' + name);
    const h = await js(`(() => ({
      line: !!document.getElementById('scv-unsupported'),
      first: document.body.firstElementChild?.id,
      defined: !!customElements.get('scv-patchbay'),
    }))()`);
    ok(h && !h.line && h.first === 'host-first', `floor ${name} in a host page: no line written into someone else's page (${JSON.stringify(h)})`);
    ok(warned.filter(w => w.includes(name)).length === 1 && h && !h.defined && uncaught.length === 0,
      `floor ${name} in a host page: still logged once, runtime never starts, nothing thrown (${warned.join(' | ')} ${uncaught.join(' | ')})`);
  }

  // the message wears the palette, and looks the same with no theme loaded at all - styling never depends on which api is missing
  const look = `(() => { const s = getComputedStyle(document.getElementById('scv-unsupported'));
    return [s.backgroundColor, s.color, s.borderBottomColor, s.fontSize, /SF Mono/.test(s.fontFamily), s.borderTopLeftRadius, s.maxWidth, s.textAlign].join(' | '); })()`;
  await nav(base + '/floor/getHTML');
  const themed = await js(look);
  await nav(base + '/floor-bare/getHTML');
  const unthemed = await js(look);
  ok(themed === 'rgb(26, 28, 28) | rgb(170, 171, 172) | rgb(58, 60, 60) | 14px | true | 8px | 532px | center',
    `floor message is a themed card - sunk background, base text, border all round, fs-c, mono, corner-high, capped width, centred (${themed})`);
  const laid = await js(`(() => { const p = document.getElementById('scv-unsupported'), s = getComputedStyle(p);
    return { centred: Math.abs(p.getBoundingClientRect().left - (innerWidth - p.getBoundingClientRect().width) / 2) < 2, capped: p.getBoundingClientRect().width <= 532, wraps: s.overflowWrap }; })()`);
  ok(laid?.centred && laid.capped && laid.wraps === 'break-word', `floor message sits centred, never wider than its cap, and wraps (${JSON.stringify(laid)})`);
  ok(unthemed === themed, `floor message looks the same with no theme block - inline token values carry it (${unthemed} vs ${themed})`);

  // kernel controls
  await nav(base + '/page');
  await js(`window.scvLaunch = { headless: true }; true`);
  await send('Runtime.evaluate', { expression: kernelSrc });
  const k = await js(`['run', 'harvest', 'summon', 'minimize'].filter(n => typeof window.$kernel?.[n] !== 'function')`);
  ok(k?.length === 0, `$kernel controls present headless (missing ${k})`);
} catch (e) {
  fails++; console.log('  ✗ surface tier threw:', e.message);
}

done();
console.log(fails ? `surface: FAIL (${fails})` : 'surface: PASS');
