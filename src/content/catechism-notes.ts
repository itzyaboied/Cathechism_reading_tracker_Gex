import { cleanText } from '../shared/progress';
import { CATECHISM_NOTES, initNotes, type NoteTarget } from './notes';

/** CCC paragraph numbers run 1–2865 across the whole Catechism. */
const MAX_PARAGRAPH = 2865;

/**
 * Find the numbered paragraphs on a Catechism page. A paragraph is a <p> whose first text
 * starts with its CCC number ("1  God, infinitely perfect…"), sometimes wrapped in <i> on
 * "In Brief" pages. Footnotes also start with a number, but inside a link (<a name=$4>4</a>),
 * so text inside links is excluded, as is anything after the footnote rule (<hr>).
 */
function findParagraphs(): NoteTarget[] {
  const targets: NoteTarget[] = [];
  let last = 0;
  for (const p of document.querySelectorAll<HTMLParagraphElement>('p')) {
    if (p.querySelector('hr')) continue;
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
    let first: Text | null = null;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.textContent?.trim()) {
        first = node as Text;
        break;
      }
    }
    if (!first || first.parentElement?.closest('a')) continue;
    const m = /^(\s*)(\d{1,4})(?=\s)/.exec(first.textContent ?? '');
    if (!m?.[2]) continue;
    const n = Number(m[2]);
    if (n <= last || n > MAX_PARAGRAPH) continue;
    last = n;

    const numberNode = first;
    const numberEnd = (m[1]?.length ?? 0) + m[2].length;
    const preview = cleanText(p.textContent).replace(/^\d+\s*/, '');
    targets.push({
      n,
      el: p,
      title: preview.length > 90 ? `${preview.slice(0, 90)}…` : preview,
      // Put the pencil right after the paragraph number: "27 ✎ The desire for God…"
      placeButton: (btn) => {
        btn.classList.add('ccc-rt-note--inline');
        const rest = numberNode.splitText(numberEnd);
        rest.before(btn);
      },
    });
  }
  return targets;
}

export async function initCatechismNotes(): Promise<void> {
  await initNotes(findParagraphs(), CATECHISM_NOTES);
}
