import { sanitizeCompendium, type CompendiumProgress } from './compendium';
import { sanitizeNotes, type Notes } from './notes';
import type { ExportFile, ReadEntry, ReadHistory, TocSnapshot } from './types';
import { isReadingPath, normalizePath } from './url';

export const HISTORY_KEY = 'cccReadHistory';
export const TOC_KEY = 'cccToc';

/** Scroll depth (percent) at which a section counts as read. */
export const READ_THRESHOLD = 90;

export async function getHistory(): Promise<ReadHistory> {
  const data = await chrome.storage.local.get(HISTORY_KEY);
  const raw: unknown = data[HISTORY_KEY];
  return raw && typeof raw === 'object' ? (raw as ReadHistory) : {};
}

export async function setHistory(history: ReadHistory): Promise<void> {
  await chrome.storage.local.set({ [HISTORY_KEY]: history });
}

/**
 * Read-modify-write a single entry. The updater receives the current entry (or undefined)
 * and returns the new entry, or null to delete it.
 */
export async function updateEntry(
  path: string,
  updater: (current: ReadEntry | undefined) => ReadEntry | null,
): Promise<ReadEntry | null> {
  const history = await getHistory();
  const next = updater(history[path]);
  if (next === null) {
    delete history[path];
  } else {
    history[path] = next;
  }
  await setHistory(history);
  return next;
}

export async function getToc(): Promise<TocSnapshot | null> {
  const data = await chrome.storage.local.get(TOC_KEY);
  const raw = data[TOC_KEY] as TocSnapshot | undefined;
  return raw && Array.isArray(raw.items) ? raw : null;
}

export async function setToc(toc: TocSnapshot): Promise<void> {
  await chrome.storage.local.set({ [TOC_KEY]: toc });
}

export function buildExport(history: ReadHistory, compendium: CompendiumProgress, notes: Notes): ExportFile {
  return { format: 'ccc-reading-tracker', version: 2, exportedAt: Date.now(), history, compendium, notes };
}

function clampProgress(n: unknown): number {
  const v = typeof n === 'number' && Number.isFinite(n) ? n : 0;
  return Math.max(0, Math.min(100, Math.round(v)));
}

export interface ImportResult {
  history: ReadHistory;
  compendium: CompendiumProgress | null;
  notes: Notes | null;
}

/** Validate an imported file (v1 or v2) and return sanitized data. Throws on bad input. */
export function parseImport(text: string): ImportResult {
  const parsed: unknown = JSON.parse(text);
  const compendium =
    parsed && typeof parsed === 'object' && 'compendium' in parsed
      ? sanitizeCompendium((parsed as { compendium: unknown }).compendium)
      : null;
  const notes =
    parsed && typeof parsed === 'object' && 'notes' in parsed
      ? sanitizeNotes((parsed as { notes: unknown }).notes)
      : null;
  return { history: parseHistory(parsed), compendium, notes };
}

function parseHistory(parsed: unknown): ReadHistory {
  const source =
    parsed && typeof parsed === 'object' && 'history' in parsed
      ? (parsed as { history: unknown }).history
      : parsed;
  if (!source || typeof source !== 'object') throw new Error('File does not contain reading history.');

  const out: ReadHistory = {};
  for (const value of Object.values(source as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    const e = value as Partial<ReadEntry>;
    const path = typeof e.path === 'string' ? normalizePath(e.path) : null;
    if (!isReadingPath(path)) continue;
    out[path] = {
      path,
      title: typeof e.title === 'string' ? e.title.slice(0, 300) : path,
      status: e.status === 'read' ? 'read' : 'in-progress',
      lastVisited: typeof e.lastVisited === 'number' ? e.lastVisited : 0,
      scrollProgress: clampProgress(e.scrollProgress),
    };
  }
  return out;
}

/** Merge two histories: keep the most advanced status and progress, newest visit/title. */
export function mergeHistories(a: ReadHistory, b: ReadHistory): ReadHistory {
  const out: ReadHistory = { ...a };
  for (const [path, inc] of Object.entries(b)) {
    const cur = out[path];
    if (!cur) {
      out[path] = inc;
      continue;
    }
    const newer = inc.lastVisited > cur.lastVisited ? inc : cur;
    out[path] = {
      path,
      title: newer.title || cur.title,
      status: cur.status === 'read' || inc.status === 'read' ? 'read' : 'in-progress',
      lastVisited: Math.max(cur.lastVisited, inc.lastVisited),
      scrollProgress: Math.max(cur.scrollProgress, inc.scrollProgress),
    };
  }
  return out;
}
