const PLAIN = new Intl.NumberFormat('en', { maximumFractionDigits: 2, useGrouping: false });
const GROUPED = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });

/**
 * «82.5» και «12 345» σε όλες τις γλώσσες. Οι χιλιάδες χωρίζονται με κενό, γιατί
 * δίπλα στο «82.5» των βαρών το ελληνικό «12.345» διαβάζεται σαν δεκαδικός.
 */
export function formatNumber(value: number): string {
  if (Math.abs(value) < 10_000) return PLAIN.format(value);
  return GROUPED.format(value).replaceAll(',', '\u202f');
}
