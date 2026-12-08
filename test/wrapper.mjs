// wrapper tier - index.html only: studio shell, shelf, drops, dialogs, favicon

import { launchChrome, connect } from './_cdp.mjs';
import { createServer } from 'http';
import { readFileSync, writeFileSync, mkdtempSync, readdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import { dirname, join, extname } from 'path';

let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('  ✗', m); } };
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const indexSrc = readFileSync(join(root, 'index.html'), 'utf8');

const FILES = {
  '/': 'index.html', '/index.html': 'index.html', '/bookmarklet.js': 'bookmarklet.js',
  '/patchbay.html': 'patchbay.html', '/assets/noise.webp': 'assets/noise.webp',
  '/quests.mjs': 'quests.mjs',
};
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.webp': 'image/webp' };
let bmFetches = 0, questFetches = 0, exampleFetches = 0, serveCatalog = true;
// a host page: the studio with an embedding host in front of it (docs/studio-host.md) - storage in memory, its own rail section, tab, catalog section and page hook
const HOST = `<script>
  window.__host = { puts: [], pages: 0, rendered: 0 };
  const boards = new Map([['first', { id: 'first', title: 'first', kind: 'draft', blob: { text: () => fetch('/patchbay.html').then(r => r.text()) }, thumb: '', order: 0, created: '2026-01-01T00:00:00.000Z', updated: '2026-01-01T00:00:00.000Z', deletedAt: null }]]);
  let lib = [];
  window.scvStudioHost = {
    home: 'studio', sandbox: null,
    boards: { all: async () => [...boards.values()], get: async id => boards.get(id), purge: async ids => ids.forEach(id => boards.delete(id)),
      put: async r => { __host.puts.push({ id: r.id, html: r.blob instanceof Blob ? await r.blob.text() : null }); boards.set(r.id, r); } },
    library: { all: async () => lib, put: async e => { lib = [...lib.filter(x => x.id !== e.id), e]; }, delete: async ids => { lib = lib.filter(x => !ids.includes(x.id)); } },
    newId: (title, list) => 'host-' + title.replace(/[^a-z]+/g, '-') + '-' + list.length,
    catalog: [{ id: 'h1', group: 'components', section: 'hosted', name: 'hostcomp', title: 'hostcomp', sub: 'host', family: 'components:hostcomp', file: 'host', source: '<template data-scv-comp="hostcomp"><b>h</b></template>', preview: { kind: 'component', css: '', html: '<b>h</b>' } }],
    page: async (html, rec) => { __host.pages++; return html.replace(/<head>/i, '<head><meta name="host-page" content="' + rec.id + '">'); },
    rail: el => { el.innerHTML = '<h4>hosted</h4><a class="tab" id="host-link" href="#elsewhere">elsewhere project <span class="count">7</span></a>'; },
    tabs: [{ id: 'assets', label: 'assets', count: () => 3, render: grid => { __host.rendered++; const p = document.createElement('p'); p.id = 'asset-view'; p.textContent = 'assets here'; grid.append(p); } }],
  };
</script>
`;
const srv = createServer((req, res) => {
  const path = req.url.split('?')[0];
  if (path === '/host.html') { res.setHeader('content-type', 'text/html'); return res.end(readFileSync(join(root, 'index.html'), 'utf8').replace('<script id="scv-app">', HOST + '<script id="scv-app">')); }
  let name = FILES[path];
  if (!name && path.startsWith('/examples/') && !path.includes('..')) name = path.slice(1);
  if (!name || (name.endsWith('catalog.js') && !serveCatalog)) { res.statusCode = 404; return res.end(); }
  if (name === 'bookmarklet.js') bmFetches++;
  if (name === 'quests.mjs') questFetches++;
  if (name.startsWith('examples/') && name.endsWith('.html')) exampleFetches++;
  try {
    res.setHeader('content-type', MIME[extname(name)] || 'application/octet-stream');
    res.end(readFileSync(join(root, name)));
  } catch { res.statusCode = 404; res.end(); }
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;

const { pageWsUrl, cleanup } = await launchChrome();
const { ws, send } = await connect(pageWsUrl);
await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
const uncaught = [];
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data);
  if (m.method === 'Runtime.exceptionThrown') uncaught.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
});
const wait = ms => new Promise(r => setTimeout(r, ms));
const js = async expr => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) return { threw: r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text };
  return r.result?.result?.value;
};
const until = async (expr, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await js(`(() => { try { return !!(${expr}); } catch { return false; } })()`) === true) return true; await wait(100); } return false; }; // a slow runner gets the time it needs, a fast one doesn't wait
const watchImport = () => js(`(() => {
  if (window.__libWatch) removeEventListener('message', window.__libWatch);
  window.__libBox = null;
  window.__libWatch = e => { if (e.data?.scvShelf === 1 && e.data.type === 'imported') window.__libBox = e.data.box; };
  addEventListener('message', window.__libWatch);
  return true;
})()`);
const importBox = async () => ({ box: await js(`window.__libBox`), frame: await js(`(() => { const f = document.getElementById('board-frame'); return { w: f.clientWidth, h: f.clientHeight }; })()`) });
const centeredIn = (box, frame, covered = 0) => !!box && Math.abs((box.x0 + box.x1) / 2 - (frame.w - covered) / 2) <= 2 && Math.abs((box.y0 + box.y1) / 2 - frame.h / 2) <= 2;
const readBoard = () => js(`(async () => {
  const id = location.hash.split('/')[1];
  const db = await new Promise((res, rej) => { const r = indexedDB.open('scav-studio', 2); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const rec = await new Promise((res, rej) => { const g = db.transaction('boards', 'readonly').objectStore('boards').get(id); g.onsuccess = () => res(g.result); g.onerror = () => rej(g.error); });
  db.close();
  const text = rec ? await rec.blob.text() : '';
  return { id, toast: document.getElementById('toast').textContent, items: (text.match(/<scv-item[\\s>]/g) || []).length, nodes: (text.match(/<scv-logic[\\s>]/g) || []).length, text };
})()`);
const saveBoard = async () => { await js(`document.getElementById('board-save').click()`); await wait(1400); return readBoard(); };
const navAway = async hash => { // a saved board can still trail a dirty message, so dismiss the leave prompt
  await js(`location.hash = ${JSON.stringify(hash)}`);
  await wait(700);
  await js(`(() => { const d = document.getElementById('confirm-dialog'); if (d && d.open) document.getElementById('confirm-cancel').click(); })()`);
  await wait(600);
};
const run = async (name, fn) => {
  try {
    const r = await fn();
    ok(Array.isArray(r) && r[0] === true, `${name} (${JSON.stringify(r?.[1] ?? r)})`);
  } catch (e) { ok(false, `${name} - threw ${e.message}`); }
};
const fresh = async (hash = '#studio/drafts') => {
  await send('Page.navigate', { url: `${base}/index.html?${Date.now()}${hash}` });
  await wait(1100);
};
const reload = async (hash = '#studio/drafts') => {
  await send('Page.navigate', { url: `${base}/index.html${hash}` });
  await wait(900);
};
const clear = () => js(`(async () => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('scav-studio', 2); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  await new Promise((res, rej) => { const tx = db.transaction(['boards', 'library'], 'readwrite'); tx.objectStore('boards').clear(); tx.objectStore('library').clear(); tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
  db.close(); return true;
})()`);
const reset = async (hash = '#studio/drafts') => { await fresh(hash); await clear(); await reload(hash); };
const drop = files => js(`(async () => { const dt = new DataTransfer(); ${files.map(f => `dt.items.add(new File([${f.body}], ${JSON.stringify(f.name)}, { type: ${JSON.stringify(f.type)} }));`).join('')}
  document.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
  document.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  await new Promise(r => setTimeout(r, 800));
  return true;
})()`);
const sampleHtml = name => ({ name, type: 'text/html', body: JSON.stringify('<html data-scv-runtime="2.0.0"><body><scv-patchbay></scv-patchbay></body></html>') });
const flashProbe = `(() => {
  if (window.top !== window) return;
  window.__flash = [];
  const vis = sel => { const e = document.querySelector(sel); if (!e) return false; const s = getComputedStyle(e); return !e.hidden && s.display !== 'none' && s.visibility !== 'hidden'; };
  const tick = () => {
    const view = document.querySelector('.view:not([hidden])');
    window.__flash.push({
      boot: document.documentElement.classList.contains('booting'),
      studio: vis('#studio-view'), board: vis('#board-view'),
      noise: vis('.noise'), grid: getComputedStyle(document.body, '::before').visibility !== 'hidden',
      viewOp: view ? getComputedStyle(view).opacity : '',
      nb: vis('#new-board'), ib: vis('#import-board'), bm: vis('#studio-bookmarklet'),
      title: document.getElementById('board-title-display')?.textContent || ''
    });
  };
  const id = setInterval(() => { if (document.getElementById('studio-view')) tick(); }, 5);
  setTimeout(() => clearInterval(id), 2600);
})()`;

try {
  bmFetches = 0;
  await fresh();
  await run('bookmarklet.js is fetched once per load', async () => [bmFetches === 1, bmFetches]);
  await clear();
  await reload();

  const flashProbeId = (await send('Page.addScriptToEvaluateOnNewDocument', { source: flashProbe })).result.identifier;
  await run('trash route never paints drafts actions or grid', async () => {
    await fresh('#studio/trash'); await wait(400);
    const s = await js(`window.__flash || []`);
    const last = s[s.length - 1];
    const booting = s.filter(x => x.boot);
    return [s.length > 0 && booting.length > 0 && booting.every(x => !x.studio && !x.noise && !x.grid) && s.every(x => !x.nb && !x.ib) && !!last && last.studio && !last.boot && last.noise && !last.grid && !last.nb && !last.ib, { samples: s.length, first: s[0], last }];
  });
  await run('empty drafts never paints the topbar bookmarklet', async () => {
    await fresh('#studio/drafts'); await wait(400);
    const s = await js(`window.__flash || []`);
    const last = s[s.length - 1];
    return [s.length > 0 && s.every(x => !x.bm) && !!last && last.studio && !last.boot && last.noise && !last.grid && !last.bm, { samples: s.length, last }];
  });
  await run('surface fades in as one unit after boot', async () => {
    await fresh('#studio/drafts'); await wait(400);
    const s = await js(`window.__flash || []`);
    const fading = s.filter(x => x.viewOp !== '' && Number(x.viewOp) > 0 && Number(x.viewOp) < 1);
    const last = s[s.length - 1];
    const noiseOp = await js(`getComputedStyle(document.querySelector('.noise')).opacity`);
    return [fading.length > 0 && !!last && last.viewOp === '1' && noiseOp === '0.065', { samples: s.length, fading: fading.length, noiseOp, last }];
  });
  await run('board reload never paints the default title or grid', async () => {
    await clear(); await reload('#studio/drafts');
    await drop([sampleHtml('Flash Board.html')]);
    const id = await js(`decodeURIComponent(location.hash.split('/').pop())`);
    await fresh('#board/' + encodeURIComponent(id)); await wait(400);
    const s = await js(`window.__flash || []`);
    const visible = s.filter(x => x.board && !x.boot);
    const last = s[s.length - 1];
    return [visible.length > 0 && visible.every(x => x.title === 'Flash Board') && !!last && last.title === 'Flash Board' && last.noise && !last.grid, { samples: s.length, first: visible[0] || null, last }];
  });
  await run('landing restores its background layers after an app route', async () => {
    await fresh(''); await wait(400);
    const s = await js(`window.__flash || []`);
    const last = s[s.length - 1];
    return [!!last && !last.boot && !last.studio && !last.board && last.noise && last.grid, { samples: s.length, last }];
  });
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: flashProbeId });
  await run('a landing card whose gif is missing falls back to its poster', async () => {
    await fresh(''); await until(`document.querySelector('.card-cover img[data-gif]')`);
    const r = await js(`(async () => { const card = [...document.querySelectorAll('.card-cover img[data-gif]')].map(i => i.closest('#gallery .node')).find(c => c && !c.classList.contains('expanded')), img = card.querySelector('img[data-gif]');
      img.dataset.gif = 'assets/missing.gif'; card.dispatchEvent(new PointerEvent('pointerenter'));
      for (let i = 0; i < 40 && !img.src.endsWith(img.dataset.poster); i++) await new Promise(r => setTimeout(r, 50));
      return { src: img.src.split('/').pop(), poster: img.dataset.poster }; })()`);
    return [r.poster.endsWith(r.src), r];
  });
  await clear(); await reload();

  await run('shelf header is one 34px row with right-aligned actions', async () => {
    const r = await js(`(() => { const rect = s => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), shown: getComputedStyle(e).display !== 'none' }; };
      return { head: rect('.shelf-head'), title: rect('.shelf-head h2'), nb: rect('#new-board'), ib: rect('#import-board'), et: rect('#empty-trash'), en: rect('#empty-new'), eb: rect('#empty-bm'), inline: [...document.querySelectorAll('[style]')].filter(e => !e.classList.contains('screen')).length }; })()`);
    const aligned = r.title.h === 34 && r.nb.h === 34 && r.ib.h === 34 && r.title.y === r.nb.y && r.nb.y === r.ib.y && r.title.y === r.head.y;
    return [aligned && r.nb.x > r.title.x && r.ib.x > r.nb.x && !r.et.shown && r.en.shown && r.eb.shown && r.inline === 0, r];
  });
  await run('rail headings and backup box are flush left with even top spacing', async () => {
    const r = await js(`(() => { const box = e => { const b = e.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y) }; };
      return { headings: [...document.querySelectorAll('.rail h4')].map(e => ({ t: e.textContent, ...box(e), mt: getComputedStyle(e).marginTop })), backup: box(document.querySelector('.rail .backup')), backupTitle: box(document.querySelector('.rail .backup h4')) }; })()`);
    return [r.headings.every(h => h.x === 14 && h.mt === '10px') && r.backup.x === r.backupTitle.x && r.backupTitle.y - r.backup.y === 10, r];
  });
  await run('empty state copy is unchanged and lowercase', async () => {
    const r = await js(`({ title: document.getElementById('empty-title').textContent, text: document.getElementById('empty-text').textContent, shelf: document.getElementById('shelf-title').textContent, bm: document.querySelector('#empty-bm .bm-word').textContent })`);
    return [r.title === 'no boards here yet' && r.text === 'create a board, then go grab something from the web' && r.shelf === 'drafts' && r.bm === 'get bookmarklet!', r];
  });
  await run('favicon is inline, minified, scaled to 90%, and loads', async () => {
    const r = await js(`(async () => { const href = document.querySelector('link[rel=icon]').getAttribute('href'); const svg = decodeURIComponent(href.slice('data:image/svg+xml,'.length));
      const img = new Image(); const loaded = await new Promise(res => { img.onload = () => res(true); img.onerror = () => res(false); img.src = href; });
      return { inline: href.startsWith('data:image/svg+xml,'), loaded, natural: [img.naturalWidth, img.naturalHeight], scaled: svg.includes('scale(.9)'), minified: !svg.includes('\\n'), shortId: svg.includes('id="g"') && !svg.includes('paint0_linear') }; })()`);
    const near = Math.abs(r.natural?.[0] / r.natural?.[1] - 267 / 350) < .01;
    return [r.inline && r.loaded && r.scaled && r.minified && r.shortId && near, r];
  });
  await run('no native dialog helpers in the wrapper', async () => [!/\b(alert|confirm|prompt)\s*\(/.test(indexSrc), 'source scan']);
  await run('bookmarklet drag data is scoped to data-bm-button', async () => [indexSrc.includes('button.bm-shimmer-btn[data-bm-button]'), 'source scan']);
  await run('quest command drops the flag on file protocol', async () => {
    const r = { local: indexSrc.includes("const localFile = location.protocol === 'file:'"), plain: indexSrc.includes("localFile ? 'node quests.mjs'"), hosted: indexSrc.includes("--allow-origin '${location.origin}'") };
    return [r.local && r.plain && r.hosted, r];
  });
  await run('dialog copy uses hyphens, not em dashes', async () => [!/[—–]/.test(indexSrc), 'source scan']);
  await run('no publish-only compatibility paths remain', async () => [!/rec\.published|row\.published|normalizeRecord|#studio\/publishes|publish-only/.test(indexSrc), 'source scan']);
  await run('boot gate has a failsafe timeout', async () => [/classList\.add\('booting'\);\s*setTimeout\(\(\) => document\.documentElement\.classList\.remove\('booting'\),\s*3000\)/.test(indexSrc), 'source scan']);

  await run('trash hides create/import and keeps empty trash', async () => {
    await js(`document.getElementById('new-board').click()`);
    await wait(1200);
    await js(`location.hash = '#studio/drafts'`);
    await wait(700);
    await js(`document.querySelector('.board-card [data-action=trash]').click()`);
    await wait(400);
    await js(`location.hash = '#studio/trash'`);
    await wait(700);
    const r = await js(`(() => { const shown = id => getComputedStyle(document.getElementById(id)).display !== 'none'; return { title: document.getElementById('shelf-title').textContent, nb: shown('new-board'), ib: shown('import-board'), et: shown('empty-trash'), empty: document.getElementById('empty-title').textContent, text: document.getElementById('empty-text').textContent }; })()`);
    return [r.title === 'trash' && !r.nb && !r.ib && r.et && r.empty === 'trash is empty' && r.text === 'deleted boards can be restored from here', r];
  });
  await run('delete forever uses the styled confirm dialog', async () => {
    await js(`document.querySelector('.board-card [data-action=erase]').click()`);
    await wait(200);
    const r = await js(`({ open: document.getElementById('confirm-dialog').open, title: document.getElementById('confirm-title').textContent, text: document.getElementById('confirm-text').textContent, backdrop: !document.getElementById('dialog-backdrop').hidden })`);
    await js(`document.getElementById('confirm-cancel').click()`);
    await wait(150);
    return [r.open && r.backdrop && r.title === 'delete forever' && r.text.startsWith('delete “'), r];
  });

  await reset();
  await run('empty backup reports nothing to restore', async () => {
    await drop([{ name: 'empty.json', type: 'application/json', body: JSON.stringify(JSON.stringify({ app: 'scav-studio', version: 1, boards: [] })) }]);
    const r = await js(`({ toast: document.getElementById('toast').textContent, error: document.getElementById('toast').classList.contains('error'), cards: document.querySelectorAll('.board-card').length })`);
    return [r.toast === 'nothing to restore' && r.error && r.cards === 0, r];
  });
  await run('workspace backup restores an editable draft', async () => {
    const r = await js(`(async () => {
      const raw = document.getElementById('blank-board').textContent.trim();
      const html = new TextDecoder().decode(Uint8Array.from(atob(raw), c => c.charCodeAt(0)));
      const dataUrl = await new Promise(res => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(new Blob([html], { type: 'text/html' })); });
      const backup = { app: 'scav-studio', version: 1, boards: [{ id: 'wrapper-backup', title: 'From Backup', kind: 'draft', blob: dataUrl, thumb: '', order: 0, created: new Date().toISOString(), updated: new Date().toISOString(), deletedAt: null }] };
      const dt = new DataTransfer(); dt.items.add(new File([JSON.stringify(backup)], 'backup.json', { type: 'application/json' }));
      document.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
      await new Promise(res => setTimeout(res, 800));
      return { toast: document.getElementById('toast').textContent, titles: [...document.querySelectorAll('.board-card .board-title')].map(e => e.textContent) };
    })()`);
    return [r.toast === 'restored 1 boards' && r.titles.includes('From Backup'), r];
  });

  await reset();
  const authoredComp = (name, label) => `<template data-scv-comp="${name}"><style>.x{color:red}</style><div class="x">${label || name}</div><script>void 0;<\\/script></template>`;
  await run('library shelf shows built-ins with trust note and drop variant', async () => {
    await js(`location.hash = '#studio/library'`); await wait(900);
    const r = await js(`(() => {
      const cards = [...document.querySelectorAll('.lib-card')];
      const note = document.getElementById('library-note').textContent;
      const groups = [...document.querySelectorAll('.library-section')].map(e => e.textContent);
      const css = getComputedStyle(document.querySelector('.lib-card .board-thumb'), '::after').content;
      const node = document.querySelector('.lib-card[data-group="nodes"] .lib-node');
      const glyph = node && node.querySelector('.lib-node-glyph');
      const comp = document.querySelector('.lib-card[data-group="components"] .lib-stage');
      const scale = comp && parseFloat(comp.style.transform.slice(6));
      const scales = [...document.querySelectorAll('#board-grid .lib-stage')].map(s => parseFloat(s.style.transform.slice(6))).filter(Number.isFinite);
      const byTitle = name => cards.find(c => c.querySelector('.board-title').textContent === name);
      const audioCard = byTitle('audio sampler'), clockCard = byTitle('clock');
      const stageOf = name => byTitle(name)?.querySelector('.lib-stage');
      const wide = document.querySelector('#board-grid .lib-card.lib-wide .lib-stage');
      const previews = {
        pads: stageOf('launchpad')?.shadowRoot.querySelectorAll('.pad').length,
        thumbs: stageOf('store components')?.shadowRoot.querySelectorAll('.thumb').length,
        line: !!stageOf('chart line')?.shadowRoot.querySelector('.s-line'),
        candle: !!stageOf('chart candle')?.shadowRoot.querySelector('rect.up'),
        code: !!stageOf('script code')?.shadowRoot.querySelector('.hl-kw'),
        audio: stageOf('store audio')?.shadowRoot.querySelector('[data-au="fill"]')?.style.width,
      };
      const audioWide = !!audioCard?.classList.contains('lib-wide') && audioCard.getBoundingClientRect().width > clockCard.getBoundingClientRect().width * 1.5;
      const nodeGrid = document.querySelector('#board-grid .library-group-nodes');
      const compGrid = document.querySelector('#board-grid .library-group-components');
      const split = {
        grids: document.querySelectorAll('#board-grid .library-group').length,
        compNodes: compGrid?.querySelectorAll('.lib-card[data-group="nodes"]').length,
        nodeComps: nodeGrid?.querySelectorAll('.lib-card[data-group="components"]').length,
        nodeFlow: nodeGrid && getComputedStyle(nodeGrid).gridAutoFlow,
        nodeWide: nodeGrid?.querySelectorAll('.lib-card.lib-wide').length,
        nodeSpans: [...(nodeGrid?.querySelectorAll('.lib-card') || [])].map(c => getComputedStyle(c).gridColumn),
      };
      const titles = cards.map(c => c.querySelector('.board-title').textContent);
      return { count: cards.length, groups, titles, noteHasTrust: note.includes('inert until used'), noteHasLocal: note.includes('cannot be read from file:'), drop: css, previews, audioWide, split,
        readOnly: cards.every(c => !c.querySelector('.board-actions') && (c.getAttribute('aria-label') || '').startsWith('drop ')),
        lower: titles.every(t => t === t.toLowerCase()) && !titles.includes('hello') && !titles.includes('twice'),
        nodeLook: !!node && !!node.querySelector('.lib-node-dot') && !!node.querySelector('.lib-node-caret') && !document.querySelector('.lib-node-face') && !!glyph && /^translateY\\(/.test(glyph.style.transform) && (() => {
          const d = node.querySelector('.lib-node-dot').getBoundingClientRect(), p = node.closest('.lib-node-preview').getBoundingClientRect();
          return Math.abs((d.left + d.width / 2) - (p.left + p.width / 2)) < .5 && Math.abs((d.top + d.height / 2) - (p.top + p.height / 2)) < .5;
        })(),
        compFit: !!comp && scale > 0 && parseFloat(comp.style.left) >= 0 && parseFloat(comp.style.top) >= 0,
        scaled: scales.length === 22 && Math.max(...scales) <= 1.21 && !!wide,
        compDims: comp && { transform: comp.style.transform, left: comp.style.left, top: comp.style.top, offset: [comp.offsetWidth, comp.offsetHeight], box: [comp.parentElement.clientWidth, comp.parentElement.clientHeight], scales } };
    })()`);
    return [r.count === 26 && r.groups.join() === 'components,nodes' && r.noteHasTrust && !r.noteHasLocal && /drop/.test(r.drop) && r.readOnly && r.lower && r.nodeLook && r.compFit && r.scaled && r.audioWide && r.previews.pads === 16 && r.previews.thumbs === 6 && r.previews.line && r.previews.candle && r.previews.code && r.previews.audio === '38%'
      && r.split.grids === 2 && r.split.compNodes === 0 && r.split.nodeComps === 0 && /row/.test(r.split.nodeFlow) && r.split.nodeWide === 0 && r.split.nodeSpans.every(s => s === 'auto'), r];
  });
  await run('library press creates a draft and inserts the selected component', async () => {
    await js(`location.hash = '#studio/library'`); await wait(700);
    await watchImport();
    await js(`document.querySelector('.lib-card[data-group="components"]').click()`); await wait(1800);
    const saved = await saveBoard(), at = await importBox();
    const r = { hash: await js(`location.hash.startsWith('#board/')`), items: saved.items, toast: saved.toast, ...at };
    return [r.hash && r.items === 1 && centeredIn(at.box, at.frame), r];
  });
  await run('library drawer inserts into current board', async () => {
    await js(`document.getElementById('board-library').click()`); await wait(600);
    const before = (await readBoard()).items;
    await watchImport();
    await js(`document.querySelectorAll('#drawer-grid .lib-card[data-group="components"]')[1].click()`);
    await wait(1800);
    const saved = await saveBoard(), at = await importBox();
    const drawer = await js(`document.getElementById('library-drawer').hidden`);
    const drawerW = await js(`document.getElementById('library-drawer').getBoundingClientRect().width`);
    const r = { before, after: saved.items, drawer, drawerW, ...at };
    return [r.before === 1 && r.after === 2 && r.drawer === false && centeredIn(at.box, at.frame, drawerW), r];
  });
  await run('backslash leaves the board alone and brings the studio back, from the wrapper and from inside the board', async () => {
    const key = async () => { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: '\\', code: 'Backslash', text: type === 'keyDown' ? '\\' : undefined, windowsVirtualKeyCode: 220 }); await wait(250); };
    const look = () => js(`(() => { const v = document.getElementById('board-view'); return { only: v.classList.contains('board-only'), bar: getComputedStyle(v.querySelector('.topbar')).display, drawer: getComputedStyle(document.getElementById('library-drawer')).display }; })()`);
    await js(`document.getElementById('board-frame').focus()`); await key();
    const inside = await look();
    await key();
    const back = await look();
    await js(`document.activeElement.blur(); document.body.focus()`);
    await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: '\\\\', bubbles: true }))`); await wait(150);
    const outside = await look();
    await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: '\\\\', bubbles: true }))`); await wait(150);
    const r = { inside, back, outside, last: await look() };
    return [r.inside.only && r.inside.bar === 'none' && r.inside.drawer === 'none' && !r.back.only && r.back.bar !== 'none' && r.outside.only && !r.last.only, r];
  });
  await run('library drawer flows as one continuous grid without section headers', async () => {
    await js(`if (document.getElementById('library-drawer').hidden) document.getElementById('board-library').click()`); await wait(600);
    const r = await js(`(() => {
      const d = document.getElementById('library-drawer'), g = document.getElementById('drawer-grid'), n = document.getElementById('drawer-note'), h = d.querySelector('.drawer-head');
      g.scrollTop = g.scrollHeight;
      const dr = d.getBoundingClientRect(), rects = [...g.querySelectorAll('.lib-card')].map(c => c.getBoundingClientRect());
      const pad = parseFloat(getComputedStyle(g).paddingTop);
      g.scrollTop = 0;
      const heads = [...g.querySelectorAll('.library-section')].filter(el => getComputedStyle(el).display !== 'none').length;
      const groups = [...g.querySelectorAll('.library-group')];
      const boxes = groups.map(k => k.getBoundingClientRect());
      return {
        bottom: dr.bottom - Math.max(...rects.map(x => x.bottom)),
        left: Math.min(...rects.map(x => x.left)) - dr.left,
        note: n.hidden ? null : n.getBoundingClientRect().top - h.getBoundingClientRect().bottom,
        pad, heads, groups: groups.map(x => x.className.replace('library-group library-group-', '')),
        between: boxes.length > 1 ? boxes[1].top - boxes[0].bottom : null,
        within: groups.length ? parseFloat(getComputedStyle(groups[0]).rowGap) : null
      };
    })()`);
    await js(`document.getElementById('drawer-close').click()`); await wait(300);
    const contiguous = r.heads === 0 && r.groups.join() === 'components,nodes' && Math.abs(r.between - r.within) <= 1;
    return [Math.abs(r.bottom - r.pad) <= 1 && Math.abs(r.left - r.pad) <= 1 && (r.note === null || Math.abs(r.note - r.pad) <= 1) && contiguous, r];
  });
  await run('library press creates a draft and inserts the selected node', async () => {
    await navAway('#studio/library');
    await watchImport();
    await js(`document.querySelector('#board-grid .lib-card[data-group="nodes"]').click()`); await wait(1800);
    const saved = await saveBoard(), at = await importBox();
    const r = { hash: await js(`location.hash.startsWith('#board/')`), nodes: saved.nodes, toast: saved.toast, ...at };
    return [r.hash && r.nodes === 1 && centeredIn(at.box, at.frame), r];
  });
  await run('custom library file can be added, versioned, renamed, deleted, and exported', async () => {
    await navAway('#studio/library');
    const r = await js(`(async () => {
      const add = async (text, name) => {
        const dt = new DataTransfer(); dt.items.add(new File([text], name, { type: 'text/html' }));
        const input = document.getElementById('library-file'); input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise(r => setTimeout(r, 900));
        return { toast: document.getElementById('toast').textContent, titles: [...document.querySelectorAll('#board-grid .lib-card .board-title')].map(e => e.textContent) };
      };
      const first = await add(${JSON.stringify(authoredComp('my-widget', 'hi'))}, 'my-widget.html');
      const repeated = await add(${JSON.stringify(authoredComp('my-widget', 'hi'))}, 'my-widget.html');
      const changed = await add(${JSON.stringify(authoredComp('my-widget', 'changed'))}, 'my-widget.html');
      const builtin = await add(await (await fetch('/examples/components/clock.html')).text(), 'clock.html');
      const card = [...document.querySelectorAll('#board-grid .lib-card')].find(c => c.querySelector('.board-title').textContent === 'my-widget');
      card.querySelector('[data-action=rename]').click();
      await new Promise(r => setTimeout(r, 50));
      const inp = card.querySelector('.board-title-edit'); inp.value = 'renamed widget'; inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await new Promise(r => setTimeout(r, 600));
      let captured = null;
      const realCreate = URL.createObjectURL.bind(URL), realClick = HTMLAnchorElement.prototype.click;
      URL.createObjectURL = blob => { captured = blob; return realCreate(blob); };
      HTMLAnchorElement.prototype.click = function () {};
      document.getElementById('backup-all').click();
      for (let i = 0; i < 25 && !captured; i++) await new Promise(r => setTimeout(r, 100));
      URL.createObjectURL = realCreate; HTMLAnchorElement.prototype.click = realClick;
      const backup = captured ? JSON.parse(await captured.text()) : null;
      const lib = backup?.library || [];
      const renamedCard = [...document.querySelectorAll('#board-grid .lib-card')].find(c => c.querySelector('.board-title').textContent === 'renamed widget');
      renamedCard.querySelector('[data-action=trash]').click();
      await new Promise(r => setTimeout(r, 400));
      document.getElementById('confirm-ok').click();
      await new Promise(r => setTimeout(r, 1000));
      const gone = ![...document.querySelectorAll('#board-grid .lib-card .board-title')].some(e => e.textContent === 'renamed widget');
      return {
        added: first.titles.includes('my-widget'), repeated: repeated.toast === 'already in library' && repeated.titles.filter(t => t === 'my-widget').length === 1,
        versioned: changed.titles.includes('my-widget v2'),
        builtinDedup: builtin.toast === 'already in library' && builtin.titles.filter(t => t === 'clock').length === 1 && !builtin.titles.includes('clock v2'),
        renamed: [...document.querySelectorAll('#board-grid .lib-card .board-title')].some(e => e.textContent === 'renamed widget') || gone,
        gone, hasLib: lib.some(e => e.title === 'renamed widget') && lib.some(e => e.title === 'my-widget v2') && lib.every(e => typeof e.source === 'string'),
        backupHasBoards: Array.isArray(backup?.boards)
      };
    })()`);
    return [r.added && r.repeated && r.versioned && r.builtinDedup && r.renamed && r.gone && r.hasLib && r.backupHasBoards, r];
  });
  await run('authored drop on board auto-adds to library without duplicate', async () => {
    await fresh('#studio/drafts'); await until(`!document.getElementById('new-board').hidden`);
    await js(`document.getElementById('new-board').click()`); await until(`document.getElementById('board-frame').contentDocument?.querySelector('scv-patchbay')?.layer`);
    const rect = await js(`(() => { const r = document.getElementById('board-frame').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await js(`window.__authMsgs=[];addEventListener('message',e=>{if(e.data&&e.data.scvShelf===1&&e.data.type==='authored')window.__authMsgs.push(e.data.name)})`);
    const dir = mkdtempSync(join(tmpdir(), 'scv-drag-')), file = join(dir, 'dragged-widget.html');
    writeFileSync(file, authoredComp('dropped-widget', 'drop'));
    try {
      const data = { items: [], files: [file], dragOperationsMask: 1 };
      for (let pass = 0; pass < 2; pass++) {
        for (const type of ['dragEnter', 'dragOver', 'drop']) await send('Input.dispatchDragEvent', { type, x: rect.x, y: rect.y, data });
        await until(`window.__authMsgs.length > ${pass}`); await wait(300); // the library write follows the message
      }
      const r = await js(`(async () => {
        const db = await new Promise((res, rej) => { const r = indexedDB.open('scav-studio', 2); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
        const rows = await new Promise((res, rej) => { const g = db.transaction('library', 'readonly').objectStore('library').getAll(); g.onsuccess = () => res(g.result); g.onerror = () => rej(g.error); });
        db.close();
        return { names: rows.map(r => r.name), msgs: window.__authMsgs };
      })()`);
      return [r.names.filter(n => n === 'dropped-widget').length === 1 && r.msgs.length >= 1, r];
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  await run('workspace backup restores custom library entries', async () => {
    const dropped = await js(`(async () => {
      const backup = { app: 'scav-studio', version: 2, boards: [], library: [{ id: 'lib-restored', group: 'components', name: 'restored', title: 'restored', sub: 'backup', family: 'components:restored', hash: 'abc', version: 1, source: ${JSON.stringify('<!DOCTYPE html>\\n<meta charset="utf-8">\\n<title>restored</title>\\n<template data-scv-comp="restored"><div>ok</div></template>\\n')}, preview: { kind: 'component', css: '', html: '<div>ok</div>' } }] };
      const dt = new DataTransfer(); dt.items.add(new File([JSON.stringify(backup)], 'backup.json', { type: 'application/json' }));
      document.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
      await new Promise(r => setTimeout(r, 900));
      return document.getElementById('toast').textContent;
    })()`);
    await navAway('#studio/library');
    const r = { toast: await js(`document.getElementById('toast').textContent`), titles: await js(`[...document.querySelectorAll('#board-grid .lib-card .board-title')].map(e => e.textContent)`) };
    return [dropped.includes('restored') && r.titles.includes('restored'), { dropped, ...r }];
  });
  await run('clear workspace removes boards and custom library entries', async () => {
    await js(`document.getElementById('clear-workspace').click()`); await wait(200);
    await js(`document.getElementById('confirm-ok').click()`); await wait(900);
    const r = await js(`(async () => {
      const db = await new Promise((res, rej) => { const r = indexedDB.open('scav-studio', 2); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      const counts = await new Promise((res, rej) => { const tx = db.transaction(['boards', 'library'], 'readonly'); const b = tx.objectStore('boards').count(); const l = tx.objectStore('library').count(); let bc, lc; b.onsuccess = () => { bc = b.result; if (lc !== undefined) res({ b: bc, l: lc }); }; l.onsuccess = () => { lc = l.result; if (bc !== undefined) res({ b: bc, l: lc }); }; tx.onerror = () => rej(tx.error); });
      db.close(); return { counts, toast: document.getElementById('toast').textContent };
    })()`);
    return [r.counts.b === 0 && r.counts.l === 0 && r.toast === 'workspace cleared', r];
  });
  await run('missing examples catalog explains the sibling folder', async () => {
    serveCatalog = false;
    await fresh('#studio/library'); await wait(900);
    const r = await js(`({ catalog: !!window.scvExamplesCatalog, cards: document.querySelectorAll('.lib-card').length, title: document.getElementById('empty-title').textContent, text: document.getElementById('empty-text').textContent, note: document.getElementById('library-note').textContent })`);
    serveCatalog = true;
    await reload('#studio/library'); await wait(500);
    return [r.catalog === false && r.cards === 0 && r.title === 'examples not found' && r.text.includes('put examples/ beside index.html') && r.note.includes('put examples/ beside index.html'), r];
  });

  await reset();
  await run('single html drop opens the imported draft', async () => {
    await drop([sampleHtml('MiXeD Case.html')]);
    const r = await js(`({ hash: location.hash, title: document.querySelector('.board-title-display')?.textContent, toast: document.getElementById('toast').textContent })`);
    return [r.hash.startsWith('#board/') && r.title === 'MiXeD Case' && r.toast === 'imported MiXeD Case', r];
  });
  await run('multi-file drops stay on the shelf and import every canvas', async () => {
    await js(`location.hash = '#studio/drafts'`);
    await wait(700);
    await drop([sampleHtml('multi 0.html'), sampleHtml('multi 1.html')]);
    const r = await js(`({ hash: location.hash, toast: document.getElementById('toast').textContent, titles: [...document.querySelectorAll('.board-card .board-title')].map(e => e.textContent) })`);
    return [r.hash === '#studio/drafts' && r.toast === 'processed 2 files' && r.titles.includes('multi 0') && r.titles.includes('multi 1'), r];
  });
  await run('import picker opens a single canvas', async () => {
    const r = await js(`(async () => {
      const dt = new DataTransfer(); dt.items.add(new File(['<html data-scv-runtime="2.0.0"><body><scv-patchbay></scv-patchbay></body></html>'], 'picked canvas.html', { type: 'text/html' }));
      const input = document.getElementById('import-file'); input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise(res => setTimeout(res, 800));
      return { hash: location.hash, title: document.querySelector('.board-title-display')?.textContent };
    })()`);
    return [r.hash.startsWith('#board/') && r.title === 'picked canvas', r];
  });

  await reset();
  await run('unknown files are rejected with one error toast', async () => {
    await drop([
      { name: 'notes.txt', type: 'text/plain', body: JSON.stringify('just notes') },
      { name: 'random.html', type: 'text/html', body: JSON.stringify('<html><body><p>not a board</p></body></html>') },
      { name: 'random.json', type: 'application/json', body: JSON.stringify('{"hello":1}') }
    ]);
    const r = await js(`({ toast: document.getElementById('toast').textContent, error: document.getElementById('toast').classList.contains('error'), success: document.getElementById('toast').classList.contains('success'), cards: document.querySelectorAll('.board-card').length })`);
    return [r.toast === 'not a scavenger board or backup' && r.error && !r.success && r.cards === 0, r];
  });
  await run('lax shape check accepts quine, canvas and publish', async () => {
    const shaped = (name, body) => ({ name, type: 'text/html', body: JSON.stringify(body) });
    await drop([
      shaped('quine.html', '<html data-scv-runtime="2.0.0"><body><script id="scv-studio"></script><scv-patchbay></scv-patchbay></body></html>'),
      shaped('canvas.html', '<html data-scv-runtime="2.0.0"><body><script id="scv-canvas"></script><scv-patchbay></scv-patchbay></body></html>'),
      shaped('publish.html', '<html data-scv-runtime="2.0.0"><body><scv-patchbay></scv-patchbay></body></html>')
    ]);
    const r = await js(`({ hash: location.hash, toast: document.getElementById('toast').textContent, titles: [...document.querySelectorAll('.board-card .board-title')].map(e => e.textContent) })`);
    return [r.hash === '#studio/drafts' && r.toast === 'processed 3 files' && ['quine', 'canvas', 'publish'].every(n => r.titles.includes(n)), r];
  });
  await reset();
  await run('drops over the embedded board are ignored', async () => {
    const r = await js(`(async () => {
      const dt = new DataTransfer(); dt.items.add(new File(['<html data-scv-runtime="2.0.0"><body><scv-patchbay></scv-patchbay></body></html>'], 'over-board.html', { type: 'text/html' }));
      const target = document.querySelector('.board-frame-wrap');
      const over = new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt });
      target.dispatchEvent(over);
      target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
      await new Promise(res => setTimeout(res, 500));
      return { prevented: over.defaultPrevented, cards: document.querySelectorAll('.board-card').length, toast: document.getElementById('toast').textContent };
    })()`);
    return [!r.prevented && r.cards === 0 && r.toast === '', r];
  });
  await run('ctrl/cmd+o opens the quick import picker', async () => {
    const r = await js(`(() => {
      const input = document.getElementById('quick-import-file'); let picks = 0;
      input.click = () => { picks++; };
      const ctrl = new KeyboardEvent('keydown', { key: 'o', ctrlKey: true, bubbles: true, cancelable: true });
      document.dispatchEvent(ctrl);
      const meta = new KeyboardEvent('keydown', { key: 'O', metaKey: true, bubbles: true, cancelable: true });
      document.dispatchEvent(meta);
      return { picks, prevented: ctrl.defaultPrevented && meta.defaultPrevented, accept: input.getAttribute('accept') };
    })()`);
    return [r.picks === 2 && r.prevented && r.accept.includes('.html') && r.accept.includes('.json'), r];
  });

  await reset();
  await run('shelf and board renames preserve case and commit on Enter', async () => {
    await drop([sampleHtml('Original Name.html')]);
    await wait(900);
    await js(`location.hash = '#studio/drafts'`);
    await wait(700);
    await js(`document.querySelector('.board-card [data-action=rename]').click()`);
    const r = await js(`(async () => {
      const input = document.querySelector('.board-title-edit'); input.value = 'Shelf ReNaMe';
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await new Promise(res => setTimeout(res, 400));
      const shelf = [...document.querySelectorAll('.board-card .board-title')].map(e => e.textContent);
      document.querySelector('.board-card').click();
      await new Promise(res => setTimeout(res, 900));
      document.getElementById('board-title-display').click();
      const title = document.getElementById('board-title'); title.value = 'Board MiXeD';
      title.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await new Promise(res => setTimeout(res, 400));
      return { shelf, display: document.getElementById('board-title-display').textContent };
    })()`);
    return [r.shelf.join() === 'Shelf ReNaMe' && r.display === 'Board MiXeD', r];
  });
  await run('rapid shelf renders keep the latest search state', async () => {
    const r = await js(`(async () => {
      const search = document.getElementById('shelf-search'); location.hash = '#studio/drafts';
      await new Promise(res => setTimeout(res, 700));
      search.value = 'nope'; search.dispatchEvent(new Event('input', { bubbles: true })); search.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(res => setTimeout(res, 300));
      const empty = !document.getElementById('shelf-empty').hidden;
      search.value = ''; search.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(res => setTimeout(res, 300));
      return { empty, cards: document.querySelectorAll('.board-card').length };
    })()`);
    return [r.empty && r.cards === 1, r];
  });
  await run('board cards are keyboard focusable and Enter opens them', async () => {
    const r = await js(`(async () => {
      const card = document.querySelector('.board-card'); const tab = card.tabIndex;
      card.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await new Promise(res => setTimeout(res, 900));
      return { tab, hash: location.hash };
    })()`);
    return [r.tab === 0 && r.hash.startsWith('#board/'), r];
  });
  await run('board frame is sandboxed and loaded from srcdoc', async () => {
    const r = await js(`(() => { const f = document.getElementById('board-frame'); const src = f.getAttribute('srcdoc') || '';
      return { sandbox: f.getAttribute('sandbox'), srcdoc: f.hasAttribute('srcdoc'), src: f.getAttribute('src'), blocked: f.contentDocument === null, bridge: src.includes('scvShelf'), patchbay: src.includes('<scv-patchbay>') }; })()`);
    return [r.sandbox === 'allow-scripts allow-downloads' && r.srcdoc && r.src === null && r.blocked && r.bridge && r.patchbay, r];
  });
  await run('export frames are sandboxed srcdoc frames', async () => {
    const r = await js(`(async () => {
      location.hash = '#studio/drafts';
      await new Promise(res => setTimeout(res, 700));
      const seen = [], append = document.body.appendChild.bind(document.body);
      document.body.appendChild = el => { if (el.classList?.contains('export-frame')) seen.push(el); return append(el); };
      document.querySelector('.board-card [data-action=download]').click();
      await new Promise(res => setTimeout(res, 150));
      const mode = document.querySelector('#export-dialog button[data-mode=quine]');
      if (mode) mode.click();
      await new Promise(res => setTimeout(res, 700));
      document.body.appendChild = append;
      return { frames: seen.map(f => ({ sandbox: f.getAttribute('sandbox'), srcdoc: f.hasAttribute('srcdoc'), src: f.getAttribute('src') })), toast: document.getElementById('toast').textContent };
    })()`);
    const f = r.frames?.[0] || {};
    return [r.frames?.length === 1 && f.sandbox === 'allow-scripts' && f.srcdoc === true && f.src === null && r.toast === 'downloaded quine', r];
  });

  await reset();
  await run('bookmarklet dialog link carries the fetched kernel and buttons share one template', async () => {
    const r = await js(`({ dialog: document.getElementById('bm-link').getAttribute('href') || '', fallback: document.getElementById('bm-fallback').hidden, buttons: [...document.querySelectorAll('[data-bm-button]')].every(b => !!b.querySelector('.bm-word') && !!b.querySelector('svg use')) })`);
    return [r.dialog.startsWith('javascript:') && r.fallback && r.buttons, { dialog: r.dialog.slice(0, 18), fallback: r.fallback, buttons: r.buttons }];
  });
  await run('dialog bookmarklet click launches the kernel', async () => {
    await js(`document.getElementById('studio-bookmarklet').click()`);
    await wait(250);
    const rect = await js(`(() => { const r = document.getElementById('bm-link').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    await wait(1100);
    const r = await js(`({ kernel: !!window.$kernel, bmOpen: document.getElementById('bm-dialog').open })`);
    await js(`if (document.getElementById('bm-dialog').open) document.getElementById('bm-done').click()`);
    return [r.kernel === true, r];
  });
  await run('bm-done closes the dialog', async () => {
    await js(`document.getElementById('studio-bookmarklet').click()`);
    await wait(150);
    await js(`document.getElementById('bm-done').click()`);
    const open = await js(`document.getElementById('bm-dialog').open`);
    return [open === false, open];
  });
  await run('quest button mirrors the bookmarklet button with its own icon', async () => {
    const r = await js(`(() => {
      const bm = document.getElementById('empty-bm'), q = document.getElementById('empty-quests');
      const box = e => e.getBoundingClientRect(), style = e => { const s = getComputedStyle(e); return { cls: e.className, bg: s.backgroundColor, display: s.display }; };
      return { bm: style(bm), q: style(q), word: q.querySelector('.bm-word').textContent, label: q.getAttribute('aria-label'), icon: q.querySelector('svg use').getAttribute('href'),
        bmIcon: bm.querySelector('svg use').getAttribute('href'), right: Math.round(box(q).x) >= Math.round(box(bm).right),
        sameY: Math.abs(box(q).y - box(bm).y) < 2, topHidden: document.getElementById('studio-quests').hidden === document.getElementById('studio-bookmarklet').hidden };
    })()`);
    return [r.bm.cls === r.q.cls && r.bm.bg === r.q.bg && r.bm.display === r.q.display && r.word === 'get quests' && r.label === 'get quests' && r.icon === '#quest-pulse' && r.bmIcon === '#bm-star' && r.right && r.sameY && r.topHidden, r];
  });
  await run('board has a matching get quests button and opens the dialog', async () => {
    const r = await js(`(() => {
      const bm = document.getElementById('board-bookmarklet'), q = document.getElementById('board-quests');
      const a = getComputedStyle(bm), b = getComputedStyle(q);
      return { cls: q.className === bm.className, bg: b.backgroundColor === a.backgroundColor, word: q.querySelector('.bm-word').textContent,
        label: q.getAttribute('aria-label'), icon: q.querySelector('svg use').getAttribute('href'), right: q.getBoundingClientRect().x >= bm.getBoundingClientRect().right,
        data: q.hasAttribute('data-quest-button'), bmData: bm.hasAttribute('data-bm-button') };
    })()`);
    await js(`document.getElementById('board-quests').click()`);
    const open = await js(`document.getElementById('quest-dialog').open`);
    await js(`document.getElementById('quest-done').click()`);
    return [r.cls && r.bg && r.word === 'get quests' && r.label === 'get quests' && r.icon === '#quest-pulse' && r.right && r.data && r.bmData && open === true, { ...r, open }];
  });
  await run('button labels sit slightly above center and icons stay put', async () => {
    const r = await js(`(() => {
      const ids = ['empty-bm', 'empty-quests', 'studio-bookmarklet', 'studio-quests'], was = ids.map(id => document.getElementById(id).hidden);
      ids.forEach(id => { document.getElementById(id).hidden = false; });
      const out = ids.map(id => {
        const el = document.getElementById(id), b = el.getBoundingClientRect(), word = el.querySelector('.bm-word');
        const range = document.createRange(); range.selectNodeContents(word.firstChild); const wt = range.getBoundingClientRect();
        const it = el.querySelector('svg').getBoundingClientRect();
        return { id, word: +((wt.y + wt.height / 2) - (b.y + b.height / 2)).toFixed(2), icon: +((it.y + it.height / 2) - (b.y + b.height / 2)).toFixed(2) };
      });
      ids.forEach((id, i) => { document.getElementById(id).hidden = was[i]; });
      return out;
    })()`);
    return [r.every(x => x.word <= -.5 && x.word >= -1.5 && Math.abs(x.icon) < .5), r];
  });
  await run('quest shimmer mirrors bookmarklet phase and direction', async () => {
    const r = await js(`(() => {
      const pick = sel => { const el = document.querySelector(sel), a = el.getAnimations()[0], wasTime = a.currentTime, wasRunning = a.playState === 'running'; a.pause(); return { el, a, wasTime, wasRunning }; };
      const bm = pick('#empty-bm .bm-word'), q = pick('#empty-quests .bm-word');
      const sample = ms => { bm.a.currentTime = ms; q.a.currentTime = ms;
        return { bm: { name: bm.a.animationName, pos: parseFloat(getComputedStyle(bm.el).backgroundPosition) },
          q: { name: q.a.animationName, pos: parseFloat(getComputedStyle(q.el).backgroundPosition) } }; };
      const at100 = sample(10000 / 3), at125 = sample(12500 / 3);
      [bm, q].forEach(x => { x.a.currentTime = x.wasTime; if (x.wasRunning) x.a.play(); });
      return { at100, at125, boardBm: getComputedStyle(document.querySelector('#board-bookmarklet .bm-word')).animationName,
        boardQuest: getComputedStyle(document.querySelector('#board-quests .bm-word')).animationName };
    })()`);
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    const reduced = await js(`({ bm: getComputedStyle(document.querySelector('#empty-bm .bm-word')).animationName,
      q: getComputedStyle(document.querySelector('#empty-quests .bm-word')).animationName })`);
    await send('Emulation.setEmulatedMedia', { features: [] });
    const near = (a, b) => Math.abs(a - b) < 1, mirrored = s => s.bm.name === 'bm-shimmer' && s.q.name === 'bm-shimmer-mirror' && near(s.bm.pos + s.q.pos, 100);
    return [mirrored(r.at100) && mirrored(r.at125) && near(r.at100.bm.pos, 100) && near(r.at125.bm.pos, 125)
      && r.boardBm === 'bm-shimmer' && r.boardQuest === 'bm-shimmer-mirror'
      && reduced.bm === 'none' && reduced.q === 'none', { ...r, reduced }];
  });
  await run('quest buttons do not inherit bookmarklet drag data', async () => {
    const r = await js(`(() => { const dt = new DataTransfer();
      document.getElementById('board-quests').dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt, clientX: 100, clientY: 100 }));
      document.getElementById('board-quests').dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
      return { uri: dt.getData('text/uri-list'), text: dt.getData('text/plain') }; })()`);
    return [r.uri === '' && r.text === '', r];
  });
  await run('studio get buttons collapse to icons at staggered widths', async () => {
    const words = `({ bm: getComputedStyle(document.querySelector('#empty-bm .bm-word')).display, q: getComputedStyle(document.querySelector('#empty-quests .bm-word')).display })`;
    await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 640, deviceScaleFactor: 1, mobile: false });
    await wait(120);
    const at360 = await js(words);
    await send('Emulation.setDeviceMetricsOverride', { width: 300, height: 640, deviceScaleFactor: 1, mobile: false });
    await wait(120);
    const at300 = await js(words);
    await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
    await wait(120);
    return [at360.bm === 'block' && at360.q === 'none' && at300.bm === 'none' && at300.q === 'none', { at360, at300 }];
  });
  await run('board get buttons collapse to icons at staggered widths', async () => {
    const words = `({ bm: getComputedStyle(document.querySelector('#board-bookmarklet .bm-word')).display, q: getComputedStyle(document.querySelector('#board-quests .bm-word')).display })`;
    await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
    await wait(120);
    const at1200 = await js(words);
    await send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
    await wait(120);
    const at1100 = await js(words);
    await send('Emulation.setDeviceMetricsOverride', { width: 768, height: 640, deviceScaleFactor: 1, mobile: false });
    await wait(120);
    const layout = await js(`(() => {
      const studio = document.getElementById('studio-view'), board = document.getElementById('board-view');
      const sb = studio.hidden, bb = board.hidden; studio.hidden = true; board.hidden = false;
      const box = s => document.querySelector(s).getBoundingClientRect();
      const bm = box('#board-bookmarklet'), q = box('#board-quests'), dl = box('#board-download'), sv = box('#board-save'), title = box('.board-title-wrap');
      const hit = (a, b) => a.x < b.right && b.x < a.right && a.y < b.bottom && b.y < a.bottom;
      const overlaps = hit(bm, q) || hit(q, dl) || hit(dl, sv) || hit(title, bm);
      studio.hidden = sb; board.hidden = bb;
      return overlaps;
    })()`);
    await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
    await wait(120);
    return [at1200.bm === 'none' && at1200.q === 'block' && at1100.bm === 'none' && at1100.q === 'none' && layout === false, { at1200, at1100, layout }];
  });
  await run('quest dialog explains setup with numbered steps and this origin', async () => {
    await js(`document.getElementById('empty-quests').click()`);
    await wait(150);
    const r = await js(`(() => { const d = document.getElementById('quest-dialog'), steps = [...d.querySelectorAll('.step')];
      return { open: d.open, cls: d.className, title: document.getElementById('quest-dialog-title').textContent,
        nums: steps.map(s => s.querySelector('.n').textContent), paired: steps.every(s => s.querySelector('.dialog-long') && s.querySelector('.dialog-short')),
        guide: steps.map(s => s.textContent).join(' '), noCode: !steps.some(s => s.querySelector('code')),
        command: d.querySelector('#quest-command').textContent, copy: !!d.querySelector('#quest-copy'),
        download: d.querySelector('#quest-download').getAttribute('download'), href: d.querySelector('#quest-download').getAttribute('href'),
        backdrop: !document.getElementById('dialog-backdrop').hidden };
    })()`);
    await js(`document.getElementById('quest-done').click()`);
    const closed = await js(`document.getElementById('quest-dialog').open === false`);
    const expected = `node quests.mjs --allow-origin '${base}'`;
    const guided = /bookmarklet/.test(r.guide) && /quest selector/.test(r.guide) && /quest node/.test(r.guide) && !/wire/i.test(r.guide) && r.noCode;
    return [r.open && closed && r.cls === 'studio-dialog' && r.title === 'quests' && r.nums.join('') === '123' && r.paired && guided && r.command === expected && r.copy && r.download === 'quests.mjs' && r.href === 'quests.mjs' && r.backdrop, { ...r, closed, guided }];
  });
  await run('quest copy button copies the command', async () => {
    await js(`window.__copied = ''; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async t => { window.__copied = t; } } });
      document.getElementById('empty-quests').click(); document.getElementById('quest-copy').click()`);
    await wait(250);
    const r = await js(`({ copied: window.__copied, toast: document.getElementById('toast').textContent })`);
    await js(`document.getElementById('quest-done').click()`);
    return [r.copied === `node quests.mjs --allow-origin '${base}'` && r.toast === 'command copied', r];
  });
  await run('quest download button fetches quests.mjs directly', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'scv-quest-dl-'));
    try {
      await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: dir });
      questFetches = 0;
      await js(`document.getElementById('empty-quests').click(); document.getElementById('quest-download').click()`);
      for (let i = 0; i < 80 && !(readdirSync(dir).includes('quests.mjs') && readFileSync(join(dir, 'quests.mjs'), 'utf8').includes('QuestEngine')); i++) await wait(100); // the file lands when chrome finishes writing it
      const files = readdirSync(dir), source = files.includes('quests.mjs') ? readFileSync(join(dir, 'quests.mjs'), 'utf8') : '';
      const r = { fetches: questFetches, files, hasEngine: source.includes('QuestEngine'), toast: await js(`document.getElementById('toast').textContent`) };
      await js(`document.getElementById('quest-done').click()`);
      return [r.fetches === 1 && files.includes('quests.mjs') && r.hasEngine && r.toast === 'quests.mjs downloaded', r];
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  await run('both dialogs open with a short tool explainer', async () => {
    const read = id => `(() => { const e = document.querySelector('#${id} .dialog-intro'); return { first: e === e.parentElement.firstElementChild,
      long: e.querySelector('.dialog-long').textContent, short: e.querySelector('.dialog-short').textContent }; })()`;
    await js(`document.getElementById('studio-bookmarklet').click()`);
    const bm = await js(read('bm-dialog'));
    await js(`document.getElementById('bm-done').click()`);
    await js(`document.getElementById('empty-quests').click()`);
    const quests = await js(read('quest-dialog'));
    await js(`document.getElementById('quest-done').click()`);
    return [bm.first && /kernel/.test(bm.long) && /harvest/.test(bm.long) && /any website/.test(bm.short)
      && quests.first && /data from a page/.test(quests.long) && /channels/.test(quests.long) && /patchbay/.test(quests.short), { bm, quests }];
  });
  await run('quest code block matches drag link height and intro matches step text', async () => {
    const style = `e => { const s = getComputedStyle(e); return { font: s.fontSize, lh: s.lineHeight, color: s.color, family: s.fontFamily }; }`;
    await js(`document.getElementById('empty-bm').click()`);
    const bm = await js(`(() => { const s = ${style}; return { linkH: document.getElementById('bm-link').getBoundingClientRect().height,
      intro: s(document.querySelector('#bm-dialog .dialog-intro .dialog-long')), step: s(document.querySelector('#bm-dialog .step .dialog-long')) }; })()`);
    await js(`document.getElementById('bm-done').click()`);
    await js(`document.getElementById('empty-quests').click()`);
    const q = await js(`(() => { const s = ${style}, cmd = document.getElementById('quest-command'), cb = cmd.getBoundingClientRect();
      const range = document.createRange(); range.selectNodeContents(cmd.firstChild); const tb = range.getBoundingClientRect();
      const leftGap = tb.left - cb.left, topGap = tb.top - cb.top, bottomGap = cb.bottom - tb.bottom;
      return { cmdH: cb.height, cmdFont: parseFloat(s(cmd).font), leftGap, topGap, bottomGap,
        intro: s(document.querySelector('#quest-dialog .dialog-intro .dialog-long')),
        step: s(document.querySelector('#quest-dialog .step .dialog-long')) }; })()`);
    await js(`document.getElementById('quest-done').click()`);
    const same = (a, b) => a.font === b.font && a.lh === b.lh && a.color === b.color && a.family === b.family;
    return [Math.abs(bm.linkH - q.cmdH) < 1.5 && q.cmdFont >= 14 && Math.abs(q.leftGap - q.topGap) < 1.5
      && Math.abs(q.leftGap - q.bottomGap) < 1.5 && same(bm.intro, bm.step) && same(q.intro, q.step), { bm, q }];
  });
  await run('step numbers align with the full text block and notes flow inline', async () => {
    const measure = id => `(() => {
      const d = document.getElementById('${id}');
      const steps = [...d.querySelectorAll('.step')].map(s => {
        const n = s.querySelector('.n').getBoundingClientRect(), t = s.querySelector('.dialog-long').getBoundingClientRect();
        return Math.abs((t.top + t.height / 2) - (n.top + n.height / 2));
      });
      const g = d.querySelector('.dialog-notes'), notes = [...g.querySelectorAll('.dialog-note')], hidden = notes.map(n => n.hidden);
      notes.forEach(n => { n.hidden = false; });
      const inline = notes.every(n => getComputedStyle(n).display === 'inline');
      const spaced = notes.slice(1).every((n, i) => notes[i].nextSibling?.nodeType === 3 && notes[i].nextSibling.textContent === ' ');
      const br = !!g.querySelector('br'), newline = /\\n/.test(g.textContent);
      notes.forEach((n, i) => { n.hidden = hidden[i]; });
      return { steps, inline, spaced, br, newline };
    })()`;
    await js(`document.getElementById('empty-bm').click()`);
    const bm = await js(measure('bm-dialog'));
    await js(`document.getElementById('bm-done').click()`);
    await js(`document.getElementById('empty-quests').click()`);
    const quests = await js(measure('quest-dialog'));
    await js(`document.getElementById('quest-done').click()`);
    const clean = r => r.inline && r.spaced && !r.br && !r.newline && r.steps.every(d => d < .75);
    return [clean(bm) && clean(quests), { bm, quests }];
  });
  await run('drag chip styling lives in css, only transform stays inline', async () => {
    await js(`window.matchMedia = q => ({ matches: q.includes('pointer: fine'), media: q, addListener() {}, removeListener() {} })`);
    const r = await js(`(() => {
      const el = document.getElementById('studio-bookmarklet'); const dt = new DataTransfer();
      el.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt, clientX: 200, clientY: 150 }));
      const chip = document.querySelector('.bm-drag-chip'); const s = chip && getComputedStyle(chip);
      const out = chip && { inline: chip.getAttribute('style'), position: s.position, padding: s.padding, background: s.backgroundColor, color: s.color, font: s.font, z: s.zIndex };
      el.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
      return { out, left: !!document.querySelector('.bm-drag-chip') };
    })()`);
    const c = r.out || {};
    return [!r.left && /^transform:/.test(c.inline || '') && c.position === 'fixed' && c.z === '99999' && c.background === 'rgb(27, 28, 28)' && c.color === 'rgb(138, 182, 187)', r];
  });

  await run('export frame and copy buffer styles come from css classes', async () => {
    const r = await js(`(() => { const pick = (el, props) => { const s = getComputedStyle(el), o = {}; props.forEach(p => o[p] = s[p]); return o; };
      const frame = document.createElement('iframe'); frame.className = 'export-frame'; document.body.append(frame);
      const ta = document.createElement('textarea'); ta.className = 'copy-buffer'; document.body.append(ta);
      const out = { frame: pick(frame, ['position', 'left', 'top', 'width', 'height', 'borderTopWidth', 'opacity', 'pointerEvents']), ta: pick(ta, ['position', 'opacity']) };
      const dash = document.querySelector('.fdash'); if (dash) { out.dash = getComputedStyle(dash).display; dash.hidden = true; out.hidden = getComputedStyle(dash).display; dash.hidden = false; }
      frame.remove(); ta.remove(); return out; })()`);
    return [r.frame.position === 'fixed' && r.frame.left === '-9999px' && r.frame.width === '1px' && r.frame.borderTopWidth === '0px' && r.frame.opacity === '0' && r.frame.pointerEvents === 'none' && r.ta.position === 'fixed' && r.ta.opacity === '0' && r.dash === 'inline' && r.hidden === 'none', r];
  });

  await reset();
  await run('a stalled save keeps the saving state until confirmation', async () => {
    await drop([sampleHtml('Save Timeout.html')]);
    await wait(900);
    const started = await js(`(async () => {
      // the sandboxed frame's postMessage can't be patched from here, so use a same-origin source
      const board = document.getElementById('board-frame'), decoy = document.createElement('iframe');
      document.body.appendChild(decoy);
      const w = decoy.contentWindow; w.postMessage = () => {};
      Object.defineProperty(board, 'contentWindow', { configurable: true, get: () => w });
      window.dispatchEvent(new MessageEvent('message', { data: { scvShelf: 1, type: 'ready' }, source: w }));
      window.dispatchEvent(new MessageEvent('message', { data: { scvShelf: 1, type: 'dirty' }, source: w }));
      await new Promise(res => setTimeout(res, 100));
      document.getElementById('board-save').click();
      await new Promise(res => setTimeout(res, 50));
      const label = document.getElementById('board-save-label').textContent;
      delete board.contentWindow; decoy.remove();
      return label;
    })()`);
    await wait(4300);
    const after = await js(`({ label: document.getElementById('board-save-label').textContent, disabled: document.getElementById('board-save').disabled })`);
    return [started === 'saving...' && after.label === 'saving...' && after.disabled === true, { started, after }];
  });
  await reset();
  await run('dirty save queues both requests and settles cleanly', async () => {
    await drop([sampleHtml('Save Queue.html')]);
    await wait(900);
    const r = await js(`(async () => {
      const board = document.getElementById('board-frame'), decoy = document.createElement('iframe');
      document.body.appendChild(decoy);
      const w = decoy.contentWindow, tokens = [];
      w.postMessage = m => { if (m?.scvShelf === 'save' && m.kind === 'quine') tokens.push(m.token); };
      Object.defineProperty(board, 'contentWindow', { configurable: true, get: () => w });
      let replies = 0;
      const count = e => { if (e.data?.scvShelf === 1 && e.data.type === 'saved') replies++; };
      addEventListener('message', count);
      window.dispatchEvent(new MessageEvent('message', { data: { scvShelf: 1, type: 'ready' }, source: w }));
      window.dispatchEvent(new MessageEvent('message', { data: { scvShelf: 1, type: 'dirty' }, source: w }));
      await new Promise(res => setTimeout(res, 100));
      const label = document.getElementById('board-save-label').textContent;
      const btn = document.getElementById('board-save'); btn.click(); btn.disabled = false; btn.click();
      await new Promise(res => setTimeout(res, 50));
      const id = decodeURIComponent(location.hash.split('/').pop());
      for (const token of tokens) {
        window.dispatchEvent(new MessageEvent('message', { data: { scvShelf: 1, type: 'saved', id, token, kind: 'quine', blob: new Blob(['<html></html>'], { type: 'text/html' }) }, source: w }));
        await new Promise(res => setTimeout(res, 100));
      }
      await new Promise(res => setTimeout(res, 1500));
      removeEventListener('message', count);
      const out = { label, posts: tokens.length, replies, after: document.getElementById('board-save-label').textContent, disabled: btn.disabled, toast: document.getElementById('toast').textContent };
      delete board.contentWindow; decoy.remove();
      return out;
    })()`);
    return [r.label === 'unsaved' && r.posts === 2 && r.replies === 2 && r.after === 'saved' && r.disabled === true && r.toast === 'saved', r];
  });
  await reset();
  await run('forged save replies cannot write boards', async () => {
    await drop([sampleHtml('victim.html'), sampleHtml('open board.html')]);
    await wait(900);
    const r = await js(`(async () => {
      const cards = [...document.querySelectorAll('.board-card')], cardOf = t => cards.find(c => c.querySelector('.board-title').textContent === t);
      const victimId = cardOf('victim').dataset.id, openId = cardOf('open board').dataset.id;
      const read = id => new Promise((res, rej) => {
        const open = indexedDB.open('scav-studio', 2);
        open.onsuccess = () => { const db = open.result, g = db.transaction('boards', 'readonly').objectStore('boards').get(id);
          g.onsuccess = async () => { const rec = g.result; db.close(); res(rec && { id: rec.id, text: await rec.blob.text() }); };
          g.onerror = () => rej(g.error); };
        open.onerror = () => rej(open.error);
      });
      const beforeVictim = await read(victimId);
      cardOf('open board').click();
      await new Promise(r => setTimeout(r, 1000));
      const beforeOpen = await read(openId), target = document.getElementById('board-frame').contentWindow;
      const forged = (id, token) => window.dispatchEvent(new MessageEvent('message', { data: { scvShelf: 1, type: 'saved', id, token, blob: new Blob(['<html>pwned</html>'], { type: 'text/html' }) }, source: target }));
      forged(victimId, 'forged'); forged(openId, 'forged');
      window.dispatchEvent(new MessageEvent('message', { data: { scvShelf: 1, type: 'error', token: 'forged', message: 'pwned' }, source: target }));
      await new Promise(r => setTimeout(r, 500));
      return { beforeVictim, afterVictim: await read(victimId), beforeOpen, afterOpen: await read(openId), toast: document.getElementById('toast').textContent };
    })()`);
    return [r.beforeVictim?.text === r.afterVictim?.text && r.beforeOpen?.text === r.afterOpen?.text && r.toast !== 'saved' && r.toast !== 'pwned', r];
  });

  // an embedding host: storage, frame, rail, tabs, catalog
  await send('Page.navigate', { url: `${base}/host.html` }); await until(`document.querySelectorAll('.board-card').length && document.querySelector('#rail-tabs [data-tab=assets]')`);
  await run('host: no hash opens the shelf on the host boards, with its rail section and tab', async () => {
    const r = await js(`({ studio: !document.getElementById('studio-view').hidden, cards: [...document.querySelectorAll('.board-card .board-title')].map(e => e.textContent).join(), host: document.getElementById('host-link')?.textContent, assets: document.querySelector('#rail-tabs [data-tab=assets]')?.textContent, hostActive: document.getElementById('host-link').classList.contains('active') })`);
    return [r.studio && r.cards === 'first' && /elsewhere/.test(r.host) && r.assets === 'assets 3' && !r.hostActive, r];
  });
  await run('host: a host tab owns the shelf at #studio/<id>', async () => {
    await js(`location.hash = '#studio/assets'`); await until(`document.getElementById('asset-view')`);
    const r = await js(`({ view: document.getElementById('asset-view')?.textContent, title: document.getElementById('shelf-title').textContent, active: document.querySelector('#rail-tabs [data-tab=assets]').classList.contains('active'), drafts: document.querySelector('.rail .tab[data-tab=drafts]').classList.contains('active'), newBoard: document.getElementById('new-board').hidden, rendered: __host.rendered })`);
    return [r.view === 'assets here' && r.title === 'assets' && r.active && !r.drafts && r.newBoard && r.rendered === 1, r];
  });
  await run('host: catalog entries with a section get their own library section first', async () => {
    await js(`location.hash = '#studio/library'`); await until(`document.querySelectorAll('.library-section').length >= 3`);
    const r = await js(`[...document.querySelectorAll('.library-section')].map(h => h.textContent).join()`);
    return [r === 'hosted,components,nodes', r];
  });
  await run('host: a new board takes the host id, opens unsandboxed through the page hook', async () => {
    await js(`location.hash = '#studio/drafts'`); await until(`!document.getElementById('new-board').hidden`);
    await js(`document.getElementById('new-board').click()`); await until(`document.getElementById('board-frame').contentDocument?.querySelector('scv-patchbay')?.layer && __host.puts.length`);
    const r = await js(`({ hash: location.hash, sandbox: document.getElementById('board-frame').hasAttribute('sandbox'), meta: document.getElementById('board-frame').contentDocument?.querySelector('meta[name=host-page]')?.content, put: __host.puts.map(p => p.id).join(), pages: __host.pages })`);
    return [r.hash === '#board/host-untitled-board-1' && !r.sandbox && r.meta === 'host-untitled-board-1' && r.put === 'host-untitled-board-1' && r.pages === 1, r];
  });
  await run('host: a board that keeps itself saved clears unsaved, and is saved once more on the way out', async () => {
    const label = () => js(`document.getElementById('board-save-label').textContent`);
    await js(`(() => { const d = document.getElementById('board-frame').contentDocument; const it = d.createElement('scv-item'); it.style.cssText = 'left:10px;top:10px'; it.innerHTML = '<b data-scv-id="z">z</b>'; d.querySelector('scv-patchbay').append(it); return 1; })()`); await until(`document.getElementById('board-save-label').textContent === 'unsaved'`);
    const dirtyLabel = await label();
    await js(`document.getElementById('board-frame').contentWindow.eval("parent.postMessage({ scvShelf: 1, type: 'clean' }, '*')")`); await until(`document.getElementById('board-save-label').textContent === 'saved'`);
    const cleanLabel = await label(), before = await js(`__host.puts.length`);
    await js(`location.hash = '#studio/drafts'`); await until(`!document.getElementById('studio-view').hidden && __host.puts.length > ${before}`);
    const last = await js(`__host.puts.at(-1)`);
    return [dirtyLabel === 'unsaved' && cleanLabel === 'saved' && last.id === 'host-untitled-board-1' && /data-scv-id="z"/.test(last.html || '') && (await js(`__host.puts.length`)) === before + 1, { dirtyLabel, cleanLabel, before, last: last && last.id }];
  });
  await run('host: a self-saving board left right after an edit is saved quietly, never asked about', async () => {
    await js(`document.getElementById('board-frame').__stale = true; location.hash = '#board/host-untitled-board-1'`); await until(`!document.getElementById('board-frame').__stale && document.getElementById('board-frame').contentDocument?.querySelector('scv-patchbay')?.layer`);
    await js(`document.getElementById('board-frame').contentWindow.eval("parent.postMessage({ scvShelf: 1, type: 'clean' }, '*')")`); await until(`document.getElementById('board-save-label').textContent === 'saved'`);
    const before = await js(`__host.puts.length`);
    await js(`(() => { const d = document.getElementById('board-frame').contentDocument; const it = d.createElement('scv-item'); it.style.cssText = 'left:40px;top:40px'; it.innerHTML = '<b data-scv-id="q">q</b>'; d.querySelector('scv-patchbay').append(it); return 1; })()`); await until(`document.getElementById('board-save-label').textContent === 'unsaved'`);
    const dirtyLabel = await js(`document.getElementById('board-save-label').textContent`);
    await js(`location.hash = '#studio/drafts'`); await until(`document.querySelector('dialog.studio-dialog[open]') || (!document.getElementById('studio-view').hidden && __host.puts.length > ${before})`);
    const r = await js(`({ asked: !!document.querySelector('dialog.studio-dialog[open]'), shelf: !document.getElementById('studio-view').hidden, last: __host.puts.at(-1), n: __host.puts.length })`);
    return [dirtyLabel === 'unsaved' && !r.asked && r.shelf && r.n === before + 1 && /data-scv-id="q"/.test(r.last.html || ''), { dirtyLabel, asked: r.asked, shelf: r.shelf, before, n: r.n }];
  });
  await run('host: a self-saving board left unchanged is not saved again', async () => {
    await js(`document.getElementById('board-frame').__stale = true; location.hash = '#board/host-untitled-board-1'`); await until(`!document.getElementById('board-frame').__stale && document.getElementById('board-frame').contentDocument?.querySelector('scv-patchbay')?.layer`);
    await js(`document.getElementById('board-frame').contentWindow.eval("parent.postMessage({ scvShelf: 1, type: 'clean' }, '*')")`); await until(`document.getElementById('board-save-label').textContent === 'saved'`);
    const before = await js(`__host.puts.length`);
    await js(`location.hash = '#studio/drafts'`); await until(`!document.getElementById('studio-view').hidden`); await wait(500); // a stray save would land right after the switch
    const n = await js(`__host.puts.length`);
    return [n === before, { before, n }];
  });
  await run('host: opening straight on a host tab still fills every rail count', async () => {
    await send('Page.navigate', { url: `${base}/host.html?first=assets#studio/assets` }); await until(`document.getElementById('asset-view')`);
    await until(`/3/.test(document.querySelector('#rail-tabs [data-tab=assets]').textContent)`);
    const r = await js(`({ drafts: document.getElementById('count-drafts').textContent, library: document.getElementById('count-library').textContent, assets: document.querySelector('#rail-tabs [data-tab=assets]').textContent })`);
    return [r.assets === 'assets 3', r];
  });
  for (const [w, h] of [[700, 800], [340, 700]]) await run(`host: the rail tiles at ${w}px, host row on top, host tabs below`, async () => {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await wait(300);
    const r = await js(`(() => { const rail = document.querySelector('.rail').getBoundingClientRect(); const box = el => el.getBoundingClientRect();
      const parts = [...document.querySelectorAll('.rail > *')].filter(el => getComputedStyle(el).display !== 'none' && el.localName !== 'h4' && !el.matches('input[type=file]')).flatMap(el => getComputedStyle(el).display === 'contents' ? [...el.children].filter(c => getComputedStyle(c).display !== 'none' && !c.matches('h4, input[type=file]')) : [el]).map(box);
      const overlap = parts.some((a, i) => parts.some((b, j) => j > i && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1));
      const host = box(document.getElementById('rail-host')), tabs = box(document.getElementById('rail-tabs')), drafts = box(document.querySelector('.rail .tab[data-tab=drafts]'));
      return { overlap, inside: parts.every(p => p.left >= rail.left - 1 && p.right <= rail.right + 1), order: host.bottom <= drafts.top && tabs.top >= drafts.bottom, n: parts.length }; })()`);
    return [!r.overlap && r.inside && r.order, r];
  });
  await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });

  ok(uncaught.length === 0, `no uncaught errors (${uncaught.slice(0, 3)})`);
} catch (e) {
  fails++; console.log('  ✗ wrapper tier threw:', e.message);
} finally {
  try { ws.close(); } catch {}
  cleanup();
  srv.close();
}

console.log(fails ? `wrapper: FAIL (${fails})` : 'wrapper: PASS');
process.exit(fails ? 1 : 0);
