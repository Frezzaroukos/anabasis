import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { hasAccess, useAccount } from '@/lib/api/session';

/**
 * Επιστροφή μέσα στην εφαρμογή. Οι ίδιες σελίδες διαβάζονται και χωρίς πρόσβαση·
 * τότε δεν υπάρχει πού να γυρίσει κανείς.
 */
export function BackLink({ to, children }: { to: string; children: React.ReactNode }) {
  const account = useAccount();
  if (!account || !hasAccess(account)) return null;
  return (
    <Link
      to={to}
      className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground tap:min-h-11"
    >
      <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
      {children}
    </Link>
  );
}
