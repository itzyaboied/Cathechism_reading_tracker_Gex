import {
  COMPENDIUM_KEY,
  COMPENDIUM_URL,
  compendiumStats,
  emptyCompendium,
  getCompendium,
  mergeCompendium,
  questionUrl,
  setCompendium,
  type CompendiumProgress,
} from '../shared/compendium';
import { NOTES_KEY, countNotes, getNotes, mergeNotes, setNotes, type Notes } from '../shared/notes';
import { getPrefs, updatePrefs } from '../shared/prefs';
import { computeNextUp, computeStats, relativeTime } from '../shared/progress';
import {
  HISTORY_KEY,
  TOC_KEY,
  buildExport,
  getHistory,
  getToc,
  mergeHistories,
  parseImport,
  setHistory,
} from '../shared/storage';
import type { ReadHistory, TocSnapshot } from '../shared/types';
import { INDEX_URL, SITE_MATCHES, urlForPath } from '../shared/url';

type Book = 'ccc' | 'comp';
const RECENT_LIMIT = 20;
const BOOK_NAME: Record<Book, string> = { ccc: 'Catechism', comp: 'Compendium' };

/** Opened as a full tab (used for Import, since file pickers can close the popup). */
const IS_TAB = location.hash === '#tab';
if (IS_TAB) document.documentElement.classList.add('as-tab');

function $<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el as T;
}

const els = {
  tabCcc: $<HTMLButtonElement>('tab-ccc'),
  tabComp: $<HTMLButtonElement>('tab-comp'),
  paneCcc: $('pane-ccc'),
  paneComp: $('pane-comp'),
  // Catechism
  pct: $('pct'),
  count: $('progress-label'),
  fill: $('fill'),
  tocHint: $('toc-hint'),
  nextKicker: $('next-kicker'),
  nextTitle: $('next-title'),
  nextOpen: $<HTMLButtonElement>('next-open'),
  tocOpen: $<HTMLButtonElement>('toc-open'),
  recentList: $<HTMLOListElement>('recent-list'),
  recentEmpty: $('recent-empty'),
  // Compendium
  compPct: $('comp-pct'),
  compCount: $('comp-label'),
  compFill: $('comp-fill'),
  compKicker: $('comp-kicker'),
  compTitle: $('comp-title'),
  compResume: $<HTMLButtonElement>('comp-resume'),
  compOpen: $<HTMLButtonElement>('comp-open'),
  compNotes: $('comp-notes'),
  cccNotes: $('ccc-notes'),
  // Footer
  exportBtn: $<HTMLButtonElement>('export'),
  importBtn: $<HTMLButtonElement>('import'),
  importFile: $<HTMLInputElement>('import-file'),
  resetBtn: $<HTMLButtonElement>('reset'),
  glossaryToggle: $<HTMLInputElement>('glossary-toggle'),
  access: $('access'),
  accessAllow: $<HTMLButtonElement>('access-allow'),
  toast: $('toast'),
};

let book: Book = 'ccc';
let bookChosen = false;
let nextUrl = INDEX_URL;
let compUrl = COMPENDIUM_URL;
let toastTimer: number | undefined;

function toast(msg: string): void {
  els.toast.textContent = msg;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (els.toast.textContent = ''), 3500);
}

async function openUrl(url: string): Promise<void> {
  await chrome.tabs.create({ url });
  if (!IS_TAB) window.close();
}

function selectBook(b: Book): void {
  book = b;
  const ccc = b === 'ccc';
  els.tabCcc.setAttribute('aria-selected', String(ccc));
  els.tabComp.setAttribute('aria-selected', String(!ccc));
  els.tabCcc.tabIndex = ccc ? 0 : -1;
  els.tabComp.tabIndex = ccc ? -1 : 0;
  els.paneCcc.hidden = !ccc;
  els.paneComp.hidden = ccc;
  disarmReset();
}

function renderCatechism(history: ReadHistory, toc: TocSnapshot | null): void {
  const stats = computeStats(history, toc);
  if (stats.percent === null) {
    els.pct.textContent = String(stats.read);
    els.count.textContent = stats.read === 1 ? 'section read' : 'sections read';
    els.fill.style.width = '0%';
    els.tocHint.hidden = false;
  } else {
    els.pct.textContent = `${stats.percent}%`;
    els.count.textContent = `${stats.read} of ${stats.total} sections read`;
    els.fill.style.width = `${stats.percent}%`;
    els.fill.parentElement?.setAttribute('aria-valuenow', String(stats.percent));
    els.tocHint.hidden = true;
  }

  const up = computeNextUp(history, toc);
  nextUrl = up.url;
  els.nextKicker.textContent = {
    resume: `Continue reading · ${up.scrollProgress}%`,
    next: 'Up next',
    start: 'Begin here',
    index: 'Get started',
    done: 'Finished',
  }[up.reason];
  els.nextTitle.textContent =
    up.reason === 'done' ? `You've read all ${stats.total} sections. Deo gratias!` : up.title;
  els.nextOpen.hidden = up.reason === 'done' || up.reason === 'index';
  els.nextOpen.textContent = up.reason === 'resume' ? 'Resume' : 'Open';

  const recent = Object.values(history)
    .sort((a, b) => b.lastVisited - a.lastVisited)
    .slice(0, RECENT_LIMIT);
  els.recentEmpty.hidden = recent.length > 0;
  els.recentList.replaceChildren(
    ...recent.map((e) => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'item';
      btn.title = e.title;

      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.dataset.status = e.status;
      dot.textContent = e.status === 'read' ? '✓' : '◐';
      dot.setAttribute('aria-label', e.status === 'read' ? 'Read' : 'In progress');

      const title = document.createElement('span');
      title.className = 'item-title';
      title.textContent = e.title;

      const meta = document.createElement('span');
      meta.className = 'item-meta';
      meta.textContent =
        e.status === 'read' ? relativeTime(e.lastVisited) : `${e.scrollProgress}% · ${relativeTime(e.lastVisited)}`;

      btn.append(dot, title, meta);
      btn.addEventListener('click', () => void openUrl(urlForPath(e.path)));
      li.append(btn);
      return li;
    }),
  );
}

function renderCompendium(p: CompendiumProgress, notes: Notes): void {
  const s = compendiumStats(p);
  const nc = countNotes(notes);
  els.compNotes.hidden = nc.questions === 0 && nc.sections === 0;
  els.compNotes.textContent = `Your notes: ${nc.questions} question${nc.questions === 1 ? '' : 's'} · ${nc.sections} general section${nc.sections === 1 ? '' : 's'}`;
  els.cccNotes.hidden = nc.paragraphs === 0 && nc.sections === 0;
  els.cccNotes.textContent = `Your notes: ${nc.paragraphs} paragraph${nc.paragraphs === 1 ? '' : 's'} · ${nc.sections} general section${nc.sections === 1 ? '' : 's'}`;
  els.compPct.textContent = `${s.percent}%`;
  els.compCount.textContent = `${s.read} of ${s.total} questions read`;
  els.compFill.style.width = `${s.percent}%`;
  els.compFill.parentElement?.setAttribute('aria-valuenow', String(s.percent));

  if (s.nextQuestion === null) {
    els.compKicker.textContent = 'Finished';
    els.compTitle.textContent = `You've read all ${s.total} questions. Deo gratias!`;
    els.compResume.hidden = true;
    compUrl = COMPENDIUM_URL;
    return;
  }
  const started = p.lastVisited > 0;
  els.compKicker.textContent = started ? `Last read ${relativeTime(p.lastVisited)}` : 'Begin here';
  els.compTitle.textContent = started ? `Continue at question ${s.nextQuestion}` : `Start at question 1 of ${s.total}`;
  els.compResume.hidden = false;
  els.compResume.textContent = started ? 'Resume' : 'Start';
  compUrl = questionUrl(s.nextQuestion);
}

async function refresh(): Promise<void> {
  const [history, toc, comp, notes] = await Promise.all([getHistory(), getToc(), getCompendium(), getNotes()]);
  renderCatechism(history, toc);
  renderCompendium(comp, notes);
  if (!bookChosen) {
    // Open on whichever book was read most recently.
    const lastCcc = Math.max(0, ...Object.values(history).map((e) => e.lastVisited));
    selectBook(comp.lastVisited > lastCcc ? 'comp' : 'ccc');
    bookChosen = true;
  }
}

function download(name: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5_000);
}

async function importFile(file: File): Promise<void> {
  const incoming = parseImport(await file.text());
  const sections = Object.keys(incoming.history).length;
  const questions = incoming.compendium ? compendiumStats(incoming.compendium).read : 0;
  const nc = incoming.notes ? countNotes(incoming.notes) : { questions: 0, paragraphs: 0, sections: 0 };
  const noteCount = nc.questions + nc.paragraphs + nc.sections;
  if (sections === 0 && questions === 0 && noteCount === 0) throw new Error('No reading progress found in that file.');
  if (sections > 0) await setHistory(mergeHistories(await getHistory(), incoming.history));
  if (incoming.compendium) await setCompendium(mergeCompendium(await getCompendium(), incoming.compendium));
  if (incoming.notes) await setNotes(mergeNotes(await getNotes(), incoming.notes));
  toast(`Imported ${sections} sections, ${questions} questions, ${noteCount} notes.`);
}

let disarmTimer: number | undefined;
function disarmReset(): void {
  window.clearTimeout(disarmTimer);
  delete els.resetBtn.dataset.armed;
  els.resetBtn.textContent = 'Reset';
}

/**
 * If the user (or a Chrome setting) limited this extension to "on click", the content script
 * only runs after the icon is clicked. Offer to restore automatic access to our two sites.
 */
async function checkSiteAccess(): Promise<void> {
  const granted = await chrome.permissions.contains({ origins: SITE_MATCHES });
  els.access.hidden = granted;
}

async function allowSiteAccess(): Promise<void> {
  const granted = await chrome.permissions.request({ origins: SITE_MATCHES });
  els.access.hidden = granted;
  if (!granted) {
    toast('Not allowed. You can change this in the extension’s Site access setting.');
    return;
  }
  toast('Allowed. The tracker now runs as soon as you open these pages.');
  // Reload an open Catechism/Compendium tab so the tracker starts there right away.
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id !== undefined && tab.url?.startsWith('https://www.vatican.va/')) await chrome.tabs.reload(tab.id);
}

function wireEvents(): void {
  els.accessAllow.addEventListener('click', () => {
    allowSiteAccess().catch((err: unknown) => toast(`Could not change site access: ${String(err)}`));
  });
  els.tabCcc.addEventListener('click', () => selectBook('ccc'));
  els.tabComp.addEventListener('click', () => selectBook('comp'));
  // Arrow keys move between tabs (WAI-ARIA tabs pattern).
  for (const tab of [els.tabCcc, els.tabComp]) {
    tab.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const next = book === 'ccc' ? 'comp' : 'ccc';
      selectBook(next);
      (next === 'ccc' ? els.tabCcc : els.tabComp).focus();
    });
  }

  els.nextOpen.addEventListener('click', () => void openUrl(nextUrl));
  els.tocOpen.addEventListener('click', () => void openUrl(INDEX_URL));
  els.compResume.addEventListener('click', () => void openUrl(compUrl));
  els.compOpen.addEventListener('click', () => void openUrl(COMPENDIUM_URL));

  els.exportBtn.addEventListener('click', () => {
    void (async () => {
      const [history, comp, notes] = await Promise.all([getHistory(), getCompendium(), getNotes()]);
      download(
        `catechism-reading-progress-${new Date().toISOString().slice(0, 10)}.json`,
        buildExport(history, comp, notes),
      );
      toast('Exported progress and notes.');
    })().catch((err: unknown) => toast(`Export failed: ${String(err)}`));
  });

  els.importBtn.addEventListener('click', () => {
    if (IS_TAB) {
      els.importFile.click();
    } else {
      // File pickers can dismiss the popup, so finish the import in a tab.
      void chrome.tabs.create({ url: `${chrome.runtime.getURL('src/popup/popup.html')}#tab` });
      window.close();
    }
  });
  els.importFile.addEventListener('change', () => {
    const file = els.importFile.files?.[0];
    els.importFile.value = '';
    if (!file) return;
    importFile(file).catch((err: unknown) =>
      toast(`Import failed: ${err instanceof Error ? err.message : String(err)}`),
    );
  });

  // Two-step confirm; resets only the book whose tab is open.
  els.resetBtn.addEventListener('click', () => {
    if (!els.resetBtn.dataset.armed) {
      els.resetBtn.dataset.armed = '1';
      els.resetBtn.textContent = `Erase ${BOOK_NAME[book]} progress?`;
      disarmTimer = window.setTimeout(disarmReset, 4_000);
      return;
    }
    const target = book;
    disarmReset();
    void (async () => {
      if (target === 'ccc') await setHistory({});
      else await setCompendium(emptyCompendium());
      toast(`${BOOK_NAME[target]} progress erased.`);
    })().catch((err: unknown) => toast(`Reset failed: ${String(err)}`));
  });

  els.glossaryToggle.addEventListener('change', () => {
    void updatePrefs({ glossary: els.glossaryToggle.checked }).catch((err: unknown) =>
      toast(`Could not save: ${String(err)}`),
    );
  });
  void getPrefs().then((p) => {
    els.glossaryToggle.checked = p.glossary !== false;
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (HISTORY_KEY in changes || TOC_KEY in changes || COMPENDIUM_KEY in changes || NOTES_KEY in changes)) {
      void refresh();
    }
  });
}

wireEvents();
checkSiteAccess().catch(() => {});
if (IS_TAB) toast('Choose Import to load a backup file.');
refresh().catch((err: unknown) => toast(`Could not load progress: ${String(err)}`));
