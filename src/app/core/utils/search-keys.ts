/**
 * Search keys: a small array stored on a document so Firestore can find it by
 * any word start (`searchKeys array-contains "nic"`), with no composite index.
 *
 * Keep in step with scripts/kreola-import/search-keys.mjs (imports and backfill).
 */

/** Keys are word prefixes of this length range; longer words also keep their full form. */
export const SEARCH_KEY_MIN = 2;
export const SEARCH_KEY_MAX = 12;

/** Lowercase words without accents: "Nicodème/MRS & Vitré" → ["nicodeme", "mrs", "vitre"]. */
export function searchWords(text: string | null | undefined): string[] {
  return (text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** All word prefixes (2 to 12 letters) of the given texts. */
export function searchKeys(...texts: (string | null | undefined)[]): string[] {
  const keys = new Set<string>();
  for (const word of texts.flatMap(searchWords)) {
    for (let n = SEARCH_KEY_MIN; n <= Math.min(word.length, SEARCH_KEY_MAX); n++) keys.add(word.slice(0, n));
    if (word.length > SEARCH_KEY_MAX) keys.add(word);
  }
  return [...keys];
}

/** The key to query for what the user typed (its longest word, cut to the key length), or null if too short. */
export function searchKeyFor(typed: string): string | null {
  const longest = searchWords(typed).sort((a, b) => b.length - a.length)[0];
  if (!longest || longest.length < SEARCH_KEY_MIN) return null;
  return longest.slice(0, SEARCH_KEY_MAX);
}

/** True when every typed word starts a word of `text` (the client-side check after the query). */
export function matchesSearch(typed: string, ...texts: (string | null | undefined)[]): boolean {
  const words = texts.flatMap(searchWords);
  return searchWords(typed).every((t) => words.some((w) => w.startsWith(t)));
}
