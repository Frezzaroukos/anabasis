const MAX_DISTANCE_KM = 1000;

/** «5.5» ή «5,5» σε χιλιόμετρα. Κενό πεδίο: καμία τιμή, κανένα λάθος. */
export function parseDistanceKm(raw: string): { value: number | null; invalid: boolean } {
  const text = raw.trim();
  if (!text) return { value: null, invalid: false };
  const km = Number(text.replace(',', '.'));
  if (!(km > 0) || km > MAX_DISTANCE_KM) return { value: null, invalid: true };
  return { value: km, invalid: false };
}
