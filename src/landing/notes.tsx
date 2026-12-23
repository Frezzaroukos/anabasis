import { hydrateRoot } from 'react-dom/client';
import type { Language } from './copy';
import { NotesDemo } from './NotesDemo';

export function wakeNotes(container: Element, language: Language): void {
  const typed = container.querySelector('textarea')?.value;
  hydrateRoot(container, <NotesDemo language={language} typed={typed} />);
}
