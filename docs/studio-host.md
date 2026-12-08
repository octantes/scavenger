# Studio host - reference manual

The studio (`index.html`) keeps boards in the browser's IndexedDB and opens each one in a sandboxed frame. A tool built around it - one that keeps boards as files on a server, or a desktop wrapper - **can take those parts over without changing the studio.**

- Define `window.scvStudioHost` in a script that runs before the studio's own (`<script id="scv-app">`)
- Every field is optional, and the studio reads the object once at boot - **without it, nothing changes**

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
  tabs: [{                           // shelf tabs under trash, routed as #studio/<id>
    id,                              // the route and the rail tab's key
    label,                           // the rail tab's text
    count(),                         // optional number shown on the rail tab
    render(grid, { toast, seq }),    // fills the shelf's grid; seq() turns false once another route took over
  }],
};
```

## Storage

Host storage gets **records in the studio's own shape**: `{ id, title, kind, blob, thumb, order, created, updated, deletedAt }`. `all`, `get`, `put` and `purge(ids)` can all be async.

- `blob` is anything with an async `text()`. A real `Blob` works, and so does a lazy object that fetches the html only when the board opens, so **a shelf can list boards without loading them**
- `put` gets a real `Blob` whenever the html changed: a save, an import, a new board
- A duplicate is the exception: its `put` may carry another record's lazy object as its `blob`
- Library entries are stored as given, by `id`

## Board frame

**`page(html, rec)` is the host's last word on the page** before it goes into the frame. It can add a head, a meta naming the board, or swap in a different runtime. The studio adds its bridge after it.

`sandbox: null` drops the sandbox, so boards can reach the host's origin. **Only for hosts that trust their boards** - a board is a program.

Some boards keep themselves saved, writing their own file as they change. Such a board posts `{ scvShelf: 1, type: 'clean' }` to its parent once at boot and again after each save. From then on, **the studio never asks about unsaved changes for it:**

- The save button follows the board's messages
- Leaving a board that changed during the visit, saved by itself or not yet, saves it once more through the host's storage, quietly
- That last save is what keeps the shelf's copy and thumbnail current

## Sections

`rail(el)` gets an empty element at the top of the rail, for **a project switcher, an account, status line**, etc. Links added as `<a class="tab">` take the rail's look.

`tabs` adds the host's own shelf views under drafts, library and trash:

- Each one gets a rail tab, showing the number from `count()` if given
- `render` fills the shelf's grid when its route opens, and `seq()` turns false once another route has taken over, so a slow render knows to stop
- On a narrow screen the host's rail section scrolls in a row above the board tabs, and its tabs sit in a row below them

A catalog entry with a `section` gets **a library section of its own**, listed before components and nodes.