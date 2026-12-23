import { exportProfile } from '@/lib/db/backup';
import { exportFileDate } from '@/features/settings/exportFileDate';

export const CSV = 'text/csv;charset=utf-8';

/** Μόνο το iOS έχει το `standalone`· `true` όταν η εφαρμογή άνοιξε από την αρχική οθόνη. */
const isIosHomeScreenApp = () => (navigator as { standalone?: boolean }).standalone === true;

/**
 * Δίνει κείμενο ως αρχείο. Απαντά `false` αν ο χρήστης το ακύρωσε.
 *
 * Σε εφαρμογή στην αρχική οθόνη του iPhone η λήψη δεν γίνεται ή αφήνει μια οθόνη χωρίς
 * έξοδο (https://webkit.org/b/275288, https://webkit.org/b/290847)· εκεί το αρχείο δίνεται
 * από το μενού κοινοποίησης, που έχει και «Αποθήκευση στα Αρχεία».
 */
export async function downloadText(
  content: string,
  name: string,
  type = 'application/json',
): Promise<boolean> {
  const file = new File([content], name, { type });
  if (isIosHomeScreenApp() && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return true;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return false;
    }
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // Το Safari διαβάζει το αρχείο αφού επιστρέψει το click().
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}

/** Όλα τα δεδομένα του ανοιχτού προφίλ, σε αρχείο που ξαναδιαβάζει η εισαγωγή. */
export async function downloadMyData(): Promise<boolean> {
  return downloadText(await exportProfile(), `anabasis-backup-${exportFileDate()}.json`);
}
