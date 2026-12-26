import markSvg from '../../../../branding/logo-v2/mark.svg?raw';
import type { Mountain } from '@/lib/ascent';
import { readMark } from '@/lib/brandIcon';
import { formatNumber } from '@/lib/number';
import { lookOf, getStoredAccent } from '@/lib/theme';
import { HEIGHT, layersOf, pointAt, stairPath, SUMMIT, WIDTH } from '../route';
import { PALETTES, type Light, type Palette } from './light';

/** Τι γράφει η εικόνα. Ποτέ όνομα ή κιλά που δεν διάλεξε να δείξει ο ίδιος. */
export interface Caption {
  day: string;
  headline: string;
  lines: readonly string[];
}

export interface Picture {
  mountain: Mountain;
  altitudeM: number;
  /** Το υψόμετρο στο τέλος κάθε μέρας. */
  altitudes: readonly number[];
  light: Light;
  caption: Caption;
}

/** Το μέγεθος του story. Πάνω και κάτω μένει ο χώρος που σκεπάζουν τα κουμπιά του. */
export const SIZE = { width: 1080, height: 1920 };
const SCENE = { top: 600, sea: 1430 };
const MARGIN = 84;
const FONT = '"Commissioner Variable", system-ui, sans-serif';
const SITE = 'anabasis.axonos.dev';

const mark = readMark(markSvg);
const sceneHeight = SCENE.sea - SCENE.top;

/** Από τον καμβά της σκηνής (1000×500) στα pixel της εικόνας. */
const onPicture = ({ x, y }: { x: number; y: number }) => ({
  x: (x / WIDTH) * SIZE.width,
  y: SCENE.top + (y / HEIGHT) * sceneHeight,
});

export function drawPicture(ctx: CanvasRenderingContext2D, picture: Picture): void {
  const palette = PALETTES[picture.light];
  const accent = accentFor(palette);
  drawSky(ctx, palette);
  drawMountain(ctx, picture.mountain, palette);
  drawClimb(ctx, picture, accent);
  const textEnds = drawCaption(ctx, picture.caption, palette);
  drawSummit(ctx, picture, palette, textEnds);
  drawBrand(ctx);
}

function accentFor({ theme }: Palette): string {
  const [h, s, l] = lookOf(theme, getStoredAccent()).accent;
  return `hsl(${h} ${s}% ${l}%)`;
}

function gradient(
  ctx: CanvasRenderingContext2D,
  from: number,
  to: number,
  stops: readonly (readonly [number, string])[],
): CanvasGradient {
  const fill = ctx.createLinearGradient(0, from, 0, to);
  for (const [offset, color] of stops) fill.addColorStop(offset, color);
  return fill;
}

function drawSky(ctx: CanvasRenderingContext2D, { sky, stars, ink }: Palette): void {
  ctx.fillStyle = gradient(ctx, 0, SCENE.sea, sky);
  ctx.fillRect(0, 0, SIZE.width, SIZE.height);
  if (!stars) return;
  ctx.fillStyle = ink;
  for (let i = 0; i < 90; i++) {
    const y = scatter(i, 2) * 820;
    // Πιο αχνά όσο πλησιάζουν στον ορίζοντα.
    ctx.globalAlpha = (0.25 + scatter(i, 3) * 0.6) * (1 - y / 1000);
    ctx.beginPath();
    ctx.arc(scatter(i, 1) * SIZE.width, y, 1.2 + scatter(i, 4) * 2.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/** Από 0 ως 1, σκόρπια αλλά πάντα τα ίδια: η ίδια προπόνηση δίνει την ίδια εικόνα. */
function scatter(i: number, salt: number): number {
  const wave = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return wave - Math.floor(wave);
}

function drawMountain(ctx: CanvasRenderingContext2D, { key }: Mountain, palette: Palette): void {
  const layers = layersOf(key).map((d) => new Path2D(d));
  ctx.save();
  ctx.translate(0, SCENE.top + sceneHeight * (1 - SUMMIT));
  ctx.scale(SIZE.width / WIDTH, (sceneHeight / HEIGHT) * SUMMIT);
  const lit = gradient(ctx, 0, HEIGHT * 0.34, [
    [0, palette.glow],
    [1, palette.glow.replace(')', ' / 0)')],
  ]);
  layers.forEach((layer, i) => {
    ctx.fillStyle = palette.ridges[i]!;
    ctx.fill(layer);
    ctx.fillStyle = lit;
    ctx.globalAlpha = 0.8;
    ctx.fill(layer);
    ctx.globalAlpha = 1;
  });
  ctx.restore();
  ctx.fillStyle = palette.ridges[3];
  ctx.fillRect(0, SCENE.sea - 1, SIZE.width, SIZE.height);
}

function drawClimb(ctx: CanvasRenderingContext2D, picture: Picture, accent: string): void {
  const { mountain, altitudeM, altitudes } = picture;
  const reached = altitudes.map((m) => Math.min(m, mountain.heightM));
  const stairs = new Path2D();
  stairs.addPath(
    new Path2D(stairPath(mountain.key, mountain.heightM, 0, reached)),
    new DOMMatrix([SIZE.width / WIDTH, 0, 0, sceneHeight / HEIGHT, 0, SCENE.top]),
  );
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (const [color, width] of [['rgb(255 255 255 / 0.85)', 19], [accent, 11]] as const) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke(stairs);
  }
  const { x, y } = onPicture(pointAt(mountain.key, altitudeM / mountain.heightM));
  ctx.beginPath();
  ctx.arc(x, y, 24, 0, Math.PI * 2);
  ctx.fillStyle = '#fff';
  ctx.fill();
  ctx.lineWidth = 15;
  ctx.strokeStyle = accent;
  ctx.stroke();
}

function drawSummit(
  ctx: CanvasRenderingContext2D,
  picture: Picture,
  { ink }: Palette,
  textEnds: number,
): void {
  const { mountain, altitudeM } = picture;
  const summit = onPicture(pointAt(mountain.key, 1));
  const me = onPicture(pointAt(mountain.key, altitudeM / mountain.heightM));
  // Λίγο πριν την κορυφή το σημείο θα σκέπαζε το ύψος της, οπότε ανεβαίνει πάνω από αυτό.
  const near = Math.abs(me.x - summit.x) < 100;
  const y = Math.min(summit.y - 22, near ? me.y - 46 : Infinity);
  // Στην κορυφή το ύψος της το λέει ήδη το κείμενο, και κάτω από μακρύ κείμενο δεν χωρά.
  if (altitudeM >= mountain.heightM || y - 42 < textEnds) return;
  ctx.fillStyle = ink;
  ctx.font = `600 36px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.fillText(`${formatNumber(mountain.heightM)} m`, summit.x, y);
}

function drawCaption(ctx: CanvasRenderingContext2D, caption: Caption, { ink }: Palette): number {
  const width = SIZE.width - 2 * MARGIN;
  ctx.fillStyle = ink;
  ctx.textAlign = 'left';
  ctx.font = `500 40px ${FONT}`;
  ctx.fillText(caption.day, MARGIN, 330);
  const size = fitted(ctx, caption.headline, width);
  let y = 350 + size * 0.82;
  // Ο τόνος του «Έ» και το κενό του «+» δεν μετακινούν το περιθώριο.
  ctx.fillText(caption.headline, MARGIN + ctx.measureText(caption.headline).actualBoundingBoxLeft, y);
  y += 86;
  ctx.font = `500 52px ${FONT}`;
  for (const line of caption.lines.flatMap((text) => wrapped(ctx, text, width))) {
    ctx.fillText(line, MARGIN, y);
    y += 64;
  }
  return y - 64;
}

/** Το μεγαλύτερο μέγεθος που χωρά σε μία γραμμή. Αφήνει τη γραμματοσειρά έτοιμη. */
function fitted(ctx: CanvasRenderingContext2D, text: string, width: number): number {
  let size = 232;
  do {
    size -= 8;
    ctx.font = `700 ${size}px ${FONT}`;
  } while (size > 72 && ctx.measureText(text).width > width);
  return size;
}

function wrapped(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const lines: string[] = [];
  for (const word of text.split(' ')) {
    const longer = lines.length > 0 ? `${lines.at(-1)} ${word}` : word;
    if (lines.length === 0) lines.push(word);
    else if (ctx.measureText(longer).width <= width) lines[lines.length - 1] = longer;
    else lines.push(word);
  }
  return lines;
}

/** Το σήμα και η διεύθυνση, πάνω στην μπροστινή ράχη, που είναι πάντα σκούρα. */
function drawBrand(ctx: CanvasRenderingContext2D): void {
  const y = 1560;
  ctx.save();
  ctx.translate(MARGIN - 8, y - 58);
  ctx.scale(78 / 64, 78 / 64);
  ctx.transform(0.00962406, 0, 0, -0.00962406, 0, 64);
  ctx.fillStyle = '#fff';
  ctx.fill(new Path2D(mark.letter));
  ctx.fillStyle = '#ffd3ae';
  ctx.fill(new Path2D(mark.route));
  ctx.restore();
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'left';
  ctx.font = `700 46px ${FONT}`;
  ctx.fillText('Anabasis', MARGIN + 84, y);
  ctx.textAlign = 'right';
  ctx.font = `500 38px ${FONT}`;
  ctx.fillText(SITE, SIZE.width - MARGIN, y);
}

/** Η εικόνα ως αρχείο. Περιμένει τη γραμματοσειρά, αλλιώς θα έβγαινε με της συσκευής. */
export async function pictureFile(picture: Picture): Promise<File> {
  const { day, headline, lines } = picture.caption;
  const letters = [day, headline, ...lines, SITE].join('');
  await Promise.all(
    [500, 600, 700].map((weight) =>
      document.fonts.load(`${weight} 40px "Commissioner Variable"`, letters),
    ),
  ).catch(() => {});
  const canvas = Object.assign(document.createElement('canvas'), SIZE);
  drawPicture(canvas.getContext('2d')!, picture);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
  if (!blob) throw new Error('The browser could not make the picture');
  return new File([blob], 'anabasis.png', { type: 'image/png' });
}
