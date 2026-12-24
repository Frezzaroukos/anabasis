//! Λεπτός client για το Stripe API και οι μορφές των αντικειμένων που διαβάζουμε.
//!
//! Από την έκδοση 2025-03-31.basil η περίοδος ζει στα items της συνδρομής και το
//! τιμολόγιο δείχνει τη συνδρομή του μέσω `parent`. Τα webhooks έρχονται στην
//! έκδοση που έχει ο λογαριασμός Stripe, άρα διαβάζονται και οι δύο μορφές.

use axum::http::StatusCode;
use reqwest::Method;
use serde_json::Value;

use crate::app::AppState;
use crate::billing::BillingConfig;
use crate::error::AppError;

const API_VERSION: &str = "2025-03-31.basil";
pub const API_BASE: &str = "https://api.stripe.com";

#[derive(Debug)]
pub enum StripeError {
    Unreachable,
    Rejected(StatusCode),
}

impl StripeError {
    /// Το αντικείμενο δεν υπάρχει (πια) στο Stripe.
    pub fn is_missing(&self) -> bool {
        matches!(self, Self::Rejected(StatusCode::NOT_FOUND))
    }
}

impl From<StripeError> for AppError {
    fn from(_: StripeError) -> Self {
        AppError::new(
            StatusCode::BAD_GATEWAY,
            "billing_provider_error",
            "Το Stripe δεν απάντησε όπως έπρεπε. Δοκίμασε ξανά σε λίγο.",
        )
    }
}

pub async fn request(
    state: &AppState,
    cfg: &BillingConfig,
    method: Method,
    path: &str,
    params: &[(String, String)],
) -> Result<Value, StripeError> {
    let url = format!("{}/v1/{path}", cfg.api_base);
    let mut request = state
        .http_client
        .request(method.clone(), url)
        .bearer_auth(&cfg.secret_key)
        .header("Stripe-Version", API_VERSION);
    request = if method == Method::POST {
        request.form(params)
    } else {
        request.query(params)
    };

    let response = request.send().await.map_err(|err| {
        tracing::error!(error = %err.without_url(), %method, path, "stripe request failed");
        StripeError::Unreachable
    })?;
    let status = response.status();
    let body: Value = response.json().await.unwrap_or(Value::Null);
    if !status.is_success() {
        // Μόνο ο τύπος του σφάλματος: το πλήρες σώμα μπορεί να έχει email πελάτη.
        tracing::error!(
            %status, %method, path,
            code = body["error"]["code"].as_str().unwrap_or("-"),
            param = body["error"]["param"].as_str().unwrap_or("-"),
            "stripe request rejected"
        );
        return Err(StripeError::Rejected(status));
    }
    Ok(body)
}

/// Ένα πεδίο που είναι είτε σκέτο id είτε ολόκληρο αντικείμενο (expanded).
pub fn id_of(value: &Value) -> Option<&str> {
    value
        .as_str()
        .or_else(|| value["id"].as_str())
        .filter(|id| !id.is_empty())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Subscription {
    pub id: String,
    pub status: String,
    pub customer: Option<String>,
    pub account_id: Option<String>,
    /// Το πακέτο της αρχικής αγοράς.
    pub plan: Option<String>,
    pub price_id: Option<String>,
    pub ends: bool,
    pub period_end: Option<i64>,
    /// Η τρέχουσα περίοδος έχει όντως πληρωθεί (ή είναι δοκιμή του Stripe).
    pub period_is_paid: bool,
}

impl Subscription {
    /// Θέλει `expand[]=latest_invoice`, αλλιώς η περίοδος μετρά ως απλήρωτη.
    pub fn parse(value: &Value) -> Option<Self> {
        let status = value["status"].as_str()?;
        let period_end = value["items"]["data"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|item| item["current_period_end"].as_i64())
            .max()
            .or_else(|| value["current_period_end"].as_i64());
        Some(Self {
            id: value["id"].as_str()?.to_string(),
            status: status.to_string(),
            customer: id_of(&value["customer"]).map(str::to_string),
            account_id: value["metadata"]["account_id"].as_str().map(str::to_string),
            plan: value["metadata"]["plan"].as_str().map(str::to_string),
            price_id: id_of(&value["items"]["data"][0]["price"]).map(str::to_string),
            ends: value["cancel_at_period_end"].as_bool() == Some(true)
                || value["cancel_at"].is_i64(),
            period_end,
            period_is_paid: status == "trialing"
                || value["latest_invoice"]["status"].as_str() == Some("paid"),
        })
    }

    /// Θα χρεώσει ξανά τον πελάτη αν δεν γίνει τίποτα.
    pub fn charges_again(&self) -> bool {
        !self.ends && matches!(self.status.as_str(), "active" | "trialing" | "past_due")
    }

    /// Μέχρι πότε δίνει πρόσβαση αυτή η συνδρομή· `None` = δεν προσθέτει τίποτα.
    pub fn paid_through(&self) -> Option<i64> {
        let live = matches!(self.status.as_str(), "active" | "trialing" | "past_due");
        self.period_end.filter(|_| live && self.period_is_paid)
    }
}

pub fn invoice_subscription(invoice: &Value) -> Option<&str> {
    id_of(&invoice["parent"]["subscription_details"]["subscription"])
        .or_else(|| id_of(&invoice["subscription"]))
        .or_else(|| id_of(&invoice["subscription_details"]["subscription"]))
}

pub fn invoice_payment_intent(invoice: &Value) -> Option<&str> {
    id_of(&invoice["payment_intent"]).or_else(|| {
        invoice["payments"]["data"]
            .as_array()?
            .iter()
            .find_map(|payment| id_of(&payment["payment"]["payment_intent"]))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_the_period_from_items_and_from_the_old_top_level_field() {
        let new = json!({
            "id": "sub_1", "status": "active", "customer": {"id": "cus_1"},
            "metadata": {"account_id": "acc"}, "latest_invoice": {"status": "paid"},
            "items": {"data": [{"current_period_end": 200}, {"current_period_end": 100}]}
        });
        let parsed = Subscription::parse(&new).unwrap();
        assert_eq!(parsed.period_end, Some(200));
        assert_eq!(parsed.customer.as_deref(), Some("cus_1"));
        assert_eq!(parsed.paid_through(), Some(200));

        let old = json!({
            "id": "sub_1", "status": "active", "customer": "cus_1",
            "current_period_end": 300, "latest_invoice": {"status": "paid"}
        });
        assert_eq!(Subscription::parse(&old).unwrap().paid_through(), Some(300));
    }

    #[test]
    fn unpaid_or_ended_subscriptions_add_no_time() {
        let base = |status: &str, invoice: &str| {
            Subscription::parse(&json!({
                "id": "sub_1", "status": status, "latest_invoice": {"status": invoice},
                "items": {"data": [{"current_period_end": 200}]}
            }))
            .unwrap()
            .paid_through()
        };
        assert_eq!(base("active", "open"), None);
        assert_eq!(base("past_due", "open"), None);
        assert_eq!(base("canceled", "paid"), None);
        assert_eq!(base("incomplete", "open"), None);
        assert_eq!(base("trialing", "paid"), Some(200));
    }

    #[test]
    fn a_scheduled_end_counts_in_both_spellings() {
        for ending in [
            json!({"cancel_at_period_end": true}),
            json!({"cancel_at": 5}),
        ] {
            let mut sub = json!({"id": "s", "status": "active"});
            sub.as_object_mut()
                .unwrap()
                .extend(ending.as_object().unwrap().clone());
            assert!(Subscription::parse(&sub).unwrap().ends);
        }
        let sub = json!({"id": "s", "status": "active", "cancel_at": null});
        assert!(!Subscription::parse(&sub).unwrap().ends);
    }

    #[test]
    fn finds_subscription_and_payment_in_old_and_new_invoices() {
        let new = json!({
            "parent": {"subscription_details": {"subscription": "sub_new"}},
            "payments": {"data": [{"payment": {"payment_intent": "pi_new"}}]}
        });
        assert_eq!(invoice_subscription(&new), Some("sub_new"));
        assert_eq!(invoice_payment_intent(&new), Some("pi_new"));

        let old = json!({"subscription": "sub_old", "payment_intent": "pi_old"});
        assert_eq!(invoice_subscription(&old), Some("sub_old"));
        assert_eq!(invoice_payment_intent(&old), Some("pi_old"));
        assert_eq!(invoice_subscription(&json!({"subscription": null})), None);
    }
}
