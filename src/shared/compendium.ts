/**
 * Compendium of the Catechism (single long page, 598 numbered questions).
 * Progress is stored per question under `cccCompendium`.
 */

export const COMPENDIUM_KEY = 'cccCompendium';
export const COMPENDIUM_PATH = '/archive/compendium_ccc/documents/archive_2005_compendium-ccc_en.html';
export const COMPENDIUM_URL = `https://www.vatican.va${COMPENDIUM_PATH}`;
/** The site does not provide per-question anchors; the content script understands this hash. */
export const QUESTION_HASH_PREFIX = '#ccc-q';
export const COMPENDIUM_TOTAL_DEFAULT = 598;

/**
 * Anti-skim rule. Average adult silent reading of non-fiction is ~238 wpm (Brysbaert, 2019).
 * Questions are credited one at a time, in reading order, while the reader is actually on the
 * page. A question completes after the time it would take at CREDIT_WPM (≈3× average speed,
 * so the fill keeps pace with a quick reader), clamped to [MIN, MAX]. Skimming is excluded by
 * the scroll-speed, focus and idle guards rather than by a long wait.
 */
export const CREDIT_WPM = 750;
export const MIN_CREDIT_MS = 1_500;
export const MAX_CREDIT_MS = 30_000;

export function requiredMs(words: number): number {
  return Math.min(MAX_CREDIT_MS, Math.max(MIN_CREDIT_MS, Math.round((words / CREDIT_WPM) * 60_000)));
}

export interface CompendiumProgress {
  /** Question number (as string key) -> timestamp it was completed. */
  read: Record<string, number>;
  /** Question number -> credited reading time (ms) for questions started but not finished. */
  partial: Record<string, number>;
  /** Last question the reader was on, for "resume". 0 = never opened. */
  lastQuestion: number;
  /** Unix timestamp (ms) of the last visit. */
  lastVisited: number;
  /** Number of questions found on the page. */
  total: number;
}

export function emptyCompendium(): CompendiumProgress {
  return { read: {}, partial: {}, lastQuestion: 0, lastVisited: 0, total: COMPENDIUM_TOTAL_DEFAULT };
}

export function sanitizeCompendium(raw: unknown): CompendiumProgress {
  const base = emptyCompendium();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<CompendiumProgress>;
  const numMap = (m: unknown, max: number): Record<string, number> => {
    const out: Record<string, number> = {};
    if (!m || typeof m !== 'object') return out;
    for (const [k, v] of Object.entries(m as Record<string, unknown>)) {
      const q = Number(k);
      if (Number.isInteger(q) && q >= 1 && q <= 2000 && typeof v === 'number' && Number.isFinite(v)) {
        out[String(q)] = Math.max(0, Math.min(max, v));
      }
    }
    return out;
  };
  return {
    read: numMap(r.read, Number.MAX_SAFE_INTEGER),
    partial: numMap(r.partial, MAX_CREDIT_MS),
    lastQuestion: Number.isInteger(r.lastQuestion) ? Math.max(0, r.lastQuestion as number) : 0,
    lastVisited: typeof r.lastVisited === 'number' ? r.lastVisited : 0,
    total: Number.isInteger(r.total) && (r.total as number) > 0 ? (r.total as number) : base.total,
  };
}

export async function getCompendium(): Promise<CompendiumProgress> {
  const data = await chrome.storage.local.get(COMPENDIUM_KEY);
  return sanitizeCompendium(data[COMPENDIUM_KEY]);
}

export async function setCompendium(p: CompendiumProgress): Promise<void> {
  await chrome.storage.local.set({ [COMPENDIUM_KEY]: p });
}

/** Merge for import: union of read questions, max partial credit, newest position. */
export function mergeCompendium(a: CompendiumProgress, b: CompendiumProgress): CompendiumProgress {
  const read = { ...a.read };
  for (const [q, ts] of Object.entries(b.read)) read[q] = Math.min(read[q] ?? ts, ts);
  const partial: Record<string, number> = {};
  for (const src of [a.partial, b.partial]) {
    for (const [q, ms] of Object.entries(src)) if (!read[q]) partial[q] = Math.max(partial[q] ?? 0, ms);
  }
  const newer = b.lastVisited > a.lastVisited ? b : a;
  return {
    read,
    partial,
    lastQuestion: newer.lastQuestion,
    lastVisited: Math.max(a.lastVisited, b.lastVisited),
    total: Math.max(a.total, b.total),
  };
}

export interface CompendiumStats {
  read: number;
  total: number;
  percent: number;
  /** Where to continue: the first unread question at or after the last position, else the first unread. */
  nextQuestion: number | null;
}

export function compendiumStats(p: CompendiumProgress): CompendiumStats {
  const read = Object.keys(p.read).filter((q) => Number(q) <= p.total).length;
  let nextQuestion: number | null = null;
  const from = Math.max(1, p.lastQuestion);
  for (let q = from; q <= p.total; q++) {
    if (!p.read[q]) {
      nextQuestion = q;
      break;
    }
  }
  if (nextQuestion === null) {
    for (let q = 1; q < from; q++) {
      if (!p.read[q]) {
        nextQuestion = q;
        break;
      }
    }
  }
  return { read, total: p.total, percent: Math.floor((read / p.total) * 100), nextQuestion };
}

export function questionUrl(q: number): string {
  return `${COMPENDIUM_URL}${QUESTION_HASH_PREFIX}${q}`;
}
