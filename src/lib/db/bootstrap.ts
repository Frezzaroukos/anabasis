/**
 * One-time DB bootstrap on app start:
 *  - Seed system data (exercises, skills, skill steps) if missing.
 *  - Ensure a local user row exists.
 *  - Ensure default app_settings row exists.
 *
 * Idempotent: safe to call on every app boot.
 */

import { loadSeeds, plantBuiltins } from './builtins';
import { db, SCHEMA_VERSION } from './schema';
import type { User } from './types';
import { getCurrentUserId, initSession } from './session';
import {
  defaultSettingsRow,
  settingsRowId,
  toCanonicalSettings,
  UNTOUCHED_AT,
} from './rowIdentity';

export { DEFAULT_USER_ID as LOCAL_USER_ID } from './session';

export async function bootstrapDB(): Promise<void> {
  initSession();
  await db.open();
  const seeds = await loadSeeds();
  // Το ενεργό προφίλ μπορεί να είναι δικό του (πολλαπλά προφίλ) ή το αρχικό.
  const activeUserId = getCurrentUserId();
  const now = new Date().toISOString();

  await db.transaction(
    'rw',
    [
      db.users,
      db.app_settings,
      db.exercises,
      db.skills,
      db.skill_steps,
      db.activities,
    ],
    async () => {
      const userExists = await db.users.get(activeUserId);
      if (!userExists) {
        const user: User = {
          id: activeUserId,
          email: null,
          display_name: null,
          units: 'metric',
          bodyweight_unit: 'kg',
          language: 'en',
          schema_version: SCHEMA_VERSION,
          created_at: now,
          // Κανείς δεν το έχει αγγίξει ακόμη: χάνει από ό,τι ξέρει το cloud.
          updated_at: UNTOUCHED_AT,
          is_pro: false,
          pro_expires_at: null,
        };
        await db.users.add(user);
      }

      const settings = await db.app_settings
        .where('user_id')
        .equals(activeUserId)
        .first();
      if (!settings) {
        await db.app_settings.add(defaultSettingsRow(activeUserId));
      } else if (settings.id !== settingsRowId(activeUserId)) {
        // Εγκατάσταση πριν τις 23/12/2026: τυχαίο id → το σταθερό.
        await db.app_settings.delete(settings.id);
        await db.app_settings.add(toCanonicalSettings(settings));
      }

      await plantBuiltins(seeds);
    },
  );
}
