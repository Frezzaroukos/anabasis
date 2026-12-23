import { api, readStoredAuth, updateStoredAccount } from '@/lib/api/client';
import type { MyProfile, ProfilePatch } from '@/lib/api/types';
import { getCurrentProfile, renameProfile } from '@/lib/db/queries';

/**
 * Ένα όνομα παντού: στον χαιρετισμό της αρχικής, στο προφίλ και στους φίλους. Η συσκευή
 * κρατά δικό της αντίγραφο, για να χαιρετά και χωρίς σύνδεση.
 */
export async function saveProfile(patch: ProfilePatch): Promise<MyProfile> {
  const saved = await api.updateProfile(patch);
  const account = readStoredAuth()?.account;
  if (account) {
    const { username, display_name, avatar_url } = saved;
    updateStoredAccount({ ...account, username, display_name, avatar_url });
  }
  if (patch.display_name !== undefined) {
    const local = await getCurrentProfile();
    if (local) await renameProfile(local.id, saved.display_name ?? '');
  }
  return saved;
}

/** Πρόταση username από το όνομα: «Νίκη Παπά» → `niki_papa`. */
export function suggestUsername(name: string): string {
  const greek: Record<string, string> = {
    α: 'a', β: 'v', γ: 'g', δ: 'd', ε: 'e', ζ: 'z', η: 'i', θ: 'th', ι: 'i', κ: 'k', λ: 'l', μ: 'm',
    ν: 'n', ξ: 'x', ο: 'o', π: 'p', ρ: 'r', σ: 's', ς: 's', τ: 't', υ: 'y', φ: 'f', χ: 'ch', ψ: 'ps', ω: 'o',
  };
  const plain = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/ου/g, 'ou');
  const latin = [...plain].map((c) => greek[c] ?? c).join('');
  const handle = latin.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 20);
  return handle.length >= 3 ? handle : '';
}
