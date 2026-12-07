# Hosting the studio

`index.html` (the studio: shelf, library, board view) keeps boards in this browser's IndexedDB and opens each board in a sandboxed frame. A host that embeds the studio - a tool that keeps boards as files on a server, a desktop wrapper - can take those parts over without changing the studio: define `window.scvStudioHost` in a script that runs before the studio's own (`<script id="scv-app">`).

Every field is optional, and the studio reads the object once at boot. Without it nothing changes.

```js
window.scvStudioHost = {
  home: 'studio',                    // where a hash naming no view goes: 'studio' skips the landing page (default: the landing)
  boards: { all, get, put, purge },  // board storage, replacing IndexedDB - all four together
  library: { all, put, delete },     // library storage, replacing IndexedDB - all three together
  newId(title, list),                // a fresh board id (default: a random one) - may be async
  catalog: [...entries],             // library entries ahead of the built-in examples
  sandbox: null,                     // the board frame's sandbox attribute; null runs boards on the studio's origin
  page(html, rec),                   // the board's html before it goes into the frame - may be async
  rail(el),                          // fills a section at the top of the rail, above the boards
  tabs: [{ id, label, count(), render(grid, { toast, seq }) }], // shelf tabs under trash, routed as #studio/<id>
};
```

## Storage

Records keep the studio's shape: `{ id, title, kind, blob, thumb, order, created, updated, deletedAt }`. `blob` is anything with an async `text()` - a `Blob`, or a lazy object that fetches the html when a board is opened, so a shelf can list boards without loading them. `put` receives a real `Blob` whenever the html changed (a save, an import, a new board) and may receive a record whose `blob` is another record's lazy object (a duplicate). `all`, `get`, `put` and `purge(ids)` may all be async. Library entries are stored as given, by `id`.

## The board frame

`page(html, rec)` is the host's last word on the page: add a head, a meta naming the board, swap a runtime. The studio's bridge is added after it. `sandbox: null` drops the sandbox so the board can reach the host's origin - only for hosts that trust their boards.

A board that keeps itself saved (it writes its own file as it changes) posts `{ scvShelf: 1, type: 'clean' }` to its parent once when it boots and after each save. The studio then never asks about unsaved changes for it: the save button follows its messages, and when you leave a board that changed during the visit - saved by itself or not yet - the studio saves it once more through the host, quietly, so the shelf's copy and thumbnail catch up.

## The rail and the shelf

`rail(el)` gets an empty element at the top of the rail - a project switcher, an account, a status line. Tabs it adds (`<a class="tab">`) take the rail's look. `tabs` adds shelf views under drafts, library and trash: each gets a rail tab with an optional `count()`, and `render` fills the shelf's grid when its route is open (`seq()` turns false once another route took over). On a narrow screen the rail section takes a scrolling row above the board tabs, and host tabs a row below them.

A catalog entry with a `section` gets a library section of its own, listed before components and nodes.
