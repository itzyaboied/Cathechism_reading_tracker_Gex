import { cleanText } from '../shared/progress';
import { HISTORY_KEY, READ_THRESHOLD, getToc, updateEntry } from '../shared/storage';
import type { ReadEntry, ReadHistory } from '../shared/types';
import { INDEX_URL } from '../shared/url';
import overlayCss from './overlay.css?inline';

/** A section only auto-completes after this much visible time on the page. */
const MIN_DWELL_MS = 8_000;
const SAVE_DEBOUNCE_MS = 750;

/**
 * IntraText reading pages carry a nested breadcrumb (<ul type=square>) whose deepest
 * item is the current section's heading. Fall back to the captured TOC, then <title>.
 */
async function extractTitle(path: string): Promise<string> {
  const root = document.querySelector('ul[type="square" i]');
  if (root) {
    let best = '';
    let bestDepth = -1;
    for (const li of root.querySelectorAll('li')) {
      const own = cleanText(
        Array.from(li.childNodes)
          .filter((n) => n.nodeType === Node.TEXT_NODE)
          .map((n) => n.textContent)
          .join(' '),
      );
      if (!own) continue;
      let depth = 0;
      for (let p = li.parentElement; p && p !== root; p = p.parentElement) depth++;
      if (depth >= bestDepth) {
        best = own;
        bestDepth = depth;
      }
    }
    if (best) return best;
  }
  const toc = await getToc();
  const fromToc = toc?.items.find((i) => i.path === path)?.title;
  if (fromToc) return fromToc;
  return cleanText(document.title.replace(/\s*-\s*IntraText\s*$/i, '')) || path;
}

function measureProgress(): number {
  const doc = document.documentElement;
  const scrollHeight = Math.max(doc.scrollHeight, document.body?.scrollHeight ?? 0);
  if (scrollHeight <= 0) return 0;
  const seen = window.scrollY + window.innerHeight;
  // Pages shorter than the viewport are fully visible.
  if (scrollHeight - window.innerHeight <= 2) return 100;
  return Math.max(0, Math.min(100, Math.round((seen / scrollHeight) * 100)));
}

interface Overlay {
  render(entry: ReadEntry): void;
}

function mountOverlay(onToggle: () => void): Overlay {
  const host = document.createElement('div');
  host.id = 'ccc-reading-tracker';
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = overlayCss;

  const card = document.createElement('div');
  card.className = 'card';
  card.setAttribute('role', 'status');
  card.innerHTML = `
    <div class="bar"><div class="fill"></div></div>
    <div class="row">
      <span class="label"></span>
      <button type="button" class="toggle"></button>
      <a class="toc" href="${INDEX_URL}" title="Table of Contents">Contents</a>
    </div>`;
  shadow.append(style, card);
  document.documentElement.append(host);

  const fill = card.querySelector<HTMLElement>('.fill')!;
  const label = card.querySelector<HTMLElement>('.label')!;
  const toggle = card.querySelector<HTMLButtonElement>('.toggle')!;
  toggle.addEventListener('click', onToggle);

  return {
    render(entry) {
      const read = entry.status === 'read';
      card.dataset.status = entry.status;
      fill.style.width = `${read ? 100 : entry.scrollProgress}%`;
      label.textContent = read ? '✓ Read' : `${entry.scrollProgress}% read`;
      toggle.textContent = read ? 'Mark unread' : 'Mark read';
      toggle.setAttribute('aria-label', read ? 'Mark this section as unread' : 'Mark this section as read');
    },
  };
}

export async function initReadingPage(path: string): Promise<void> {
  const title = await extractTitle(path);
  const now = Date.now();

  // Record the visit. Never downgrade a "read" section or lower its best progress.
  let entry = (await updateEntry(path, (cur) => ({
    path,
    title,
    status: cur?.status ?? 'in-progress',
    lastVisited: now,
    scrollProgress: Math.max(cur?.scrollProgress ?? 0, measureProgress()),
  })))!;

  // After a manual "Mark unread", don't auto-complete again during this page view.
  let suppressAutoRead = false;
  let visibleMs = 0;
  let lastTick = performance.now();
  let saveTimer: number | undefined;
  let dirty = false;

  const overlay = mountOverlay(() => void toggleRead());
  overlay.render(entry);

  function maybeComplete(): void {
    if (
      entry.status !== 'read' &&
      !suppressAutoRead &&
      entry.scrollProgress >= READ_THRESHOLD &&
      visibleMs >= MIN_DWELL_MS
    ) {
      entry = { ...entry, status: 'read' };
      dirty = true;
      scheduleSave(0);
    }
  }

  async function flush(): Promise<void> {
    if (!dirty) return;
    dirty = false;
    const snapshot = entry;
    entry = (await updateEntry(path, (cur) => ({
      path,
      title: snapshot.title,
      // A manual unread (snapshot in-progress + suppress) wins over the stored value.
      status: suppressAutoRead ? snapshot.status : cur?.status === 'read' ? 'read' : snapshot.status,
      lastVisited: Date.now(),
      scrollProgress: Math.max(suppressAutoRead ? 0 : (cur?.scrollProgress ?? 0), snapshot.scrollProgress),
    })))!;
    overlay.render(entry);
  }

  function scheduleSave(delay = SAVE_DEBOUNCE_MS): void {
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => void flush().catch(() => {}), delay);
  }

  async function toggleRead(): Promise<void> {
    if (entry.status === 'read') {
      suppressAutoRead = true;
      entry = { ...entry, status: 'in-progress', scrollProgress: measureProgress() };
    } else {
      suppressAutoRead = false;
      entry = { ...entry, status: 'read', scrollProgress: 100 };
    }
    overlay.render(entry);
    dirty = true;
    window.clearTimeout(saveTimer);
    await flush();
  }

  // Scroll tracking, throttled to one measurement per animation frame.
  let rafPending = false;
  function onScroll(): void {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      const p = measureProgress();
      if (p > entry.scrollProgress) {
        entry = { ...entry, scrollProgress: p };
        overlay.render(entry);
        dirty = true;
        scheduleSave();
      }
      maybeComplete();
    });
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });

  // Count visible time toward the dwell requirement.
  const dwellTimer = window.setInterval(() => {
    const t = performance.now();
    if (document.visibilityState === 'visible') visibleMs += t - lastTick;
    lastTick = t;
    maybeComplete();
    if (entry.status === 'read') window.clearInterval(dwellTimer);
  }, 1000);

  // Persist promptly when the tab is hidden or the page is left.
  document.addEventListener('visibilitychange', () => {
    lastTick = performance.now();
    if (document.visibilityState === 'hidden') void flush().catch(() => {});
  });
  window.addEventListener('pagehide', () => void flush().catch(() => {}));

  // Reflect changes made elsewhere (popup reset, import, another tab).
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !(HISTORY_KEY in changes)) return;
    const next = (changes[HISTORY_KEY]?.newValue as ReadHistory | undefined)?.[path];
    if (!next) {
      // Entry was deleted (e.g. reset): start fresh from the current position.
      entry = { path, title, status: 'in-progress', lastVisited: Date.now(), scrollProgress: measureProgress() };
      suppressAutoRead = false;
      visibleMs = 0;
      overlay.render(entry);
      return;
    }
    // Our own writes echo back here too; never let a stale echo lower unsaved progress.
    const merged: ReadEntry = {
      ...next,
      scrollProgress: Math.max(next.scrollProgress, entry.scrollProgress),
    };
    if (merged.status !== entry.status || merged.scrollProgress !== entry.scrollProgress) {
      entry = merged;
      overlay.render(entry);
    }
  });

  onScroll();
}
