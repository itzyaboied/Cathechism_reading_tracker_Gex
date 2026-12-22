import { GLOSSARY, type GlossaryEntry } from './glossary-data';

export type { GlossaryEntry };

/** Lowercase, single-spaced form used for lookups. */
export function normalizeTerm(s: string): string {
  return s.replace(/\s+/g, ' ').trim().toLowerCase();
}

/** Regular -s / -ed / -ing / -ly forms of a word (or of a phrase's last word). */
export function inflections(word: string): string[] {
  const out = new Set<string>();
  const w = word;
  if (/[^aeiou]y$/i.test(w)) {
    const stem = w.slice(0, -1);
    out.add(`${stem}ies`).add(`${stem}ied`).add(`${stem}ying`);
  } else if (/(?:s|x|z|ch|sh)$/i.test(w)) {
    out.add(`${w}es`).add(`${w}ed`).add(`${w}ing`);
  } else if (/e$/i.test(w)) {
    out.add(`${w}s`).add(`${w}d`).add(`${w.slice(0, -1)}ing`).add(`${w}ing`);
  } else {
    out.add(`${w}s`).add(`${w}ed`).add(`${w}ing`);
  }
  if (/le$/i.test(w)) out.add(`${w.slice(0, -1)}y`); // ineffable → ineffably
  else if (/ic$/i.test(w)) out.add(`${w}ally`); // eschatologic → -ally
  else if (!/y$/i.test(w)) out.add(`${w}ly`); // gratuitous → gratuitously
  out.delete(w);
  return [...out];
}

export interface GlossaryMatch {
  entry: GlossaryEntry;
  /** The text as it appears on the page. */
  text: string;
}

export interface GlossaryIndex {
  /** Global, Unicode-aware regex that finds candidate terms in text. */
  regex: RegExp;
  /** Resolve a regex hit to its entry, honoring case-sensitive entries. */
  resolve(text: string): GlossaryEntry | undefined;
  /** Find an entry by headword (case-insensitive). */
  byHeadword(word: string): GlossaryEntry | undefined;
  entries: readonly GlossaryEntry[];
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function buildIndex(entries: readonly GlossaryEntry[] = GLOSSARY): GlossaryIndex {
  const heads = new Map<string, GlossaryEntry>();
  const ci = new Map<string, GlossaryEntry>(); // lowercase form → entry
  const cs = new Map<string, GlossaryEntry>(); // exact form → entry

  for (const e of entries) heads.set(normalizeTerm(e.w), e);

  const formsOf = (e: GlossaryEntry): string[] => {
    const forms = [e.w, ...(e.forms ?? [])];
    if (!e.noAuto) {
      // For phrases, only the last word inflects ("mortal sin" → "mortal sins").
      const sp = e.w.lastIndexOf(' ');
      const head = sp < 0 ? '' : e.w.slice(0, sp + 1);
      const last = e.w.slice(sp + 1);
      for (const f of inflections(last)) forms.push(head + f);
    }
    return forms;
  };

  // Headwords and explicit forms first, so they win over generated forms.
  for (const pass of [0, 1] as const) {
    for (const e of entries) {
      const forms = pass === 0 ? [e.w, ...(e.forms ?? [])] : formsOf(e);
      for (const f of forms) {
        const key = e.cs ? f.replace(/\s+/g, ' ') : normalizeTerm(f);
        const map = e.cs ? cs : ci;
        if (!map.has(key)) map.set(key, e);
      }
    }
  }

  const alts = new Set<string>();
  for (const k of [...ci.keys(), ...cs.keys()]) alts.add(k.toLowerCase());
  const pattern = [...alts]
    .sort((a, b) => b.length - a.length)
    .map((a) => a.split(' ').map(escapeRe).join('\\s+'))
    .join('|');
  const regex = new RegExp(`(?<![\\p{L}\\p{N}\\-])(?:${pattern})(?![\\p{L}\\p{N}\\-])`, 'giu');

  return {
    regex,
    entries,
    resolve(text) {
      const exact = text.replace(/\s+/g, ' ');
      return cs.get(exact) ?? ci.get(normalizeTerm(text));
    },
    byHeadword(word) {
      return heads.get(normalizeTerm(word));
    },
  };
}

/** A run of a definition: plain text, or a link to another entry. */
export type DefPart = { text: string; target?: GlossaryEntry };

/**
 * Split a definition into text and links. `{word}` and `{text|word}` become links; any
 * other glossary term in the text is linked too, so “to be X” always lets you look up X.
 */
export function parseDefinition(entry: GlossaryEntry, index: GlossaryIndex): DefPart[] {
  const parts: DefPart[] = [];
  const linked = new Set<GlossaryEntry>([entry]);
  const pushText = (text: string): void => {
    if (!text) return;
    index.regex.lastIndex = 0;
    let last = 0;
    for (const m of text.matchAll(index.regex)) {
      const target = index.resolve(m[0]);
      if (!target || linked.has(target)) continue;
      linked.add(target);
      if (m.index > last) parts.push({ text: text.slice(last, m.index) });
      parts.push({ text: m[0], target });
      last = m.index + m[0].length;
    }
    if (last < text.length) parts.push({ text: text.slice(last) });
  };

  const re = /\{([^{}|]+)(?:\|([^{}]+))?\}/g;
  let last = 0;
  for (const m of entry.d.matchAll(re)) {
    pushText(entry.d.slice(last, m.index));
    const shown = m[1] ?? '';
    const target = index.byHeadword(m[2] ?? shown);
    if (target && target !== entry) {
      linked.add(target);
      parts.push({ text: shown, target });
    } else {
      parts.push({ text: shown });
    }
    last = m.index + m[0].length;
  }
  pushText(entry.d.slice(last));
  return parts;
}
