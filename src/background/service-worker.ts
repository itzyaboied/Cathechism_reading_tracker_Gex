import { computeStats } from '../shared/progress';
import { HISTORY_KEY, TOC_KEY, getHistory, getToc } from '../shared/storage';
import { INDEX_URL } from '../shared/url';

/**
 * Stateless: everything is recomputed from chrome.storage on each event,
 * so it is safe for the service worker to be suspended at any time.
 */
async function updateBadge(): Promise<void> {
  const [history, toc] = await Promise.all([getHistory(), getToc()]);
  const stats = computeStats(history, toc);
  const text = stats.percent === null ? '' : `${stats.percent}%`;
  await chrome.action.setBadgeBackgroundColor({ color: '#7a1f2b' });
  await chrome.action.setBadgeTextColor({ color: '#ffffff' });
  await chrome.action.setBadgeText({ text });
  await chrome.action.setTitle({
    title:
      stats.percent === null
        ? 'Catechism Reading Tracker'
        : `Catechism Reading Tracker: ${stats.read} of ${stats.total} sections read`,
  });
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
  if (area === 'local' && (HISTORY_KEY in changes || TOC_KEY in changes)) safeUpdate();
});
