import { describe, expect, it } from 'vitest';
import { suggestUsername } from './profile';

describe('πρόταση username', () => {
  it('γράφει ελληνικά ονόματα με λατινικά', () => {
    expect(suggestUsername('Νίκη Παπά')).toBe('niki_papa');
    expect(suggestUsername('Ψαρουδάκης Θάνος')).toBe('psaroudakis_thanos');
    expect(suggestUsername('José Ñandú')).toBe('jose_nandu');
  });

  it('δεν προτείνει κάτι που δεν θα δεχτεί ο server', () => {
    expect(suggestUsername('Ία')).toBe('');
    expect(suggestUsername('🏔️')).toBe('');
    expect(suggestUsername('Αλεξάνδρα Κωνσταντινοπούλου')).toMatch(/^[a-z0-9_]{3,20}$/);
  });
});
