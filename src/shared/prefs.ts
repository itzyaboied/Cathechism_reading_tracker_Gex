/** Small UI preferences shared by the content scripts and the popup. */
export const PREFS_KEY = 'cccPrefs';

export interface Prefs {
  compendiumCardCollapsed?: boolean;
  generalNotesOpen?: boolean;
  /** Underline harder words with click-to-define. Default on. */
  glossary?: boolean;
}

export async function getPrefs(): Promise<Prefs> {
  const raw = (await chrome.storage.local.get(PREFS_KEY))[PREFS_KEY];
  return raw && typeof raw === 'object' ? (raw as Prefs) : {};
}

/** Merge into the stored prefs, so one setting never wipes another. */
export async function updatePrefs(patch: Prefs): Promise<void> {
  const prefs = await getPrefs();
  await chrome.storage.local.set({ [PREFS_KEY]: { ...prefs, ...patch } });
}
