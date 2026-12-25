use std::net::SocketAddr;
use std::path::PathBuf;
use std::time::Duration;

use tokio::signal::unix::{signal, SignalKind};

use anabasis_api::app::{build_state, default_db_path, router, EmailConfig, GoogleOAuthConfig};
use anabasis_api::db::forget_expired;
use anabasis_api::util::now;
use anabasis_api::{billing, purchase_notice, trial_notice, withdrawal};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()),
        )
        .init();

    let db_path = std::env::var("ANABASIS_DB_PATH")
        .map(PathBuf::from)
        .unwrap_or_else(|_| default_db_path());
    let port: u16 = std::env::var("ANABASIS_API_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(8121);
    let admin_email = std::env::var("ANABASIS_ADMIN_EMAIL").ok();

    // Σύνδεση με Google μόνο όταν έχουν οριστεί ΚΑΙ τα δύο.
    let google_client_id = std::env::var("ANABASIS_GOOGLE_CLIENT_ID").ok();
    let google_client_secret = std::env::var("ANABASIS_GOOGLE_CLIENT_SECRET").ok();
    let google_oauth = match (google_client_id, google_client_secret) {
        (Some(client_id), Some(client_secret))
            if !client_id.trim().is_empty() && !client_secret.trim().is_empty() =>
        {
            Some(GoogleOAuthConfig::new(
                client_id,
                client_secret,
                std::env::var("ANABASIS_PUBLIC_URL")
                    .unwrap_or_else(|_| "https://anabasis.axonos.dev".to_string()),
            ))
        }
        _ => None,
    };

    /*
     * Email (κωδικός σύνδεσης, αλλαγή κωδικού). Δέχεται ΚΑΙ τα ANABASIS_SMTP_* ΚΑΙ
     * τα generic SMTP_* (axonos email.env), ώστε ένα EnvironmentFile= να αρκεί χωρίς
     * αντιγραφή secrets εδώ (βλ. EmailConfig::resolve).
     */
    let email = EmailConfig::resolve(|k| std::env::var(k).ok());

    /*
     * Default 127.0.0.1: μπροστά κάθεται ΠΑΝΤΑ το cloudflared (ίδιο host) —
     * bind σε 0.0.0.0 εξέθετε το API σε LAN/tailnet ΧΩΡΙΣ το rate limiting
     * του tunnel (και με πλαστογραφήσιμο CF-Connecting-IP). Override μόνο
     * συνειδητά μέσω ANABASIS_BIND.
     */
    let bind_ip: std::net::IpAddr = std::env::var("ANABASIS_BIND")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or_else(|| std::net::IpAddr::from([127, 0, 0, 1]));

    let mut state = build_state(db_path, admin_email, google_oauth, email).await?;
    state.trust_cf_ip = std::env::var("ANABASIS_TRUST_CF_IP")
        .ok()
        .and_then(|v| match v.trim().to_ascii_lowercase().as_str() {
            "1" | "true" | "yes" => Some(true),
            "0" | "false" | "no" => Some(false),
            _ => None,
        })
        .unwrap_or_else(|| bind_ip.is_loopback());
    if !bind_ip.is_loopback() && state.trust_cf_ip {
        tracing::warn!(
            %bind_ip,
            "ANABASIS_TRUST_CF_IP is enabled on a non-loopback bind; only do this behind a trusted proxy"
        );
    }
    if let Some(mut billing) = state.billing.take() {
        let configured = billing.plans.len();
        billing.check_prices(&state).await;
        let sold = billing.plans.len();
        state.billing = Some(billing);
        // Όποιος έχει πληρώσει δεν επηρεάζεται, αλλά κανείς νέος δεν μπορεί να αγοράσει.
        if sold < configured && state.access.plans_from.has_come(now()) {
            let problem = format!("Στο Stripe ταιριάζουν {sold} από τα {configured} πακέτα. Τα υπόλοιπα δεν πωλούνται.");
            billing::tell_owner(&state, "Οι τιμές δεν ταιριάζουν", &problem).await;
        }
    }
    if state.access.require_plan && state.access.plans_from.has_come(now()) {
        let missing = match (&state.billing, &state.seller) {
            (None, _) => Some("Λείπουν οι ρυθμίσεις του Stripe"),
            (_, None) => Some("Λείπουν τα στοιχεία του πωλητή (ANABASIS_SELLER_…)"),
            _ => None,
        };
        if let Some(problem) = missing {
            let text = format!(
                "{problem}. Οι συνδρομές έχουν ανοίξει, αλλά κανείς δεν μπορεί να αγοράσει."
            );
            billing::tell_owner(&state, "Δεν γίνεται καμία αγορά", &text).await;
        }
    }
    tracing::info!(access = ?state.access, "who can use the app");
    let hourly_state = state.clone();
    tokio::spawn(async move {
        let mut hourly = tokio::time::interval(Duration::from_secs(3600));
        loop {
            hourly.tick().await;
            if let Err(err) = forget_expired(&hourly_state.pool).await {
                tracing::warn!(%err, "could not delete expired rows");
            }
            for result in [
                billing::catch_up(&hourly_state).await,
                billing::refresh_overdue(&hourly_state).await,
                withdrawal::retry_stopping(&hourly_state).await,
                purchase_notice::send_due(&hourly_state).await.map(|_| ()),
            ] {
                if let Err(err) = result {
                    tracing::warn!(?err, "could not catch up with stripe");
                }
            }
            match trial_notice::send_due(&hourly_state).await {
                Ok(0) => {}
                Ok(sent) => tracing::info!(sent, "trial notices sent"),
                Err(err) => tracing::warn!(?err, "could not send trial notices"),
            }
        }
    });
    let app = router(state);

    let addr = SocketAddr::from((bind_ip, port));
    let listener = tokio::net::TcpListener::bind(addr).await?;
    tracing::info!(%addr, "anabasis-api listening");

    let server = axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(stop_signal());

    // Όσα αιτήματα τρέχουν τελειώνουν (ένα push δεν κόβεται στη μέση ενός restart),
    // αλλά καμία κρεμασμένη σύνδεση δεν κρατά τον server πάνω από δέκα δευτερόλεπτα.
    tokio::select! {
        result = server => result?,
        () = async { stop_signal().await; tokio::time::sleep(Duration::from_secs(10)).await } => {
            tracing::warn!("shutdown timed out, closing the remaining connections");
        }
    }
    Ok(())
}

async fn stop_signal() {
    let mut terminate = signal(SignalKind::terminate()).expect("SIGTERM handler");
    tokio::select! {
        _ = terminate.recv() => {}
        _ = tokio::signal::ctrl_c() => {}
    }
}
