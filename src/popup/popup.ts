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
import { INDEX_URL, urlForPath } from '../shared/url';

const RECENT_LIMIT = 20;

/** Opened as a full tab (used for Import, since file pickers can close the popup). */
const IS_TAB = location.hash === '#tab';
if (IS_TAB) document.documentElement.classList.add('as-tab');

function $<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el as T;
}

const els = {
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
  exportBtn: $<HTMLButtonElement>('export'),
  importBtn: $<HTMLButtonElement>('import'),
  importFile: $<HTMLInputElement>('import-file'),
  resetBtn: $<HTMLButtonElement>('reset'),
  toast: $('toast'),
};

let nextUrl = INDEX_URL;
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

function render(history: ReadHistory, toc: TocSnapshot | null): void {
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
  els.nextOpen.hidden = up.reason === 'done';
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

async function refresh(): Promise<void> {
  const [history, toc] = await Promise.all([getHistory(), getToc()]);
  render(history, toc);
}

function exportHistory(history: ReadHistory): void {
  const blob = new Blob([JSON.stringify(buildExport(history), null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `catechism-reading-progress-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5_000);
}

async function importHistory(file: File): Promise<void> {
  const incoming = parseImport(await file.text());
  const count = Object.keys(incoming).length;
  if (count === 0) throw new Error('No sections found in that file.');
  const merged = mergeHistories(await getHistory(), incoming);
  await setHistory(merged);
  toast(`Imported ${count} section${count === 1 ? '' : 's'}.`);
}

function wireEvents(): void {
  els.nextOpen.addEventListener('click', () => void openUrl(nextUrl));
  els.tocOpen.addEventListener('click', () => void openUrl(INDEX_URL));

  els.exportBtn.addEventListener('click', () => {
    void (async () => {
      const history = await getHistory();
      exportHistory(history);
      toast('Exported.');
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
    importHistory(file).catch((err: unknown) =>
      toast(`Import failed: ${err instanceof Error ? err.message : String(err)}`),
    );
  });

  // Two-step confirm: first click arms, second click (within 4s) resets.
  let disarmTimer: number | undefined;
  els.resetBtn.addEventListener('click', () => {
    if (!els.resetBtn.dataset.armed) {
      els.resetBtn.dataset.armed = '1';
      els.resetBtn.textContent = 'Click again to erase';
      disarmTimer = window.setTimeout(() => {
        delete els.resetBtn.dataset.armed;
        els.resetBtn.textContent = 'Reset';
      }, 4_000);
      return;
    }
    window.clearTimeout(disarmTimer);
    delete els.resetBtn.dataset.armed;
    els.resetBtn.textContent = 'Reset';
    void (async () => {
      await setHistory({});
      toast('Reading history erased.');
    })().catch((err: unknown) => toast(`Reset failed: ${String(err)}`));
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (HISTORY_KEY in changes || TOC_KEY in changes)) void refresh();
  });
}

wireEvents();
if (IS_TAB) toast('Choose Import to load a backup file.');
refresh().catch((err: unknown) => toast(`Could not load progress: ${String(err)}`));
