import { exportProfile } from '@/lib/db/backup';
import { exportFileDate } from '@/features/settings/exportFileDate';

/** Κατεβάζει κείμενο ως αρχείο. */
export function downloadText(content: string, name: string, type = 'application/json'): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // Το Safari διαβάζει το blob αφού επιστρέψει το click().
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Όλα τα δεδομένα του ανοιχτού προφίλ, σε αρχείο που ξαναδιαβάζει η εισαγωγή. */
export async function downloadMyData(): Promise<void> {
  downloadText(await exportProfile(), `anabasis-backup-${exportFileDate()}.json`);
}
