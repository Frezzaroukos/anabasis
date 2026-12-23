import { exportAll } from '@/lib/db/backup';
import { db } from '@/lib/db/schema';
import { downloadText } from '@/lib/download';
import en from '@/i18n/en.json';
import el from '@/i18n/el.json';
import './style.css';

const TEXT = {
  en: {
    title: 'Anabasis has moved',
    saved: (n: number) =>
      n === 1
        ? 'There is 1 workout in this browser. Take it with you in two steps.'
        : `There are ${n} workouts in this browser. Take them with you in two steps.`,
    other: 'You have saved training in this browser. Take it with you in two steps.',
    download: 'Download your training as a file.',
    downloadButton: 'Download file',
    account: `Create your account, press “${en.settings.import}” and choose that file.`,
    accountButton: 'Create account',
    stays: 'Nothing is deleted here. Your training also stays in this browser.',
  },
  el: {
    title: 'Το Anabasis μετακόμισε',
    saved: (n: number) =>
      n === 1
        ? 'Σε αυτόν τον browser υπάρχει 1 προπόνηση. Πάρ’ την μαζί σου σε δύο βήματα.'
        : `Σε αυτόν τον browser υπάρχουν ${n} προπονήσεις. Πάρ’ τες μαζί σου σε δύο βήματα.`,
    other: 'Σε αυτόν τον browser υπάρχουν δικά σου δεδομένα. Πάρ’ τα μαζί σου σε δύο βήματα.',
    download: 'Κατέβασε ό,τι έχεις γράψει σε ένα αρχείο.',
    downloadButton: 'Κατέβασμα αρχείου',
    account: `Φτιάξε λογαριασμό, πάτα «${el.settings.import}» και διάλεξε το αρχείο.`,
    accountButton: 'Δημιουργία λογαριασμού',
    stays: 'Εδώ δεν σβήνεται τίποτα. Οι προπονήσεις σου μένουν και σε αυτόν τον browser.',
  },
};

/** Όσα έγραψε άνθρωπος. Οι έτοιμες ασκήσεις και τα έτοιμα skills δεν μετράνε. */
async function countOwn(): Promise<{ workouts: number; other: number }> {
  const own = (table: string) =>
    db
      .table(table)
      .filter((row) => row.user_id != null && row.deleted_at == null)
      .count();
  const [workouts = 0, ...rest] = await Promise.all(
    ['workouts', 'body_metrics', 'goals', 'programs', 'user_skill_step_completions'].map(own),
  );
  return { workouts, other: rest.reduce((a, b) => a + b, 0) };
}

/** `false` όταν δεν υπάρχει τίποτα να πάρει μαζί του. */
export async function showMove(home: string): Promise<boolean> {
  const { workouts, other } = await countOwn();
  if (workouts + other === 0) return false;

  const language = navigator.language.startsWith('el') ? 'el' : 'en';
  const text = TEXT[language];
  document.documentElement.lang = language;
  document.title = text.title;
  document.body.innerHTML = `
    <main class="wrap move">
      <img src="${import.meta.env.BASE_URL}favicon.svg" width="64" height="64" alt="" />
      <h1>${text.title}</h1>
      <a class="address" href="${home}/">${new URL(home).host}</a>
      <p class="lead">${workouts > 0 ? text.saved(workouts) : text.other}</p>
      <ol>
        <li><p>${text.download}</p><button class="button">${text.downloadButton}</button></li>
        <li><p>${text.account}</p><a class="button" href="${home}/login?next=/settings/data">${text.accountButton}</a></li>
      </ol>
      <p class="stays">${text.stays}</p>
    </main>`;
  document.querySelector('button')!.addEventListener('click', () => {
    void exportAll().then((json) => downloadText(json, 'anabasis-backup.json'));
  });
  return true;
}
