import type { LeverPose } from '@/components/LeverFigure';

export type Language = 'en' | 'el';

/** Ό,τι ισχύει αν δεν απαντήσει το /api/billing/config· με απάντηση γράφεται η δική του τιμή. */
export const PRICES = { monthly: 499, yearly: 2999, founding: 4999, currency: 'eur' };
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
    'Log your sets and climb real mountains. Weighted pull-ups, dips and skills in one place, offline, on every device.',
  skip: 'Skip to content',
  home: 'Anabasis, home page',
  otherLanguage: { code: 'el', short: 'ΕΛ', name: 'Ελληνικά' },
  nav: {
    label: 'Main',
    pricing: 'Pricing',
    questions: 'Questions',
    login: 'Log in',
    toNight: 'Dark theme',
    toDay: 'Light theme',
  },
  hero: {
    title: 'Every workout, one step.',
    lead: 'Anabasis is a training log for weighted calisthenics. Write down your sets and climb real mountains, from Lycabettus to Everest.',
    cta: 'Start free',
    ctaPlain: 'Create your account',
    demo: 'Look inside',
    note: 'No card. No app store.',
    scene: 'A staircase of 62 workouts on Psiloritis, 2456 m, as seen from Rethymno',
    phone: 'The Today screen in Anabasis: 1008 m up Vesuvius, and the next workout',
  },
  skills: {
    title: 'Every skill is a ladder.',
    climb: 'Climb.',
    lead: 'See the rung you are on, what is missing for the next one, and where it all leads. Eight skills with forty steps are ready, and you can build your own.',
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
    climb: (meters: string) => `This workout takes you ${meters} m higher.`,
  },
  screens: {
    title: ['Log the set.', 'See the rung.', 'Beat the record.'],
    note: 'Screens from the app, with sample data.',
    demo: 'Open the example',
    items: [
      {
        shot: 'log',
        alt: 'The workout screen in Anabasis, with sets of weighted pull-ups',
        text: 'Your last numbers are already there. Repeat them with one tap, or change the weight.',
      },
      {
        shot: 'skill',
        alt: 'A skill ladder in Anabasis, with a target on every step',
        text: 'A target on every step, from the muscle-up to the planche. Change any of them to fit how you train.',
      },
      {
        shot: 'record',
        alt: 'The progress chart of an exercise in Anabasis, with its records',
        text: 'Heaviest set, most reps, longest hold: records are found for you, and every exercise has its own chart.',
      },
    ],
  },
  mountains: {
    title: 'Eight mountains to climb.',
    lead: 'A workout gives you 10 metres, a set half a metre, a record 5. The skylines come from real elevation data.',
    names: ['Lycabettus', 'Vesuvius', 'Psiloritis', 'Olympus', 'Mont Blanc', 'Kilimanjaro', 'Aconcagua', 'Everest'],
    question: 'How many workouts do you do in a week?',
    year: 'In one year',
    /** Τα ονόματα όπως μπαίνουν μέσα στην πρόταση. */
    climbed: ['Lycabettus', 'Vesuvius', 'Psiloritis', 'Olympus', 'Mont Blanc', 'Kilimanjaro', 'Aconcagua', 'Everest'],
    outcome: (done: string, left: string, next: string) =>
      `You have climbed ${done}, with ${left} m left to reach ${next}.`,
    assumption: (sets: number) => `Counted with ${sets} sets in each workout, without records or skill steps.`,
    friends: 'Bring your friends.',
    friendsText: 'One QR code and you are friends. You see how high each of you has climbed, never workouts or weights.',
  },
  pictures: {
    title: 'Every workout, a picture.',
    lead: 'In the light of the hour you finished. Put it in your story or send it to your friends. It shows weights only if you choose to.',
    alts: [
      'A picture from Anabasis at dawn: the summit of Lycabettus, 277 m',
      'A picture from Anabasis at dusk: a record of 27.5 kg in weighted pull-ups',
      'A picture from Anabasis at night: 1008 m up Vesuvius',
    ],
  },
  facts: {
    title: 'Made for a gym with no signal.',
    items: [
      ['Works offline', 'Every set is saved on your device first. It syncs when you are back online.'],
      ['On all your devices', 'iPhone, Android, tablet and computer. You install it from the browser, without an app store.'],
      ['Easy to leave', 'Download everything you logged whenever you like, even after your plan has ended.'],
      ['No ads, no tracking', 'Subscriptions pay for it, so there is nothing else to sell.'],
    ],
  },
  pricing: {
    title: 'One app, everything in it.',
    lead: 'Every plan has the same. You only choose how to pay.',
    trial: (days: number) => `First you try it free for ${days} days.`,
    early: 'Right now it is free for everyone. Subscriptions have not opened yet.',
    earlyUntil: (date: string) => `It is free for everyone until ${date}, when subscriptions open.`,
    monthly: { name: 'Month', text: 'Renews every month until you cancel.' },
    yearly: { name: 'Year', text: (perMonth: string) => `${perMonth} a month. Renews every year until you cancel.` },
    lifetime: {
      name: 'Forever',
      founding: (limit: number) => `One payment, no renewals. For the first ${limit} people.`,
      standard: 'One payment, no renewals.',
      left: (count: number) => `${count} left at this price`,
    },
    choose: 'Choose',
    terms: 'Final prices, all taxes included. You pay by card, through Stripe. You have 14 days to change your mind and get all of it back.',
    refund: 'Refund policy',
  },
  questions: {
    title: 'Questions',
    items: [
      {
        q: 'What happens when it stops being free?',
        a: 'You choose a plan, or you stop. We do not ask for a card up front, so nothing is charged on its own, and we write to you before it happens. What you logged stays in your account and you can download it.',
      },
      {
        q: 'Who sees what I log?',
        a: 'Only you. If you add friends, they see your name, picture, altitude and badges. Never your workouts, weights or email.',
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
        a: 'Every ladder starts from something you can work on today, like strict pull-ups or a tuck hold. Anabasis is a log and not a coach, so learn the technique from someone who can watch you. You need to be at least 16.',
      },
      {
        q: 'How do I cancel?',
        a: 'From your account, whenever you like. You keep access until the end of the period you paid for.',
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
    maker: 'Built by Aggelos Frantzeskakis, in Rethymno, Greece.',
    elevation: 'Mountains from real elevation data:',
    contact: 'Contact',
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
  nav: {
    label: 'Κύριο μενού',
    pricing: 'Τιμές',
    questions: 'Ερωτήσεις',
    login: 'Σύνδεση',
    toNight: 'Σκούρο θέμα',
    toDay: 'Φωτεινό θέμα',
  },
  hero: {
    title: 'Κάθε προπόνηση, ένα σκαλί.',
    lead: 'Το Anabasis είναι ημερολόγιο για weighted calisthenics. Γράφεις τα σετ σου και ανεβαίνεις αληθινά βουνά, από τον Λυκαβηττό ως το Έβερεστ.',
    cta: 'Ξεκίνα δωρεάν',
    ctaPlain: 'Φτιάξε λογαριασμό',
    demo: 'Δες το μέσα',
    note: 'Χωρίς κάρτα. Χωρίς app store.',
    scene: 'Μια σκάλα από 62 προπονήσεις στον Ψηλορείτη, 2456 m, όπως φαίνεται από το Ρέθυμνο',
    phone: 'Η οθόνη «Σήμερα» του Anabasis: 1008 m στον Βεζούβιο, και η επόμενη προπόνηση',
  },
  skills: {
    title: 'Κάθε skill είναι σκάλα.',
    climb: 'Ανέβα.',
    lead: 'Βλέπεις σε ποιο σκαλί είσαι, τι σου λείπει για το επόμενο και πού καταλήγει. Οκτώ skills με σαράντα σκαλιά είναι έτοιμα, και φτιάχνεις όποιο άλλο θέλεις.',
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
    climb: (meters) => `Αυτή η προπόνηση σε ανεβάζει ${meters} m.`,
  },
  screens: {
    title: ['Γράψε το σετ.', 'Δες το σκαλί.', 'Σπάσε το ρεκόρ.'],
    note: 'Οθόνες από την εφαρμογή, με δεδομένα παραδείγματος.',
    demo: 'Άνοιξε το παράδειγμα',
    items: [
      {
        shot: 'log',
        alt: 'Η οθόνη προπόνησης του Anabasis, με σετ από weighted έλξεις',
        text: 'Τα τελευταία σου νούμερα είναι ήδη εκεί. Τα επαναλαμβάνεις με ένα πάτημα ή αλλάζεις το βάρος.',
      },
      {
        shot: 'skill',
        alt: 'Μια σκάλα skill στο Anabasis, με στόχο σε κάθε σκαλί',
        text: 'Στόχος σε κάθε σκαλί, από το muscle-up ως το planche. Αλλάζεις όποιον θέλεις, στα μέτρα της προπόνησής σου.',
      },
      {
        shot: 'record',
        alt: 'Το διάγραμμα προόδου μιας άσκησης στο Anabasis, με τα ρεκόρ της',
        text: 'Βαρύτερο σετ, περισσότερες επαναλήψεις, μεγαλύτερο κράτημα: τα ρεκόρ βρίσκονται μόνα τους και κάθε άσκηση έχει το διάγραμμά της.',
      },
    ],
  },
  mountains: {
    title: 'Οκτώ βουνά να ανέβεις.',
    lead: 'Κάθε προπόνηση δίνει 10 μέτρα, κάθε σετ μισό, κάθε ρεκόρ 5. Οι κορυφογραμμές βγήκαν από πραγματικά υψόμετρα.',
    names: ['Λυκαβηττός', 'Βεζούβιος', 'Ψηλορείτης', 'Όλυμπος', 'Λευκό Όρος', 'Κιλιμάντζαρο', 'Ακονκάγκουα', 'Έβερεστ'],
    question: 'Πόσες προπονήσεις κάνεις την εβδομάδα;',
    year: 'Σε έναν χρόνο',
    climbed: [
      'τον Λυκαβηττό',
      'τον Βεζούβιο',
      'τον Ψηλορείτη',
      'τον Όλυμπο',
      'το Λευκό Όρος',
      'το Κιλιμάντζαρο',
      'την Ακονκάγκουα',
      'το Έβερεστ',
    ],
    outcome: (done, left, next) => `Έχεις ανέβει ${done}, και σου λείπουν ${left} m για ${next}.`,
    assumption: (sets) => `Μετρημένο με ${sets} σετ σε κάθε προπόνηση, χωρίς ρεκόρ και σκαλιά skill.`,
    friends: 'Φέρε και την παρέα σου.',
    friendsText: 'Ένα QR και είστε φίλοι. Βλέπετε πόσο ψηλά έχει ανέβει ο καθένας, ποτέ προπονήσεις ή κιλά.',
  },
  pictures: {
    title: 'Κάθε προπόνηση, μια εικόνα.',
    lead: 'Με το φως της ώρας που τελείωσες. Τη βάζεις στο story σου ή τη στέλνεις στην παρέα. Κιλά δείχνει μόνο αν το διαλέξεις.',
    alts: [
      'Εικόνα του Anabasis την αυγή: η κορυφή του Λυκαβηττού, 277 m',
      'Εικόνα του Anabasis το δειλινό: ρεκόρ 27.5 kg σε έλξεις με βάρος',
      'Εικόνα του Anabasis τη νύχτα: 1008 m στον Βεζούβιο',
    ],
  },
  facts: {
    title: 'Φτιαγμένο για γυμναστήριο χωρίς σήμα.',
    items: [
      ['Δουλεύει χωρίς σύνδεση', 'Κάθε σετ αποθηκεύεται πρώτα στη συσκευή σου. Συγχρονίζεται όταν ξαναβρείς σήμα.'],
      ['Σε όλες τις συσκευές σου', 'iPhone, Android, tablet και υπολογιστής. Το εγκαθιστάς από τον browser, χωρίς app store.'],
      ['Φεύγεις εύκολα', 'Κατεβάζεις ό,τι έχεις γράψει όποτε θέλεις, ακόμα και αφού λήξει το πακέτο σου.'],
      ['Χωρίς διαφημίσεις, χωρίς παρακολούθηση', 'Το πληρώνουν οι συνδρομές, άρα δεν έχουμε κάτι άλλο να πουλήσουμε.'],
    ],
  },
  pricing: {
    title: 'Μία εφαρμογή, όλα μέσα.',
    lead: 'Κάθε πακέτο έχει τα ίδια. Διαλέγεις μόνο πώς πληρώνεις.',
    trial: (days) => `Πρώτα το δοκιμάζεις ${days} μέρες δωρεάν.`,
    early: 'Τώρα είναι δωρεάν για όλους. Οι συνδρομές δεν έχουν ανοίξει ακόμα.',
    earlyUntil: (date) => `Είναι δωρεάν για όλους ως τις ${date}, που ανοίγουν οι συνδρομές.`,
    monthly: { name: 'Μήνας', text: 'Ανανεώνεται κάθε μήνα, μέχρι να ακυρώσεις.' },
    yearly: { name: 'Χρόνος', text: (perMonth) => `${perMonth} τον μήνα. Ανανεώνεται κάθε χρόνο, μέχρι να ακυρώσεις.` },
    lifetime: {
      name: 'Για πάντα',
      founding: (limit) => `Μία πληρωμή, καμία ανανέωση. Για τους πρώτους ${limit}.`,
      standard: 'Μία πληρωμή, καμία ανανέωση.',
      left: (count) => (count === 1 ? 'Απομένει 1 σε αυτή την τιμή' : `Απομένουν ${count} σε αυτή την τιμή`),
    },
    choose: 'Διάλεξε',
    terms: 'Τελικές τιμές, με κάθε φόρο. Πληρώνεις με κάρτα, μέσω Stripe. Έχεις 14 ημέρες να αλλάξεις γνώμη και να πάρεις πίσω όλο το ποσό.',
    refund: 'Πολιτική επιστροφών',
  },
  questions: {
    title: 'Ερωτήσεις',
    items: [
      {
        q: 'Τι γίνεται όταν πάψει να είναι δωρεάν;',
        a: 'Διαλέγεις πακέτο ή σταματάς. Δεν ζητάμε κάρτα από την αρχή, άρα δεν χρεώνεται τίποτα μόνο του, και σου γράφουμε πριν συμβεί. Ό,τι έγραψες μένει στον λογαριασμό σου και μπορείς να το κατεβάσεις.',
      },
      {
        q: 'Ποιος βλέπει όσα γράφω;',
        a: 'Μόνο εσύ. Αν βάλεις φίλους, βλέπουν το όνομα, τη φωτογραφία, το υψόμετρο και τα σήματά σου. Ποτέ προπονήσεις, κιλά ή email.',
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
        a: 'Κάθε σκάλα ξεκινά από κάτι που μπορείς να δουλέψεις σήμερα, όπως αυστηρές έλξεις ή ένα κράτημα tuck. Το Anabasis είναι ημερολόγιο και όχι προπονητής, γι’ αυτό μάθε την τεχνική από κάποιον που μπορεί να σε δει. Είναι για 16 ετών και πάνω.',
      },
      {
        q: 'Πώς ακυρώνω;',
        a: 'Από τον λογαριασμό σου, όποτε θέλεις. Κρατάς την πρόσβαση ως το τέλος της περιόδου που πλήρωσες.',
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
    maker: 'Το έφτιαξε ο Aggelos Frantzeskakis, στο Ρέθυμνο.',
    elevation: 'Τα βουνά είναι από αληθινά υψόμετρα:',
    contact: 'Επικοινωνία',
  },
};

export const COPY: Record<Language, Copy> = { en, el };
