import { buildIndex, normalizeTerm, parseDefinition, type GlossaryEntry, type GlossaryIndex } from '../shared/glossary';
import { PREFS_KEY, getPrefs } from '../shared/prefs';
import popCss from './glossary.css?inline';

const TERM_CLASS = 'ccc-rt-term';
const OPEN_CLASS = 'ccc-rt-term--open';

/** Never mark words inside these. */
const SKIP = `a, button, textarea, input, select, option, script, style, noscript, code, pre, [contenteditable], .${TERM_CLASS}`;
/** One underline per word per block, so dense passages stay readable. */
const BLOCK = 'p, li, td, th, dd, dt, blockquote, h1, h2, h3, h4, h5, h6';

const PAGE_CSS = `
.${TERM_CLASS} {
  text-decoration: underline dotted rgb(184 134 43 / 0.9);
  text-decoration-thickness: 1.5px;
  text-underline-offset: 3px;
  cursor: help;
  border-radius: 3px;
  transition: background-color 0.15s;
}
.${TERM_CLASS}:hover, .${OPEN_CLASS} {
  background-color: rgb(184 134 43 / 0.16);
  text-decoration-style: solid;
}
`;

let index: GlossaryIndex | undefined;
function getIndex(): GlossaryIndex {
  index ??= buildIndex();
  return index;
}

/** Wrap glossary words under `root` in clickable spans. Returns how many were marked. */
export function markTerms(root: Element = document.body): number {
  const idx = getIndex();
  const seen = new WeakMap<Element, Set<GlossaryEntry>>();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.nodeValue && /\p{L}{4}/u.test(node.nodeValue) && !node.parentElement?.closest(SKIP)
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_REJECT,
  });
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);

  let count = 0;
  for (const node of nodes) {
    const text = node.nodeValue ?? '';
    const block = node.parentElement?.closest(BLOCK) ?? root;
    let used = seen.get(block);
    if (!used) seen.set(block, (used = new Set()));

    let frag: DocumentFragment | undefined;
    let last = 0;
    idx.regex.lastIndex = 0;
    for (const m of text.matchAll(idx.regex)) {
      const entry = idx.resolve(m[0]);
      if (!entry || used.has(entry)) continue;
      used.add(entry);
      frag ??= document.createDocumentFragment();
      if (m.index > last) frag.append(text.slice(last, m.index));
      const span = document.createElement('span');
      span.className = TERM_CLASS;
      span.dataset['term'] = entry.w;
      span.textContent = m[0];
      frag.append(span);
      last = m.index + m[0].length;
      count++;
    }
    if (!frag) continue;
    if (last < text.length) frag.append(text.slice(last));
    node.replaceWith(frag);
  }
  return count;
}

/** Undo `markTerms`, restoring the page's original text nodes. */
export function unmarkTerms(root: Element = document.body): void {
  const parents = new Set<Node>();
  for (const span of root.querySelectorAll(`.${TERM_CLASS}`)) {
    if (span.parentNode) parents.add(span.parentNode);
    span.replaceWith(span.textContent ?? '');
  }
  for (const p of parents) p.normalize();
}

// ==== Definition popover =====================================================================

interface Popover {
  show(entry: GlossaryEntry, anchor: HTMLElement, clicked: string): void;
  hide(): void;
  contains(node: EventTarget | null): boolean;
  isOpen(): boolean;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function createPopover(idx: GlossaryIndex): Popover {
  const host = document.createElement('div');
  host.id = 'ccc-reading-tracker-define';
  host.style.cssText = 'all:initial;position:absolute;top:0;left:0;width:0;height:0;z-index:2147483646;';
  const root = host.attachShadow({ mode: 'open' });
  const style = el('style');
  style.textContent = popCss;
  root.append(style);

  const box = el('div', 'pop');
  box.setAttribute('role', 'dialog');
  box.hidden = true;
  const head = el('div', 'head');
  const back = el('button', 'back', '←');
  back.type = 'button';
  const word = el('span', 'word');
  const pos = el('span', 'pos');
  const close = el('button', 'close', '×');
  close.type = 'button';
  close.setAttribute('aria-label', 'Close definition');
  head.append(back, word, pos, close);
  const from = el('p', 'from');
  const tag = el('p', 'tag', 'Church meaning');
  const def = el('p', 'def');
  box.append(head, from, tag, def);
  root.append(box);
  document.documentElement.append(host);

  let anchor: HTMLElement | undefined;
  /** Words opened from links, so “←” can step back through them. */
  const stack: GlossaryEntry[] = [];

  function render(entry: GlossaryEntry, clicked?: string): void {
    word.textContent = entry.w;
    pos.textContent = entry.pos;
    box.setAttribute('aria-label', `Definition of ${entry.w}`);
    const form = clicked?.replace(/\s+/g, ' ');
    from.hidden = !form || normalizeTerm(form) === normalizeTerm(entry.w);
    if (form) from.textContent = `“${form}” is a form of “${entry.w}”`;
    tag.hidden = !entry.church;

    def.replaceChildren();
    for (const part of parseDefinition(entry, idx)) {
      if (!part.target) {
        def.append(part.text);
        continue;
      }
      const target = part.target;
      const link = el('button', 'xref', part.text);
      link.type = 'button';
      link.title = `See “${target.w}”`;
      link.addEventListener('click', () => {
        stack.push(entry);
        render(target);
        position();
      });
      def.append(link);
    }
    const prev = stack.at(-1);
    back.hidden = !prev;
    if (prev) {
      back.setAttribute('aria-label', `Back to ${prev.w}`);
      back.title = `Back to “${prev.w}”`;
    }
  }

  function position(): void {
    if (!anchor || box.hidden) return;
    const r = anchor.getClientRects()[0] ?? anchor.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const width = Math.min(320, vw - 16);
    box.style.width = `${width}px`;
    const h = box.offsetHeight;
    const left = Math.max(8, Math.min(r.left - 12, vw - width - 8));
    const below = r.bottom + 8;
    const top = below + h > window.innerHeight - 8 && r.top - h - 8 > 8 ? r.top - h - 8 : below;
    box.style.left = `${left + window.scrollX}px`;
    box.style.top = `${top + window.scrollY}px`;
  }

  back.addEventListener('click', () => {
    const prev = stack.pop();
    if (prev) render(prev);
    position();
  });
  close.addEventListener('click', () => hide());

  function hide(): void {
    box.hidden = true;
    anchor?.classList.remove(OPEN_CLASS);
    anchor = undefined;
    stack.length = 0;
  }

  window.addEventListener('resize', position, { passive: true });

  return {
    show(entry, a, clicked) {
      anchor?.classList.remove(OPEN_CLASS);
      anchor = a;
      anchor.classList.add(OPEN_CLASS);
      stack.length = 0;
      render(entry, clicked);
      box.hidden = false;
      position();
    },
    hide,
    contains: (node) => node === host,
    isOpen: () => !box.hidden,
  };
}

// ==== Wiring =================================================================================

let installed = false;

/** Underline harder words on this page; click one to see what it means. */
export async function initGlossary(): Promise<void> {
  if (installed) return;
  installed = true;

  const style = document.createElement('style');
  style.textContent = PAGE_CSS;
  document.head.append(style);

  let pop: Popover | undefined;
  let enabled = (await getPrefs()).glossary !== false;
  if (enabled) markTerms();

  document.addEventListener('click', (e) => {
    const t = e.target instanceof Element ? e.target.closest<HTMLElement>(`.${TERM_CLASS}`) : null;
    if (t) {
      const entry = getIndex().byHeadword(t.dataset['term'] ?? '');
      if (!entry) return;
      e.preventDefault();
      pop ??= createPopover(getIndex());
      pop.show(entry, t, t.textContent ?? entry.w);
      return;
    }
    if (pop?.isOpen() && !pop.contains(e.target)) pop.hide();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && pop?.isOpen()) pop.hide();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !(PREFS_KEY in changes)) return;
    const next = (changes[PREFS_KEY]?.newValue as { glossary?: boolean } | undefined)?.glossary !== false;
    if (next === enabled) return;
    enabled = next;
    pop?.hide();
    if (enabled) markTerms();
    else unmarkTerms();
  });
}
