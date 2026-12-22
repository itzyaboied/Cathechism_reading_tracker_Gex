export const ORIGIN = 'https://www.vatican.va';
export const ARCHIVE_PREFIX = '/archive/ENG0015/';
export const INDEX_PATH = `${ARCHIVE_PREFIX}_INDEX.HTM`;
export const INDEX_URL = `${ORIGIN}${INDEX_PATH}`;

/** The pages the content script runs on. Also used to check and re-request site access. */
export const SITE_MATCHES = [
  'https://www.vatican.va/archive/ENG0015/*',
  'https://www.vatican.va/archive/compendium_ccc/documents/archive_2005_compendium-ccc_en.html*',
];

const ARCHIVE_RE = /^\/archive\/eng0015\/([^/]+)$/i;
const READING_RE = /^\/archive\/eng0015\/__p[0-9a-z]+\.htm$/i;
const INDEX_RE = /^\/archive\/eng0015\/_index\.htm$/i;

/**
 * Resolve a (possibly relative) href against a base, drop the #fragment and query,
 * and return the canonical uppercase pathname, or null when it is off-site.
 */
export function canonicalPath(href: string, base: string = location.href): string | null {
  let url: URL;
  try {
    url = new URL(href, base);
  } catch {
    return null;
  }
  if (url.origin !== ORIGIN) return null;
  return normalizePath(url.pathname);
}

/**
 * Canonical form keeps the "/archive/ENG0015/" prefix exactly as the site spells it and
 * uppercases the file name: "/archive/eng0015/__p2.htm" -> "/archive/ENG0015/__P2.HTM".
 */
export function normalizePath(pathname: string): string | null {
  const m = ARCHIVE_RE.exec(pathname);
  return m?.[1] ? `${ARCHIVE_PREFIX}${m[1].toUpperCase()}` : null;
}

/** True for sequential IntraText content files like __P2.HTM / __P8C.HTM. */
export function isReadingPath(path: string | null): path is string {
  return path !== null && READING_RE.test(path);
}

export function isIndexPath(path: string | null): path is string {
  return path !== null && INDEX_RE.test(path);
}

export function urlForPath(path: string): string {
  return `${ORIGIN}${path}`;
}
