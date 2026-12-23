import { describe, expect, it } from 'vitest';
import el from './el.json';
import en from './en.json';

/**
 * Ο οδηγός και η βοήθεια δείχνουν κουμπιά με το όνομά τους, σε εισαγωγικά. Αν ένα
 * κουμπί αλλάξει όνομα και μείνει το παλιό εδώ, ο χρήστης ψάχνει κάτι που δεν υπάρχει.
 */
type Texts = { [key: string]: string | Texts | (string | Texts)[] };

function strings(node: Texts[string]): string[] {
  return typeof node === 'string' ? [node] : Object.values(node).flatMap(strings);
}

/** Παραδείγματα και μενού του κινητού, όχι δικά μας κουμπιά. */
const NOT_OURS = /^(?:⋯|\+|.*\d.*|Add to Home Screen|Install app|Προσθήκη στην οθόνη Αφετηρίας|Εγκατάσταση εφαρμογής)$/;
const plain = (text: string) => text.replace(/^[\s.…:]+|[\s.…:]+$/g, '').toLowerCase();

describe.each([
  { language: 'el', texts: el as Texts, quoted: /«([^«»]+)»/g },
  { language: 'en', texts: en as Texts, quoted: /“([^“”]+)”/g },
])('guide and help in $language', ({ texts, quoted }) => {
  const { guide, help, changelog, legal, ...app } = texts;
  void changelog;
  void legal;
  const labels = new Set(strings(app).map(plain));

  it('names only labels that exist in the app', () => {
    const pages = [...strings((guide as Texts).sections!), ...strings((help as Texts).faq!)];
    const missing = pages
      .flatMap((text) => [...text.matchAll(quoted)].map((match) => match[1]!))
      .filter((label) => !NOT_OURS.test(label) && !labels.has(plain(label)));
    expect(missing).toEqual([]);
  });
});
