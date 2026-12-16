import { cleanText, computeNextUp, computeStats, relativeTime } from '../shared/progress';
import { HISTORY_KEY, getHistory, getToc, setToc } from '../shared/storage';
import type { ReadHistory, TocItem, TocSnapshot } from '../shared/types';
import { canonicalPath, isReadingPath } from '../shared/url';
import bannerCss from './banner.css?inline';

const BADGE_CLASS = 'ccc-rt-badge';

/** Inline badge styles. Prefixed class names keep them from colliding with page CSS. */
const PAGE_CSS = `
.${BADGE_CLASS}{display:inline-block;min-width:1.1em;margin-right:.35em;font:600 .85em/1 system-ui,sans-serif;text-align:center;vertical-align:baseline;user-select:none}
.${BADGE_CLASS}[data-state="read"]{color:#9a6d1c}
.${BADGE_CLASS}[data-state="in-progress"]{color:#7a1f2b}
.${BADGE_CLASS}[data-state="unread"]{color:transparent}
a.ccc-rt-read{color:#8a7a66 !important}
@media print{.${BADGE_CLASS}{display:none}}
`;

interface TocLink {
  anchor: HTMLAnchorElement;
  path: string;
}

function collectTocLinks(): TocLink[] {
  const links: TocLink[] = [];
  for (const anchor of document.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    // Resolve relative hrefs (e.g. "__P2.HTM") and strip #fragments before keying.
    const path = canonicalPath(new URL(anchor.href, window.location.href).href);
    if (isReadingPath(path)) links.push({ anchor, path });
  }
  return links;
}

function toSnapshot(links: TocLink[]): TocSnapshot {
  const seen = new Set<string>();
  const items: TocItem[] = [];
  for (const { anchor, path } of links) {
    if (seen.has(path)) continue;
    seen.add(path);
    items.push({ path, title: cleanText(anchor.textContent) || path });
  }
  return { items, capturedAt: Date.now() };
}

function sameToc(a: TocSnapshot | null, b: TocSnapshot): boolean {
  if (!a || a.items.length !== b.items.length) return false;
  return a.items.every((item, i) => item.path === b.items[i]?.path && item.title === b.items[i]?.title);
}

function decorate(links: TocLink[], history: ReadHistory): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      for (const { anchor, path } of links) {
        const entry = history[path];
        const state = entry?.status ?? 'unread';
        let badge = anchor.previousElementSibling;
        if (!badge?.classList.contains(BADGE_CLASS)) {
          badge = document.createElement('span');
          badge.className = BADGE_CLASS;
          badge.setAttribute('aria-hidden', 'true');
          anchor.before(badge);
        }
        const el = badge as HTMLElement;
        el.dataset.state = state;
        el.textContent = state === 'read' ? '✓' : state === 'in-progress' ? '◐' : '•';
        anchor.classList.toggle('ccc-rt-read', state === 'read');
        if (entry) {
          const what = state === 'read' ? 'Read' : `In progress (${entry.scrollProgress}%)`;
          anchor.title = `${what} · ${relativeTime(entry.lastVisited)}`;
        } else {
          anchor.removeAttribute('title');
        }
      }
      resolve();
    });
  });
}

interface Banner {
  render(history: ReadHistory, toc: TocSnapshot): void;
}

function mountBanner(firstLink: HTMLAnchorElement | undefined): Banner {
  const host = document.createElement('div');
  host.id = 'ccc-reading-tracker-banner';
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = bannerCss;
  const box = document.createElement('section');
  box.className = 'banner';
  box.setAttribute('aria-label', 'Your reading progress');
  box.innerHTML = `
    <div class="top">
      <strong class="pct"></strong>
      <span class="count"></span>
      <a class="next"></a>
    </div>
    <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100"><div class="fill"></div></div>`;
  shadow.append(style, box);

  // Place it just above the outermost list that contains the TOC.
  let list: Element | null = null;
  for (let el = firstLink?.parentElement ?? null; el; el = el.parentElement) {
    if (el.tagName === 'UL' || el.tagName === 'OL') list = el;
  }
  if (list?.parentElement) list.before(host);
  else document.body.prepend(host);

  const pct = box.querySelector<HTMLElement>('.pct')!;
  const count = box.querySelector<HTMLElement>('.count')!;
  const next = box.querySelector<HTMLAnchorElement>('.next')!;
  const bar = box.querySelector<HTMLElement>('.bar')!;
  const fill = box.querySelector<HTMLElement>('.fill')!;

  return {
    render(history, toc) {
      const stats = computeStats(history, toc);
      const p = stats.percent ?? 0;
      pct.textContent = `${p}%`;
      count.textContent = `${stats.read} of ${stats.total} sections read`;
      fill.style.width = `${p}%`;
      bar.setAttribute('aria-valuenow', String(p));

      const up = computeNextUp(history, toc);
      next.hidden = up.reason === 'done' || up.reason === 'index';
      next.href = up.url;
      const verb = up.reason === 'resume' ? 'Continue' : up.reason === 'start' ? 'Start' : 'Next';
      next.textContent = `${verb}: ${up.title} →`;
      if (up.reason === 'done') count.textContent = `All ${stats.total} sections read. Deo gratias!`;
    },
  };
}

export async function initIndexPage(): Promise<void> {
  const links = collectTocLinks();
  if (links.length === 0) return;

  const snapshot = toSnapshot(links);
  const stored = await getToc();
  if (!sameToc(stored, snapshot)) await setToc(snapshot);

  const style = document.createElement('style');
  style.textContent = PAGE_CSS;
  document.head.append(style);

  const banner = mountBanner(links[0]?.anchor);
  const history = await getHistory();
  banner.render(history, snapshot);
  await decorate(links, history);

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !(HISTORY_KEY in changes)) return;
    const next = (changes[HISTORY_KEY]?.newValue as ReadHistory | undefined) ?? {};
    banner.render(next, snapshot);
    void decorate(links, next);
  });

  // Refresh relative times / state when returning to a long-open tab.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    void (async () => {
      const h = await getHistory();
      banner.render(h, snapshot);
      await decorate(links, h);
    })().catch(() => {});
  });
}
