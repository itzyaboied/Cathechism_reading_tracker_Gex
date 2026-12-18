import { COMPENDIUM_KEY, compendiumStats, getCompendium } from '../shared/compendium';
import { computeStats } from '../shared/progress';
import { HISTORY_KEY, TOC_KEY, getHistory, getToc } from '../shared/storage';
import { INDEX_URL } from '../shared/url';

/**
 * Stateless: everything is recomputed from chrome.storage on each event,
 * so it is safe for the service worker to be suspended at any time.
 * The badge shows the percentage for whichever book was read most recently.
 */
async function updateBadge(): Promise<void> {
  const [history, toc, comp] = await Promise.all([getHistory(), getToc(), getCompendium()]);
  const ccc = computeStats(history, toc);
  const cs = compendiumStats(comp);
  const lastCcc = Math.max(0, ...Object.values(history).map((e) => e.lastVisited));
  const showComp = comp.lastVisited > lastCcc;

  const pct = showComp ? cs.percent : ccc.percent;
  await chrome.action.setBadgeBackgroundColor({ color: '#7a1f2b' });
  await chrome.action.setBadgeTextColor({ color: '#ffffff' });
  await chrome.action.setBadgeText({ text: pct === null ? '' : `${pct}%` });

  const lines = ['Catechism Reading Tracker'];
  if (ccc.percent !== null) lines.push(`Catechism: ${ccc.read} of ${ccc.total} sections (${ccc.percent}%)`);
  if (comp.lastVisited > 0) lines.push(`Compendium: ${cs.read} of ${cs.total} questions (${cs.percent}%)`);
  await chrome.action.setTitle({ title: lines.join('\n') });
}

function safeUpdate(): void {
  updateBadge().catch((err: unknown) => console.warn('[CCC Reading Tracker] badge', err));
}

chrome.runtime.onInstalled.addListener((details) => {
  safeUpdate();
  if (details.reason === 'install') {
    // Open the Table of Contents once so the full section list can be learned.
    chrome.tabs.create({ url: INDEX_URL }).catch(() => {});
  }
});

chrome.runtime.onStartup.addListener(safeUpdate);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (HISTORY_KEY in changes || TOC_KEY in changes || COMPENDIUM_KEY in changes)) {
    safeUpdate();
  }
});
