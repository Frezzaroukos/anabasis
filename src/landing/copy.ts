import type { LeverPose } from '@/components/LeverFigure';

export type Language = 'en' | 'el';

/** Ό,τι ισχύει αν δεν απαντήσει το /api/billing/config· με απάντηση γράφεται η δική του τιμή. */
export const PRICES = { monthly: 1099, founding: 4999, standard: 9999, currency: 'eur' };
export const TRIAL_DAYS = 14;
export const FOUNDING_LIMIT = 250;

/** Τα σκαλιά και οι στόχοι της ενσωματωμένης σκάλας «Front Lever» (lib/db/seeds). */
export const RUNGS: { pose: LeverPose; seconds: number }[] = [
  { pose: 'tuck', seconds: 10 },
  { pose: 'advancedTuck', seconds: 10 },
  { pose: 'singleLeg', seconds: 8 },
  { pose: 'straddle', seconds: 5 },
  { pose: 'full', seconds: 5 },
];

const en = {
  title: 'Anabasis: training log for weighted calisthenics',
  description:
    'Log weighted pull-ups, dips and skill work in one place. See the rung you are on and what comes next. Works offline, on every device.',
  skip: 'Skip to content',
  home: 'Anabasis, home page',
  otherLanguage: { code: 'el', short: 'ΕΛ', name: 'Ελληνικά' },
  nav: { label: 'Main', pricing: 'Pricing', questions: 'Questions', login: 'Log in', start: 'Start free', startPlain: 'Sign up' },
  hero: {
    title: 'Every skill is a ladder.',
    climb: 'Climb.',
    lead: 'Anabasis is a training log for weighted calisthenics. Write down your sets, see which rung you are on, and know what comes next.',
    cta: (days: number) => `Start ${days} days free`,
    ctaPlain: 'Create your account',
    note: (monthly: string, lifetime: string) => `${monthly} a month, or ${lifetime} once.`,
    noCard: 'No card needed. Then',
    ladder: 'The front lever ladder in Anabasis',
    here: 'You are here',
    hold: (seconds: number) => `${seconds} s`,
  },
  rungs: {
    tuck: 'Tuck',
    advancedTuck: 'Advanced tuck',
    singleLeg: 'One leg',
    straddle: 'Straddle',
    full: 'Full front lever',
  },
  notes: {
    title: 'Paste your notes. They become a workout.',
    lead: 'Write the way you already do, in English or in Greek. This box runs the reader from the app, so change the text and watch.',
    input: 'Your notes',
    output: 'What Anabasis reads',
    sample: 'Weighted pull-ups 25kg 5+5+4\nDips BW+20 3x6\nFront lever 4x10s\nOHP 40kg 8,8,6',
    empty: 'Write an exercise and its sets, for example “Dips 20kg 3x6”.',
    unknown: 'new exercise',
    unreadable: 'no sets found yet',
  },
  screens: {
    title: ['Log the set.', 'See the rung.', 'Beat the record.'],
    note: 'Screens from the app, with sample data.',
    items: [
      {
        shot: 'log',
        alt: 'The workout screen in Anabasis, with sets of weighted pull-ups',
        text: 'Your last numbers are already there. Repeat them with one tap, or change the weight.',
      },
      {
        shot: 'skill',
        alt: 'A skill ladder in Anabasis, with a target on every step',
        text: 'Eight skills and forty steps come with it, from the muscle-up to the planche. Change any target, or build your own ladder.',
      },
      {
        shot: 'record',
        alt: 'The progress chart of an exercise in Anabasis, with its records',
        text: 'Heaviest set, most reps, longest hold: records are found for you, and every exercise has its own chart.',
      },
    ],
  },
  facts: {
    title: 'Made for a gym with no signal.',
    items: [
      ['Works offline', 'Every set is saved on your device first. It syncs when you are back online.'],
      ['On all your devices', 'iPhone, Android, tablet and computer. You install it from the browser, without an app store.'],
      ['Easy to leave', 'Download everything you logged whenever you like, even after your plan has ended.'],
      ['No ads, no tracking', 'The subscription pays for it, so there is nothing else to sell.'],
    ],
  },
  pricing: {
    title: 'One app, two ways to pay.',
    lead: 'Everything is included in both.',
    trial: (days: number) => `Try it free for ${days} days first.`,
    monthly: { name: 'Monthly', unit: 'a month', text: 'Cancel whenever you like.', cta: 'Choose monthly' },
    lifetime: {
      name: 'Lifetime',
      unit: 'once',
      founding: (limit: number, later: string) => `For the first ${limit} people. Then it costs ${later}.`,
      standard: 'Pay once and keep it.',
      left: (count: number) => `${count} left at this price`,
      cta: 'Choose lifetime',
    },
    terms: 'Payment through Stripe. You have 14 days to withdraw from a purchase and get all of it back.',
    refund: 'Refund policy',
  },
  questions: {
    title: 'Questions',
    items: [
      {
        trial: true,
        q: 'What happens when the free days end?',
        a: 'You choose a plan, or you stop. We do not ask for a card up front, so nothing is charged on its own. What you logged stays in your account and you can download it.',
      },
      {
        q: 'How do I put it on my phone?',
        a: 'On iPhone, open this page in Safari and tap Share. If you cannot see it, it is in the menu next to the address. Further down that list, tap “Add to Home Screen”. On Android, open this page in Chrome, tap the menu and then “Install app”. It opens full screen, like any other app.',
      },
      {
        q: 'Can I bring my old workouts?',
        a: 'Yes. Paste your notes as text, or import the file that Strong or Hevy exports. You see a preview before anything is saved.',
      },
      {
        q: 'Is it for beginners?',
        a: 'Every ladder starts from something you can work on today, like strict pull-ups or a tuck hold. Anabasis is a log and not a coach, so learn the technique from someone who can watch you.',
      },
      {
        q: 'How do I cancel?',
        a: 'From your account, whenever you like. You keep access until the end of the month you paid for.',
      },
    ],
  },
  end: { title: 'The next rung is waiting.' },
  footer: {
    label: 'Terms and help',
    terms: 'Terms',
    privacy: 'Privacy',
    refund: 'Refunds',
    safety: 'Safety',
    withdraw: 'Withdraw from contract here',
    help: 'Help',
    source: 'Source code',
    maker: 'Built by Aggelos Frantzeskakis',
  },
};

export type Copy = typeof en;

const el: Copy = {
  title: 'Anabasis: ημερολόγιο προπόνησης για weighted calisthenics',
  description:
    'Weighted έλξεις, βυθίσεις και skills σε ένα μέρος. Βλέπεις σε ποιο σκαλί είσαι και ποιο ακολουθεί. Δουλεύει χωρίς σήμα, σε κάθε συσκευή.',
  skip: 'Μετάβαση στο περιεχόμενο',
  home: 'Anabasis, αρχική σελίδα',
  otherLanguage: { code: 'en', short: 'EN', name: 'English' },
  nav: { label: 'Κύριο μενού', pricing: 'Τιμές', questions: 'Ερωτήσεις', login: 'Σύνδεση', start: 'Ξεκίνα δωρεάν', startPlain: 'Εγγραφή' },
  hero: {
    title: 'Κάθε skill είναι σκάλα.',
    climb: 'Ανέβα.',
    lead: 'Το Anabasis είναι ημερολόγιο προπόνησης για weighted calisthenics. Γράφεις τα σετ σου, βλέπεις σε ποιο σκαλί είσαι και ξέρεις ποιο ακολουθεί.',
    cta: (days) => `Ξεκίνα, ${days} μέρες δωρεάν`,
    ctaPlain: 'Φτιάξε λογαριασμό',
    note: (monthly, lifetime) => `${monthly} τον μήνα, ή ${lifetime} μία φορά.`,
    noCard: 'Χωρίς κάρτα. Μετά',
    ladder: 'Η σκάλα του front lever στο Anabasis',
    here: 'Εδώ είσαι',
    hold: (seconds) => `${seconds}″`,
  },
  rungs: {
    tuck: 'Tuck',
    advancedTuck: 'Advanced tuck',
    singleLeg: 'Ένα πόδι',
    straddle: 'Straddle',
    full: 'Πλήρες front lever',
  },
  notes: {
    title: 'Κάνε επικόλληση τις σημειώσεις σου. Γίνονται προπόνηση.',
    lead: 'Γράψε όπως γράφεις ήδη, στα ελληνικά ή στα αγγλικά. Εδώ τρέχει ο ίδιος αναγνώστης με την εφαρμογή, οπότε άλλαξε το κείμενο και δες.',
    input: 'Οι σημειώσεις σου',
    output: 'Τι διαβάζει το Anabasis',
    sample: 'Weighted pull-ups 25kg 5+5+4\nΒυθίσεις BW+20 3x6\nFront lever 4x10s\nΠιέσεις ώμων 40kg 8,8,6',
    empty: 'Γράψε μια άσκηση και τα σετ της, για παράδειγμα «Βυθίσεις 20kg 3x6».',
    unknown: 'νέα άσκηση',
    unreadable: 'δεν βρέθηκαν σετ ακόμα',
  },
  screens: {
    title: ['Γράψε το σετ.', 'Δες το σκαλί.', 'Σπάσε το ρεκόρ.'],
    note: 'Οθόνες από την εφαρμογή, με δεδομένα παραδείγματος.',
    items: [
      {
        shot: 'log',
        alt: 'Η οθόνη προπόνησης του Anabasis, με σετ από weighted έλξεις',
        text: 'Τα τελευταία σου νούμερα είναι ήδη εκεί. Τα επαναλαμβάνεις με ένα πάτημα ή αλλάζεις το βάρος.',
      },
      {
        shot: 'skill',
        alt: 'Μια σκάλα skill στο Anabasis, με στόχο σε κάθε σκαλί',
        text: 'Έρχεται με οκτώ skills και σαράντα σκαλιά, από το muscle-up ως το planche. Αλλάζεις όποιον στόχο θέλεις ή φτιάχνεις δική σου σκάλα.',
      },
      {
        shot: 'record',
        alt: 'Το διάγραμμα προόδου μιας άσκησης στο Anabasis, με τα ρεκόρ της',
        text: 'Βαρύτερο σετ, περισσότερες επαναλήψεις, μεγαλύτερο κράτημα: τα ρεκόρ βρίσκονται μόνα τους και κάθε άσκηση έχει το διάγραμμά της.',
      },
    ],
  },
  facts: {
    title: 'Φτιαγμένο για γυμναστήριο χωρίς σήμα.',
    items: [
      ['Δουλεύει χωρίς σύνδεση', 'Κάθε σετ αποθηκεύεται πρώτα στη συσκευή σου. Συγχρονίζεται όταν ξαναβρείς σήμα.'],
      ['Σε όλες τις συσκευές σου', 'iPhone, Android, tablet και υπολογιστής. Το εγκαθιστάς από τον browser, χωρίς app store.'],
      ['Φεύγεις εύκολα', 'Κατεβάζεις ό,τι έχεις γράψει όποτε θέλεις, ακόμα και αφού λήξει το πλάνο σου.'],
      ['Χωρίς διαφημίσεις, χωρίς παρακολούθηση', 'Το πληρώνει η συνδρομή, άρα δεν έχουμε κάτι άλλο να πουλήσουμε.'],
    ],
  },
  pricing: {
    title: 'Μία εφαρμογή, δύο τρόποι πληρωμής.',
    lead: 'Και οι δύο τα περιλαμβάνουν όλα.',
    trial: (days) => `Πρώτα το δοκιμάζεις ${days} μέρες δωρεάν.`,
    monthly: { name: 'Μηνιαίο', unit: 'τον μήνα', text: 'Το ακυρώνεις όποτε θέλεις.', cta: 'Διάλεξε μηνιαίο' },
    lifetime: {
      name: 'Για πάντα',
      unit: 'μία φορά',
      founding: (limit, later) => `Για τους πρώτους ${limit}. Μετά κοστίζει ${later}.`,
      standard: 'Πληρώνεις μία φορά και το κρατάς.',
      left: (count) => (count === 1 ? 'Απομένει 1 σε αυτή την τιμή' : `Απομένουν ${count} σε αυτή την τιμή`),
      cta: 'Διάλεξε «για πάντα»',
    },
    terms: 'Πληρωμή μέσω Stripe. Έχεις 14 ημέρες να υπαναχωρήσεις από μια αγορά και να πάρεις πίσω όλο το ποσό.',
    refund: 'Πολιτική επιστροφών',
  },
  questions: {
    title: 'Ερωτήσεις',
    items: [
      {
        trial: true,
        q: 'Τι γίνεται όταν τελειώσουν οι δωρεάν μέρες;',
        a: 'Διαλέγεις πλάνο ή σταματάς. Δεν ζητάμε κάρτα από την αρχή, άρα δεν χρεώνεται τίποτα μόνο του. Ό,τι έγραψες μένει στον λογαριασμό σου και μπορείς να το κατεβάσεις.',
      },
      {
        q: 'Πώς το βάζω στο κινητό μου;',
        a: 'Σε iPhone άνοιξε αυτή τη σελίδα στο Safari και πάτα Κοινή χρήση. Αν δεν τη βλέπεις, είναι στο μενού δίπλα στη διεύθυνση. Πιο κάτω στη λίστα πάτα «Προσθήκη στην οθόνη Αφετηρίας». Σε Android άνοιξε τη σελίδα στο Chrome, πάτα το μενού και μετά «Εγκατάσταση εφαρμογής». Ανοίγει σε όλη την οθόνη, σαν κάθε εφαρμογή.',
      },
      {
        q: 'Μπορώ να φέρω τις παλιές μου προπονήσεις;',
        a: 'Ναι. Κάνεις επικόλληση τις σημειώσεις σου ή εισάγεις το αρχείο που βγάζει το Strong ή το Hevy. Βλέπεις προεπισκόπηση πριν αποθηκευτεί κάτι.',
      },
      {
        q: 'Κάνει για αρχάριους;',
        a: 'Κάθε σκάλα ξεκινά από κάτι που μπορείς να δουλέψεις σήμερα, όπως αυστηρές έλξεις ή ένα κράτημα tuck. Το Anabasis είναι ημερολόγιο και όχι προπονητής, γι’ αυτό μάθε την τεχνική από κάποιον που μπορεί να σε δει.',
      },
      {
        q: 'Πώς ακυρώνω;',
        a: 'Από τον λογαριασμό σου, όποτε θέλεις. Κρατάς την πρόσβαση ως το τέλος του μήνα που πλήρωσες.',
      },
    ],
  },
  end: { title: 'Το επόμενο σκαλί σε περιμένει.' },
  footer: {
    label: 'Όροι και βοήθεια',
    terms: 'Όροι',
    privacy: 'Απόρρητο',
    refund: 'Επιστροφές',
    safety: 'Ασφάλεια',
    withdraw: 'Πάτα εδώ για υπαναχώρηση',
    help: 'Βοήθεια',
    source: 'Πηγαίος κώδικας',
    maker: 'Το έφτιαξε ο Aggelos Frantzeskakis',
  },
};

export const COPY: Record<Language, Copy> = { en, el };
