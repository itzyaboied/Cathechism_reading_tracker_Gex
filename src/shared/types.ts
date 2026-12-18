export type ReadStatus = 'read' | 'in-progress';

export interface ReadEntry {
  /** Canonical uppercase pathname, e.g. "/archive/ENG0015/__P2.HTM". */
  path: string;
  /** Cleaned heading/section title from the page. */
  title: string;
  status: ReadStatus;
  /** Unix timestamp (ms). */
  lastVisited: number;
  /** 0–100, highest scroll depth reached. */
  scrollProgress: number;
}

/** Map of canonical path -> entry. Stored under `cccReadHistory`. */
export type ReadHistory = Record<string, ReadEntry>;

export interface TocItem {
  path: string;
  title: string;
}

/** Table of contents captured from _INDEX.HTM, in reading order. Stored under `cccToc`. */
export interface TocSnapshot {
  items: TocItem[];
  capturedAt: number;
}

export interface ExportFile {
  format: 'ccc-reading-tracker';
  /** 1 = Catechism only; 2 adds the Compendium. */
  version: 1 | 2;
  exportedAt: number;
  history: ReadHistory;
  compendium?: unknown;
  notes?: unknown;
}
