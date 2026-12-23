/**
 * Το παλιό αντίγραφο στο GitHub Pages. Η εφαρμογή ζει πια μόνο στο
 * anabasis.axonos.dev: όποιος έρχεται εδώ πηγαίνει κατευθείαν εκεί. Αν όμως έχει
 * προπονήσεις μέσα σε αυτόν τον browser, πρώτα παίρνει το αρχείο τους.
 */
const HOME = 'https://anabasis.axonos.dev';

function leave(): void {
  const page = location.pathname.slice(import.meta.env.BASE_URL.length);
  location.replace(`${HOME}/${page}${location.search}`);
}

async function main(): Promise<void> {
  const databases = await indexedDB.databases?.();
  if (databases?.every((d) => d.name !== 'anabasis')) return leave();
  const { showMove } = await import('./move');
  if (!(await showMove(HOME))) leave();
}

main().catch(leave);
