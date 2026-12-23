import { i18n } from '@/i18n';

/**
 * Τα κείμενα των έτοιμων skills στα ελληνικά, με κλειδί το αγγλικό που έχει η βάση.
 * Ό,τι έγραψε ο χρήστης δεν υπάρχει εδώ, άρα μένει όπως το έγραψε. Τα ονόματα των
 * βημάτων («Tuck Front Lever») δεν μεταφράζονται: έτσι τα λένε όλοι στο γυμναστήριο.
 */
const GREEK: Record<string, string> = {
  'Bar muscle-up: explosive pull-over from dead hang to support over the bar.':
    'Από κρέμασμα με τεντωμένα χέρια, εκρηκτική έλξη και πέρασμα πάνω από τη μπάρα.',
  'Strict bar muscle-up x1': '1 αυστηρό muscle-up στη μπάρα',
  'Dead-hang full ROM': 'Από τεντωμένα χέρια, πλήρης κίνηση',
  'Full lockout, controlled': 'Χέρια τεντωμένα στο τέλος, με έλεγχο',
  'Chest to bar, explosive': 'Στήθος στη μπάρα, εκρηκτικά',
  'Use light band assist': 'Με βοήθεια από ελαφρύ λάστιχο',
  'No kip, full transition': 'Χωρίς φόρα, με πλήρες πέρασμα',

  'Body held horizontal, face up, hanging from a bar.':
    'Σώμα οριζόντιο με το πρόσωπο προς τα πάνω, κρεμασμένο από τη μπάρα.',
  'Full front lever hold 5 seconds': 'Πλήρες front lever για 5 δευτερόλεπτα',
  'Knees to chest, back parallel': 'Γόνατα στο στήθος, πλάτη οριζόντια',
  'Hips open, knees still tucked': 'Λεκάνη ανοιχτή, γόνατα λυγισμένα',
  'One leg extended': 'Το ένα πόδι τεντωμένο',
  'Legs wide and straight': 'Πόδια ανοιχτά και τεντωμένα',
  'Body parallel, legs together': 'Σώμα οριζόντιο, πόδια ενωμένα',

  'Body held horizontal, face down, hanging from a bar.':
    'Σώμα οριζόντιο με το πρόσωπο προς τα κάτω, κρεμασμένο από τη μπάρα.',
  'Full back lever hold 5 seconds': 'Πλήρες back lever για 5 δευτερόλεπτα',
  'Knees to chest, body horizontal': 'Γόνατα στο στήθος, σώμα οριζόντιο',
  'Open hips, knees tucked': 'Λεκάνη ανοιχτή, γόνατα λυγισμένα',
  'Legs wide, straight body': 'Πόδια ανοιχτά, σώμα ίσιο',

  'Body held horizontal, face down, supported only by the hands on the floor.':
    'Σώμα οριζόντιο με το πρόσωπο προς τα κάτω, στηριγμένο μόνο στα χέρια.',
  'Full planche hold 5 seconds': 'Πλήρες planche για 5 δευτερόλεπτα',
  'Forward lean push-up position': 'Θέση push-up με κλίση προς τα εμπρός',
  'Knees on elbows': 'Γόνατα στους αγκώνες',
  'Hips open, back flat': 'Λεκάνη ανοιχτή, πλάτη ίσια',
  'Legs wide, hips extended': 'Πόδια ανοιχτά, λεκάνη τεντωμένη',
  'Knees bent, body parallel': 'Γόνατα λυγισμένα, σώμα οριζόντιο',

  'Freestanding inverted hold on the hands.': 'Ισορροπία στα χέρια, χωρίς στήριγμα.',
  'Freestanding handstand hold 60 seconds': 'Handstand χωρίς τοίχο για 60 δευτερόλεπτα',
  'Belly facing wall, climb up': 'Κοιλιά προς τον τοίχο, ανεβαίνεις με τα πόδια',
  'Kick into wall, hold straight': 'Πόδια στον τοίχο με μια ώθηση, σώμα ίσιο',
  'Find balance briefly': 'Βρίσκεις την ισορροπία για λίγο',
  'Sustained balance': 'Σταθερή ισορροπία',
  'Mastery hold': 'Πλήρης έλεγχος',

  'Side hold, body horizontal off a vertical pole.':
    'Σώμα οριζόντιο στο πλάι, πιασμένο από κάθετο στύλο.',
  'Full human flag hold 5 seconds': 'Πλήρες human flag για 5 δευτερόλεπτα',
  'Legs up against pole': 'Πόδια ψηλά, δίπλα στον στύλο',
  'Knees tucked to chest, side hold': 'Γόνατα στο στήθος, σώμα στο πλάι',
  'Legs wide, body horizontal': 'Πόδια ανοιχτά, σώμα οριζόντιο',
  'Body & legs straight': 'Σώμα και πόδια ίσια',

  'Strict pull from dead hang to chin over bar on a single arm.':
    'Αυστηρή έλξη με ένα χέρι, από τεντωμένο χέρι ως το πηγούνι πάνω από τη μπάρα.',
  'One arm chin-up x1': '1 chin-up με ένα χέρι',
  'Strict, full ROM': 'Αυστηρά, πλήρης κίνηση',
  'Added belt weight': 'Με πρόσθετο βάρος στη ζώνη',
  'Pull side-to-side': 'Έλξη εναλλάξ προς κάθε χέρι',
  'Slow lower from top, 5s': 'Αργή κάθοδος από πάνω, 5 δευτερόλεπτα',
  'Strict, no body english': 'Αυστηρά, χωρίς κούνημα του σώματος',

  'Compression hold, hips lifted, legs angled high.':
    'Στήριξη στα χέρια, με τη λεκάνη στον αέρα και τα πόδια ψηλά.',
  'Full V-sit hold 5 seconds': 'Πλήρες V-sit για 5 δευτερόλεπτα',
  'Knees to chest, hips off floor': 'Γόνατα στο στήθος, λεκάνη στον αέρα',
  'Legs straight, parallel to floor': 'Πόδια τεντωμένα, παράλληλα στο έδαφος',
  'Knees tucked, legs angled up': 'Γόνατα λυγισμένα, κνήμες προς τα πάνω',
  'Legs wide, raised high': 'Πόδια ανοιχτά και ψηλά',
  'Legs together, raised high': 'Πόδια ενωμένα και ψηλά',
};

export function skillText(text: string): string {
  return i18n.language?.startsWith('el') ? (GREEK[text] ?? text) : text;
}

/** «sec» και «reps» στη γλώσσα του χρήστη· μια δική του μονάδα μένει όπως την έγραψε. */
export function skillUnit(unit: string): string {
  return unit === 'sec' || unit === 'reps' ? i18n.t(`common.${unit}`) : unit;
}
