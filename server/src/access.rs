//! Ποιος μπορεί να χρησιμοποιεί την εφαρμογή. Η απόφαση παίρνεται μόνο εδώ· ο
//! client τη ζωγραφίζει, δεν την υπολογίζει.

use axum::extract::FromRequestParts;
use axum::http::request::Parts;
use serde::Serialize;
use time::{Duration, OffsetDateTime};

use crate::app::AppState;
use crate::auth::{load_account, AuthUser};
use crate::error::AppError;
use crate::util::{format_iso, now, parse_iso};

const DEFAULT_TRIAL_DAYS: i64 = 14;

/// Το Stripe εκδίδει το τιμολόγιο της ανανέωσης ώρες μετά τη λήξη της περιόδου και
/// ξαναδοκιμάζει την κάρτα για μέρες. Χωρίς περιθώριο, κάθε συνδρομητής θα έμενε
/// έξω μία φορά τον μήνα.
const RENEWAL_GRACE: Duration = Duration::days(3);

/// Ό,τι γράφτηκε offline πριν από τη λήξη προλαβαίνει να ανέβει.
const UPLOAD_GRACE: Duration = Duration::days(3);

#[derive(Debug, Clone)]
pub struct AccessPolicy {
    /// `false` = ανοιχτό σε όλους (τοπική ανάπτυξη, server χωρίς πληρωμές).
    pub require_plan: bool,
    /// Μέρες δωρεάν χρήσης από την εγγραφή· 0 = καμία.
    pub trial_days: i64,
}

impl AccessPolicy {
    /// Χωρίς ρητή ρύθμιση, συνδρομή απαιτείται όπου υπάρχει τρόπος να αγοραστεί.
    pub fn resolve(get: impl Fn(&str) -> Option<String>, billing_enabled: bool) -> Self {
        let pick = |key: &str| get(key).map(|v| v.trim().to_ascii_lowercase());
        let require_plan = match pick("ANABASIS_REQUIRE_PLAN").as_deref() {
            Some("1" | "true" | "yes") => true,
            Some("0" | "false" | "no") => false,
            _ => billing_enabled,
        };
        let trial_days = pick("ANABASIS_TRIAL_DAYS")
            .and_then(|v| v.parse::<i64>().ok())
            .unwrap_or(DEFAULT_TRIAL_DAYS)
            .clamp(0, 365);
        Self {
            require_plan,
            trial_days,
        }
    }

    pub fn trial_end(&self, created_at: &str) -> Option<OffsetDateTime> {
        (self.trial_days > 0)
            .then(|| parse_iso(created_at))
            .flatten()
            .map(|created| created + Duration::days(self.trial_days))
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
    #[serde(skip)]
    accepts_uploads: bool,
}

impl Access {
    fn granted(level: AccessLevel, until: Option<OffsetDateTime>) -> Self {
        Self {
            allowed: true,
            level,
            until: until.map(format_iso),
            accepts_uploads: true,
        }
    }

    pub fn accepts_uploads(&self) -> bool {
        self.accepts_uploads
    }
}

pub struct AccessFacts<'a> {
    pub is_admin: bool,
    pub created_at: &'a str,
    pub plan: &'a str,
    pub plan_expires_at: Option<&'a str>,
    /// Ενεργή συνδρομή που θα ξαναχρεωθεί.
    pub renews: bool,
}

pub fn evaluate(policy: &AccessPolicy, facts: &AccessFacts, now: OffsetDateTime) -> Access {
    if facts.is_admin {
        return Access::granted(AccessLevel::Admin, None);
    }

    let mut ended: Option<OffsetDateTime> = None;
    if facts.plan == "pro" {
        match facts.plan_expires_at {
            None => return Access::granted(AccessLevel::Lifetime, None),
            Some(raw) => {
                let grace = if facts.renews {
                    RENEWAL_GRACE
                } else {
                    Duration::ZERO
                };
                let until = parse_iso(raw);
                if until.is_some_and(|until| until + grace > now) {
                    return Access::granted(AccessLevel::Pro, until);
                }
                ended = until;
            }
        }
    }

    if !policy.require_plan {
        return Access::granted(AccessLevel::Open, None);
    }

    if let Some(until) = policy.trial_end(facts.created_at) {
        if until > now {
            return Access::granted(AccessLevel::Trial, Some(until));
        }
        ended = ended.max(Some(until));
    }

    Access {
        allowed: false,
        level: AccessLevel::Expired,
        until: ended.map(format_iso),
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

/// `pro` χωρίς ημερομηνία = για πάντα.
pub fn is_lifetime(plan: &str, expires_at: Option<&str>) -> bool {
    plan == "pro" && expires_at.is_none()
}

/// Πληρωμένο ή χαρισμένο Pro που ισχύει τώρα (χωρίς δοκιμή και χωρίς περιθώρια).
pub fn plan_is_active(plan: &str, expires_at: Option<&str>) -> bool {
    is_lifetime(plan, expires_at)
        || (plan == "pro"
            && expires_at
                .and_then(parse_iso)
                .is_some_and(|until| until > now()))
}

#[cfg(test)]
mod tests {
    use super::*;

    const POLICY: AccessPolicy = AccessPolicy {
        require_plan: true,
        trial_days: 14,
    };

    fn at(raw: &str) -> OffsetDateTime {
        parse_iso(raw).unwrap()
    }

    fn free<'a>() -> AccessFacts<'a> {
        AccessFacts {
            is_admin: false,
            created_at: "2026-01-01T00:00:00Z",
            plan: "free",
            plan_expires_at: None,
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
            plan: "pro",
            plan_expires_at: Some("2026-03-01T00:00:00Z"),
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
            plan: "pro",
            ..free()
        };
        assert_eq!(
            evaluate(&POLICY, &lifetime, late).level,
            AccessLevel::Lifetime
        );
    }

    #[test]
    fn unreadable_expiry_is_not_a_lifetime_plan() {
        assert!(!plan_is_active("pro", Some("soon")));
        assert!(plan_is_active("pro", None));
        let facts = AccessFacts {
            plan: "pro",
            plan_expires_at: Some("soon"),
            ..free()
        };
        assert!(!evaluate(&POLICY, &facts, at("2026-06-01T00:00:00Z")).allowed);
    }

    #[test]
    fn policy_follows_billing_unless_told_otherwise() {
        assert!(AccessPolicy::resolve(|_| None, true).require_plan);
        assert!(!AccessPolicy::resolve(|_| None, false).require_plan);
        let env = |key: &str| match key {
            "ANABASIS_REQUIRE_PLAN" => Some("0".to_string()),
            "ANABASIS_TRIAL_DAYS" => Some("30".to_string()),
            _ => None,
        };
        let policy = AccessPolicy::resolve(env, true);
        assert!(!policy.require_plan);
        assert_eq!(policy.trial_days, 30);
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
