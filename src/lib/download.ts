import { exportProfile } from '@/lib/db/backup';
import { exportFileDate } from '@/features/settings/exportFileDate';

export const CSV = 'text/csv;charset=utf-8';

/** Μόνο το iOS έχει το `standalone`· `true` όταν η εφαρμογή άνοιξε από την αρχική οθόνη. */
const isIosHomeScreenApp = () => (navigator as { standalone?: boolean }).standalone === true;

/**
 * Αποθηκεύει ένα αρχείο. Απαντά `false` αν ο χρήστης το ακύρωσε.
 *
 * Σε εφαρμογή στην αρχική οθόνη του iPhone η λήψη δεν γίνεται ή αφήνει μια οθόνη χωρίς
 * έξοδο (https://webkit.org/b/275288, https://webkit.org/b/290847)· εκεί το αρχείο δίνεται
 * από το μενού κοινοποίησης, που έχει και «Αποθήκευση στα Αρχεία».
 */
export async function saveFile(file: File): Promise<boolean> {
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
  link.download = file.name;
  link.click();
  // Το Safari διαβάζει το αρχείο αφού επιστρέψει το click().
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}

export const downloadText = (content: string, name: string, type = 'application/json') =>
  saveFile(new File([content], name, { type }));

/** Όλα τα δεδομένα του ανοιχτού προφίλ, σε αρχείο που ξαναδιαβάζει η εισαγωγή. */
export async function downloadMyData(): Promise<boolean> {
  return downloadText(await exportProfile(), `anabasis-backup-${exportFileDate()}.json`);
}
