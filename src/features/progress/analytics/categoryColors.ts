const OWN_COLOR = new Set(['push', 'pull', 'legs', 'core']);

/** Το χρώμα που έχει η κατηγορία και στο CategoryBadge, λίγο πιο ήπιο για μεγάλες επιφάνειες. */
export function categoryColor(category: string): string {
  return `hsl(var(--cat-${OWN_COLOR.has(category) ? category : 'mixed'}) / 0.8)`;
}
