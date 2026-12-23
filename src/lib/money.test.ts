import { describe, expect, it } from 'vitest';
import { formatPrice } from './money';

const plain = (text: string) => text.replace(/\s/g, ' ');

describe('formatPrice', () => {
  it('writes the amount the way each language expects it', () => {
    expect(formatPrice(1099, 'eur', 'en')).toBe('€10.99');
    expect(plain(formatPrice(1099, 'eur', 'el'))).toBe('10,99 €');
  });

  it('drops empty cents, keeps real ones', () => {
    expect(formatPrice(4000, 'eur', 'en')).toBe('€40');
    expect(formatPrice(4950, 'eur', 'en')).toBe('€49.50');
  });
});
