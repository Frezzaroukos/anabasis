/**
 * Quick-log parser: καταγραφή ολόκληρης άσκησης σε ΜΙΑ γραμμή, όπως στο
 * σημειωματάριο/Notion, αντί για tap-ανά-σετ.
 *
 * Υποστηρίζει όλη τη φυσική σημειογραφία προπόνησης:
 *   «80 5,4,3,2»                     → 80(unit) × 5, 4, 3, 2
 *   «80 5+4+3»                       → 80(unit) × 5, 4, 3
 *   «80kg 1 + 90kg 1 + 100kg 1»      → πολλαπλά βάρη σε μία γραμμή
 *   «30kg 5+4+3(drop set 10kg 7)»    → drop set δεμένο με το προηγούμενο σετ
 *   «60kg 9 + 70kg 8(50kg 9)»        → σύντομο παρενθετικό drop set
 *   «26kg 2,5+1(drop set 18kg 10)»   → μισές επαναλήψεις (2.5) + drop set
 *   «18kg 4xmax» / «80kg 3x5»        → πολλαπλασιαστής σετ (AMRAP / reps)
 *   «80x5» / «80x8, 80x8, 75x10»     → βάρος × επαναλήψεις ανά σετ
 *   «100x3x2» / «3x5x100»            → βάρος × επαναλήψεις × σετ, ή ανάποδα
 *   «5,4,3» / «2+1+1+1» / «bw 5+4»   → bodyweight σετ χωρίς πρόσθετο βάρος
 *   «84,4 5»                         → δεκαδικό βάρος 84.4 × 5
 * Όσα γράφονται αλλιώς («3 σετ των 8», «8-8-8», «@80», «1:30») τα φέρνει σε αυτή
 * τη μορφή το setNotation.
 */

import type { SetType, WeightUnit } from '@/lib/db/types';
import { parseWeightToKg } from '@/lib/units';
import { canonicalSets } from './setNotation';

export interface QuickSet {
  weightKg: number | null;
  reps: number | null;
  setType?: SetType;
  /** Κοινό νούμερο που συνδέει το κύριο σετ με τα drop sets που ακολουθούν. */
  dropGroup?: number;
  notes?: string | null;
}

const MAX_MULTIPLIER_SETS = 30;
/** Πάνω από τόσα, το «80kg 60kg» είναι όντως δύο βάρη. */
const MAX_REPS_BY_MISTAKE = 30;

const round2 = (n: number): number => Math.round(n * 100) / 100;

interface ParsedRepToken {
  reps: number | null;
  setType?: SetType;
  notes?: string | null;
}

function unitToKg(value: number, explicitUnit: string | null, defaultUnit: WeightUnit): number {
  const effectiveUnit: WeightUnit =
    explicitUnit === 'lb' || explicitUnit === 'lbs'
      ? 'lb'
      : explicitUnit === 'kg'
        ? 'kg'
        : defaultUnit;
  return parseWeightToKg(value, effectiveUnit);
}

const FAIL_TOKEN_RE = /^(?:fail|failure|αποτυχία|αποτυχια)$/i;
const CUE_WORD_RE =
  /^(?:fake|half|partial|paused|strict|assisted|slow|negative|to-failure|(?:rpe|rir)\d+(?:[.,]\d+)?)$/i;
/** Πάνω από τόσα σετ στη σειρά δεν γίνονται: το «15x3» είναι 3 σετ των 15. */
const MANY_SETS = 12;

function appendNote(existing: string | null | undefined, extra: string): string {
  const clean = extra.trim();
  if (!clean) return existing ?? '';
  if (!existing) return clean;
  if (existing.toLowerCase().includes(clean.toLowerCase())) return existing;
  return `${existing} · ${clean}`;
}

function parseRepTokens(raw: string): ParsedRepToken[] {
  let s = raw.trim().toLowerCase();
  if (!s) return [];
  // Strip leading separator noise (e.g. ": 5+4", "x 6", "- 5").
  s = s.replace(/^[:;×x\-–—]+\s*/, '').trim();
  if (!s) return [];

  // Strip glued/trailing "reps" / "rep" / "επ." unit words (e.g. "7reps" → "7", "4 reps" → "4").
  s = s.replace(/(\d+(?:[.,]\d+)?)\s*(?:reps?|επ(?:αναλ[ηή]ψεις|\.)?)(?![\p{L}\d])/giu, '$1');

  // Normalize "4 x max" / "3 × 8" into compact "4xmax" / "3x8" tokens.
  s = s.replace(/\b(\d+)\s*[×x]\s*(\d+(?:[.,]\d+)?s?|max|amrap)\b/g, '$1x$2');

  // Leading "0,5" is ALWAYS a decimal half-rep (0 is never a valid set count).
  s = s.replace(/(^|[\s+,])0,(\d)/g, '$10.$2');

  // When `+` is used as set separator (e.g. "2,5+1"), comma inside digits is a decimal comma.
  const plusMode = s.includes('+');
  if (plusMode) {
    s = s.replace(/(\d),(\d)/g, '$1.$2');
  }

  const tokens = s
    .replace(/\+/g, ' ')
    .split(plusMode ? /\s+/ : /[\s,]+/)
    // «x8» = άλλες 8 με το ίδιο βάρος· «10s» = 10 δευτερόλεπτα.
    .map((t) => t.replace(/^[x@](?=\d)/, '').replace(/(\d)s$/, '$1'))
    .filter(Boolean);

  const out: ParsedRepToken[] = [];
  const pendingCues: string[] = [];

  const flushCuesToLast = () => {
    if (pendingCues.length === 0 || out.length === 0) return;
    const note = pendingCues.join(' ');
    pendingCues.length = 0;
    const last = out[out.length - 1]!;
    last.notes = appendNote(last.notes, note);
  };

  for (const tok of tokens) {
    const multMax = tok.match(/^(\d+)x(max|amrap)$/);
    if (multMax) {
      flushCuesToLast();
      const count = Math.min(MAX_MULTIPLIER_SETS, Number(multMax[1]));
      for (let i = 0; i < count; i++) {
        out.push({ reps: null, setType: 'amrap', notes: 'max' });
      }
      continue;
    }

    const multNum = tok.match(/^(\d+)x(\d+(?:[.,]\d+)?)$/);
    if (multNum) {
      flushCuesToLast();
      const written = [Number(multNum[1]), round2(Number(multNum[2]!.replace(',', '.')))] as const;
      const [sets, reps] =
        written[0] > MANY_SETS && written[1] <= MANY_SETS && Number.isInteger(written[1])
          ? [written[1], written[0]]
          : written;
      const count = Math.min(MAX_MULTIPLIER_SETS, sets);
      if (Number.isFinite(reps) && reps > 0) {
        for (let i = 0; i < count; i++) out.push({ reps });
      }
      continue;
    }

    if (tok === 'max' || tok === 'amrap') {
      flushCuesToLast();
      out.push({ reps: null, setType: 'amrap', notes: 'max' });
      continue;
    }

    if (FAIL_TOKEN_RE.test(tok)) {
      flushCuesToLast();
      out.push({ reps: null, setType: 'failure', notes: 'fail' });
      continue;
    }

    if (CUE_WORD_RE.test(tok)) {
      if (out.length > 0) pendingCues.push(tok);
      continue;
    }

    const n = Number(tok);
    if (Number.isFinite(n) && n > 0) {
      flushCuesToLast();
      out.push({ reps: round2(n) });
    }
  }
  flushCuesToLast();
  return out;
}

function makeSet(weightKg: number | null, tok: ParsedRepToken): QuickSet {
  const set: QuickSet = { weightKg, reps: tok.reps };
  if (tok.setType) set.setType = tok.setType;
  if (tok.notes) set.notes = tok.notes;
  return set;
}

// Το \b της JS δεν βλέπει τα ελληνικά ως γράμματα — lookahead αντί για \b.
const EXPLICIT_WEIGHT_RE =
  /(\d+(?:[.,]\d+)?)\s*(kgs?|lbs?|κιλ[αάόο]?|kilos?|dumbbells?|dumbells?|db|kettlebells?|kb)(?![\p{L}\d])/giu;

function normalizeExplicitUnit(u: string): 'kg' | 'lb' | null {
  const lower = u.toLowerCase();
  if (lower.startsWith('lb')) return 'lb';
  if (lower.startsWith('kg') || lower.startsWith('kilo') || lower.startsWith('κιλ')) return 'kg';
  return null; // dumbbell/db/kettlebell/kb → default user unit
}

interface ChunkParseResult {
  sets: QuickSet[];
  /** Βάρος που δηλώθηκε στο τέλος χωρίς reps (π.χ. «40kg» ακριβώς πριν το «(d.set 6)»). */
  pendingWeightKg: number | null;
  /** Τελευταίο βάρος που χρησιμοποιήθηκε στο chunk. */
  lastWeightKg: number | null;
}

const PAIR_RE =
  /(\d+(?:[.,]\d+)?)\s*x\s*(\d+(?:\.\d+)?|max|amrap)(?:\s*x\s*(\d+(?:[.,]\d+)?))?(?![\p{L}\d])/giu;
/** Ακέραιος ως εδώ, μπροστά από το «x», είναι αριθμός σετ: ποιος σηκώνει 4 κιλά; */
const SMALL_SET_COUNT = 6;
const HEAVIER_THAN_REPS = 12;

/**
 * «80x8, 80x8, 75x10» = βάρος × επαναλήψεις ανά σετ. «100x3x2» = βάρος ×
 * επαναλήψεις × σετ, «3x5x100» = το ανάποδο. «3x8» = σετ × επαναλήψεις, και το
 * βάρος μπορεί να ακολουθεί: «3x8 80». `null` = η γραμμή δεν είναι τέτοια.
 */
function readPairs(chunk: string, unit: WeightUnit): ChunkParseResult | null {
  const pairs = [...chunk.matchAll(PAIR_RE)];
  if (pairs.length === 0) return null;
  const rest = chunk.replace(PAIR_RE, ' ').replace(/[\s,;+&-]+/g, ' ').trim();
  const number = (text: string) => Number(text.replace(',', '.'));
  const first = pairs[0]!;

  // «80x8+6+5»: ένα βάρος και μετά σκέτες επαναλήψεις.
  if (rest) {
    const weightAfter = pairs.length === 1 && !first[3] && /^\d+(?:[.,]\d+)?$/.test(rest);
    if (weightAfter && number(first[1]!) <= HEAVIER_THAN_REPS && chunk.trim().endsWith(rest)) {
      const wKg = parseWeightToKg(number(rest), unit);
      const sets = parseRepTokens(first[0]).map((tok) => makeSet(wKg, tok));
      return { sets, pendingWeightKg: null, lastWeightKg: wKg };
    }
    const lead = chunk.match(/^\s*(\d+(?:[.,]\d+)?)\s*x\s*(\d.*)$/);
    if (!lead || pairs.length > 1 || number(lead[1]!) <= SMALL_SET_COUNT) return null;
    const wKg = parseWeightToKg(number(lead[1]!), unit);
    const sets = parseRepTokens(lead[2]!).map((tok) => makeSet(wKg, tok));
    return { sets, pendingWeightKg: null, lastWeightKg: wKg };
  }

  const out: QuickSet[] = [];
  let lastWeightKg: number | null = null;
  for (const [, a, b, c] of pairs) {
    const lead = number(a!);
    const isCount = Number.isInteger(lead) && lead > 0;
    let weight: number | null = lead;
    let count = 1;
    if (c != null && isCount && lead <= HEAVIER_THAN_REPS && number(c) > HEAVIER_THAN_REPS) {
      weight = number(c);
      count = lead;
    } else if (c != null) {
      count = Math.round(number(c));
    } else if (isCount && lead <= SMALL_SET_COUNT) {
      weight = null;
      count = lead;
    }
    const wKg = weight == null || weight === 0 ? null : parseWeightToKg(weight, unit);
    if (wKg != null) lastWeightKg = wKg;
    for (let i = 0; i < Math.min(MAX_MULTIPLIER_SETS, count); i++) {
      for (const tok of parseRepTokens(b!)) out.push(makeSet(wKg, tok));
    }
  }
  return { sets: out, pendingWeightKg: null, lastWeightKg };
}

function parsePlainChunkWithState(
  chunk: string,
  weighted: boolean,
  unit: WeightUnit,
  carryWeightKg: number | null = null,
): ChunkParseResult {
  const raw = chunk.trim();
  if (!raw) return { sets: [], pendingWeightKg: null, lastWeightKg: null };

  // Explicit "bw ..." prefix forces bodyweight mode for this chunk.
  const bwMatch = raw.match(/^(?:bw|bodyweight)\b[:\s-]*(.*)$/i);
  if (bwMatch) {
    return {
      sets: parseRepTokens(bwMatch[1] ?? '').map((tok) => makeSet(null, tok)),
      pendingWeightKg: null,
      lastWeightKg: null,
    };
  }

  // Detect explicit weight markers like "80kg 1 + 90kg 1 + 100kg 1 + 80kg 6", "18kg 4xmax", "12,5 dumbell 3+2+2".
  const matches = [...raw.matchAll(EXPLICIT_WEIGHT_RE)];
  if (matches.length > 0) {
    const out: QuickSet[] = [];
    const before = raw.slice(0, matches[0]!.index).replace(/[\sx@,;+-]+$/i, '');
    const last = matches[matches.length - 1]!;
    const after = raw.slice(last.index + last[0].length);

    // «3x15 20kg»: τα reps γράφτηκαν ΠΡΙΝ το βάρος (ένα βάρος, το πολύ σχόλια μετά).
    if (matches.length === 1 && before && parseRepTokens(after).length === 0) {
      const wKg = unitToKg(Number(last[1]!.replace(',', '.')), normalizeExplicitUnit(last[2]!), unit);
      const reps = parseRepTokens(`${before} ${after}`);
      if (reps.length > 0) {
        return {
          sets: reps.map((tok) => makeSet(wKg, tok)),
          pendingWeightKg: null,
          lastWeightKg: wKg,
        };
      }
    }

    // «10, 20kg 8»: ό,τι προηγείται του πρώτου βάρους έγινε χωρίς πρόσθετο βάρος, ή με
    // το βάρος που ίσχυε πριν από την παρένθεση.
    if (/^[\d\s.,+;x]+$/i.test(before)) {
      const carried = /^[+,;]/.test(before) ? carryWeightKg : null;
      for (const tok of parseRepTokens(before.replace(/^[+,;\s]+/, ''))) out.push(makeSet(carried, tok));
    }

    let pendingWeightKg: number | null = null;
    let lastWeightKg: number | null = null;
    for (let i = 0; i < matches.length; i++) {
      const m = matches[i]!;
      const weightVal = Number(m[1]!.replace(',', '.'));
      if (!Number.isFinite(weightVal) || weightVal < 0) continue;
      const wKg = unitToKg(weightVal, normalizeExplicitUnit(m[2]!), unit);
      lastWeightKg = wKg;
      const start = m.index + m[0].length;
      const end = matches[i + 1]?.index ?? raw.length;
      // Strip trailing connectors between segments (e.g. "1 + " before "90kg").
      const repSlice = raw.slice(start, end).replace(/[\s+,;]+$/, '');
      // «80kg x 8 x 3» = 3 σετ των 8, όπως και το «80x8x3».
      const chain = repSlice.match(/^\s*x\s*(\d+(?:[.,]\d+)?)\s*x\s*(\d+)$/i);
      const reps = parseRepTokens(chain ? `${chain[2]}x${chain[1]}` : repSlice);
      const before = matches[i - 1];
      if (reps.length === 0 && before && weightVal <= MAX_REPS_BY_MISTAKE && !raw.slice(before.index + before[0].length, m.index).trim()) {
        // «22kg 8kg»: δύο βάρη στη σειρά δεν γίνονται, το δεύτερο είναι επαναλήψεις.
        lastWeightKg = unitToKg(Number(before[1]!.replace(',', '.')), normalizeExplicitUnit(before[2]!), unit);
        out.push(makeSet(lastWeightKg, { reps: weightVal }));
      } else if (reps.length === 0 && i === matches.length - 1) {
        pendingWeightKg = wKg;
      } else {
        for (const tok of reps) out.push(makeSet(wKg, tok));
      }
    }
    return { sets: out, pendingWeightKg, lastWeightKg };
  }

  // Continuation after a parenthetical drop set: e.g. "40kg (d.set 6) + 5" → carries 40kg to "+ 5".
  if (carryWeightKg != null && /^[+,;]/.test(raw)) {
    const reps = parseRepTokens(raw.replace(/^[+,;\s]+/, ''));
    if (reps.length > 0) {
      return {
        sets: reps.map((tok) => makeSet(carryWeightKg, tok)),
        pendingWeightKg: null,
        lastWeightKg: carryWeightKg,
      };
    }
  }

  // No explicit kg/lb unit written.
  const lower = raw.toLowerCase();

  if (weighted) {
    const pairs = readPairs(lower, unit);
    if (pairs) return pairs;
  }

  // Whitespace separates weight from reps when weighted (e.g. "80 5,4,3,2", "84,4 5", "80 3x5").
  const firstSpace = lower.search(/\s/);
  if (firstSpace !== -1 && weighted) {
    const weightRaw = lower.slice(0, firstSpace).replace(',', '.');
    const weight = Number(weightRaw);
    const reps = parseRepTokens(lower.slice(firstSpace + 1));
    if (!Number.isFinite(weight) || weight <= 0 || reps.length === 0) {
      return { sets: [], pendingWeightKg: null, lastWeightKg: null };
    }
    const weightKg = parseWeightToKg(weight, unit);
    return {
      sets: reps.map((tok) => makeSet(weightKg, tok)),
      pendingWeightKg: null,
      lastWeightKg: weightKg,
    };
  }

  // Single decimal weight with comma and no reps ("84,4") in weighted mode → invalid.
  if (weighted && /^\d+,\d+$/.test(lower)) {
    return { sets: [], pendingWeightKg: null, lastWeightKg: null };
  }

  // Single bare number in weighted mode ("80") → weight without reps → invalid.
  if (weighted && /^\d+(?:\.\d+)?$/.test(lower)) {
    return { sets: [], pendingWeightKg: null, lastWeightKg: null };
  }

  // Bodyweight mode or list of reps ("5,4,3", "2+1+1+1", "4xmax", "3x10", "84,4").
  const reps = parseRepTokens(lower);
  if (reps.length === 0) return { sets: [], pendingWeightKg: null, lastWeightKg: null };
  // In weighted mode, a bare single token without separator (unless max/fail/multiplier) is ambiguous.
  if (weighted && reps.length === 1 && !/[,+x×]/.test(lower) && reps[0]!.reps != null) {
    return { sets: [], pendingWeightKg: null, lastWeightKg: null };
  }
  return {
    sets: reps.map((tok) => makeSet(null, tok)),
    pendingWeightKg: null,
    lastWeightKg: null,
  };
}

const ONLY_WEIGHT_RE = /^[@+]?\s*(\d+(?:[.,]\d+)?)\s*(kgs?|lbs?)$/i;
const DROP_MARKER_RE = /(?:^|[\s,;+-])(?:drop\s*sets?|dropsets?|d\.?\s*sets?|drop|ds)(?![\p{L}\d])[:\s-]*/giu;

export function parseQuickSets(
  input: string,
  weighted: boolean,
  unit: WeightUnit = 'kg',
): QuickSet[] {
  const trimmed = canonicalSets(input, unit);
  if (!trimmed) return [];

  // Split into normal chunks and parenthetical drop-set / note chunks: e.g.
  // "30kg 5+4+3(drop set 10kg 7)" → normal("30kg 5+4+3"), paren("drop set 10kg 7")
  const parts: Array<{ isDrop: boolean; text: string }> = [];
  const parenRe = /\(([^()]*)\)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = parenRe.exec(trimmed)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ isDrop: false, text: trimmed.slice(lastIndex, match.index) });
    }
    parts.push({ isDrop: true, text: match[1] ?? '' });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < trimmed.length) {
    parts.push({ isDrop: false, text: trimmed.slice(lastIndex) });
  }

  const out: QuickSet[] = [];
  let nextDropGroup = 1;
  let pendingWeightKg: number | null = null;
  let carryWeightKg: number | null = null;

  for (const part of parts) {
    if (!part.isDrop) {
      const res = parsePlainChunkWithState(part.text, weighted, unit, carryWeightKg);
      out.push(...res.sets);
      pendingWeightKg = res.pendingWeightKg;
      if (res.lastWeightKg != null) carryWeightKg = res.lastWeightKg;
      continue;
    }

    const rawParen = part.text.trim();
    if (!rawParen) continue;

    // «3x8 (80kg)»: το βάρος των σετ που μόλις γράφτηκαν, όχι νέο σετ.
    const onlyWeight = rawParen.match(ONLY_WEIGHT_RE);
    if (onlyWeight && out.length > 0 && out.every((set) => set.weightKg == null)) {
      const wKg = unitToKg(Number(onlyWeight[1]!.replace(',', '.')), normalizeExplicitUnit(onlyWeight[2]!), unit);
      for (const set of out) set.weightKg = wKg;
      carryWeightKg = wKg;
      continue;
    }

    // Strip optional "drop set" / "dropset" / "d.set" / "d set" / "drop" / "ds" anywhere inside parens.
    const inner = rawParen.replace(DROP_MARKER_RE, ' ').replace(/\s+/g, ' ').trim();
    const hasNumericOrKeyword = /\d|\b(?:max|amrap|fail|failure)\b/i.test(inner);

    // Non-numeric parenthetical (e.g. "(felt heavy)", "(ακουμπάω χτεσινό...)") → attach as note to previous set.
    if (!hasNumericOrKeyword) {
      const prev = out[out.length - 1];
      if (prev) {
        prev.notes = appendNote(prev.notes, rawParen);
      }
      continue;
    }

    let dropSets: QuickSet[] = [];
    // If a weight was stated right before the paren (e.g. "40kg (d.set 6)") and inner has no weight unit:
    if (pendingWeightKg != null && !EXPLICIT_WEIGHT_RE.test(inner)) {
      EXPLICIT_WEIGHT_RE.lastIndex = 0;
      const reps = parseRepTokens(inner);
      if (reps.length > 0) {
        dropSets = reps.map((tok) => makeSet(pendingWeightKg, tok));
        carryWeightKg = pendingWeightKg;
      }
    }
    EXPLICIT_WEIGHT_RE.lastIndex = 0;

    if (dropSets.length === 0) {
      const res = parsePlainChunkWithState(inner, true, unit, pendingWeightKg);
      dropSets = res.sets;
      if (res.lastWeightKg != null) carryWeightKg = res.lastWeightKg;
    }
    pendingWeightKg = null;

    if (dropSets.length === 0) continue;

    const prev = out[out.length - 1];
    const group = prev?.dropGroup ?? nextDropGroup++;
    if (prev && prev.dropGroup == null) {
      prev.dropGroup = group;
    }
    for (const ds of dropSets) {
      out.push({
        ...ds,
        setType: ds.setType ?? 'dropset',
        dropGroup: group,
      });
    }
  }

  return out;
}
