import { useEffect, useRef, useState } from 'react';
import { parseWorkoutNotes } from '@/features/workout/parseWorkoutNotes';
import type { QuickSet } from '@/features/workout/quickLog';
import { SEED_EXERCISES } from '@/lib/db/seeds';
import { POINTS } from '@/lib/ascent';
import { formatNumber } from '@/lib/number';
import { COPY, type Language } from './copy';

function setLabel(set: QuickSet, isHold: boolean, language: Language): string {
  const work =
    set.reps == null ? 'max' : isHold ? COPY[language].skills.hold(set.reps) : formatNumber(set.reps);
  return set.weightKg ? `${formatNumber(set.weightKg)} kg × ${work}` : isHold ? work : `× ${work}`;
}

/**
 * Ο αναγνώστης σημειώσεων της εφαρμογής, ζωντανός μέσα στο landing. Στο build
 * γίνεται έτοιμο HTML με το παράδειγμα· το main.ts τον ξυπνά στο πρώτο άγγιγμα.
 */
export function NotesDemo({ language, typed }: { language: Language; typed?: string }) {
  const copy = COPY[language].notes;
  const input = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(copy.sample);
  // Ξυπνώντας, το React βάζει πίσω το παράδειγμα· εδώ ξαναγράφεται ό,τι πρόλαβε να
  // γράψει ο επισκέπτης.
  useEffect(() => {
    if (typed === undefined || !input.current) return;
    input.current.value = typed;
    setText(typed);
  }, [typed]);
  const lines = parseWorkoutNotes(text, SEED_EXERCISES, 'kg');
  const sets = lines.reduce((sum, line) => sum + line.sets.length, 0);

  return (
    <div className="notes">
      <label className="notes-in">
        <span className="notes-label">{copy.input}</span>
        <textarea
          ref={input}
          defaultValue={copy.sample}
          onChange={(e) => setText(e.target.value)}
          rows={7}
          maxLength={1000}
          spellCheck={false}
          autoCapitalize="none"
          autoComplete="off"
        />
      </label>
      <section className="notes-out" aria-label={copy.output} aria-live="polite">
        <h3 className="notes-label">{copy.output}</h3>
        {lines.length === 0 && <p className="notes-empty">{copy.empty}</p>}
        <ul>
          {lines.map((line) => {
            const known = SEED_EXERCISES.find((e) => e.id === line.matchedExerciseId);
            return (
              <li key={line.id}>
                <p className="notes-name">
                  {known?.name ?? line.suggestedName}
                  {!known && <small>{copy.unknown}</small>}
                </p>
                {line.sets.length === 0 ? (
                  <p className="notes-empty">{copy.unreadable}</p>
                ) : (
                  <p className="notes-sets">
                    {line.sets.map((set, i) => (
                      <span key={i}>{setLabel(set, line.isHold, language)}</span>
                    ))}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
        {sets > 0 && (
          <p className="notes-climb">
            {copy.climb(formatNumber((POINTS.workout + sets * POINTS.set) / 10))}
          </p>
        )}
      </section>
    </div>
  );
}
