/** Κρατά κάθε κείμενο που πέρασε από την οθόνη, ακόμα κι αν έμεινε για μια στιγμή. */
export function recordScreens(): string[] {
  const seen: string[] = [];
  new MutationObserver(() => seen.push(document.body.textContent ?? '')).observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  });
  return seen;
}
