/** Υπολογισμοί χρώματος για το κατώφλι αναγνωσιμότητας της WCAG. */
export type Hsl = readonly [hue: number, saturation: number, lightness: number];
export type Rgb = readonly [red: number, green: number, blue: number];

export function toRgb([h, s, l]: Hsl): Rgb {
  const light = l / 100;
  const reach = (s / 100) * Math.min(light, 1 - light);
  const channel = (n: number) => {
    const k = (n + h / 30) % 12;
    return light - reach * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [channel(0), channel(8), channel(4)];
}

/** Ημιδιάφανο χρώμα πάνω σε άλλο, όπως το ζωγραφίζει ο browser. */
export function mix(top: Rgb, under: Rgb, alpha: number): Rgb {
  const channel = (i: 0 | 1 | 2) => alpha * top[i] + (1 - alpha) * under[i];
  return [channel(0), channel(1), channel(2)];
}

function luminance(color: Rgb): number {
  const [r, g, b] = color.map((c) =>
    c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
  ) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: Rgb, b: Rgb): number {
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}
