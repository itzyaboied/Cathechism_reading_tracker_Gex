# Catechism Reading Tracker

A zero-backend Manifest V3 Chrome extension that tracks your reading progress through the
*Catechism of the Catholic Church* (`https://www.vatican.va/archive/ENG0015/*`) and its
*Compendium* (`…/archive/compendium_ccc/documents/archive_2005_compendium-ccc_en.html`) on vatican.va.

## Features

- **Reading pages** (`__P*.HTM`): the extension takes the section title from the page's
  IntraText breadcrumb and tracks the furthest scroll depth. It marks the section **read**
  once you reach 90% of the page and have spent 8 visible seconds on it. A small progress
  card (Shadow DOM, so page styles can't leak in) has *Mark read* / *Mark unread* and
  *Contents* buttons.
- **Index page** (`_INDEX.HTM`): the extension captures the full TOC in reading order
  (374 sections) and adds ✓ (read) / ◐ (in progress) badges with hover details. It also
  shows a progress banner with a *Continue / Next* link.
- **Compendium** (one long page, 598 questions): progress is tracked **per question by
  time in view**, not by scroll depth, so jumping to the bottom earns nothing (see below).
  A thin gold line fills beside each question as it's read. Every question title has a
  **– / ✓ button** to mark it done or undone by hand, which is handy for parts already read
  elsewhere. A card shows the current question with *Mark read / Unmark*, *Resume at Q. N*,
  and can be minimized to a pill. `#ccc-qN` deep links scroll to question N.
- **Compendium notes**: a pencil button beside every question opens a **Question notes** card
  in the left margin, at that question. The textarea grows as you write, and cards stack
  without overlapping. If the margin is narrow, cards float just below the question. A
  **General notes** pill at the top right opens a panel with any number of named sections
  (add, rename, delete), and it's available anywhere on the page. Both carry a "Writing it
  down helps you remember" hint. Closed, each shows only a small icon or pill. Notes
  autosave, are kept local, and are included in Export / Import (Reset doesn't erase them).
- **Catechism notes**: the same notes on every Catechism section page. A pencil right
  after each numbered paragraph ("27 ✎ The desire for God…") opens **Paragraph notes · ¶ 27**,
  keyed by the CCC paragraph number, which is unique across the Catechism. *General notes*
  is one shared notebook, available on every Catechism and Compendium page. Footnotes are
  skipped because their numbers sit inside links.
- **Word definitions**: about 330 harder words and Church terms (e.g. *admixture*, *albeit*,
  *communion* in its Church meaning) get a dotted underline, once per paragraph. Clicking one
  opens a small rounded pop-up with the definition. Any other glossary word inside a definition
  is a link to its own entry (with a back button), and inflected forms map to their base word
  (*decreed* → *decree*). The glossary is built in (`src/shared/glossary-data.ts`), so it works
  offline and sends nothing anywhere. It can be switched off in the popup.
- **Popup**: *Catechism* / *Compendium* tabs, each with its percentage, a continue/resume
  card and an *Open the Catechism ↗* / *Open the Compendium ↗* button. The Catechism tab
  also lists the 20 most recent sections. Export / Import cover both books, and Reset
  applies to the selected tab. Import opens in a tab, because file pickers can close popups.
- **Toolbar badge**: percentage for whichever book was read most recently.

### Compendium anti-skim rule

Average adult silent reading of non-fiction is ~238 wpm (Brysbaert, 2019, a meta-analysis
of 190 studies). Much faster than that is scanning, not reading. A question is credited
only while:

- some of it is inside the **reading zone**, the whole viewport except the bottom 15%;
- the tab is visible and focused, and there was input within the last **60 s**;
- the page is not scrolling faster than **0.75 viewport heights per second**.

Reading is serial, so each second goes to **one** question: the first unfinished question
on screen, in reading order. When it completes, the next one starts, and finished or
hand-marked questions are skipped. A question completes after `words ÷ 750 wpm`, clamped
to 1.5 to 30 s. That's about a third of the average reading time, so the fill keeps pace
with a quick reader, while skimming, idle and background tabs earn nothing.
Hand-unmarked questions aren't re-credited during the same visit. Constants are in `src/shared/compendium.ts` and
`src/content/compendium.ts`.

Help, Credits, Glossary, Wordlists, Concordances and off-archive links are ignored. Every
link is resolved with `new URL(anchor.href, location.href)` and has its `#fragment` removed.
Keys are canonicalized to the form `/archive/ENG0015/__P2.HTM`.

## Storage

`chrome.storage.local`:

| Key | Shape |
|-----|-------|
| `cccReadHistory` | `Record<path, ReadEntry>` (see `src/shared/types.ts`) |
| `cccToc` | `{ items: {path, title}[], capturedAt }` (TOC order, used for % and "next") |
| `cccCompendium` | `{ read: {q: ts}, partial: {q: ms}, lastQuestion, lastVisited, total }` |
| `cccNotes` | `{ questions: {q: {text, updatedAt}}, paragraphs: {cccNo: {text, updatedAt}}, general: [{id, title, text, updatedAt}], activeSectionId }` |
| `cccPrefs` | UI preferences (Compendium card minimized, general notes open, word underlines on/off) |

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
src/content/main.ts        routes to the index, reading-page or Compendium logic
src/content/reading-page.ts
src/content/index-page.ts
src/content/compendium.ts  per-question time-in-view tracking on the Compendium page
src/content/notes.ts       margin notes (left) and general notes (top right), for either book
src/content/catechism-notes.ts   finds numbered CCC paragraphs and attaches notes
src/content/glossary.ts    underlines glossary words and shows the definition pop-up
src/shared/glossary-data.ts      the built-in glossary (edit here to add words)
src/popup/                 popup.html / .ts / .css
src/background/service-worker.ts   badge only, stateless
scripts/                   icon generator, zip packager
```
