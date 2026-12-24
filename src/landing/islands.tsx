import { hydrateRoot } from 'react-dom/client';
import { ClimbYear } from './ClimbYear';
import type { Language } from './copy';
import { NotesDemo } from './NotesDemo';

/** Ό,τι στο landing απαντά στον επισκέπτη. Το HTML είναι ήδη εκεί· εδώ ζωντανεύει. */
export function wake(island: HTMLElement, language: Language): void {
  if (island.dataset.island === 'notes') {
    const typed = island.querySelector('textarea')?.value;
    hydrateRoot(island, <NotesDemo language={language} typed={typed} />);
  } else {
    hydrateRoot(island, <ClimbYear language={language} />);
  }
}
