//! Πληρωμές με Stripe: μηνιαία ή ετήσια συνδρομή και αγορά για πάντα.
//!
//! Ανενεργό χωρίς `ANABASIS_STRIPE_SECRET_KEY`, `ANABASIS_STRIPE_WEBHOOK_SECRET` και
//! τουλάχιστον μία τιμή. Πρόσβαση δίνουν μόνο τα events του Stripe, ποτέ η επιστροφή του
//! browser. Έρχονται με webhook, και όσα δεν έφτασαν τα ζητάμε εμείς (`catch_up`). Για τις
//! συνδρομές το event είναι απλώς ειδοποίηση: η κατάσταση διαβάζεται κάθε φορά από το
//! Stripe (`sync_subscription`), άρα δεν πειράζει αν φτάσουν με λάθος σειρά, δύο φορές ή
//! καθυστερημένα. Τι δικαιούται ο λογαριασμός βγαίνει κάθε φορά από την αρχή, από όσα έχει
//! πληρώσει και δεν επιστράφηκαν (`settle`). Κανένα μυστικό στα logs.

use axum::body::Bytes;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::response::IntoResponse;
use axum::Json;
use hmac::{Hmac, KeyInit, Mac};
use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::Sha256;
use time::{Date, Duration as TimeDuration, Month, OffsetDateTime};

use crate::access::Cover;
use crate::app::AppState;
use crate::auth::AuthUser;
use crate::codes::{self, Discount};
use crate::error::AppError;
use crate::json::AppJson;
use crate::mail;
use crate::purchase_notice;
use crate::seller::Seller;
use crate::stripe::{self, id_of, Subscription};
use crate::util::{constant_time_eq, format_iso, now, now_iso, parse_iso};

type HmacSha256 = Hmac<Sha256>;

/// Όριο του Stripe για ημερομηνία πρώτης χρέωσης στο Checkout, με λίγο περιθώριο.
const MIN_TRIAL_AHEAD: TimeDuration = TimeDuration::hours(49);

/// Πόσο μένει ανοιχτή μια σελίδα πληρωμής (το Stripe δέχεται από 30 λεπτά). Με τις 24 ώρες
/// που έχει αλλιώς, μια ξεχασμένη καρτέλα πλήρωνε δεύτερη φορά την επόμενη μέρα.
const CHECKOUT_LIFETIME: TimeDuration = TimeDuration::minutes(32);

/// Από πότε κοιτάμε για events που δεν έφτασαν, την πρώτη φορά και μετά ξανά προς τα πίσω.
const FIRST_CATCH_UP: TimeDuration = TimeDuration::days(3);
const CATCH_UP_OVERLAP: TimeDuration = TimeDuration::hours(1);
const EVENTS: [&str; 9] = [
    "checkout.session.completed",
    "checkout.session.async_payment_succeeded",
    "invoice.paid",
    "customer.subscription.created",
    "customer.subscription.updated",
    "customer.subscription.deleted",
    "customer.subscription.paused",
    "customer.subscription.resumed",
    "charge.refunded",
];

const DEFAULT_FOUNDING_LIMIT: i64 = 250;
const FOUNDING_ID: &str = "founding";
const MONTHLY_ID: &str = "monthly";
const YEARLY_ID: &str = "yearly";
const STANDARD_ID: &str = "standard";

/// Τα πακέτα με τη σειρά που φαίνονται. Πωλείται όποιο έχει τιμή στο Stripe
/// (`ANABASIS_STRIPE_PRICE_<ΟΝΟΜΑ>`).
const PLANS: [(&str, PlanKind, i64); 4] = [
    (MONTHLY_ID, PlanKind::Subscription, 499),
    (YEARLY_ID, PlanKind::Subscription, 2999),
    (FOUNDING_ID, PlanKind::Lifetime, 4999),
    (STANDARD_ID, PlanKind::Lifetime, 9999),
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PlanKind {
    Subscription,
    Lifetime,
    Refund,
}

impl PlanKind {
    fn as_str(self) -> &'static str {
        match self {
            Self::Subscription => "subscription",
            Self::Lifetime => "lifetime",
            Self::Refund => "refund",
        }
    }
}

#[derive(Debug, Clone)]
pub struct PlanConfig {
    pub id: String,
    pub price_id: String,
    pub kind: PlanKind,
    /// Σε λεπτά του ευρώ. Το επιβεβαιώνει το Stripe στην εκκίνηση (`check_prices`).
    pub amount: i64,
}

#[derive(Debug, Clone)]
pub struct BillingConfig {
    pub secret_key: String,
    pub webhook_secret: String,
    pub public_url: String,
    pub plans: Vec<PlanConfig>,
    pub founding_limit: i64,
    /// Το Stripe ως έμπορος (merchant of record): αποδίδει εκείνο τον ΦΠΑ κάθε
    /// χώρας. Θέλει πρώτα ενεργοποίηση και έγκριση στο Dashboard.
    pub managed_payments: bool,
    /// Στα tests δείχνει σε τοπικό ψεύτικο Stripe.
    pub api_base: String,
}

impl BillingConfig {
    /// Pure over an env-style lookup so tests don't mutate global env.
    pub fn resolve(get: impl Fn(&str) -> Option<String>) -> Option<Self> {
        let pick = |key: &str| -> Option<String> {
            get(key)
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty())
        };
        let secret_key = pick("ANABASIS_STRIPE_SECRET_KEY")?;
        let webhook_secret = pick("ANABASIS_STRIPE_WEBHOOK_SECRET")?;
        let public_url =
            pick("ANABASIS_PUBLIC_URL").unwrap_or_else(|| "https://anabasis.axonos.dev".into());
        let founding_limit = pick("ANABASIS_STRIPE_FOUNDING_LIMIT")
            .and_then(|v| v.parse::<i64>().ok())
            .unwrap_or(DEFAULT_FOUNDING_LIMIT)
            .clamp(1, 10_000);

        let plans: Vec<PlanConfig> = PLANS
            .iter()
            .filter_map(|&(id, kind, default_amount)| {
                let name = id.to_uppercase();
                Some(PlanConfig {
                    id: id.into(),
                    price_id: pick(&format!("ANABASIS_STRIPE_PRICE_{name}"))?,
                    kind,
                    amount: pick(&format!("ANABASIS_STRIPE_AMOUNT_{name}"))
                        .and_then(|v| v.parse::<i64>().ok())
                        .filter(|amount| (1..=1_000_000).contains(amount))
                        .unwrap_or(default_amount),
                })
            })
            .collect();
        if plans.is_empty() {
            return None;
        }

        Some(Self {
            secret_key,
            webhook_secret,
            public_url,
            plans,
            founding_limit,
            managed_payments: pick("ANABASIS_STRIPE_MANAGED_PAYMENTS").as_deref() == Some("1"),
            api_base: stripe::API_BASE.into(),
        })
    }

    /// Παίρνει τα ποσά από το ίδιο το Stripe, ώστε αυτό που γράφει η εφαρμογή να είναι
    /// πάντα αυτό που χρεώνεται. Τιμή που δεν ταιριάζει με το πακέτο της δεν πωλείται.
    pub async fn check_prices(&mut self, state: &AppState) {
        let mut checked = Vec::new();
        for mut plan in std::mem::take(&mut self.plans) {
            let path = format!("prices/{}", plan.price_id);
            match stripe::request(state, self, Method::GET, &path, &[]).await {
                Ok(price) => {
                    let interval = match plan.id.as_str() {
                        MONTHLY_ID => json!("month"),
                        YEARLY_ID => json!("year"),
                        _ => Value::Null,
                    };
                    let amount = price["unit_amount"].as_i64().filter(|_| {
                        price["active"] == true
                            && price["currency"] == "eur"
                            && price["recurring"]["interval"] == interval
                    });
                    let Some(amount) = amount else {
                        tracing::error!(
                            plan = plan.id,
                            "stripe price does not fit, not selling it"
                        );
                        continue;
                    };
                    plan.amount = amount;
                }
                Err(err) if err.is_missing() => {
                    tracing::error!(
                        plan = plan.id,
                        "stripe price does not exist, not selling it"
                    );
                    continue;
                }
                Err(_) => tracing::warn!(plan = plan.id, "stripe price not checked"),
            }
            checked.push(plan);
        }
        self.plans = checked;
    }

    fn plan(&self, id: &str) -> Option<&PlanConfig> {
        self.plans.iter().find(|plan| plan.id == id)
    }

    /// Πακέτο μιας συνδρομής. Η τιμή προηγείται: όποιος αλλάξει πακέτο από τη σελίδα
    /// του Stripe κρατά τα metadata της αρχικής αγοράς.
    fn plan_of(&self, subscription: &Subscription) -> &str {
        let by_price = self
            .plans
            .iter()
            .find(|plan| subscription.price_id.as_deref() == Some(&plan.price_id));
        let by_name = || self.plan(subscription.plan.as_deref()?);
        by_price
            .or_else(by_name)
            .map_or(MONTHLY_ID, |plan| plan.id.as_str())
    }
}

#[derive(Serialize)]
struct PlanResponse {
    id: String,
    kind: &'static str,
    amount: i64,
    currency: &'static str,
    available: bool,
    remaining: Option<i64>,
}

#[derive(Serialize)]
pub struct BillingConfigResponse {
    /// Μπορεί να αγοράσει κάποιος τώρα.
    enabled: bool,
    /// Πότε ανοίγουν οι συνδρομές· `None` = είναι ανοιχτές ή δεν έχει οριστεί.
    opens_at: Option<String>,
    plans: Vec<PlanResponse>,
    /// Public campaign cap — the landing counter uses this, not a hardcoded 250.
    founding_limit: i64,
    /// Μέρες δωρεάν δοκιμής για νέο λογαριασμό· 0 = καμία.
    trial_days: i64,
    /// Ποιος πουλά, για τη σελίδα των πακέτων και τους όρους.
    seller: Option<Seller>,
}

pub async fn config(State(state): State<AppState>) -> Json<BillingConfigResponse> {
    let Some(cfg) = state.billing.as_ref() else {
        return Json(BillingConfigResponse {
            enabled: false,
            opens_at: None,
            plans: Vec::new(),
            founding_limit: 0,
            trial_days: state.access.trial_days,
            seller: state.seller.clone(),
        });
    };

    let plans_from = state.access.plans_from;
    let open = plans_from.has_come(now());
    // Ώσπου να ανοίξουν οι συνδρομές δείχνουμε τις τιμές που έχουμε ανακοινώσει: στο Stripe
    // μπορεί να υπάρχουν ακόμα παλιές, και κανείς δεν πληρώνει με αυτές.
    let shown: Vec<(&str, PlanKind, i64)> = if open {
        let sold = cfg.plans.iter();
        sold.map(|p| (p.id.as_str(), p.kind, p.amount)).collect()
    } else {
        PLANS.to_vec()
    };

    let sold = founding_sold(&state.pool).await.unwrap_or(0);
    let remaining = (cfg.founding_limit - sold).max(0);
    let plans = shown
        .into_iter()
        .map(|(id, kind, amount)| {
            let is_founding = id == FOUNDING_ID;
            PlanResponse {
                id: id.to_string(),
                kind: kind.as_str(),
                amount,
                currency: "eur",
                available: !is_founding || remaining > 0,
                remaining: is_founding.then_some(remaining),
            }
        })
        .collect();

    Json(BillingConfigResponse {
        enabled: open && !cfg.plans.is_empty() && state.seller.is_some(),
        opens_at: plans_from.upcoming(now()).map(format_iso),
        plans,
        founding_limit: cfg.founding_limit,
        trial_days: state.access.trial_days,
        seller: state.seller.clone(),
    })
}

fn require_config(state: &AppState) -> Result<&BillingConfig, AppError> {
    state.billing.as_ref().ok_or_else(|| {
        AppError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "billing_not_configured",
            "Οι πληρωμές δεν είναι ενεργοποιημένες σε αυτόν τον server.",
        )
    })
}

fn param(key: &str, value: impl Into<String>) -> (String, String) {
    (key.into(), value.into())
}

#[derive(Deserialize, Default)]
pub struct CheckoutRequest {
    plan: Option<String>,
}

#[derive(Serialize)]
pub struct HostedPage {
    url: String,
}

#[derive(sqlx::FromRow)]
struct Buyer {
    email: String,
    trial_from: String,
    bonus_days: i64,
    plan: String,
    plan_expires_at: Option<String>,
    gift_open: bool,
    gift_until: Option<String>,
    stripe_customer_id: Option<String>,
}

/// POST /api/billing/checkout — σύνδεσμος για τη σελίδα πληρωμής του Stripe.
pub async fn checkout(
    State(state): State<AppState>,
    auth: AuthUser,
    AppJson(body): AppJson<CheckoutRequest>,
) -> Result<Json<HostedPage>, AppError> {
    let cfg = require_config(&state)?;
    if !state.access.plans_from.has_come(now()) || state.seller.is_none() {
        return Err(AppError::conflict(
            "payments_closed",
            "Οι συνδρομές δεν έχουν ανοίξει ακόμα.",
        ));
    }
    let plan = cfg
        .plan(body.plan.as_deref().unwrap_or(MONTHLY_ID))
        .ok_or_else(|| AppError::bad_request("unknown_plan", "Άγνωστο πλάνο πληρωμής."))?;

    // Μια πληρωμή που δεν μάθαμε ακόμα θα γινόταν δεύτερη χρέωση.
    catch_up(&state).await?;
    for (id, _) in open_subscriptions(&state, &auth.account_id).await? {
        sync_subscription(&state, cfg, &id, None).await?;
    }

    let buyer: Buyer = sqlx::query_as(
        "SELECT email, COALESCE(trial_from, created_at) AS trial_from, bonus_days, plan,
                plan_expires_at, gift_open, gift_until, stripe_customer_id
         FROM accounts WHERE id = ?",
    )
    .bind(&auth.account_id)
    .fetch_one(&state.pool)
    .await?;
    let covered = Cover::paid(&buyer.plan, buyer.plan_expires_at.as_deref())
        .max(Cover::gift(buyer.gift_open, buyer.gift_until.as_deref()));
    if covered == Cover::Forever {
        return Err(AppError::already_lifetime());
    }
    if plan.kind == PlanKind::Subscription {
        // Μια `incomplete` δεν πληρώθηκε ποτέ και σβήνει μόνη της σε 23 ώρες: δεν
        // εμποδίζει δεύτερη προσπάθεια.
        let has_subscription = open_subscriptions(&state, &auth.account_id)
            .await?
            .iter()
            .any(|(_, status)| status != "incomplete");
        if has_subscription {
            return Err(AppError::conflict(
                "subscription_exists",
                "Υπάρχει ήδη συνδρομή. Άνοιξε τη διαχείριση πληρωμής.",
            ));
        }
    }
    if plan.id == FOUNDING_ID && founding_sold(&state.pool).await? >= cfg.founding_limit {
        return Err(AppError::conflict(
            "founding_sold_out",
            "Η founding προσφορά έχει εξαντληθεί.",
        ));
    }

    // Η πρώτη χρέωση μιας συνδρομής γίνεται όταν τελειώσει ό,τι έχει ήδη (δοκιμή ή
    // δώρο): όποιος γράφεται νωρίς δεν χάνει μέρες.
    let first_charge = state
        .access
        .trial_end(&buyer.trial_from, buyer.bonus_days)
        .max(covered.end())
        .filter(|until| plan.kind == PlanKind::Subscription && *until - now() > MIN_TRIAL_AHEAD);

    let base = cfg.public_url.trim_end_matches('/');
    let mut params = vec![
        param(
            "success_url",
            format!("{base}/settings/account?billing=success&plan={}", plan.id),
        ),
        param(
            "cancel_url",
            format!("{base}/settings/account?billing=cancel"),
        ),
        param("client_reference_id", &auth.account_id),
        param("line_items[0][price]", &plan.price_id),
        param("line_items[0][quantity]", "1"),
        param("metadata[account_id]", &auth.account_id),
        param("metadata[plan]", &plan.id),
        param(
            "expires_at",
            (now() + CHECKOUT_LIFETIME).unix_timestamp().to_string(),
        ),
    ];
    match &buyer.stripe_customer_id {
        Some(customer) => params.push(param("customer", customer)),
        None => params.push(param("customer_email", buyer.email)),
    }
    if cfg.managed_payments {
        params.push(param("managed_payments[enabled]", "true"));
    } else {
        params.push(param(
            "custom_text[submit][message]",
            format!("14-day withdrawal right. Refunds: {base}/legal/refund"),
        ));
    }
    match plan.kind {
        PlanKind::Subscription => {
            params.push(param("mode", "subscription"));
            params.push(param(
                "subscription_data[metadata][account_id]",
                &auth.account_id,
            ));
            params.push(param("subscription_data[metadata][plan]", &plan.id));
            if let Some(until) = first_charge {
                params.push(param(
                    "subscription_data[trial_end]",
                    until.unix_timestamp().to_string(),
                ));
            }
        }
        PlanKind::Lifetime => {
            params.push(param("mode", "payment"));
            // Απόδειξη και πελάτης για την επιστροφή των 14 ημερών· στις συνδρομές
            // (και στο managed payments) το κάνει μόνο του το Stripe.
            if buyer.stripe_customer_id.is_none() {
                params.push(param("customer_creation", "always"));
            }
            if !cfg.managed_payments {
                params.push(param("invoice_creation[enabled]", "true"));
            }
        }
        PlanKind::Refund => return Err(AppError::bad_request("unknown_plan", "Άγνωστο πλάνο.")),
    }

    if let Some(discount) = codes::waiting_discount(&state.pool, &auth.account_id).await? {
        let coupon = coupon_for(&state, cfg, &discount, plan.kind, first_charge).await?;
        params.push(param("discounts[0][coupon]", coupon));
        params.push(param("metadata[code_id]", &discount.code_id));
    }

    let session = stripe::request(&state, cfg, Method::POST, "checkout/sessions", &params).await?;
    hosted_page(&session)
}

/// Το κουπόνι του Stripe για έναν δικό μας κωδικό. Έχει σταθερό id: ο ίδιος κωδικός και
/// η ίδια διάρκεια δίνουν πάντα το ίδιο κουπόνι.
async fn coupon_for(
    state: &AppState,
    cfg: &BillingConfig,
    discount: &Discount,
    kind: PlanKind,
    first_charge: Option<OffsetDateTime>,
) -> Result<String, AppError> {
    let duration = match first_charge {
        _ if discount.every_payment && kind == PlanKind::Subscription => "forever".to_string(),
        // Με δωρεάν μέρες μπροστά, το πρώτο τιμολόγιο είναι μηδενικό και δεν βρήκα γραμμένο
        // αν ξοδεύει ένα κουπόνι μιας φοράς. Οι μήνες φτάνουν ως την πρώτη χρέωση και όχι
        // ως τη δεύτερη.
        Some(until) => format!("months-{}", whole_months(now(), until) + 1),
        None => "once".to_string(),
    };
    let id = format!("{}-{duration}", discount.code_id);
    let mut params = vec![
        param("id", &id),
        param("name", format!("Anabasis -{}%", discount.percent)),
        param("percent_off", discount.percent.to_string()),
        param("metadata[code_id]", &discount.code_id),
    ];
    match duration.strip_prefix("months-") {
        Some(months) => {
            params.push(param("duration", "repeating"));
            params.push(param("duration_in_months", months));
        }
        None => params.push(param("duration", &duration)),
    }
    match stripe::request(state, cfg, Method::POST, "coupons", &params).await {
        // Υπάρχει ήδη από προηγούμενη προσπάθεια.
        Ok(_) | Err(stripe::StripeError::Rejected(StatusCode::BAD_REQUEST)) => Ok(id),
        Err(err) => Err(err.into()),
    }
}

/// Πόσοι ολόκληροι μήνες του ημερολογίου χωρούν ανάμεσα σε δύο στιγμές.
fn whole_months(from: OffsetDateTime, to: OffsetDateTime) -> i32 {
    let after = |months: i32| {
        let index = from.year() * 12 + i32::from(u8::from(from.month())) - 1 + months;
        let month = Month::January.nth_next((index % 12) as u8);
        let day = from.day().min(month.length(index / 12));
        Date::from_calendar_date(index / 12, month, day).map(|date| from.replace_date(date))
    };
    (1..)
        .take_while(|&months| after(months).is_ok_and(|end| end <= to))
        .last()
        .unwrap_or(0)
}

fn hosted_page(session: &Value) -> Result<Json<HostedPage>, AppError> {
    let url = session["url"]
        .as_str()
        .ok_or(stripe::StripeError::Unreachable)?;
    Ok(Json(HostedPage { url: url.into() }))
}

/// POST /api/billing/portal — σελίδα του Stripe για κάρτα, ακύρωση και αποδείξεις.
pub async fn portal(
    State(state): State<AppState>,
    auth: AuthUser,
) -> Result<Json<HostedPage>, AppError> {
    let cfg = require_config(&state)?;
    let customer = match account_customer(&state, &auth.account_id).await? {
        Some(customer) => customer,
        None => {
            catch_up(&state).await?;
            customer_from_subscription(&state, cfg, &auth.account_id).await?
        }
    };
    let params = [
        param("customer", customer),
        param(
            "return_url",
            format!("{}/settings/account", cfg.public_url.trim_end_matches('/')),
        ),
    ];
    let session = stripe::request(
        &state,
        cfg,
        Method::POST,
        "billing_portal/sessions",
        &params,
    )
    .await?;
    hosted_page(&session)
}

async fn account_customer(state: &AppState, account_id: &str) -> Result<Option<String>, AppError> {
    let customer: Option<Option<String>> =
        sqlx::query_scalar("SELECT stripe_customer_id FROM accounts WHERE id = ?")
            .bind(account_id)
            .fetch_optional(&state.pool)
            .await?;
    Ok(customer.flatten())
}

/// Συνδρομές πριν από το 0018 δεν κράτησαν πελάτη: τον δίνει η ίδια η συνδρομή.
async fn customer_from_subscription(
    state: &AppState,
    cfg: &BillingConfig,
    account_id: &str,
) -> Result<String, AppError> {
    let latest: Option<String> = sqlx::query_scalar(
        "SELECT subscription_id FROM billing_subscriptions
         WHERE account_id = ? ORDER BY updated_at DESC LIMIT 1",
    )
    .bind(account_id)
    .fetch_optional(&state.pool)
    .await?;
    if let Some(id) = latest {
        sync_subscription(state, cfg, &id, Some(account_id)).await?;
    }
    account_customer(state, account_id).await?.ok_or_else(|| {
        AppError::conflict(
            "no_billing_account",
            "Δεν βρέθηκε πληρωμή για αυτόν τον λογαριασμό.",
        )
    })
}

/// POST /api/billing/webhook — η υπογραφή ελέγχεται πάνω στο ΑΚΑΤΕΡΓΑΣΤΟ σώμα.
/// Κάθε σφάλμα εδώ απαντά 4xx/5xx, οπότε το Stripe ξαναστέλνει το event για μέρες.
pub async fn stripe_webhook(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<impl IntoResponse, AppError> {
    let cfg = require_config(&state)?;
    let signature = headers
        .get("stripe-signature")
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();
    if !verify_signature(
        signature,
        &body,
        &cfg.webhook_secret,
        now().unix_timestamp(),
    ) {
        return Err(AppError::bad_request(
            "invalid_signature",
            "Μη έγκυρη υπογραφή webhook.",
        ));
    }

    let event: Value = serde_json::from_slice(&body)
        .map_err(|_| AppError::bad_request("invalid_payload", "Μη έγκυρο σώμα webhook."))?;
    handle_event(&state, cfg, &event).await?;
    Ok(Json(json!({ "received": true })))
}

/// Ένα event, από όπου κι αν ήρθε. Μία φορά το καθένα.
async fn handle_event(
    state: &AppState,
    cfg: &BillingConfig,
    event: &Value,
) -> Result<(), AppError> {
    let event_id = event["id"]
        .as_str()
        .filter(|id| !id.is_empty())
        .ok_or_else(|| AppError::bad_request("missing_event_id", "Λείπει το event id."))?;
    let handled: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM stripe_events WHERE event_id = ?)")
            .bind(event_id)
            .fetch_one(&state.pool)
            .await?;
    if handled {
        return Ok(());
    }

    let object = &event["data"]["object"];
    match event["type"].as_str().unwrap_or_default() {
        "checkout.session.completed" | "checkout.session.async_payment_succeeded" => {
            checkout_completed(state, cfg, event_id, object).await?;
        }
        "invoice.paid" => invoice_paid(state, cfg, event_id, object).await?,
        kind if kind.starts_with("customer.subscription.") => {
            if let Some(id) = object["id"].as_str() {
                sync_subscription(state, cfg, id, None).await?;
            }
        }
        "charge.refunded" => {
            let (amount, refunded) = (
                object["amount"].as_i64().unwrap_or(0),
                object["amount_refunded"].as_i64().unwrap_or(0),
            );
            let is_full =
                object["refunded"].as_bool() == Some(true) || (amount > 0 && refunded >= amount);
            if is_full {
                payment_reversed(state, cfg, event_id, object).await?;
            }
        }
        // Αμφισβήτηση χρέωσης που χάθηκε: τα χρήματα επέστρεψαν στον πελάτη.
        "charge.dispute.closed" if object["status"].as_str() == Some("lost") => {
            payment_reversed(state, cfg, event_id, object).await?;
        }
        _ => {}
    }

    sqlx::query("INSERT OR IGNORE INTO stripe_events (event_id, handled_at) VALUES (?, ?)")
        .bind(event_id)
        .bind(now_iso())
        .execute(&state.pool)
        .await?;
    Ok(())
}

/// Ζητά από το Stripe όσα events δεν χειριστήκαμε ακόμα: ο υπολογιστής ήταν κλειστός, το
/// webhook είχε λάθος μυστικό ή κόπηκε στη διαδρομή. Τρέχει κάθε ώρα και πριν από κάθε νέα
/// πληρωμή, ώστε κανείς που πλήρωσε να μη μένει έξω ούτε να χρεώνεται δεύτερη φορά.
pub async fn catch_up(state: &AppState) -> Result<(), AppError> {
    let Some(cfg) = state.billing.as_ref() else {
        return Ok(());
    };
    let started = now();
    let since: Option<String> =
        sqlx::query_scalar("SELECT value FROM meta WHERE key = 'stripe_caught_up'")
            .fetch_optional(&state.pool)
            .await?;
    let since = since
        .as_deref()
        .and_then(parse_iso)
        .unwrap_or(started - FIRST_CATCH_UP)
        - CATCH_UP_OVERLAP;

    let mut params = vec![
        param("limit", "100"),
        param("created[gte]", since.unix_timestamp().to_string()),
    ];
    params.extend(EVENTS.iter().map(|kind| param("types[]", *kind)));
    params.push(param("types[]", "charge.dispute.closed"));
    let mut missed = Vec::new();
    loop {
        let page = stripe::request(state, cfg, Method::GET, "events", &params).await?;
        let events = page["data"].as_array().cloned().unwrap_or_default();
        let last = events.last().and_then(|event| event["id"].as_str());
        params.retain(|(key, _)| key != "starting_after");
        params.extend(last.map(|id| param("starting_after", id)));
        missed.extend(events);
        if page["has_more"] != true {
            break;
        }
    }
    // Έρχονται από το νεότερο στο παλιότερο.
    for event in missed.iter().rev() {
        handle_event(state, cfg, event).await?;
    }
    sqlx::query("INSERT OR REPLACE INTO meta (key, value) VALUES ('stripe_caught_up', ?)")
        .bind(format_iso(started))
        .execute(&state.pool)
        .await?;
    Ok(())
}

/// Συνδρομές που έπρεπε να έχουν ανανεωθεί και δεν το μάθαμε.
pub async fn refresh_overdue(state: &AppState) -> Result<(), AppError> {
    let Some(cfg) = state.billing.as_ref() else {
        return Ok(());
    };
    let overdue: Vec<String> = sqlx::query_scalar(
        "SELECT subscription_id FROM billing_subscriptions
         WHERE status IN ('active', 'trialing', 'past_due') AND current_period_end < ?",
    )
    .bind(now_iso())
    .fetch_all(&state.pool)
    .await?;
    for id in overdue {
        sync_subscription(state, cfg, &id, None).await?;
    }
    Ok(())
}

async fn checkout_completed(
    state: &AppState,
    cfg: &BillingConfig,
    event_id: &str,
    session: &Value,
) -> Result<(), AppError> {
    let Some(account_id) = session["client_reference_id"]
        .as_str()
        .or_else(|| session["metadata"]["account_id"].as_str())
    else {
        // Αγορά άλλου προϊόντος στον ίδιο λογαριασμό Stripe. Με σφάλμα εδώ το Stripe
        // θα απενεργοποιούσε κάποια στιγμή όλο το webhook.
        return Ok(());
    };
    if let Some(customer) = id_of(&session["customer"]) {
        remember_customer(state, account_id, customer).await?;
    }
    if let Some(code_id) = session["metadata"]["code_id"].as_str() {
        codes::spend_discount(&state.pool, code_id, account_id).await?;
    }

    if let Some(subscription_id) = id_of(&session["subscription"]) {
        sync_subscription(state, cfg, subscription_id, Some(account_id)).await?;
        return confirm_purchase(state, cfg, account_id, session).await;
    }

    // Καθυστερημένοι τρόποι πληρωμής: το «completed» έρχεται πριν από τα χρήματα.
    if !matches!(
        session["payment_status"].as_str(),
        Some("paid" | "no_payment_required")
    ) {
        return Ok(());
    }
    let Some(plan) = session["metadata"]["plan"]
        .as_str()
        .filter(|plan| [FOUNDING_ID, STANDARD_ID].contains(plan))
    else {
        tracing::warn!("paid checkout for something we do not sell");
        return Ok(());
    };

    let payment = Payment {
        event_id,
        account_id,
        reference: session["id"].as_str(),
        amount: session["amount_total"].as_i64(),
        currency: session["currency"].as_str(),
        plan,
        kind: PlanKind::Lifetime,
        subscription_id: None,
        payment_intent: id_of(&session["payment_intent"]),
    };
    let mut tx = state.pool.begin_with("BEGIN IMMEDIATE").await?;
    payment.record(&mut tx).await?;
    settle(&mut tx, account_id).await?;
    tx.commit().await?;

    // Όποιος αγόρασε για πάντα δεν ξαναχρεώνεται. Αν αποτύχει, το Stripe ξαναστέλνει
    // το event και συνεχίζει από εδώ.
    cancel_all_subscriptions(state, account_id).await?;
    confirm_purchase(state, cfg, account_id, session).await
}

/// Το email δεν κρατά πίσω το webhook: αν δεν φύγει τώρα, φεύγει με τον ωριαίο έλεγχο.
async fn confirm_purchase(
    state: &AppState,
    cfg: &BillingConfig,
    account_id: &str,
    session: &Value,
) -> Result<(), AppError> {
    let prices = |id: &str| cfg.plan(id).map(|plan| plan.amount);
    purchase_notice::record(state, account_id, session, prices).await?;
    if let Err(err) = purchase_notice::send_due(state).await {
        tracing::warn!(?err, "could not send the purchase confirmation");
    }
    Ok(())
}

async fn invoice_paid(
    state: &AppState,
    cfg: &BillingConfig,
    event_id: &str,
    invoice: &Value,
) -> Result<(), AppError> {
    let Some(subscription_id) = stripe::invoice_subscription(invoice) else {
        return Ok(()); // Τιμολόγιο αγοράς για πάντα: το χειρίζεται το checkout.
    };
    let Some(account_id) = sync_subscription(state, cfg, subscription_id, None).await? else {
        return Ok(());
    };
    let plan: String =
        sqlx::query_scalar("SELECT plan FROM billing_subscriptions WHERE subscription_id = ?")
            .bind(subscription_id)
            .fetch_one(&state.pool)
            .await?;
    let amount = invoice["amount_paid"].as_i64().unwrap_or(0);
    let Some(invoice_id) = invoice["id"].as_str().filter(|_| amount > 0) else {
        return Ok(());
    };

    // Η πληρωμή κρατιέται για να βρεθεί ο λογαριασμός αν γίνει επιστροφή.
    let full;
    let payment_intent = match stripe::invoice_payment_intent(invoice) {
        Some(id) => Some(id),
        None => {
            let path = format!("invoices/{invoice_id}");
            let expand = [param("expand[]", "payments")];
            full = stripe::request(state, cfg, Method::GET, &path, &expand).await?;
            stripe::invoice_payment_intent(&full)
        }
    };
    let mut tx = state.pool.begin_with("BEGIN IMMEDIATE").await?;
    Payment {
        event_id,
        account_id: &account_id,
        reference: Some(invoice_id),
        amount: Some(amount),
        currency: invoice["currency"].as_str(),
        plan: &plan,
        kind: PlanKind::Subscription,
        subscription_id: Some(subscription_id),
        payment_intent,
    }
    .record(&mut tx)
    .await?;
    tx.commit().await?;
    Ok(())
}

/// Πλήρης επιστροφή χρημάτων ή χαμένη αμφισβήτηση: φεύγει μόνο ό,τι είχε πληρωθεί με αυτά.
async fn payment_reversed(
    state: &AppState,
    cfg: &BillingConfig,
    event_id: &str,
    object: &Value,
) -> Result<(), AppError> {
    let Some(payment_intent) = id_of(&object["payment_intent"]) else {
        return Ok(());
    };
    // Μένει γραμμένο και όταν η αγορά δεν έχει φτάσει ακόμα: τότε δεν θα δώσει τίποτα.
    sqlx::query(
        "INSERT OR IGNORE INTO refunded_payments (payment_intent, refunded_at) VALUES (?, ?)",
    )
    .bind(payment_intent)
    .bind(now_iso())
    .execute(&state.pool)
    .await?;
    let original: Option<(String, Option<String>)> = sqlx::query_as(
        "SELECT account_id, subscription_id FROM billing_events
         WHERE payment_intent = ? AND kind != 'refund'
         ORDER BY created_at DESC, rowid DESC LIMIT 1",
    )
    .bind(payment_intent)
    .fetch_optional(&state.pool)
    .await?;
    let Some((account_id, subscription_id)) = original else {
        tracing::warn!("refund or dispute for a payment we have not recorded");
        return Ok(());
    };

    // Ένας παλιός μήνας που επιστράφηκε από καλή θέληση δεν σταματά τη συνδρομή που τρέχει.
    let stopped = match &subscription_id {
        Some(id) => {
            let latest: Option<String> = sqlx::query_scalar(
                "SELECT payment_intent FROM billing_events
                 WHERE subscription_id = ? AND kind != 'refund' AND payment_intent IS NOT NULL
                 ORDER BY created_at DESC, rowid DESC LIMIT 1",
            )
            .bind(id)
            .fetch_one(&state.pool)
            .await?;
            subscription_id
                .as_ref()
                .filter(|_| latest.as_deref() == Some(payment_intent))
        }
        None => None,
    };
    if let Some(id) = stopped {
        cancel_now(state, cfg, id).await?;
    }

    let mut tx = state.pool.begin_with("BEGIN IMMEDIATE").await?;
    if let Some(id) = stopped {
        sqlx::query(
            "UPDATE billing_subscriptions SET paid_through = NULL WHERE subscription_id = ?",
        )
        .bind(id)
        .execute(&mut *tx)
        .await?;
    }
    Payment {
        event_id,
        account_id: &account_id,
        reference: object["id"].as_str(),
        amount: object["amount"].as_i64(),
        currency: object["currency"].as_str(),
        plan: "refund",
        kind: PlanKind::Refund,
        subscription_id: subscription_id.as_deref(),
        payment_intent: Some(payment_intent),
    }
    .record(&mut tx)
    .await?;
    settle(&mut tx, &account_id).await?;
    tx.commit().await?;
    Ok(())
}

/// Κάνει τη βάση να συμφωνεί με το Stripe για μία συνδρομή και επιστρέφει τον
/// λογαριασμό της (`None` = δεν αντιστοιχεί σε κανέναν δικό μας).
async fn sync_subscription(
    state: &AppState,
    cfg: &BillingConfig,
    subscription_id: &str,
    known_account: Option<&str>,
) -> Result<Option<String>, AppError> {
    let path = format!("subscriptions/{subscription_id}");
    let expand = [param("expand[]", "latest_invoice")];
    let subscription = match stripe::request(state, cfg, Method::GET, &path, &expand).await {
        Ok(body) => Subscription::parse(&body).ok_or(stripe::StripeError::Unreachable)?,
        Err(err) if err.is_missing() => {
            sqlx::query(
                "UPDATE billing_subscriptions SET status = 'canceled', updated_at = ?
                 WHERE subscription_id = ?",
            )
            .bind(now_iso())
            .bind(subscription_id)
            .execute(&state.pool)
            .await?;
            return Ok(None);
        }
        Err(err) => return Err(err.into()),
    };
    // Στον ίδιο λογαριασμό Stripe μπορεί να πουλιέται και κάτι άλλο. Το δικό μας checkout
    // γράφει πάντα για ποιον λογαριασμό είναι η συνδρομή.
    let sold_here = subscription.account_id.is_some()
        || cfg
            .plans
            .iter()
            .any(|plan| subscription.price_id.as_ref() == Some(&plan.price_id));
    if !sold_here {
        tracing::warn!(subscription_id, "stripe subscription for something else");
        return Ok(None);
    }

    let account: Option<String> = sqlx::query_scalar(
        "SELECT id FROM accounts WHERE id = COALESCE(
             ?1,
             (SELECT account_id FROM billing_subscriptions WHERE subscription_id = ?2),
             ?3,
             (SELECT id FROM accounts WHERE stripe_customer_id = ?4))",
    )
    .bind(known_account)
    .bind(subscription_id)
    .bind(&subscription.account_id)
    .bind(&subscription.customer)
    .fetch_optional(&state.pool)
    .await?;
    let Some(account_id) = account else {
        if subscription.charges_again() {
            // Πλήρωσε σε μια σελίδα που είχε μείνει ανοιχτή αφού έσβησε τον λογαριασμό του.
            cancel_now(state, cfg, subscription_id).await?;
            tell_owner(
                state,
                "Συνδρομή χωρίς λογαριασμό",
                &format!("Την ακύρωσα. Κάνε επιστροφή χρημάτων στο Stripe: {subscription_id}"),
            )
            .await;
        }
        return Ok(None);
    };
    if let Some(customer) = &subscription.customer {
        remember_customer(state, &account_id, customer).await?;
    }

    let period_end = subscription.period_end.and_then(from_unix);
    let paid_through = subscription.paid_through().and_then(from_unix);
    let ts = now_iso();
    let mut tx = state.pool.begin_with("BEGIN IMMEDIATE").await?;
    sqlx::query(
        "INSERT INTO billing_subscriptions
         (subscription_id, account_id, status, cancel_at_period_end, current_period_end,
          created_at, updated_at, plan, paid_through)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?7, ?8)
         ON CONFLICT(subscription_id) DO UPDATE SET
           status = excluded.status,
           plan = excluded.plan,
           cancel_at_period_end = excluded.cancel_at_period_end,
           current_period_end = COALESCE(excluded.current_period_end, current_period_end),
           paid_through = COALESCE(excluded.paid_through, paid_through),
           updated_at = excluded.updated_at",
    )
    .bind(subscription_id)
    .bind(&account_id)
    .bind(&subscription.status)
    .bind(subscription.ends)
    .bind(period_end.map(format_iso))
    .bind(&ts)
    .bind(cfg.plan_of(&subscription))
    .bind(paid_through.map(format_iso))
    .execute(&mut *tx)
    .await?;
    settle(&mut tx, &account_id).await?;
    tx.commit().await?;
    if subscription.charges_again() {
        stop_double_charge(state, cfg, &account_id).await?;
    }
    Ok(Some(account_id))
}

/// Δύο καρτέλες πληρωμής ανοιχτές μαζί, και οι δύο πληρωμένες: μένει ό,τι κρατά
/// περισσότερο, το άλλο σταματά, και ο διαχειριστής επιστρέφει τα χρήματα.
async fn stop_double_charge(
    state: &AppState,
    cfg: &BillingConfig,
    account_id: &str,
) -> Result<(), AppError> {
    let bought_forever: bool = sqlx::query_scalar(
        "SELECT plan = 'pro' AND plan_expires_at IS NULL FROM accounts WHERE id = ?",
    )
    .bind(account_id)
    .fetch_one(&state.pool)
    .await?;
    let renewing: Vec<String> = sqlx::query_scalar(
        "SELECT subscription_id FROM billing_subscriptions
         WHERE account_id = ? AND cancel_at_period_end = 0
           AND status IN ('active', 'trialing', 'past_due')
         ORDER BY paid_through DESC, created_at",
    )
    .bind(account_id)
    .fetch_all(&state.pool)
    .await?;
    for id in renewing.iter().skip(usize::from(!bought_forever)) {
        cancel_now(state, cfg, id).await?;
        tell_owner(
            state,
            "Διπλή συνδρομή",
            &format!("Ο ίδιος λογαριασμός πλήρωσε δύο φορές. Σταμάτησα την {id}· κάνε επιστροφή στο Stripe."),
        )
        .await;
    }
    Ok(())
}

/// Κάτι που θέλει χέρι ανθρώπου. Αν το email δεν φύγει, μένει στα logs.
pub async fn tell_owner(state: &AppState, subject: &str, text: &str) {
    tracing::error!(subject, text);
    if let (Some(cfg), Some(owner)) = (state.email.as_ref(), state.admin_email.as_deref()) {
        let _ = mail::send(state, cfg, mail::to_owner(owner, subject, text)).await;
    }
}

/// Τι έχει πληρώσει ο λογαριασμός, από την αρχή: αγορά για πάντα που δεν επιστράφηκε,
/// αλλιώς η πιο μακρινή πληρωμένη περίοδος. Τα δώρα είναι χωριστά και δεν τα αγγίζει.
async fn settle(tx: &mut sqlx::SqliteConnection, account_id: &str) -> Result<(), AppError> {
    sqlx::query(
        "WITH owned AS (
             SELECT EXISTS(
                        SELECT 1 FROM billing_events p
                         WHERE p.account_id = ?1 AND p.kind = 'lifetime'
                           AND NOT EXISTS (SELECT 1 FROM refunded_payments r
                                            WHERE r.payment_intent = p.payment_intent)) AS forever,
                    (SELECT MAX(paid_through) FROM billing_subscriptions
                      WHERE account_id = ?1) AS until)
         UPDATE accounts SET
             plan = CASE WHEN owned.forever OR owned.until IS NOT NULL THEN 'pro' ELSE 'free' END,
             plan_expires_at = CASE WHEN owned.forever THEN NULL ELSE owned.until END,
             plan_source = 'stripe'
         FROM owned WHERE id = ?1",
    )
    .bind(account_id)
    .execute(tx)
    .await?;
    Ok(())
}

fn from_unix(seconds: i64) -> Option<OffsetDateTime> {
    OffsetDateTime::from_unix_timestamp(seconds).ok()
}

async fn remember_customer(
    state: &AppState,
    account_id: &str,
    customer: &str,
) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE accounts SET stripe_customer_id = ?1 WHERE id = ?2 AND stripe_customer_id IS NOT ?1",
    )
    .bind(customer)
    .bind(account_id)
    .execute(&state.pool)
    .await?;
    Ok(())
}

/// Συνδρομές που μπορούν ακόμα να χρεώσουν τον πελάτη: `(id, status)`.
async fn open_subscriptions(
    state: &AppState,
    account_id: &str,
) -> Result<Vec<(String, String)>, AppError> {
    Ok(sqlx::query_as(
        "SELECT subscription_id, status FROM billing_subscriptions
         WHERE account_id = ? AND status NOT IN ('canceled', 'incomplete_expired')",
    )
    .bind(account_id)
    .fetch_all(&state.pool)
    .await?)
}

async fn cancel_now(
    state: &AppState,
    cfg: &BillingConfig,
    subscription_id: &str,
) -> Result<(), AppError> {
    let path = format!("subscriptions/{subscription_id}");
    match stripe::request(state, cfg, Method::DELETE, &path, &[]).await {
        Ok(_) => {}
        Err(err) if err.is_missing() => {}
        Err(err) => return Err(err.into()),
    }
    sqlx::query(
        "UPDATE billing_subscriptions SET status = 'canceled', updated_at = ?
         WHERE subscription_id = ?",
    )
    .bind(now_iso())
    .bind(subscription_id)
    .execute(&state.pool)
    .await?;
    Ok(())
}

/// Καμία συνδρομή του λογαριασμού δεν μένει να χρεώνει.
pub(crate) async fn cancel_all_subscriptions(
    state: &AppState,
    account_id: &str,
) -> Result<(), AppError> {
    for (id, _) in open_subscriptions(state, account_id).await? {
        cancel_now(state, require_config(state)?, &id).await?;
    }
    Ok(())
}

/// Μετά από υπαναχώρηση δεν χρεώνει ξανά· αλλιώς όποιος άλλαζε γνώμη μέσα στη δοκιμή θα
/// πλήρωνε στο τέλος της. Ο συνδεδεμένος κάτοχος τη σταματά αμέσως. Δήλωση χωρίς σύνδεση
/// μπορεί να έστειλε και άλλος: τότε κόβεται μόνο η ανανέωση, που ο κάτοχος την ξανανοίγει.
/// Επιστρέφει αν υπήρχε συνδρομή.
pub(crate) async fn stop_charges(
    state: &AppState,
    email: &str,
    by_owner: bool,
) -> Result<bool, AppError> {
    let Some(cfg) = state.billing.as_ref() else {
        return Ok(false);
    };
    let account: Option<String> = sqlx::query_scalar("SELECT id FROM accounts WHERE email = ?")
        .bind(email)
        .fetch_optional(&state.pool)
        .await?;
    let Some(account_id) = account else {
        return Ok(false);
    };
    // Μπορεί να πλήρωσε πριν από ένα λεπτό και το webhook να μην έχει φτάσει.
    catch_up(state).await?;
    let open = open_subscriptions(state, &account_id).await?;
    for (id, _) in &open {
        if by_owner {
            cancel_now(state, cfg, id).await?;
        } else {
            end_renewal(state, cfg, id).await?;
        }
    }
    Ok(!open.is_empty())
}

async fn end_renewal(
    state: &AppState,
    cfg: &BillingConfig,
    subscription_id: &str,
) -> Result<(), AppError> {
    let path = format!("subscriptions/{subscription_id}");
    let params = [param("cancel_at_period_end", "true")];
    match stripe::request(state, cfg, Method::POST, &path, &params).await {
        Ok(_) => {}
        Err(err) if err.is_missing() => {}
        Err(err) => return Err(err.into()),
    }
    sqlx::query(
        "UPDATE billing_subscriptions SET cancel_at_period_end = 1, updated_at = ?
         WHERE subscription_id = ?",
    )
    .bind(now_iso())
    .bind(subscription_id)
    .execute(&state.pool)
    .await?;
    Ok(())
}

/// Μία γραμμή στο βιβλίο πληρωμών. Το event id είναι μοναδικό, άρα το ίδιο event
/// δεν μετρά ποτέ δεύτερη φορά.
struct Payment<'a> {
    event_id: &'a str,
    account_id: &'a str,
    reference: Option<&'a str>,
    amount: Option<i64>,
    currency: Option<&'a str>,
    plan: &'a str,
    kind: PlanKind,
    subscription_id: Option<&'a str>,
    payment_intent: Option<&'a str>,
}

impl Payment<'_> {
    async fn record(&self, tx: &mut sqlx::SqliteConnection) -> Result<(), AppError> {
        sqlx::query(
            "INSERT OR IGNORE INTO billing_events
             (event_id, account_id, provider, session_id, amount_total, currency, days,
              plan, kind, subscription_id, payment_intent, created_at)
             VALUES (?, ?, 'stripe', ?, ?, ?, 0, ?, ?, ?, ?, ?)",
        )
        .bind(self.event_id)
        .bind(self.account_id)
        .bind(self.reference)
        .bind(self.amount)
        .bind(self.currency)
        .bind(self.plan)
        .bind(self.kind.as_str())
        .bind(self.subscription_id)
        .bind(self.payment_intent)
        .bind(now_iso())
        .execute(tx)
        .await?;
        Ok(())
    }
}

async fn founding_sold(pool: &sqlx::SqlitePool) -> Result<i64, AppError> {
    let count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM billing_events AS purchase
         WHERE purchase.plan = ? AND purchase.kind = 'lifetime'
           AND NOT EXISTS (
             SELECT 1 FROM refunded_payments AS refund
             WHERE refund.payment_intent = purchase.payment_intent
           )",
    )
    .bind(FOUNDING_ID)
    .fetch_one(pool)
    .await?;
    Ok(count)
}

/// `Stripe-Signature: t=<unix>,v1=<hex>,...`; HMAC-SHA256 over `t.body`.
/// Rejects timestamps older/newer than 5 minutes (replay window).
fn verify_signature(header: &str, body: &[u8], secret: &str, now_ts: i64) -> bool {
    let mut timestamp: Option<i64> = None;
    let mut signatures: Vec<&str> = Vec::new();
    for part in header.split(',') {
        let Some((key, value)) = part.trim().split_once('=') else {
            continue;
        };
        match key {
            "t" => timestamp = value.parse::<i64>().ok(),
            "v1" => signatures.push(value),
            _ => {}
        }
    }
    let Some(timestamp) = timestamp else {
        return false;
    };
    if (now_ts - timestamp).abs() > 300 {
        return false;
    }

    let mut mac = match HmacSha256::new_from_slice(secret.as_bytes()) {
        Ok(mac) => mac,
        Err(_) => return false,
    };
    mac.update(format!("{timestamp}.").as_bytes());
    mac.update(body);
    let expected = hex(&mac.finalize().into_bytes());
    signatures
        .iter()
        .any(|sig| constant_time_eq(expected.as_bytes(), sig.as_bytes()))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_first_payment_coupon_covers_one_charge_only() {
        for (from, first_charge, months) in [
            ("2027-01-01T10:00:00Z", "2027-01-15T10:00:00Z", 0),
            ("2027-01-01T10:00:00Z", "2027-01-31T10:00:00Z", 0),
            ("2027-01-01T10:00:00Z", "2027-02-01T10:00:00Z", 1),
            ("2027-01-31T10:00:00Z", "2027-02-28T10:00:00Z", 1),
            ("2027-11-20T10:00:00Z", "2028-02-19T10:00:00Z", 2),
            ("2027-01-01T10:00:00Z", "2029-01-01T10:00:00Z", 24),
        ] {
            let (from, to) = (parse_iso(from).unwrap(), parse_iso(first_charge).unwrap());
            assert_eq!(whole_months(from, to), months, "{first_charge}");
        }
    }

    fn sign(secret: &str, timestamp: i64, body: &[u8]) -> String {
        let mut mac = HmacSha256::new_from_slice(secret.as_bytes()).unwrap();
        mac.update(format!("{timestamp}.").as_bytes());
        mac.update(body);
        hex(&mac.finalize().into_bytes())
    }

    #[test]
    fn accepts_valid_signature_and_rejects_tampering() {
        let secret = "whsec_test";
        let body = br#"{"id":"evt_1","type":"checkout.session.completed"}"#;
        let timestamp = 1_700_000_000;
        let header = format!("t={timestamp},v1={}", sign(secret, timestamp, body));
        assert!(verify_signature(&header, body, secret, timestamp));
        assert!(!verify_signature(
            &header,
            br#"{"id":"evt_2"}"#,
            secret,
            timestamp
        ));
        assert!(!verify_signature(&header, body, "wrong", timestamp));
    }

    #[test]
    fn rejects_stale_or_missing_timestamp() {
        let secret = "whsec_test";
        let body = b"{}";
        let timestamp = 1_700_000_000;
        let header = format!("t={timestamp},v1={}", sign(secret, timestamp, body));
        assert!(!verify_signature(&header, body, secret, timestamp + 301));
        assert!(!verify_signature("v1=deadbeef", body, secret, timestamp));
    }

    #[test]
    fn sells_only_what_has_a_price() {
        let resolve = |keys: &[(&str, &str)]| {
            BillingConfig::resolve(|key| match key {
                "ANABASIS_STRIPE_SECRET_KEY" => Some("sk_test".into()),
                "ANABASIS_STRIPE_WEBHOOK_SECRET" => Some("whsec_test".into()),
                _ => keys
                    .iter()
                    .find(|(name, _)| *name == key)
                    .map(|(_, v)| v.to_string()),
            })
        };
        assert!(resolve(&[]).is_none());
        let cfg = resolve(&[
            ("ANABASIS_STRIPE_PRICE_YEARLY", "price_y"),
            ("ANABASIS_STRIPE_PRICE_MONTHLY", " price_m "),
            ("ANABASIS_STRIPE_AMOUNT_MONTHLY", "599"),
            ("ANABASIS_STRIPE_PRICE_FOUNDING", "price_f"),
            ("ANABASIS_STRIPE_AMOUNT_FOUNDING", "free"),
        ])
        .unwrap();
        let plans: Vec<_> = cfg
            .plans
            .iter()
            .map(|p| (p.price_id.as_str(), p.amount))
            .collect();
        assert_eq!(
            plans,
            [("price_m", 599), ("price_y", 2999), ("price_f", 4999)]
        );
        assert_eq!(cfg.founding_limit, 250);
    }
}
