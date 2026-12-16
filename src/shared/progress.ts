import type { ReadEntry, ReadHistory, TocItem, TocSnapshot } from './types';
import { INDEX_URL, urlForPath } from './url';

export interface ProgressStats {
  total: number;
  read: number;
  inProgress: number;
  /** 0–100, or null if the TOC has not been captured yet. */
  percent: number | null;
}

export function computeStats(history: ReadHistory, toc: TocSnapshot | null): ProgressStats {
  const entries = Object.values(history);
  const inProgress = entries.filter((e) => e.status === 'in-progress').length;
  if (!toc || toc.items.length === 0) {
    const read = entries.filter((e) => e.status === 'read').length;
    return { total: 0, read, inProgress, percent: null };
  }
  const read = toc.items.filter((i) => history[i.path]?.status === 'read').length;
  const percent = Math.floor((read / toc.items.length) * 100);
  return { total: toc.items.length, read, inProgress, percent };
}

export interface NextUp {
  path: string | null;
  title: string;
  url: string;
  reason: 'resume' | 'next' | 'start' | 'index' | 'done';
  scrollProgress: number;
}

function mostRecent(entries: ReadEntry[]): ReadEntry | undefined {
  return entries.reduce<ReadEntry | undefined>(
    (best, e) => (!best || e.lastVisited > best.lastVisited ? e : best),
    undefined,
  );
}

/**
 * What to read next:
 *  1. If the most recently visited section is unfinished, resume it.
 *  2. Otherwise, the first unread section after the most recent one in TOC order.
 *  3. Otherwise, the first unread section in the whole TOC.
 */
export function computeNextUp(history: ReadHistory, toc: TocSnapshot | null): NextUp {
  const entries = Object.values(history);
  const last = mostRecent(entries);

  if (last && last.status === 'in-progress') {
    return {
      path: last.path,
      title: last.title,
      url: urlForPath(last.path),
      reason: 'resume',
      scrollProgress: last.scrollProgress,
    };
  }

  if (!toc || toc.items.length === 0) {
    return {
      path: null,
      title: 'Table of Contents',
      url: INDEX_URL,
      reason: 'index',
      scrollProgress: 0,
    };
  }

  const isUnread = (i: TocItem) => history[i.path]?.status !== 'read';
  const startIdx = last ? toc.items.findIndex((i) => i.path === last.path) : -1;
  const after = startIdx >= 0 ? toc.items.slice(startIdx + 1).find(isUnread) : undefined;
  const target = after ?? toc.items.find(isUnread);

  if (!target) {
    return { path: null, title: 'All sections read', url: INDEX_URL, reason: 'done', scrollProgress: 100 };
  }
  return {
    path: target.path,
    title: history[target.path]?.title || target.title,
    url: urlForPath(target.path),
    reason: entries.length === 0 ? 'start' : 'next',
    scrollProgress: history[target.path]?.scrollProgress ?? 0,
  };
}

export function relativeTime(ts: number, now: number = Date.now()): string {
  const s = Math.round((now - ts) / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hr ago`;
  const d = Math.round(h / 24);
  if (d < 7) return d === 1 ? 'yesterday' : `${d} days ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function cleanText(s: string | null | undefined): string {
  return (s ?? '').replace(/\s+/g, ' ').trim();
}
