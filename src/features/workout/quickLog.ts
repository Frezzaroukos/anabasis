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
 *   «80x5»                           → ένα σετ 80 × 5
 *   «5,4,3» / «2+1+1+1» / «bw 5+4»   → bodyweight σετ χωρίς πρόσθετο βάρος
 *   «84,4 5»                         → δεκαδικό βάρος 84.4 × 5
 */

import type { SetType, WeightUnit } from '@/lib/db/types';
import { parseWeightToKg } from '@/lib/units';

export interface QuickSet {
  weightKg: number | null;
  reps: number | null;
  setType?: SetType;
  /** Κοινό νούμερο που συνδέει το κύριο σετ με τα drop sets που ακολουθούν. */
  dropGroup?: number;
  notes?: string | null;
}

const MAX_MULTIPLIER_SETS = 30;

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
const CUE_WORD_RE = /^(?:fake|half|partial|paused|strict|assisted|slow|negative)$/i;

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
  s = s.replace(/\b(\d+)\s*[×x]\s*(\d+(?:[.,]\d+)?|max|amrap)\b/g, '$1x$2');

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
    .map((t) => t.trim())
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
      const count = Math.min(MAX_MULTIPLIER_SETS, Number(multNum[1]));
      const reps = round2(Number(multNum[2]!.replace(',', '.')));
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
  // «3x15 20kg»: τα reps γράφτηκαν ΠΡΙΝ το βάρος (ένα βάρος, τίποτα μετά).
  if (matches.length === 1) {
    const m = matches[0]!;
    const before = raw.slice(0, m.index ?? 0).trim();
    const after = raw.slice((m.index ?? 0) + m[0].length).trim();
    if (before && !after) {
      const weightVal = Number(m[1]!.replace(',', '.'));
      const reps = parseRepTokens(before);
      if (Number.isFinite(weightVal) && weightVal >= 0 && reps.length > 0) {
        const wKg = unitToKg(weightVal, normalizeExplicitUnit(m[2]!), unit);
        return {
          sets: reps.map((tok) => makeSet(wKg, tok)),
          pendingWeightKg: null,
          lastWeightKg: wKg,
        };
      }
    }
  }
  if (matches.length > 0) {
    const out: QuickSet[] = [];
    let pendingWeightKg: number | null = null;
    let lastWeightKg: number | null = null;
    for (let i = 0; i < matches.length; i++) {
      const m = matches[i]!;
      const weightVal = Number(m[1]!.replace(',', '.'));
      if (!Number.isFinite(weightVal) || weightVal < 0) continue;
      const wKg = unitToKg(weightVal, normalizeExplicitUnit(m[2]!), unit);
      lastWeightKg = wKg;
      const start = (m.index ?? 0) + m[0].length;
      const end = i + 1 < matches.length ? (matches[i + 1]!.index ?? raw.length) : raw.length;
      // Strip trailing connectors between segments (e.g. "1 + " before "90kg").
      const repSlice = raw.slice(start, end).replace(/[\s+,;]+$/, '');
      const reps = parseRepTokens(repSlice);
      if (reps.length === 0 && i === matches.length - 1) {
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

  // «100x3x2» = βάρος × reps × σετ.
  const wxrxs = lower.match(/^(\d+(?:[.,]\d+)?)\s*[×x]\s*(\d+(?:\.\d+)?)\s*[×x]\s*(\d+)$/);
  if (wxrxs && weighted) {
    const wVal = Number(wxrxs[1]!.replace(',', '.'));
    const reps = round2(Number(wxrxs[2]));
    const count = Math.min(MAX_MULTIPLIER_SETS, Number(wxrxs[3]));
    if (wVal > 0 && reps > 0 && count > 0) {
      const wKg = parseWeightToKg(wVal, unit);
      return {
        sets: Array.from({ length: count }, () => makeSet(wKg, { reps })),
        pendingWeightKg: null,
        lastWeightKg: wKg,
      };
    }
  }

  // Single-token "80x5" in weighted mode → 80(unit) × 5 (backward-compatible).
  const compactWeightReps = lower.match(/^(\d+(?:[.,]\d+)?)\s*[×x]\s*(\d+(?:\.\d+)?|max|amrap)$/);
  // «3x8»/«4x10» χωρίς μονάδα: ακέραιο ≤6 μπροστά από το «x» είναι ο ΑΡΙΘΜΟΣ ΣΕΤ
  // (ποιος σηκώνει 4kg;), όχι βάρος — πέφτει παρακάτω στον πολλαπλασιαστή σετ.
  const aSmallSetCount =
    compactWeightReps != null && /^[1-6]$/.test(compactWeightReps[1]!) && compactWeightReps[2] !== undefined;
  if (compactWeightReps && weighted && !aSmallSetCount) {
    const wVal = Number(compactWeightReps[1]!.replace(',', '.'));
    if (Number.isFinite(wVal) && wVal > 0) {
      const wKg = parseWeightToKg(wVal, unit);
      const repToks = parseRepTokens(compactWeightReps[2]!);
      return {
        sets: repToks.map((tok) => makeSet(wKg, tok)),
        pendingWeightKg: null,
        lastWeightKg: wKg,
      };
    }
  }

  // «3x8» σε weighted mode: πολλαπλασιαστής σετ χωρίς βάρος (bodyweight σετ).
  if (aSmallSetCount) {
    const reps = parseRepTokens(lower);
    if (reps.length > 0) {
      return {
        sets: reps.map((tok) => makeSet(null, tok)),
        pendingWeightKg: null,
        lastWeightKg: null,
      };
    }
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

const DROP_MARKER_RE = /(?:^|[\s,;+-])(?:drop\s*sets?|dropsets?|d\.?\s*sets?|drop|ds)(?![\p{L}\d])[:\s-]*/giu;

export function parseQuickSets(
  input: string,
  weighted: boolean,
  unit: WeightUnit = 'kg',
): QuickSet[] {
  const trimmed = input.trim();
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
