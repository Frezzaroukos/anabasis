//! Ποιος μπορεί να χρησιμοποιεί την εφαρμογή. Η απόφαση παίρνεται μόνο εδώ· ο
//! client τη ζωγραφίζει, δεν την υπολογίζει.

use axum::extract::FromRequestParts;
use axum::http::request::Parts;
use serde::Serialize;
use time::{Duration, OffsetDateTime};

use crate::app::AppState;
use crate::auth::{load_account, AuthUser};
use crate::error::AppError;
use crate::util::{format_iso, parse_iso};

const DEFAULT_TRIAL_DAYS: i64 = 14;

/// Το Stripe εκδίδει το τιμολόγιο της ανανέωσης ώρες μετά τη λήξη της περιόδου και
/// ξαναδοκιμάζει την κάρτα για μέρες. Χωρίς περιθώριο, κάθε συνδρομητής θα έμενε
/// έξω μία φορά τον μήνα.
const RENEWAL_GRACE: Duration = Duration::days(3);

/// Ό,τι γράφτηκε offline πριν από τη λήξη προλαβαίνει να ανέβει.
const UPLOAD_GRACE: Duration = Duration::days(3);

/// Από πότε πουλιούνται συνδρομές. Ως τότε η εφαρμογή είναι ανοιχτή σε όλους και η
/// δοκιμή όσων έχουν ήδη λογαριασμό αρχίζει εκείνη τη μέρα.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PlansFrom {
    Always,
    Date(OffsetDateTime),
    /// Δεν έχει οριστεί ακόμα ημερομηνία.
    Later,
}

impl PlansFrom {
    fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "always" => Some(Self::Always),
            "later" => Some(Self::Later),
            date => parse_iso(&format!("{date}T00:00:00Z")).map(Self::Date),
        }
    }

    pub fn has_come(self, now: OffsetDateTime) -> bool {
        match self {
            Self::Always => true,
            Self::Date(date) => now >= date,
            Self::Later => false,
        }
    }

    /// Η ημερομηνία, όσο είναι ακόμα μπροστά.
    pub fn upcoming(self, now: OffsetDateTime) -> Option<OffsetDateTime> {
        match self {
            Self::Date(date) if date > now => Some(date),
            _ => None,
        }
    }
}

#[derive(Debug, Clone)]
pub struct AccessPolicy {
    /// `false` = ανοιχτό σε όλους (τοπική ανάπτυξη, server χωρίς πληρωμές).
    pub require_plan: bool,
    /// Μέρες δωρεάν χρήσης από την εγγραφή· 0 = καμία.
    pub trial_days: i64,
    pub plans_from: PlansFrom,
}

impl AccessPolicy {
    /// Χωρίς ρητή ρύθμιση, συνδρομή απαιτείται όπου υπάρχει τρόπος να αγοραστεί, ή όπου έχει
    /// γραφτεί μέρα που ανοίγουν: αν χαθεί το κλειδί του Stripe, η εφαρμογή δεν ανοίγει σε όλους.
    /// Όπου απαιτείται, η μέρα γράφεται πάντα: με ένα τυπογραφικό η εφαρμογή έμενε για πάντα
    /// δωρεάν, και χωρίς τη ρύθμιση κλείδωναν μονομιάς όλοι οι παλιοί λογαριασμοί.
    pub fn resolve(
        get: impl Fn(&str) -> Option<String>,
        billing_enabled: bool,
    ) -> Result<Self, String> {
        let pick = |key: &str| get(key).map(|v| v.trim().to_ascii_lowercase());
        let opens = get("ANABASIS_PLANS_FROM").and_then(|raw| PlansFrom::parse(&raw));
        let require_plan = match pick("ANABASIS_REQUIRE_PLAN").as_deref() {
            Some("1" | "true" | "yes") => true,
            Some("0" | "false" | "no") => false,
            _ => billing_enabled || matches!(opens, Some(PlansFrom::Date(_))),
        };
        let trial_days = pick("ANABASIS_TRIAL_DAYS")
            .and_then(|v| v.parse::<i64>().ok())
            .unwrap_or(DEFAULT_TRIAL_DAYS)
            .clamp(0, 365);
        let plans_from = match get("ANABASIS_PLANS_FROM") {
            None if !require_plan => PlansFrom::Always,
            raw => PlansFrom::parse(&raw.unwrap_or_default())
                .ok_or("ANABASIS_PLANS_FROM: γράψε ημερομηνία (2027-02-01), «later» ή «always»")?,
        };
        Ok(Self {
            require_plan,
            trial_days,
            plans_from,
        })
    }

    /// `bonus_days`: δωρεάν μέρες από κωδικό που χρησιμοποιήθηκε πριν ανοίξουν οι συνδρομές.
    pub fn trial_end(&self, trial_from: &str, bonus_days: i64) -> Option<OffsetDateTime> {
        let days = self.trial_days + bonus_days;
        let from = parse_iso(trial_from).filter(|_| days > 0)?;
        let start = match self.plans_from {
            PlansFrom::Date(date) => from.max(date),
            _ => from,
        };
        Some(start + Duration::days(days))
    }
}

/// Ως πότε φτάνει κάτι που πληρώθηκε ή χαρίστηκε. Η σειρά των τιμών είναι και η σύγκρισή τους.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Cover {
    Nothing,
    Until(OffsetDateTime),
    Forever,
}

impl Cover {
    /// Από τα `plan` και `plan_expires_at`: `pro` χωρίς ημερομηνία = για πάντα.
    pub fn paid(plan: &str, expires_at: Option<&str>) -> Self {
        match expires_at {
            _ if plan != "pro" => Self::Nothing,
            None => Self::Forever,
            Some(raw) => parse_iso(raw).map_or(Self::Nothing, Self::Until),
        }
    }

    pub fn gift(open: bool, until: Option<&str>) -> Self {
        if open {
            return Self::Forever;
        }
        until.and_then(parse_iso).map_or(Self::Nothing, Self::Until)
    }

    pub fn end(self) -> Option<OffsetDateTime> {
        match self {
            Self::Until(end) => Some(end),
            _ => None,
        }
    }

    pub fn is_live(self, now: OffsetDateTime) -> bool {
        self == Self::Forever || self.end().is_some_and(|end| end > now)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AccessLevel {
    Open,
    Admin,
    Lifetime,
    Pro,
    Trial,
    Expired,
}

#[derive(Debug, Clone, Serialize)]
pub struct Access {
    pub allowed: bool,
    pub level: AccessLevel,
    /// Πότε τελειώνει (ή τελείωσε)· `None` = δεν τελειώνει.
    pub until: Option<String>,
    /// Την έδωσε ο διαχειριστής, δεν πληρώθηκε.
    pub gift: bool,
    #[serde(skip)]
    accepts_uploads: bool,
}

impl Access {
    fn granted(level: AccessLevel, until: Option<OffsetDateTime>) -> Self {
        Self {
            allowed: true,
            level,
            until: until.map(format_iso),
            gift: false,
            accepts_uploads: true,
        }
    }

    pub fn accepts_uploads(&self) -> bool {
        self.accepts_uploads
    }
}

pub struct AccessFacts<'a> {
    pub is_admin: bool,
    /// Αρχή της δοκιμής: η εγγραφή, ή νωρίτερα αν ο ίδιος άνθρωπος είχε ξανάρθει.
    pub trial_from: &'a str,
    pub bonus_days: i64,
    pub paid: Cover,
    pub gift: Cover,
    /// Ενεργή συνδρομή που θα ξαναχρεωθεί.
    pub renews: bool,
}

pub fn evaluate(policy: &AccessPolicy, facts: &AccessFacts, now: OffsetDateTime) -> Access {
    if facts.is_admin {
        return Access::granted(AccessLevel::Admin, None);
    }

    let grace = if facts.renews {
        RENEWAL_GRACE
    } else {
        Duration::ZERO
    };
    let paid = facts.paid.is_live(now) || facts.paid.end().is_some_and(|end| end + grace > now);
    let longest = match (paid, facts.gift.is_live(now)) {
        (true, true) => facts.paid.max(facts.gift),
        (true, false) => facts.paid,
        (false, true) => facts.gift,
        (false, false) => Cover::Nothing,
    };
    if longest != Cover::Nothing {
        let level = match longest {
            Cover::Forever => AccessLevel::Lifetime,
            _ => AccessLevel::Pro,
        };
        return Access {
            gift: !paid || facts.gift > facts.paid,
            ..Access::granted(level, longest.end())
        };
    }

    if !policy.require_plan || !policy.plans_from.has_come(now) {
        return Access::granted(AccessLevel::Open, None);
    }

    let trial = policy.trial_end(facts.trial_from, facts.bonus_days);
    if let Some(until) = trial.filter(|until| *until > now) {
        return Access::granted(AccessLevel::Trial, Some(until));
    }
    let ended = trial.max(facts.paid.end()).max(facts.gift.end());
    Access {
        allowed: false,
        level: AccessLevel::Expired,
        until: ended.map(format_iso),
        gift: false,
        accepts_uploads: ended.is_some_and(|ended| ended + UPLOAD_GRACE > now),
    }
}

/// Extractor: συνδεδεμένος ΚΑΙ με ενεργή πρόσβαση, αλλιώς 402 `plan_required`.
pub struct EntitledUser(pub AuthUser);

impl FromRequestParts<AppState> for EntitledUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let user = AuthUser::from_request_parts(parts, state).await?;
        if !load_account(state, &user.account_id).await?.access.allowed {
            return Err(AppError::plan_required());
        }
        Ok(Self(user))
    }
}

/// Το ανέβασμα δεδομένων έχει μικρό περιθώριο μετά τη λήξη· το κατέβασμα δεν
/// κλείνει ποτέ, για να παίρνει ο καθένας τα δικά του.
pub async fn require_uploads(state: &AppState, account_id: &str) -> Result<(), AppError> {
    if load_account(state, account_id)
        .await?
        .access
        .accepts_uploads()
    {
        Ok(())
    } else {
        Err(AppError::plan_required())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const POLICY: AccessPolicy = AccessPolicy {
        require_plan: true,
        trial_days: 14,
        plans_from: PlansFrom::Always,
    };

    fn at(raw: &str) -> OffsetDateTime {
        parse_iso(raw).unwrap()
    }

    fn until(raw: &str) -> Cover {
        Cover::Until(at(raw))
    }

    fn free<'a>() -> AccessFacts<'a> {
        AccessFacts {
            is_admin: false,
            trial_from: "2026-01-01T00:00:00Z",
            bonus_days: 0,
            paid: Cover::Nothing,
            gift: Cover::Nothing,
            renews: false,
        }
    }

    #[test]
    fn trial_runs_from_signup_and_then_blocks() {
        let access = evaluate(&POLICY, &free(), at("2026-01-14T23:59:59Z"));
        assert_eq!(access.level, AccessLevel::Trial);
        assert_eq!(access.until.as_deref(), Some("2026-01-15T00:00:00Z"));

        let access = evaluate(&POLICY, &free(), at("2026-01-15T00:00:00Z"));
        assert!(!access.allowed);
        assert_eq!(access.level, AccessLevel::Expired);
        assert!(access.accepts_uploads(), "offline δουλειά της δοκιμής");
        assert!(!evaluate(&POLICY, &free(), at("2026-01-18T00:00:01Z")).accepts_uploads());
    }

    #[test]
    fn gift_days_from_before_the_opening_extend_the_trial() {
        let gifted = AccessFacts {
            bonus_days: 30,
            ..free()
        };
        let access = evaluate(&POLICY, &gifted, at("2026-02-13T23:59:59Z"));
        assert_eq!(access.level, AccessLevel::Trial);
        assert_eq!(access.until.as_deref(), Some("2026-02-14T00:00:00Z"));
        assert!(!evaluate(&POLICY, &gifted, at("2026-02-14T00:00:00Z")).allowed);

        let strict = AccessPolicy {
            trial_days: 0,
            ..POLICY
        };
        assert!(evaluate(&strict, &gifted, at("2026-01-30T00:00:00Z")).allowed);
        assert!(!evaluate(&strict, &gifted, at("2026-01-31T00:00:00Z")).allowed);
    }

    #[test]
    fn zero_trial_days_means_subscription_from_day_one() {
        let strict = AccessPolicy {
            trial_days: 0,
            ..POLICY
        };
        let access = evaluate(&strict, &free(), at("2026-01-01T00:00:01Z"));
        assert!(!access.allowed);
        assert!(!access.accepts_uploads());
        assert_eq!(access.until, None);
    }

    #[test]
    fn renewing_subscription_survives_the_gap_until_the_invoice_is_paid() {
        let facts = AccessFacts {
            paid: until("2026-03-01T00:00:00Z"),
            renews: true,
            ..free()
        };
        assert!(evaluate(&POLICY, &facts, at("2026-03-02T00:00:00Z")).allowed);
        assert!(!evaluate(&POLICY, &facts, at("2026-03-04T00:00:01Z")).allowed);

        let cancelled = AccessFacts {
            renews: false,
            ..facts
        };
        assert!(evaluate(&POLICY, &cancelled, at("2026-02-28T23:00:00Z")).allowed);
        assert!(!evaluate(&POLICY, &cancelled, at("2026-03-01T00:00:01Z")).allowed);
    }

    #[test]
    fn admins_and_lifetime_never_expire() {
        let late = at("2099-01-01T00:00:00Z");
        let admin = AccessFacts {
            is_admin: true,
            ..free()
        };
        assert_eq!(evaluate(&POLICY, &admin, late).level, AccessLevel::Admin);
        let lifetime = AccessFacts {
            paid: Cover::Forever,
            ..free()
        };
        let access = evaluate(&POLICY, &lifetime, late);
        assert_eq!((access.level, access.gift), (AccessLevel::Lifetime, false));
    }

    #[test]
    fn the_longer_of_paid_and_gift_counts_and_says_which_it_is() {
        let march = at("2026-03-01T00:00:00Z");
        for (paid, gift, end, is_gift) in [
            (
                until("2026-04-01T00:00:00Z"),
                until("2026-06-01T00:00:00Z"),
                Some("2026-06-01T00:00:00Z"),
                true,
            ),
            (
                until("2026-06-01T00:00:00Z"),
                until("2026-04-01T00:00:00Z"),
                Some("2026-06-01T00:00:00Z"),
                false,
            ),
            (
                until("2026-02-01T00:00:00Z"),
                until("2026-04-01T00:00:00Z"),
                Some("2026-04-01T00:00:00Z"),
                true,
            ),
            (until("2026-04-01T00:00:00Z"), Cover::Forever, None, true),
            (Cover::Forever, Cover::Forever, None, false),
        ] {
            let access = evaluate(
                &POLICY,
                &AccessFacts {
                    paid,
                    gift,
                    ..free()
                },
                march,
            );
            assert!(access.allowed);
            assert_eq!(access.until.as_deref(), end, "{paid:?} {gift:?}");
            assert_eq!(access.gift, is_gift, "{paid:?} {gift:?}");
        }
        let over = AccessFacts {
            paid: until("2026-02-01T00:00:00Z"),
            gift: until("2026-02-28T00:00:00Z"),
            ..free()
        };
        let access = evaluate(&POLICY, &over, march);
        assert_eq!(access.level, AccessLevel::Expired);
        assert_eq!(access.until.as_deref(), Some("2026-02-28T00:00:00Z"));
    }

    #[test]
    fn unreadable_expiry_is_not_a_lifetime_plan() {
        assert_eq!(Cover::paid("pro", Some("soon")), Cover::Nothing);
        assert_eq!(Cover::paid("pro", None), Cover::Forever);
        assert_eq!(Cover::paid("free", None), Cover::Nothing);
        assert_eq!(Cover::gift(false, Some("soon")), Cover::Nothing);
    }

    #[test]
    fn a_missing_or_mistyped_opening_date_stops_the_start() {
        let resolve = |date: Option<&str>, billing: bool| {
            let date = date.map(str::to_string);
            AccessPolicy::resolve(
                |key| {
                    (key == "ANABASIS_PLANS_FROM")
                        .then(|| date.clone())
                        .flatten()
                },
                billing,
            )
        };
        for wrong in [
            None,
            Some(""),
            Some("2027-2-1"),
            Some("1/2/2027"),
            Some("2027-13-45"),
        ] {
            assert!(resolve(wrong, true).is_err(), "{wrong:?}");
        }
        assert_eq!(
            resolve(Some(" Later "), true).unwrap().plans_from,
            PlansFrom::Later
        );
        assert_eq!(
            resolve(Some("always"), true).unwrap().plans_from,
            PlansFrom::Always
        );
        assert!(
            !resolve(None, false).unwrap().require_plan,
            "server χωρίς πληρωμές"
        );
    }

    #[test]
    fn policy_follows_billing_unless_told_otherwise() {
        let opened = |key: &str| (key == "ANABASIS_PLANS_FROM").then(|| "always".to_string());
        assert!(AccessPolicy::resolve(opened, true).unwrap().require_plan);
        assert!(!AccessPolicy::resolve(opened, false).unwrap().require_plan);
        // Χάθηκε το κλειδί του Stripe αφού άνοιξαν οι συνδρομές: δεν μπαίνουν όλοι δωρεάν.
        let dated = |key: &str| (key == "ANABASIS_PLANS_FROM").then(|| "2027-02-01".to_string());
        assert!(AccessPolicy::resolve(dated, false).unwrap().require_plan);
        let env = |key: &str| match key {
            "ANABASIS_REQUIRE_PLAN" => Some("0".to_string()),
            "ANABASIS_TRIAL_DAYS" => Some("30".to_string()),
            _ => None,
        };
        let policy = AccessPolicy::resolve(env, true).unwrap();
        assert!(!policy.require_plan);
        assert_eq!(policy.trial_days, 30);
    }

    #[test]
    fn before_plans_start_everyone_is_in_and_the_trial_counts_from_that_day() {
        let policy = |raw: &str| AccessPolicy {
            plans_from: PlansFrom::parse(raw).unwrap(),
            ..POLICY
        };
        let level = |policy: &AccessPolicy, at_: &str| evaluate(policy, &free(), at(at_));

        let dated = policy(" 2026-06-01 ");
        assert_eq!(
            level(&dated, "2026-05-31T23:59:59Z").level,
            AccessLevel::Open
        );
        let first_day = level(&dated, "2026-06-01T00:00:00Z");
        assert_eq!(first_day.level, AccessLevel::Trial);
        assert_eq!(first_day.until.as_deref(), Some("2026-06-15T00:00:00Z"));
        assert!(!level(&dated, "2026-06-15T00:00:00Z").allowed);

        let late_signup = AccessFacts {
            trial_from: "2026-07-01T00:00:00Z",
            ..free()
        };
        let access = evaluate(&dated, &late_signup, at("2026-07-02T00:00:00Z"));
        assert_eq!(access.until.as_deref(), Some("2026-07-15T00:00:00Z"));

        let access = level(&policy("later"), "2099-01-01T00:00:00Z");
        assert_eq!(access.level, AccessLevel::Open);
    }

    #[test]
    fn open_server_has_no_trial_and_never_blocks() {
        let open = AccessPolicy {
            require_plan: false,
            ..POLICY
        };
        for moment in ["2026-01-02T00:00:00Z", "2027-01-01T00:00:00Z"] {
            let access = evaluate(&open, &free(), at(moment));
            assert!(access.allowed);
            assert_eq!(access.level, AccessLevel::Open);
            assert_eq!(access.until, None);
        }
    }
}
