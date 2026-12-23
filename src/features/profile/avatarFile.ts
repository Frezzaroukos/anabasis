const SIZE = 256;
/** Το όριο του server (`AVATAR_MAX_CHARS`). */
const MAX_CHARS = 120_000;
const FORMATS = [
  ['image/webp', 0.82],
  ['image/jpeg', 0.82],
  ['image/jpeg', 0.6],
] as const;

/**
 * Τετράγωνη εικόνα προφίλ από οποιαδήποτε φωτογραφία. Μικραίνει μέσα στη συσκευή,
 * άρα το αρχείο δεν έχει όριο: μια φωτογραφία κινητού περνά εύκολα τα 5 MB.
 */
export async function readAvatarFile(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = SIZE;
    canvas.height = SIZE;
    const ctx = canvas.getContext('2d')!;
    // Το JPEG δεν έχει διαφάνεια και θα την έκανε μαύρη.
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, SIZE, SIZE);
    const scale = Math.max(SIZE / image.width, SIZE / image.height);
    const width = image.width * scale;
    const height = image.height * scale;
    ctx.drawImage(image, (SIZE - width) / 2, (SIZE - height) / 2, width, height);
    for (const [type, quality] of FORMATS) {
      const data = canvas.toDataURL(type, quality);
      // Όποιος browser δεν γράφει WebP (Safari) δίνει PNG στη θέση του.
      if (data.startsWith(`data:${type}`) && data.length <= MAX_CHARS) return data;
    }
    throw new Error('avatar does not fit');
  } finally {
    URL.revokeObjectURL(url);
  }
}
