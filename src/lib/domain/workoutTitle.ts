/**
 * Πολλοί μετρούν τις προπονήσεις τους στο όνομα: «Upper (44)», «Πόδια #12». Την
 * επόμενη φορά ο αριθμός μπαίνει μόνος του.
 */
const NUMBERED = /^(.*?)(\s*)(?:\((\d{1,4})\)|#(\d{1,4}))$/;

const fold = (text: string) => text.trim().toLocaleLowerCase();

/** Ονόματα για την επόμενη προπόνηση, από τα πιο πρόσφατα. Κάθε είδος μία φορά. */
export function nextTitles(recent: readonly string[], limit: number): string[] {
  const kinds = new Map<string, { title: string; at: number }>();
  for (const raw of recent) {
    const title = raw.trim();
    if (!title) continue;
    const [, name = title, gap = '', inBrackets, afterHash] = NUMBERED.exec(title) ?? [];
    const number = Number(inBrackets ?? afterHash ?? 0);
    const kind = fold(name);
    const known = kinds.get(kind);
    if (known && known.at >= number) continue;
    const next = inBrackets ? `(${number + 1})` : `#${number + 1}`;
    const suggestion = number > 0 && kind ? `${name.trim()}${gap || ' '}${next}` : title;
    // Η θέση στη λίστα μένει της πιο πρόσφατης· αλλάζει μόνο ο αριθμός.
    kinds.set(kind, { title: known && number === 0 ? known.title : suggestion, at: number });
  }
  return [...kinds.values()].slice(0, limit).map((k) => k.title);
}
