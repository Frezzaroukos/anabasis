//! Ενιαίο error shape: `{ "error": "<code>", "message": "<ανθρώπινο>" }` (API-CONTRACT.md §Γενικά).

use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Serialize;

#[derive(Debug, Serialize)]
struct ErrorBody {
    error: String,
    message: String,
}

#[derive(Debug)]
pub struct AppError {
    pub status: StatusCode,
    pub code: &'static str,
    pub message: String,
}

impl AppError {
    pub fn new(status: StatusCode, code: &'static str, message: impl Into<String>) -> Self {
        Self {
            status,
            code,
            message: message.into(),
        }
    }

    pub fn bad_request(code: &'static str, message: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, code, message)
    }

    /// Ίδιο error ΚΑΙ για άγνωστο email ΚΑΙ για λάθος password — no user enumeration.
    pub fn bad_credentials() -> Self {
        Self::new(
            StatusCode::UNAUTHORIZED,
            "bad_credentials",
            "Λάθος email ή κωδικός.",
        )
    }

    /// 400 και όχι 401: ο χρήστης είναι συνδεδεμένος, απλώς έγραψε λάθος κωδικό.
    pub fn wrong_password() -> Self {
        Self::bad_request("wrong_password", "Ο τωρινός κωδικός δεν είναι σωστός.")
    }

    pub fn wrong_code() -> Self {
        Self::bad_request("wrong_code", "Λάθος κωδικός. Έλεγξε τα έξι ψηφία.")
    }

    pub fn too_many_codes() -> Self {
        Self::new(
            StatusCode::TOO_MANY_REQUESTS,
            "too_many_codes",
            "Στάλθηκαν πολλοί κωδικοί σήμερα. Δοκίμασε αργότερα ή με Google.",
        )
    }

    pub fn rate_limited() -> Self {
        Self::new(
            StatusCode::TOO_MANY_REQUESTS,
            "rate_limited",
            "Πολλές προσπάθειες μαζί. Περίμενε λίγο και δοκίμασε ξανά.",
        )
    }

    pub fn invalid_email() -> Self {
        Self::bad_request("invalid_email", "Το email δεν είναι έγκυρο.")
    }

    pub fn email_unavailable() -> Self {
        Self::bad_request(
            "email_login_unavailable",
            "Ο server δεν στέλνει email αυτή τη στιγμή.",
        )
    }

    pub fn email_send_failed() -> Self {
        Self::new(
            StatusCode::BAD_GATEWAY,
            "email_send_failed",
            "Το email δεν στάλθηκε. Δοκίμασε ξανά σε λίγο ή με Google.",
        )
    }

    /// Τα δεδομένα δεν χάνονται· απλώς χρειάζεται συνδρομή για να συνεχίσει.
    pub fn plan_required() -> Self {
        Self::new(
            StatusCode::PAYMENT_REQUIRED,
            "plan_required",
            "Χρειάζεται ενεργή συνδρομή.",
        )
    }

    pub fn subscription_active() -> Self {
        Self::conflict(
            "subscription_active",
            "Έχεις συνδρομή που ανανεώνεται. Ακύρωσέ την πρώτα και μετά βάλε τον κωδικό.",
        )
    }

    pub fn already_lifetime() -> Self {
        Self::conflict(
            "already_lifetime",
            "Ο λογαριασμός έχει ήδη πρόσβαση για πάντα.",
        )
    }

    /// Λείπει/έληξε/άκυρο bearer token.
    pub fn unauthorized() -> Self {
        Self::new(
            StatusCode::UNAUTHORIZED,
            "unauthorized",
            "Μη έγκυρο ή ληγμένο token.",
        )
    }

    pub fn disabled() -> Self {
        Self::new(
            StatusCode::FORBIDDEN,
            "disabled",
            "Ο λογαριασμός είναι απενεργοποιημένος.",
        )
    }

    pub fn forbidden(code: &'static str, message: impl Into<String>) -> Self {
        Self::new(StatusCode::FORBIDDEN, code, message)
    }

    pub fn not_found() -> Self {
        Self::new(StatusCode::NOT_FOUND, "not_found", "Δεν βρέθηκε.")
    }

    pub fn conflict(code: &'static str, message: impl Into<String>) -> Self {
        Self::new(StatusCode::CONFLICT, code, message)
    }

    pub fn locked(message: impl Into<String>) -> Self {
        Self::new(StatusCode::LOCKED, "locked", message)
    }

    pub fn payload_too_large() -> Self {
        Self::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "payload_too_large",
            "Πάρα πολλά δεδομένα σε ένα request.",
        )
    }

    /// Άλλος κωδικός από το `payload_too_large`: δεν περνά ούτε σε μικρότερο request.
    pub fn row_too_large(tbl: &str) -> Self {
        Self::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "row_too_large",
            format!("Ένα row του πίνακα {tbl} ξεπερνά τα 64 KB."),
        )
    }

    /// Ο λογαριασμός έφτασε το ανώτατο πλήθος ή μέγεθος αποθηκευμένων sync_rows —
    /// φρένο σε καταχρηστική αύξηση (abusive growth), όχι σε νόμιμη χρήση.
    /// 507 Insufficient Storage: ο client δεν φταίει σε κάτι που διορθώνεται
    /// με retry — χρειάζεται να διαγράψει δεδομένα (ή admin GC).
    pub fn quota_exceeded() -> Self {
        Self::new(
            StatusCode::INSUFFICIENT_STORAGE,
            "quota_exceeded",
            "Ξεπεράστηκε το όριο αποθηκευμένων δεδομένων για τον λογαριασμό.",
        )
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self::new(StatusCode::INTERNAL_SERVER_ERROR, "internal", message)
    }

    /// Το Google OAuth feature δεν έχει configured env vars σε αυτόν τον server.
    pub fn oauth_disabled() -> Self {
        Self::new(
            StatusCode::NOT_FOUND,
            "oauth_disabled",
            "Το Sign in with Google δεν είναι ενεργοποιημένο σε αυτόν τον server.",
        )
    }

    /// Το Google endpoint (token exchange/userinfo) απάντησε με σφάλμα ή μη
    /// αναμενόμενο σχήμα — δεν είναι δικό μας bug, αλλά ο caller δεν μπορεί
    /// να κάνει τίποτα εκτός από retry.
    pub fn oauth_provider_error() -> Self {
        Self::new(
            StatusCode::BAD_GATEWAY,
            "oauth_provider_error",
            "Αποτυχία επικοινωνίας με το Google. Δοκίμασε ξανά.",
        )
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let body = ErrorBody {
            error: self.code.to_string(),
            message: self.message,
        };
        (self.status, Json(body)).into_response()
    }
}

impl From<sqlx::Error> for AppError {
    fn from(e: sqlx::Error) -> Self {
        tracing::error!(error = %e, "database error");
        AppError::internal("Σφάλμα βάσης δεδομένων.")
    }
}
