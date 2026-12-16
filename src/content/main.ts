import { canonicalPath, isIndexPath, isReadingPath } from '../shared/url';
import { initIndexPage } from './index-page';
import { initReadingPage } from './reading-page';

function main(): void {
  const path = canonicalPath(location.href);
  try {
    if (isIndexPath(path)) {
      void initIndexPage().catch(report);
    } else if (isReadingPath(path)) {
      void initReadingPage(path).catch(report);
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
