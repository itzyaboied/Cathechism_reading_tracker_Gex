import {
  NOTES_KEY,
  getNotes,
  newSection,
  sanitizeNotes,
  setNotes,
  type NoteScope,
  type Notes,
} from '../shared/notes';
import notesCss from './notes.css?inline';

export interface NoteTarget {
  n: number;
  el: HTMLElement;
  title: string;
  /** Where to put the pencil button. Default: at the end of `el`. */
  placeButton?: (btn: HTMLButtonElement) => void;
}

/** What the notes are attached to on this page. */
export interface NotesOptions {
  scope: NoteScope;
  /** Singular noun for labels, e.g. "question" or "paragraph". */
  noun: string;
  /** Card heading, e.g. "Question notes". */
  heading: string;
  /** Short number label, e.g. "Q. 37" or "¶ 27". */
  numLabel: (n: number) => string;
  placeholder: string;
}

export const COMPENDIUM_NOTES: NotesOptions = {
  scope: 'questions',
  noun: 'question',
  heading: 'Question notes',
  numLabel: (n) => `Q. ${n}`,
  placeholder: 'What stood out? A question, a prayer, a line to remember…',
};

export const CATECHISM_NOTES: NotesOptions = {
  scope: 'paragraphs',
  noun: 'paragraph',
  heading: 'Paragraph notes',
  numLabel: (n) => `¶ ${n}`,
  placeholder: 'What stood out? A thought, a question, a line to remember…',
};

const PREFS_KEY = 'cccPrefs';
const SAVE_DELAY_MS = 400;
const NOTE_BTN = 'ccc-rt-note';
const MEMORY_HINT = 'Writing it down helps you remember.';

/** A pencil writing on a line. The pencil body fills in gold once there is a note. */
const PENCIL_SVG =
  '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false" ' +
  'fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M10.6 2.4a1.4 1.4 0 0 1 2 0l.9.9a1.4 1.4 0 0 1 0 2L6.2 12.6 3 13.4l.8-3.2z" fill="var(--ccc-note-fill,none)"/>' +
  '<path d="M9.4 3.6l2.9 2.9"/>' +
  '<path d="M8.5 14.2h5.5"/></svg>';

const PAGE_CSS = `
.${NOTE_BTN}{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;
  width:1.6em;height:1.6em;margin-left:.3em;vertical-align:middle;border-radius:50%;color:#a8957a;cursor:pointer;
  transition:color .2s ease,background .2s ease}
.${NOTE_BTN}.${NOTE_BTN}--inline{margin:0 .3em 0 .35em;vertical-align:-0.25em}
.${NOTE_BTN}:hover{color:#7a1f2b;background:rgba(184,134,43,.12)}
.${NOTE_BTN}:focus-visible{outline:2px solid #7a1f2b;outline-offset:2px}
.${NOTE_BTN}[data-has-note="true"]{color:#b8862b;--ccc-note-fill:#b8862b}
.${NOTE_BTN}[aria-expanded="true"]{color:#7a1f2b;background:rgba(184,134,43,.18)}
@media print{.${NOTE_BTN}{display:none!important}}
`;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { className?: string } = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children);
  return node;
}

function shadowHost(id: string, fixed: boolean): ShadowRoot {
  const host = document.createElement('div');
  host.id = id;
  // The question-notes layer lives in page coordinates; the general panel is fixed.
  host.style.cssText = fixed
    ? 'all:initial;position:fixed;top:0;right:0;z-index:2147483645;'
    : 'all:initial;position:absolute;top:0;left:0;width:0;height:0;z-index:2147483645;';
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = notesCss;
  root.append(style);
  document.documentElement.append(host);
  return root;
}

/** Pages without numbered items still get the General notes panel. */
export async function initNotes(targets: NoteTarget[], opts: NotesOptions = COMPENDIUM_NOTES): Promise<void> {
  const byNum = new Map(targets.map((t) => [t.n, t]));
  let notes: Notes = await getNotes();
  let lastWritten = '';
  let saveTimer: number | undefined;
  const savedListeners = new Set<() => void>();

  function scheduleSave(): void {
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => void flush(), SAVE_DELAY_MS);
  }
  async function flush(): Promise<void> {
    window.clearTimeout(saveTimer);
    lastWritten = JSON.stringify(notes);
    try {
      await setNotes(notes);
      savedListeners.forEach((f) => f());
    } catch {
      /* extension reloaded; nothing to do */
    }
  }
  window.addEventListener('pagehide', () => void flush());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flush();
  });

  const pageStyle = document.createElement('style');
  pageStyle.textContent = PAGE_CSS;
  document.head.append(pageStyle);

  // ==== Per-question / per-paragraph note buttons (left margin) ==============================================
  const layer = shadowHost('ccc-reading-tracker-notes', false);
  const cardsBox = el('div', { className: 'layer' });
  layer.append(cardsBox);

  const noteBtns = new Map<number, HTMLButtonElement>();
  interface OpenCard {
    n: number;
    card: HTMLElement;
    textarea: HTMLTextAreaElement;
    status: HTMLElement;
  }
  const open = new Map<number, OpenCard>();

  function paintNoteBtn(n: number): void {
    const btn = noteBtns.get(n);
    if (!btn) return;
    const has = !!notes[opts.scope][n]?.text.trim();
    btn.dataset.hasNote = String(has);
    btn.setAttribute('aria-expanded', String(open.has(n)));
    btn.title = has ? `Your notes on this ${opts.noun}` : `Add notes to this ${opts.noun}`;
  }

  for (const t of targets) {
    const btn = el('button', { type: 'button', className: NOTE_BTN });
    btn.innerHTML = PENCIL_SVG;
    btn.dataset.cccNoteQ = String(t.n);
    btn.setAttribute('aria-label', `Notes for ${opts.noun} ${t.n}`);
    if (t.placeButton) t.placeButton(btn);
    else t.el.append(btn);
    noteBtns.set(t.n, btn);
    paintNoteBtn(t.n);
  }

  /** Stack open cards in the left margin beside their question/paragraph without overlapping. */
  function layout(): void {
    if (open.size === 0) return;
    const sorted = [...open.values()].sort((a, b) => a.n - b.n);
    let prevBottom = -Infinity;
    for (const c of sorted) {
      const t = byNum.get(c.n)!;
      const r = t.el.getBoundingClientRect();
      const textLeft = r.left + window.scrollX;
      const gutter = r.left - 24;
      const wide = gutter >= 220;
      const width = wide ? Math.min(340, gutter) : Math.min(340, Math.max(240, window.innerWidth - 32));
      const left = wide ? textLeft - width - 16 : Math.max(8 + window.scrollX, textLeft);
      const anchorTop = r.top + window.scrollY + (wide ? 0 : r.height + 6);
      const top = Math.max(anchorTop, prevBottom + 10);
      c.card.style.left = `${left}px`;
      c.card.style.top = `${top}px`;
      c.card.style.width = `${width}px`;
      c.card.classList.toggle('floating', !wide);
      prevBottom = top + c.card.offsetHeight;
    }
  }
  let layoutQueued = false;
  const queueLayout = () => {
    if (layoutQueued) return;
    layoutQueued = true;
    requestAnimationFrame(() => {
      layoutQueued = false;
      layout();
    });
  };
  const ro = new ResizeObserver(queueLayout);
  ro.observe(document.body);
  window.addEventListener('resize', queueLayout, { passive: true });

  function openCard(n: number, focus: boolean): void {
    const t = byNum.get(n);
    if (!t) return;
    if (open.has(n)) {
      if (focus) open.get(n)!.textarea.focus();
      return;
    }
    const textarea = el('textarea', {
      className: 'note-text',
      value: notes[opts.scope][n]?.text ?? '',
      placeholder: opts.placeholder,
      rows: 3,
      spellcheck: true,
    });
    textarea.setAttribute('aria-label', `Your notes for ${opts.noun} ${n}`);
    const status = el('span', { className: 'status' });
    const close = el('button', { type: 'button', className: 'icon-btn', title: 'Close (Esc)', textContent: '×' });
    close.setAttribute('aria-label', `Close notes for ${opts.noun} ${n}`);
    const card = el(
      'article',
      { className: 'note-card' },
      el(
        'header',
        { className: 'card-head' },
        el('span', { className: 'kicker', textContent: opts.heading }),
        el('span', { className: 'qnum', textContent: opts.numLabel(n) }),
        close,
      ),
      el('p', { className: 'qtitle', textContent: t.title, title: t.title }),
      textarea,
      el('footer', { className: 'card-foot' }, el('span', { className: 'hint', textContent: `✍ ${MEMORY_HINT}` }), status),
    );
    card.setAttribute('aria-label', `Notes for ${opts.noun} ${n}`);

    textarea.addEventListener('input', () => {
      const text = textarea.value;
      const map = { ...notes[opts.scope] };
      if (text.trim()) map[n] = { text, updatedAt: Date.now() };
      else delete map[n];
      notes = { ...notes, [opts.scope]: map };
      status.textContent = 'Saving…';
      paintNoteBtn(n);
      scheduleSave();
    });
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeCard(n, true);
      }
    });
    close.addEventListener('click', () => closeCard(n, true));

    const entry: OpenCard = { n, card, textarea, status };
    open.set(n, entry);
    cardsBox.append(card);
    ro.observe(card);
    paintNoteBtn(n);
    layout();
    if (focus) textarea.focus({ preventScroll: true });
  }

  function closeCard(n: number, returnFocus: boolean): void {
    const c = open.get(n);
    if (!c) return;
    ro.unobserve(c.card);
    c.card.remove();
    open.delete(n);
    paintNoteBtn(n);
    void flush();
    layout();
    if (returnFocus) noteBtns.get(n)?.focus();
  }

  savedListeners.add(() => {
    for (const c of open.values()) if (c.status.textContent === 'Saving…') c.status.textContent = 'Saved';
  });

  document.addEventListener('click', (e) => {
    const btn = (e.target as Element | null)?.closest?.(`.${NOTE_BTN}`);
    if (!(btn instanceof HTMLButtonElement)) return;
    e.preventDefault();
    const n = Number(btn.dataset.cccNoteQ);
    if (open.has(n)) closeCard(n, false);
    else openCard(n, true);
  });

  // ==== General notes (top right) =========================================================
  const panelRoot = shadowHost('ccc-reading-tracker-general-notes', true);
  const pill = el('button', { type: 'button', className: 'pill', title: 'Open your general notes' });
  pill.setAttribute('aria-expanded', 'false');
  const pillLabel = el('span', { textContent: 'General notes' });
  pill.append(el('span', { className: 'pill-icon', textContent: '✎' }), pillLabel);

  const minimize = el('button', { type: 'button', className: 'icon-btn', title: 'Close', textContent: '–' });
  minimize.setAttribute('aria-label', 'Close general notes');
  const tabs = el('div', { className: 'tabs', role: 'tablist' });
  tabs.setAttribute('aria-label', 'Note sections');
  const addBtn = el('button', { type: 'button', className: 'tab add', title: 'New section', textContent: '+' });
  addBtn.setAttribute('aria-label', 'Add a new notes section');
  const titleInput = el('input', { className: 'section-title', type: 'text', maxLength: 80 });
  titleInput.setAttribute('aria-label', 'Section name');
  const body = el('textarea', {
    className: 'note-text general',
    placeholder: 'Themes you notice, questions to look up, things to pray about…',
    rows: 6,
    spellcheck: true,
  });
  body.setAttribute('aria-label', 'Section notes');
  const delBtn = el('button', { type: 'button', className: 'link danger', textContent: 'Delete section' });
  const gStatus = el('span', { className: 'status' });
  const panel = el(
    'section',
    { className: 'panel', hidden: true },
    el(
      'header',
      { className: 'card-head' },
      el('span', { className: 'kicker strong', textContent: 'General notes' }),
      minimize,
    ),
    el('p', { className: 'hint top', textContent: `✍ ${MEMORY_HINT} Keep your thoughts here as you read.` }),
    el('div', { className: 'tabs-row' }, tabs, addBtn),
    titleInput,
    body,
    el('footer', { className: 'card-foot' }, delBtn, gStatus),
  );
  panel.setAttribute('aria-label', 'General notes');
  const wrap = el('div', { className: 'general-wrap' }, pill, panel);
  panelRoot.append(wrap);

  const active = () => notes.general.find((s) => s.id === notes.activeSectionId) ?? notes.general[0]!;

  function renderTabs(): void {
    const cur = active();
    tabs.replaceChildren(
      ...notes.general.map((s) => {
        const b = el('button', { type: 'button', className: 'tab', textContent: s.title || 'Untitled', title: s.title });
        b.setAttribute('role', 'tab');
        b.setAttribute('aria-selected', String(s.id === cur.id));
        b.addEventListener('click', () => {
          notes = { ...notes, activeSectionId: s.id };
          renderSection();
          scheduleSave();
        });
        return b;
      }),
    );
  }
  function renderSection(): void {
    const cur = active();
    if (panelRoot.activeElement !== titleInput) titleInput.value = cur.title;
    if (panelRoot.activeElement !== body) body.value = cur.text;
    delBtn.hidden = notes.general.length <= 1 && !cur.text.trim();
    disarmDelete();
    renderTabs();
  }
  function updateActive(patch: Partial<{ title: string; text: string }>): void {
    const cur = active();
    notes = {
      ...notes,
      general: notes.general.map((s) => (s.id === cur.id ? { ...s, ...patch, updatedAt: Date.now() } : s)),
    };
    gStatus.textContent = 'Saving…';
    scheduleSave();
  }
  savedListeners.add(() => {
    if (gStatus.textContent === 'Saving…') gStatus.textContent = 'Saved';
  });

  titleInput.addEventListener('input', () => {
    updateActive({ title: titleInput.value });
    renderTabs();
  });
  titleInput.addEventListener('blur', () => {
    if (!titleInput.value.trim()) {
      updateActive({ title: 'Untitled' });
      renderSection();
    }
  });
  body.addEventListener('input', () => {
    updateActive({ text: body.value });
    delBtn.hidden = false;
  });
  addBtn.addEventListener('click', () => {
    const s = newSection(`Section ${notes.general.length + 1}`);
    notes = { ...notes, general: [...notes.general, s], activeSectionId: s.id };
    renderSection();
    scheduleSave();
    titleInput.focus();
    titleInput.select();
  });

  let deleteTimer: number | undefined;
  function disarmDelete(): void {
    window.clearTimeout(deleteTimer);
    delete delBtn.dataset.armed;
    delBtn.textContent = 'Delete section';
  }
  delBtn.addEventListener('click', () => {
    if (!delBtn.dataset.armed) {
      delBtn.dataset.armed = '1';
      delBtn.textContent = 'Click again to delete';
      deleteTimer = window.setTimeout(disarmDelete, 4_000);
      return;
    }
    const cur = active();
    let general = notes.general.filter((s) => s.id !== cur.id);
    if (general.length === 0) general = [newSection('My notes')];
    notes = { ...notes, general, activeSectionId: general[0]!.id };
    renderSection();
    void flush();
  });

  function setPanelOpen(isOpen: boolean, persist: boolean): void {
    panel.hidden = !isOpen;
    pill.hidden = isOpen;
    pill.setAttribute('aria-expanded', String(isOpen));
    fitPanel();
    if (isOpen) renderSection();
    if (persist) {
      void (async () => {
        const prefs = ((await chrome.storage.local.get(PREFS_KEY))[PREFS_KEY] ?? {}) as Record<string, unknown>;
        await chrome.storage.local.set({ [PREFS_KEY]: { ...prefs, generalNotesOpen: isOpen } });
      })().catch(() => {});
    }
  }
  pill.addEventListener('click', () => {
    setPanelOpen(true, true);
    body.focus({ preventScroll: true });
  });
  minimize.addEventListener('click', () => {
    setPanelOpen(false, true);
    void flush();
    pill.focus();
  });
  panel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      minimize.click();
    }
  });

  /** Use the empty right margin when there is one; otherwise float a compact panel. */
  function fitPanel(): void {
    const first = targets[0]?.el.getBoundingClientRect();
    const rightGutter = first ? window.innerWidth - first.right - 24 : 0;
    const width = rightGutter >= 240 ? Math.min(340, rightGutter) : 300;
    wrap.style.width = `${width}px`;
  }
  window.addEventListener('resize', fitPanel, { passive: true });

  const prefs = ((await chrome.storage.local.get(PREFS_KEY))[PREFS_KEY] ?? {}) as { generalNotesOpen?: boolean };
  setPanelOpen(prefs.generalNotesOpen === true, false);

  // ==== Sync with other tabs / popup (import, reset) =========================================
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !(NOTES_KEY in changes)) return;
    const next = changes[NOTES_KEY]?.newValue;
    if (JSON.stringify(next) === lastWritten) return;
    notes = sanitizeNotes(next);
    for (const t of targets) paintNoteBtn(t.n);
    for (const c of open.values()) {
      if (layer.activeElement !== c.textarea) c.textarea.value = notes[opts.scope][c.n]?.text ?? '';
    }
    renderSection();
    layout();
  });
}
