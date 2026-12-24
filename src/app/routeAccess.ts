/** Ποια σελίδα ανοίγει σε ποιον. */

const PUBLIC = /^\/(login|reset-password|legal\/[^/]+|withdraw|help|guide|whats-new|(?:[ui]|code)\/[^/]+)\/?$/;

/** Ανοιχτές και χωρίς συνδρομή: πληρωμή, στοιχεία λογαριασμού, διαγραφή, επαφή. */
const WITHOUT_PLAN = /^\/(plans|settings\/account|feedback)\/?$/;

/** Ό,τι χρειάζεται για να αποφασίσει αν δέχεται τους Όρους, ή για να φύγει. */
const BEFORE_AGREEING = /^\/(legal\/[^/]+|withdraw|help|settings\/account)\/?$/;

export function opensBeforeAgreeing(pathname: string): boolean {
  return BEFORE_AGREEING.test(pathname);
}

export function isPublicPath(pathname: string): boolean {
  return PUBLIC.test(pathname);
}

export function opensWithoutPlan(pathname: string): boolean {
  return isPublicPath(pathname) || WITHOUT_PLAN.test(pathname);
}

/** Εγκατεστημένη στην αρχική οθόνη ή εφαρμογή υπολογιστή, όχι καρτέλα browser. */
export function isInstalledApp(): boolean {
  return (
    '__TAURI_INTERNALS__' in window ||
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    (navigator as { standalone?: boolean }).standalone === true
  );
}
