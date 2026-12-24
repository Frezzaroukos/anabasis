import type { Language } from './copy';

const files = import.meta.glob<string>('./shots/*.webp', { eager: true, import: 'default' });

/** Εικόνα της εφαρμογής, στη γλώσσα και στο θέμα του επισκέπτη (scripts/screenshots). */
export const shot = (name: string, language: Language, time: 'day' | 'night') =>
  files[`./shots/${name}-${language}-${time}.webp`];
