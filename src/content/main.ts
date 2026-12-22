import { COMPENDIUM_PATH } from '../shared/compendium';
import { canonicalPath, isIndexPath, isReadingPath } from '../shared/url';
import { initCatechismNotes } from './catechism-notes';
import { initCompendiumPage } from './compendium';
import { initGlossary } from './glossary';
import { initIndexPage } from './index-page';
import { initReadingPage } from './reading-page';

function main(): void {
  try {
    if (location.pathname.toLowerCase() === COMPENDIUM_PATH.toLowerCase()) {
      // The glossary runs after the page's own buttons are placed, so it never splits them.
      void initCompendiumPage().then(initGlossary).catch(report);
      return;
    }
    const path = canonicalPath(location.href);
    if (isIndexPath(path)) {
      void initIndexPage().catch(report);
    } else if (isReadingPath(path)) {
      void initReadingPage(path).catch(report);
      void initCatechismNotes().then(initGlossary).catch(report);
    }
    // Help, glossary, concordances, word lists, etc. are intentionally ignored.
  } catch (err) {
    report(err);
  }
}

function report(err: unknown): void {
  // An "Extension context invalidated" error is expected after the extension reloads; stay quiet.
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('Extension context invalidated')) return;
  console.warn('[CCC Reading Tracker]', err);
}

main();
