import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Νέα λίστα με το στοιχείο `index` μία θέση πιο πάνω ή πιο κάτω· στις άκρες μένει ως έχει. */
export function moveItem<T>(list: readonly T[], index: number, delta: -1 | 1): T[] {
  const next = [...list];
  next.splice(Math.max(0, index + delta), 0, ...next.splice(index, 1));
  return next;
}
