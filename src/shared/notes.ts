/**
 * Reading notes, stored locally under `cccNotes`:
 *  - one note per Compendium question (`questions`, keyed 1–598),
 *  - one note per Catechism paragraph (`paragraphs`, keyed by CCC paragraph number 1–2865),
 *  - any number of named "general notes" sections, shared by both books.
 */

export const NOTES_KEY = 'cccNotes';
const MAX_TEXT = 100_000;
const MAX_TITLE = 80;

export interface QuestionNote {
  text: string;
  updatedAt: number;
}

export interface GeneralSection {
  id: string;
  title: string;
  text: string;
  updatedAt: number;
}

export type NoteScope = 'questions' | 'paragraphs';

export interface Notes {
  questions: Record<string, QuestionNote>;
  paragraphs: Record<string, QuestionNote>;
  general: GeneralSection[];
  activeSectionId: string | null;
}

export function newSection(title: string): GeneralSection {
  return {
    id: `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    title,
    text: '',
    updatedAt: Date.now(),
  };
}

export function emptyNotes(): Notes {
  const first = newSection('My notes');
  return { questions: {}, paragraphs: {}, general: [first], activeSectionId: first.id };
}

export function sanitizeNotes(raw: unknown): Notes {
  if (!raw || typeof raw !== 'object') return emptyNotes();
  const r = raw as Partial<Notes>;
  const noteMap = (src: unknown, max: number): Record<string, QuestionNote> => {
    const out: Record<string, QuestionNote> = {};
    if (!src || typeof src !== 'object') return out;
    for (const [k, v] of Object.entries(src as Record<string, unknown>)) {
      const q = Number(k);
      if (!Number.isInteger(q) || q < 1 || q > max || !v || typeof v !== 'object') continue;
      const n = v as Partial<QuestionNote>;
      if (typeof n.text !== 'string' || !n.text.trim()) continue;
      out[String(q)] = {
        text: n.text.slice(0, MAX_TEXT),
        updatedAt: typeof n.updatedAt === 'number' ? n.updatedAt : 0,
      };
    }
    return out;
  };
  const questions = noteMap(r.questions, 2000);
  const paragraphs = noteMap(r.paragraphs, 5000);
  const general: GeneralSection[] = [];
  const seen = new Set<string>();
  if (Array.isArray(r.general)) {
    for (const v of r.general as unknown[]) {
      if (!v || typeof v !== 'object') continue;
      const g = v as Partial<GeneralSection>;
      if (typeof g.id !== 'string' || !g.id || seen.has(g.id)) continue;
      seen.add(g.id);
      general.push({
        id: g.id.slice(0, 40),
        title: (typeof g.title === 'string' && g.title.trim() ? g.title : 'Untitled').slice(0, MAX_TITLE),
        text: typeof g.text === 'string' ? g.text.slice(0, MAX_TEXT) : '',
        updatedAt: typeof g.updatedAt === 'number' ? g.updatedAt : 0,
      });
    }
  }
  if (general.length === 0) return { ...emptyNotes(), questions, paragraphs };
  const active = typeof r.activeSectionId === 'string' && seen.has(r.activeSectionId) ? r.activeSectionId : general[0]!.id;
  return { questions, paragraphs, general, activeSectionId: active };
}

export async function getNotes(): Promise<Notes> {
  const data = await chrome.storage.local.get(NOTES_KEY);
  return sanitizeNotes(data[NOTES_KEY]);
}

export async function setNotes(notes: Notes): Promise<void> {
  await chrome.storage.local.set({ [NOTES_KEY]: notes });
}

/** Merge for import: newest version of each note/section wins; nothing is deleted. */
export function mergeNotes(a: Notes, b: Notes): Notes {
  const mergeMap = (x: Record<string, QuestionNote>, y: Record<string, QuestionNote>) => {
    const out = { ...x };
    for (const [k, n] of Object.entries(y)) if (!out[k] || n.updatedAt > out[k].updatedAt) out[k] = n;
    return out;
  };
  const questions = mergeMap(a.questions, b.questions);
  const paragraphs = mergeMap(a.paragraphs, b.paragraphs);
  const byId = new Map(a.general.map((s) => [s.id, s]));
  for (const s of b.general) {
    const cur = byId.get(s.id);
    if (!cur || s.updatedAt > cur.updatedAt) byId.set(s.id, s);
  }
  // Drop the untouched default section if the import brings real sections.
  const general = [...byId.values()].filter(
    (s, _i, all) => !(all.length > 1 && s.title === 'My notes' && !s.text.trim()),
  );
  if (general.length === 0) general.push(...a.general.slice(0, 1));
  const activeSectionId = general.some((s) => s.id === a.activeSectionId) ? a.activeSectionId : general[0]!.id;
  return { questions, paragraphs, general, activeSectionId };
}

export function countNotes(n: Notes): { questions: number; paragraphs: number; sections: number } {
  return {
    questions: Object.keys(n.questions).length,
    paragraphs: Object.keys(n.paragraphs).length,
    sections: n.general.filter((s) => s.text.trim()).length,
  };
}
