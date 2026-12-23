import { renderToStaticMarkup } from 'react-dom/server';
import type { Language } from './copy';
import { Landing } from './Landing';

export function render(language: Language): string {
  return `<!doctype html>${renderToStaticMarkup(<Landing language={language} />)}`;
}
