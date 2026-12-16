# Catechism Reading Tracker

A zero-backend Manifest V3 Chrome extension that tracks your reading progress through the
*Catechism of the Catholic Church* on vatican.va
(`https://www.vatican.va/archive/ENG0015/*`).

## Features

- **Reading pages** (`__P*.HTM`): the extension takes the section title from the page's
  IntraText breadcrumb and tracks the furthest scroll depth. It marks the section **read**
  once you reach 90% of the page and have spent 8 visible seconds on it. A small progress
  card (Shadow DOM, so page styles can't leak in) has *Mark read* / *Mark unread* and
  *Contents* buttons.
- **Index page** (`_INDEX.HTM`): the extension captures the full TOC in reading order
  (374 sections) and adds ✓ (read) / ◐ (in progress) badges with hover details. It also
  shows a progress banner with a *Continue / Next* link.
- **Popup**: overall percentage, a continue-reading card, the 20 most recent sections,
  and Export / Import / Reset. Import opens in a tab, because file pickers can close popups.
- **Toolbar badge**: overall percentage read.

Help, Credits, Glossary, Wordlists, Concordances and off-archive links are ignored. Every
link is resolved with `new URL(anchor.href, location.href)` and has its `#fragment` removed.
Keys are canonicalized to the form `/archive/ENG0015/__P2.HTM`.

## Storage

`chrome.storage.local`:

| Key | Shape |
|-----|-------|
| `cccReadHistory` | `Record<path, ReadEntry>` (see `src/shared/types.ts`) |
| `cccToc` | `{ items: {path, title}[], capturedAt }` (TOC order, used for % and "next") |

A `read` status is never downgraded automatically, and `scrollProgress` only increases.
The only exception is the explicit *Mark unread* button.

## Develop

```bash
npm install
npm run dev        # Vite + CRXJS with HMR; load ./dist as unpacked
npm run build      # typecheck + production build into ./dist
npm run zip        # build + ccc-reading-tracker-<version>.zip for the Web Store
npm run icons      # regenerate public/icons/*.png (no dependencies)
```

To load it in Chrome, go to `chrome://extensions`, turn on Developer mode, click
**Load unpacked**, and select `dist/`.

## Layout

```
manifest.config.ts         MV3 manifest (CRXJS defineManifest)
src/shared/                types, URL canonicalization, storage, progress math
src/content/main.ts        routes to the index or reading-page logic
src/content/reading-page.ts
src/content/index-page.ts
src/popup/                 popup.html / .ts / .css
src/background/service-worker.ts   badge only, stateless
scripts/                   icon generator, zip packager
```
