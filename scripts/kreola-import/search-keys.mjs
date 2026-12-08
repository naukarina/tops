// Search keys for Firestore word-start search. Same logic as src/app/core/utils/search-keys.ts: keep in step.
const MIN = 2;
const MAX = 12;

export function searchWords(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

export function searchKeys(...texts) {
  const keys = new Set();
  for (const word of texts.flatMap(searchWords)) {
    for (let n = MIN; n <= Math.min(word.length, MAX); n++) keys.add(word.slice(0, n));
    if (word.length > MAX) keys.add(word);
  }
  return [...keys];
}
