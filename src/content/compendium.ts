import {
  COMPENDIUM_KEY,
  QUESTION_HASH_PREFIX,
  compendiumStats,
  getCompendium,
  requiredMs,
  sanitizeCompendium,
  setCompendium,
  type CompendiumProgress,
} from '../shared/compendium';
import { cleanText } from '../shared/progress';
import { initNotes } from './notes';
import cardCss from './compendium-card.css?inline';

const PREFS_KEY = 'cccPrefs';
const TICK_MS = 1_000;
/** Longest gap credited for one tick (guards against sleep/suspend jumps). */
const MAX_TICK_CREDIT_MS = 1_500;
/**
 * No input for this long → assume the reader stepped away. Must stay ≥ MAX_CREDIT_MS (shared/compendium.ts) so that
 * reading even the longest answer without touching the mouse is never blocked.
 */
const IDLE_MS = 60_000;
/** Scrolling faster than this many viewport-heights per second is skimming. */
const SKIM_VH_PER_SEC = 0.75;
const SAVE_EVERY_MS = 3_000;
/**
 * The reading zone: everything on screen except the bottom 15% (text just peeking in).
 * The very top is included so the first question on screen is never skipped.
 */
const BAND_MARGIN = '0px 0px -15% 0px';

const Q_CLASS = 'ccc-rt-q';
const MARK_CLASS = 'ccc-rt-mark';
const PAGE_CSS = `
@property --ccc-fill{syntax:"<percentage>";inherits:true;initial-value:0%}
.${Q_CLASS}{position:relative;scroll-margin-top:12vh;transition:--ccc-fill 1s linear}
.${Q_CLASS}::before{content:"";position:absolute;left:-12px;top:.15em;bottom:.15em;width:3px;border-radius:2px;
  background:linear-gradient(to bottom,#b8862b var(--ccc-fill),rgba(184,134,43,.18) var(--ccc-fill));
  opacity:0;transition:opacity .4s ease}
.${Q_CLASS}[data-ccc-state="partial"]::before{opacity:1}
.${Q_CLASS}[data-ccc-state="read"]::before{opacity:1;background:#b8862b}
.${MARK_CLASS}{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;
  width:1.6em;height:1.6em;margin-left:.5em;vertical-align:middle;border:1px solid #c9b48a;border-radius:50%;
  font:600 13px/1 system-ui,-apple-system,"Segoe UI",sans-serif;color:#8a7a66;background:#fffaf0;
  cursor:pointer;user-select:none;transition:background .2s ease,color .2s ease,border-color .2s ease}
.${MARK_CLASS}:hover{border-color:#b8862b;color:#7a1f2b}
.${MARK_CLASS}:focus-visible{outline:2px solid #7a1f2b;outline-offset:2px}
.${MARK_CLASS}[aria-pressed="true"]{background:#b8862b;border-color:#b8862b;color:#fff}
@media (prefers-reduced-motion:reduce){.${Q_CLASS},.${MARK_CLASS}{transition:none}}
@media print{.${Q_CLASS}::before,.${MARK_CLASS}{display:none!important}}
`;

interface Question {
  n: number;
  el: HTMLParagraphElement;
  title: string;
  words: number;
  required: number;
}

type ReadingState = 'reading' | 'skimming' | 'idle' | 'away' | 'read';

/** Find the 598 numbered questions and group each with the answer text that follows it. */
function buildQuestions(): { questions: Question[]; owner: Map<Element, Question> } {
  const questions: Question[] = [];
  const owner = new Map<Element, Question>();
  let current = null as Question | null;
  let lastN = 0;
  let words = 0;

  const finish = () => {
    if (current) {
      current.words = words;
      current.required = requiredMs(words);
    }
  };

  for (const p of document.querySelectorAll<HTMLParagraphElement>('p')) {
    const text = cleanText(p.textContent);
    // The closing appendix (prayers, formulas) is not part of the Q&A. The page's own table of
    // contents also lists "APPENDIX" near the top, so only stop once the questions have begun.
    if (lastN > 0 && /^APPENDIX$/i.test(text)) break;
    const bold = p.querySelector('b');
    const m = /^(\d{1,3})\.\s+\S/.exec(text);
    const n = m?.[1] ? Number(m[1]) : NaN;
    // A question is a numbered paragraph whose number is bold and continues the sequence.
    // (From Q. 568 the site puts the period outside the <b>, so match the number only.)
    if (bold && m && Number(/^\d+/.exec(cleanText(bold.textContent))?.[0]) === n && n === lastN + 1) {
      finish();
      current = { n, el: p, title: text.replace(/^\d+\.\s*/, ''), words: 0, required: 0 };
      lastN = n;
      words = text.split(' ').length;
      questions.push(current);
      owner.set(p, current);
      p.classList.add(Q_CLASS);
      continue;
    }
    if (current && text) {
      words += text.split(' ').length;
      owner.set(p, current);
    }
  }
  finish();
  return { questions, owner };
}

interface Card {
  render(view: {
    q: Question | undefined;
    fill: number;
    state: ReadingState;
    read: number;
    total: number;
    percent: number;
    resumeTo: number | null;
  }): void;
}

function mountCard(handlers: {
  onToggleRead: () => void;
  onResume: () => void;
  onCollapse: (collapsed: boolean) => void;
}): Card & { setCollapsed(c: boolean): void } {
  const host = document.createElement('div');
  host.id = 'ccc-reading-tracker';
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = cardCss;
  const card = document.createElement('div');
  card.className = 'card';
  card.innerHTML = `
    <div class="bar"><div class="fill"></div></div>
    <button type="button" class="pill" aria-label="Show reading progress"><span class="pill-pct"></span></button>
    <div class="body">
      <div class="row head">
        <span class="qnum"></span>
        <span class="meter" aria-hidden="true"><span class="meter-fill"></span></span>
        <span class="state" role="status" aria-live="polite"></span>
        <button type="button" class="min" aria-label="Minimize">–</button>
      </div>
      <div class="row">
        <span class="overall"></span>
      </div>
      <div class="row actions">
        <button type="button" class="toggle"></button>
        <button type="button" class="resume"></button>
      </div>
    </div>`;
  shadow.append(style, card);
  document.documentElement.append(host);

  const q$ = <T extends HTMLElement>(s: string) => card.querySelector<T>(s)!;
  const fill = q$('.fill');
  const pillPct = q$('.pill-pct');
  const qnum = q$('.qnum');
  const meterFill = q$('.meter-fill');
  const state = q$('.state');
  const overall = q$('.overall');
  const toggle = q$<HTMLButtonElement>('.toggle');
  const resume = q$<HTMLButtonElement>('.resume');

  toggle.addEventListener('click', handlers.onToggleRead);
  resume.addEventListener('click', handlers.onResume);
  q$('.min').addEventListener('click', () => handlers.onCollapse(true));
  q$('.pill').addEventListener('click', () => handlers.onCollapse(false));

  const STATE_TEXT: Record<ReadingState, string> = {
    reading: 'Reading…',
    skimming: 'Paused · scrolling fast',
    idle: 'Paused',
    away: 'Paused',
    read: '✓ Read',
  };

  let lastState: ReadingState | null = null;
  return {
    setCollapsed(c) {
      card.classList.toggle('collapsed', c);
    },
    render(v) {
      fill.style.width = `${v.percent}%`;
      pillPct.textContent = `${v.percent}%`;
      card.dataset.state = v.state;
      if (v.q) {
        qnum.textContent = `Q. ${v.q.n}`;
        qnum.title = v.q.title;
        meterFill.style.width = `${Math.round(v.fill * 100)}%`;
        toggle.hidden = false;
        toggle.textContent = v.state === 'read' ? 'Unmark' : 'Mark read';
        toggle.setAttribute('aria-label', `${v.state === 'read' ? 'Unmark' : 'Mark'} question ${v.q.n} as read`);
      } else {
        qnum.textContent = 'Compendium';
        meterFill.style.width = '0%';
        toggle.hidden = true;
      }
      if (lastState !== v.state) {
        state.textContent = v.q ? STATE_TEXT[v.state] : '';
        lastState = v.state;
      }
      overall.textContent = `${v.read} of ${v.total} questions read · ${v.percent}%`;
      resume.hidden = v.resumeTo === null;
      if (v.resumeTo !== null) resume.textContent = `Resume at Q. ${v.resumeTo} ↓`;
    },
  };
}

export async function initCompendiumPage(): Promise<void> {
  const { questions, owner } = buildQuestions();
  if (questions.length === 0) return;
  const byNum = new Map(questions.map((q) => [q.n, q]));

  const style = document.createElement('style');
  style.textContent = PAGE_CSS;
  document.head.append(style);

  let progress: CompendiumProgress = await getCompendium();
  progress = { ...progress, total: questions.length, lastVisited: Date.now() };
  let lastWritten = '';
  let dirty = true;
  let lastSave = 0;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const scrollToQuestion = (n: number, smooth: boolean) => {
    byNum.get(n)?.el.scrollIntoView({ block: 'start', behavior: smooth && !reducedMotion ? 'smooth' : 'auto' });
  };

  // ---- Page marks -------------------------------------------------------------------------
  // A "–" / "✓" button after every question title toggles that question by hand.
  const markButtons = new Map<number, HTMLButtonElement>();
  for (const q of questions) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = MARK_CLASS;
    btn.dataset.cccQ = String(q.n);
    q.el.append(btn);
    markButtons.set(q.n, btn);
  }

  void initNotes(questions).catch((err: unknown) => console.warn('[CCC Reading Tracker] notes', err));

  function paint(q: Question): void {
    const isRead = !!progress.read[q.n];
    const btn = markButtons.get(q.n);
    if (btn && btn.getAttribute('aria-pressed') !== String(isRead)) {
      btn.textContent = isRead ? '✓' : '–';
      btn.setAttribute('aria-pressed', String(isRead));
      btn.setAttribute('aria-label', `Question ${q.n}: ${isRead ? 'completed' : 'not completed'}`);
      btn.title = isRead ? 'Completed. Click to mark as not read.' : 'Click to mark as read.';
    }
    if (isRead) {
      q.el.dataset.cccState = 'read';
    } else if (progress.partial[q.n]) {
      q.el.dataset.cccState = 'partial';
      q.el.style.setProperty('--ccc-fill', `${Math.round((progress.partial[q.n]! / q.required) * 100)}%`);
    } else {
      delete q.el.dataset.cccState;
    }
  }
  await new Promise<void>((r) =>
    requestAnimationFrame(() => {
      questions.forEach(paint);
      r();
    }),
  );

  // ---- Reading-zone tracking --------------------------------------------------------------
  // Track visibility per element (a question spans several paragraphs) and derive the set of
  // questions in the zone from that. Counting up/down per question breaks on the observer's
  // first callback, which reports "not intersecting" for elements that were never visible.
  const visibleEls = new Set<Element>();
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (e.isIntersecting) visibleEls.add(e.target);
        else visibleEls.delete(e.target);
      }
    },
    { rootMargin: BAND_MARGIN, threshold: 0 },
  );
  for (const el of owner.keys()) io.observe(el);
  const questionsInZone = (): Question[] => {
    const set = new Set<Question>();
    for (const el of visibleEls) {
      const q = owner.get(el);
      if (q) set.add(q);
    }
    return [...set].sort((a, b) => a.n - b.n);
  };

  let lastInput = Date.now();
  const markInput = () => (lastInput = Date.now());
  for (const ev of ['scroll', 'wheel', 'mousemove', 'keydown', 'touchstart', 'pointerdown'] as const) {
    window.addEventListener(ev, markInput, { passive: true });
  }

  let current: Question | undefined;
  let state: ReadingState = 'idle';
  let lastTick = performance.now();
  let lastScrollY = window.scrollY;
  let collapsed = false;
  /** Questions the reader un-marked by hand are not auto-credited again during this visit. */
  const suppressed = new Set<number>();

  /** Mark a question read/unread by hand (page button or card). */
  function setRead(q: Question, isRead: boolean): void {
    if (isRead) {
      suppressed.delete(q.n);
      const partial = { ...progress.partial };
      delete partial[q.n];
      progress = { ...progress, read: { ...progress.read, [q.n]: Date.now() }, partial };
    } else {
      const read = { ...progress.read };
      delete read[q.n];
      const partial = { ...progress.partial };
      delete partial[q.n];
      progress = { ...progress, read, partial };
      suppressed.add(q.n);
    }
    paint(q);
    dirty = true;
    void save(true).catch(() => {});
    render();
  }

  document.addEventListener('click', (e) => {
    const btn = (e.target as Element | null)?.closest?.(`.${MARK_CLASS}`);
    if (!(btn instanceof HTMLButtonElement)) return;
    e.preventDefault();
    const q = byNum.get(Number(btn.dataset.cccQ));
    if (q) setRead(q, !progress.read[q.n]);
  });

  const card = mountCard({
    onToggleRead: () => {
      if (current) setRead(current, !progress.read[current.n]);
    },
    onResume: () => {
      const target = compendiumStats(progress).nextQuestion;
      if (target) scrollToQuestion(target, true);
    },
    onCollapse: (c) => {
      collapsed = c;
      card.setCollapsed(c);
      void chrome.storage.local.set({ [PREFS_KEY]: { compendiumCardCollapsed: c } }).catch(() => {});
    },
  });
  void (async () => {
    const prefs = (await chrome.storage.local.get(PREFS_KEY))[PREFS_KEY] as
      | { compendiumCardCollapsed?: boolean }
      | undefined;
    collapsed = prefs?.compendiumCardCollapsed === true;
    card.setCollapsed(collapsed);
  })().catch(() => {});

  function render(): void {
    const stats = compendiumStats(progress);
    const fill = current
      ? progress.read[current.n]
        ? 1
        : Math.min(1, (progress.partial[current.n] ?? 0) / current.required)
      : 0;
    // Offer "resume" only when the reader is away from their place.
    const far = stats.nextQuestion !== null && (!current || Math.abs(stats.nextQuestion - current.n) > 2);
    card.render({
      q: current,
      fill,
      state: current && progress.read[current.n] ? 'read' : state,
      read: stats.read,
      total: stats.total,
      percent: stats.percent,
      resumeTo: far ? stats.nextQuestion : null,
    });
  }

  async function save(force = false): Promise<void> {
    if (!dirty && !force) return;
    dirty = false;
    lastSave = Date.now();
    progress = { ...progress, lastVisited: Date.now() };
    lastWritten = JSON.stringify(progress);
    await setCompendium(progress);
  }

  function tick(): void {
    const now = performance.now();
    const dt = Math.min(now - lastTick, MAX_TICK_CREDIT_MS);
    lastTick = now;
    const dy = Math.abs(window.scrollY - lastScrollY);
    lastScrollY = window.scrollY;

    const band = questionsInZone();
    // Reading is serial: attention goes to the first unfinished question on screen, in reading
    // order. When it completes, the next one starts. Questions that are already done are skipped.
    const focus = band.find((q) => !progress.read[q.n] && !suppressed.has(q.n));
    const shown = focus ?? band[0];
    if (shown && shown !== current) {
      current = shown;
      if (progress.lastQuestion !== shown.n) {
        progress = { ...progress, lastQuestion: shown.n };
        dirty = true;
      }
    }

    const vhPerSec = dy / window.innerHeight / (Math.max(dt, 1) / 1000);
    if (document.visibilityState !== 'visible' || !document.hasFocus()) state = 'away';
    else if (Date.now() - lastInput > IDLE_MS) state = 'idle';
    else if (vhPerSec > SKIM_VH_PER_SEC) state = 'skimming';
    else state = 'reading';

    if (state === 'reading' && focus) {
      const credited = (progress.partial[focus.n] ?? 0) + dt;
      if (credited >= focus.required) {
        const partial = { ...progress.partial };
        delete partial[focus.n];
        progress = { ...progress, read: { ...progress.read, [focus.n]: Date.now() }, partial };
      } else {
        progress = { ...progress, partial: { ...progress.partial, [focus.n]: credited } };
      }
      dirty = true;
      paint(focus);
    }

    render();
    if (dirty && Date.now() - lastSave > SAVE_EVERY_MS) void save().catch(() => {});
  }

  // Deep link from the popup: #ccc-q124
  const hashMatch = new RegExp(`^${QUESTION_HASH_PREFIX}(\\d+)$`).exec(location.hash);
  if (hashMatch?.[1]) scrollToQuestion(Number(hashMatch[1]), false);

  window.setInterval(tick, TICK_MS);
  document.addEventListener('visibilitychange', () => {
    lastTick = performance.now();
    if (document.visibilityState === 'hidden') void save().catch(() => {});
  });
  window.addEventListener('pagehide', () => void save().catch(() => {}));

  // Adopt changes made elsewhere (popup reset/import, another tab), ignoring our own echoes.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !(COMPENDIUM_KEY in changes)) return;
    const next = changes[COMPENDIUM_KEY]?.newValue;
    if (JSON.stringify(next) === lastWritten) return;
    progress = { ...sanitizeCompendium(next), total: questions.length };
    questions.forEach(paint);
    render();
  });

  tick();
}
