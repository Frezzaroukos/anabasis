//! Τα email που στέλνει η εφαρμογή: κωδικός σύνδεσης, αλλαγή email ή κωδικού, τέλος
//! δοκιμής και υπαναχώρηση.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use lettre::message::{Mailbox, Message, MultiPart};
use lettre::transport::smtp::authentication::Credentials;
use lettre::{Address, AsyncSmtpTransport, AsyncTransport, Tokio1Executor};
use serde::Deserialize;
use time::OffsetDateTime;

use crate::app::{AppState, EmailConfig};
use crate::error::AppError;
use crate::purchase_notice::Purchase;
use crate::seller::Seller;
use crate::util::{iso_in, now_iso, parse_iso};
use crate::withdrawal::Receipt;

const SEND_TIMEOUT: Duration = Duration::from_secs(20);
const MAX_EMAIL_LEN: usize = 254;

/// Στα tests τα email μαζεύονται εδώ αντί να φύγουν.
pub type Outbox = Arc<Mutex<Vec<Mail>>>;

/// Τι μετράει στο ίδιο ημερήσιο όριο με τι.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Code,
    Reset,
    /// «Οι δωρεάν μέρες σου τελειώνουν»: τη μέρα του ανοίγματος θα έφευγαν όλα μαζί.
    Reminder,
    /// Ασφάλεια, υπαναχωρήσεις, διαχειριστής: φεύγουν και όταν τα άλλα έχουν τελειώσει.
    Notice,
}

impl Kind {
    fn as_str(self) -> &'static str {
        match self {
            Self::Code => "code",
            Self::Reset => "reset",
            Self::Reminder => "reminder",
            Self::Notice => "notice",
        }
    }
}

/// Το Gmail κλειδώνει τον αποστολέα στα 500 τη μέρα.
const MAX_PER_DAY: i64 = 480;
const MAX_BEFORE_NOTICES: i64 = 400;
/// Οι υπόλοιπες θέσεις μένουν για όσους έχουν ήδη λογαριασμό: αλλιώς κάποιος που ζητά
/// κωδικούς για άσχετες διευθύνσεις θα τους άφηνε όλους έξω.
const MAX_FOR_STRANGERS: i64 = 250;
const MAX_REMINDERS: i64 = 150;
const MAX_CODES_PER_ADDRESS: i64 = 30;
const MAX_RESETS_PER_ADDRESS: i64 = 5;

#[derive(Debug, Clone)]
pub struct Mail {
    pub kind: Kind,
    pub to: String,
    pub subject: String,
    pub text: String,
    pub html: String,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Lang {
    El,
    #[default]
    #[serde(other)]
    En,
}

impl Lang {
    /// Η γλώσσα που είχε η εφαρμογή την τελευταία φορά που άνοιξε.
    pub fn stored(code: Option<&str>) -> Self {
        match code {
            Some("el") => Self::El,
            _ => Self::En,
        }
    }
}

/// Κανονική μορφή ενός email που μπορεί όντως να λάβει μήνυμα, αλλιώς `None`.
pub fn parse_email(raw: &str) -> Option<String> {
    let email = raw.trim().to_lowercase();
    let has_public_domain = email
        .rsplit_once('@')
        .is_some_and(|(_, domain)| domain.contains('.'));
    (email.len() <= MAX_EMAIL_LEN && has_public_domain && email.parse::<Address>().is_ok())
        .then_some(email)
}

pub async fn send(state: &AppState, cfg: &EmailConfig, mail: Mail) -> Result<(), AppError> {
    let place = take_place(state, &mail).await?;
    let sent = deliver(state, cfg, mail).await;
    if sent.is_err() {
        // Ό,τι δεν έφυγε δεν πιάνει θέση.
        sqlx::query("DELETE FROM sent_mail WHERE rowid = ?")
            .bind(place)
            .execute(&state.pool)
            .await?;
    }
    sent
}

/// Κρατά θέση στο ημερήσιο όριο. Μέτρημα και εγγραφή μαζί, αλλιώς εκατό αιτήματα την ίδια
/// στιγμή θα το περνούσαν όλα.
async fn take_place(state: &AppState, mail: &Mail) -> Result<i64, AppError> {
    let mut tx = state.pool.begin_with("BEGIN IMMEDIATE").await?;
    let (today, of_kind, to_address, is_known): (i64, i64, i64, bool) = sqlx::query_as(
        "SELECT COUNT(*), COALESCE(SUM(kind = ?1), 0),
                COALESCE(SUM(kind = ?1 AND recipient = ?2), 0),
                EXISTS(SELECT 1 FROM accounts WHERE email = ?2)
         FROM sent_mail WHERE created_at > ?3",
    )
    .bind(mail.kind.as_str())
    .bind(&mail.to)
    .bind(iso_in(-time::Duration::days(1)))
    .fetch_one(&mut *tx)
    .await?;
    let fits = match mail.kind {
        Kind::Code if !is_known => today < MAX_FOR_STRANGERS && to_address < MAX_CODES_PER_ADDRESS,
        Kind::Code => today < MAX_BEFORE_NOTICES && to_address < MAX_CODES_PER_ADDRESS,
        Kind::Reset => today < MAX_BEFORE_NOTICES && to_address < MAX_RESETS_PER_ADDRESS,
        Kind::Reminder => today < MAX_BEFORE_NOTICES && of_kind < MAX_REMINDERS,
        Kind::Notice => today < MAX_PER_DAY,
    };
    if !fits {
        tracing::warn!(
            kind = mail.kind.as_str(),
            today,
            to_address,
            "daily mail limit reached"
        );
        return Err(AppError::too_many_codes());
    }
    let place = sqlx::query("INSERT INTO sent_mail (kind, recipient, created_at) VALUES (?, ?, ?)")
        .bind(mail.kind.as_str())
        .bind(&mail.to)
        .bind(now_iso())
        .execute(&mut *tx)
        .await?
        .last_insert_rowid();
    tx.commit().await?;
    Ok(place)
}

async fn deliver(state: &AppState, cfg: &EmailConfig, mail: Mail) -> Result<(), AppError> {
    if let Some(outbox) = &state.outbox {
        outbox.lock().expect("outbox lock").push(mail);
        return Ok(());
    }

    let from: Mailbox = cfg
        .from
        .parse()
        .map_err(|_| AppError::internal("Άκυρο SMTP from address."))?;
    let to: Mailbox = mail
        .to
        .parse()
        .map_err(|_| AppError::bad_request("invalid_email", "Μη έγκυρο email."))?;
    let message = Message::builder()
        .from(from)
        .to(to)
        .subject(mail.subject)
        .multipart(MultiPart::alternative_plain_html(mail.text, mail.html))
        .map_err(|e| AppError::internal(format!("Αποτυχία σύνθεσης email: {e}")))?;

    let delivery = build_mailer(cfg)?.send(message).await;
    delivery.map(|_| ()).map_err(|err| {
        tracing::error!(error = %err, "email delivery failed");
        AppError::email_send_failed()
    })
}

/// Η θύρα 465 θέλει TLS από την αρχή (SMTPS)· οι υπόλοιπες STARTTLS.
fn uses_implicit_tls(port: u16) -> bool {
    port == 465
}

fn build_mailer(cfg: &EmailConfig) -> Result<AsyncSmtpTransport<Tokio1Executor>, AppError> {
    let builder = if uses_implicit_tls(cfg.port) {
        AsyncSmtpTransport::<Tokio1Executor>::relay(&cfg.host)
    } else {
        AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(&cfg.host)
    }
    .map_err(|e| AppError::internal(format!("SMTP relay error: {e}")))?;

    Ok(builder
        .port(cfg.port)
        .credentials(Credentials::new(cfg.username.clone(), cfg.password.clone()))
        .timeout(Some(SEND_TIMEOUT))
        .build())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CodeFor {
    SignIn,
    NewEmail,
    /// Κάτι που δεν γυρίζει πίσω, σε λογαριασμό χωρίς κωδικό πρόσβασης.
    Confirm,
}

impl CodeFor {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::SignIn => "sign_in",
            Self::NewEmail => "new_email",
            Self::Confirm => "confirm",
        }
    }
}

/// Ο κωδικός μπαίνει και στο θέμα: φαίνεται στην ειδοποίηση χωρίς να ανοίξει το email.
pub fn code(to: &str, code: &str, purpose: CodeFor, lang: Lang) -> Mail {
    let shown = format!("{} {}", &code[..3], &code[3..]);
    let (subject, title, intro, ignore) = match (lang, purpose) {
        (Lang::En, CodeFor::NewEmail) => (
            format!("{shown} confirms your new email"),
            "Confirm your new email",
            "Type it in Anabasis. It works for 10 minutes. After that you sign in with this address.",
            "If you didn't ask for it, ignore this email. Nothing changes without the code.",
        ),
        (Lang::El, CodeFor::NewEmail) => (
            format!("{shown}: επιβεβαίωση του νέου σου email"),
            "Επιβεβαίωσε το νέο σου email",
            "Γράψε τον κωδικό στο Anabasis. Ισχύει για 10 λεπτά. Μετά μπαίνεις με αυτή τη διεύθυνση.",
            "Αν δεν τον ζήτησες εσύ, αγνόησε το μήνυμα. Χωρίς τον κωδικό δεν αλλάζει τίποτα.",
        ),
        (Lang::En, CodeFor::Confirm) => (
            format!("{shown} confirms it's you"),
            "Confirm it's you",
            "Someone who is signed in to your account wants to change its password or email, or to \
             delete it. Type the code only if it's you. It works for 10 minutes.",
            "Not you? Don't give the code to anyone. Open Anabasis, then Email, password and devices, \
             and log out the devices you don't know.",
        ),
        (Lang::El, CodeFor::Confirm) => (
            format!("{shown}: επιβεβαίωσε ότι είσαι εσύ"),
            "Επιβεβαίωσε ότι είσαι εσύ",
            "Κάποιος που είναι συνδεδεμένος στον λογαριασμό σου θέλει να αλλάξει κωδικό ή email, ή να \
             τον διαγράψει. Γράψε τον κωδικό μόνο αν είσαι εσύ. Ισχύει για 10 λεπτά.",
            "Δεν είσαι εσύ; Μην τον δώσεις σε κανέναν. Άνοιξε το Anabasis, μετά «Email, κωδικός και \
             συσκευές», και αποσύνδεσε όποια συσκευή δεν ξέρεις.",
        ),
        (Lang::En, CodeFor::SignIn) => (
            format!("{shown} is your Anabasis code"),
            "Your sign-in code",
            "Type it in Anabasis. It works for 10 minutes.",
            "If you didn't ask for it, ignore this email. Nobody can sign in without the code.",
        ),
        (Lang::El, CodeFor::SignIn) => (
            format!("{shown}: ο κωδικός σου για το Anabasis"),
            "Ο κωδικός σύνδεσής σου",
            "Γράψε τον στο Anabasis. Ισχύει για 10 λεπτά.",
            "Αν δεν τον ζήτησες εσύ, αγνόησε το μήνυμα. Κανείς δεν μπαίνει χωρίς τον κωδικό.",
        ),
    };
    Mail {
        kind: Kind::Code,
        to: to.to_string(),
        subject,
        text: format!("{title}: {shown}\n\n{intro}\n\n{ignore}\n"),
        html: layout(
            title,
            &format!(
                "{}<p style=\"margin:0 0 24px;padding:18px 0;border-radius:14px;background:#f3edff;\
                 text-align:center;font:700 34px/1 ui-monospace,Menlo,Consolas,monospace;\
                 letter-spacing:6px;color:#3b1a86\">{shown}</p>",
                paragraph(intro)
            ),
            ignore,
        ),
    }
}

/// Το token μένει στο fragment (#), άρα δεν γράφεται ποτέ σε access log.
pub fn password_reset(cfg: &EmailConfig, to: &str, token: &str, lang: Lang) -> Mail {
    let link = format!(
        "{}/reset-password#reset={token}",
        cfg.public_url.trim_end_matches('/')
    );
    let (subject, title, intro, button, ignore) = match lang {
        Lang::En => (
            "Choose a new Anabasis password",
            "Choose a new password",
            "The link works once, for 30 minutes.",
            "Choose password",
            "If you didn't ask for it, ignore this email. Your current password stays the same.",
        ),
        Lang::El => (
            "Νέος κωδικός για το Anabasis",
            "Διάλεξε νέο κωδικό",
            "Ο σύνδεσμος ισχύει για μία χρήση και 30 λεπτά.",
            "Νέος κωδικός",
            "Αν δεν το ζήτησες εσύ, αγνόησε το μήνυμα. Ο τωρινός σου κωδικός δεν αλλάζει.",
        ),
    };
    Mail {
        kind: Kind::Reset,
        to: to.to_string(),
        subject: subject.to_string(),
        text: format!("{title}\n\n{intro}\n{link}\n\n{ignore}\n"),
        html: layout(
            title,
            &format!("{}{}", paragraph(intro), link_button(&link, button)),
            ignore,
        ),
    }
}

/// Όποιος μπήκε σε ξένη συσκευή δεν βάζει κωδικό χωρίς να το μάθει ο κάτοχος.
pub fn password_changed(to: &str, lang: Lang) -> Mail {
    let (subject, body, footer) = match lang {
        Lang::En => (
            "Your Anabasis password changed",
            "Your other devices were logged out.",
            "Wasn't it you? Choose a new password from the login page, with “Forgot your password?”, or \
             write to contact@axonos.dev.",
        ),
        Lang::El => (
            "Ο κωδικός σου στο Anabasis άλλαξε",
            "Οι άλλες συσκευές σου αποσυνδέθηκαν.",
            "Δεν το έκανες εσύ; Βάλε νέο κωδικό από τη σελίδα σύνδεσης, με το «Ξέχασες τον κωδικό σου;», ή \
             γράψε μας στο contact@axonos.dev.",
        ),
    };
    Mail {
        kind: Kind::Notice,
        to: to.to_string(),
        subject: subject.to_string(),
        text: format!("{subject}\n\n{body}\n\n{footer}\n"),
        html: layout(subject, &paragraph(body), footer),
    }
}

/// Στον παλιό κάτοχο της διεύθυνσης, για να το μάθει αν δεν το έκανε ο ίδιος.
pub fn email_changed(to: &str, lang: Lang) -> Mail {
    let (subject, body, footer) = match lang {
        Lang::En => (
            "Your Anabasis email changed",
            "From now on you sign in with your new address.",
            "Wasn't it you? Write to contact@axonos.dev from this address and we will undo it.",
        ),
        Lang::El => (
            "Το email σου στο Anabasis άλλαξε",
            "Από εδώ και πέρα μπαίνεις με τη νέα σου διεύθυνση.",
            "Δεν το έκανες εσύ; Γράψε μας από αυτή τη διεύθυνση στο contact@axonos.dev και το αναιρούμε.",
        ),
    };
    Mail {
        kind: Kind::Notice,
        to: to.to_string(),
        subject: subject.to_string(),
        text: format!("{subject}\n\n{body}\n\n{footer}\n"),
        html: layout(subject, &paragraph(body), footer),
    }
}

/// Μία φορά, λίγο πριν τελειώσουν οι δωρεάν μέρες.
pub fn trial_ending(cfg: &EmailConfig, to: &str, ends: OffsetDateTime, lang: Lang) -> Mail {
    let link = format!("{}/plans", cfg.public_url.trim_end_matches('/'));
    let day = format!("{}/{}", ends.day(), u8::from(ends.month()));
    let (subject, body, button, footer) = match lang {
        Lang::En => (
            format!("Your free days end on {day}"),
            "To keep logging after that, pick a plan. If you don't, you are not charged anything. \
             Everything you wrote stays yours, and you can download it whenever you like.",
            "See the plans",
            "We send this once. Questions: contact@axonos.dev",
        ),
        Lang::El => (
            format!("Οι δωρεάν μέρες σου τελειώνουν στις {day}"),
            "Για να συνεχίσεις να γράφεις μετά, διάλεξε πακέτο. Αν δεν διαλέξεις, δεν χρεώνεσαι \
             τίποτα. Όσα έγραψες μένουν δικά σου και τα κατεβάζεις όποτε θέλεις.",
            "Δες τα πακέτα",
            "Το στέλνουμε μία φορά. Ερωτήσεις: contact@axonos.dev",
        ),
    };
    Mail {
        kind: Kind::Reminder,
        to: to.to_string(),
        text: format!("{subject}\n\n{body}\n{link}\n\n{footer}\n"),
        html: layout(
            &subject,
            &format!("{}{}", paragraph(body), link_button(&link, button)),
            footer,
        ),
        subject,
    }
}

/// Βεβαίωση παραλαβής: το περιεχόμενο της δήλωσης, η ημερομηνία και η ώρα της.
pub fn withdrawal_receipt(receipt: &Receipt, confirmed: bool, lang: Lang) -> Mail {
    let (subject, title, intro, stopped, not_you, footer) = match lang {
        Lang::En => (
            "Withdrawal received",
            "We received your withdrawal",
            "You have withdrawn from your Anabasis purchase. We will refund the full amount to \
             the original payment method within 14 days.",
            "Your subscription will not charge you again.",
            "Sent by someone else? Turn renewal back on under Settings → Account, and write to us.",
            "Keep this email as proof. Questions: contact@axonos.dev",
        ),
        Lang::El => (
            "Λάβαμε την υπαναχώρησή σου",
            "Λάβαμε την υπαναχώρησή σου",
            "Υπαναχώρησες από την αγορά σου στο Anabasis. Θα επιστρέψουμε ολόκληρο το ποσό στον \
             αρχικό τρόπο πληρωμής μέσα σε 14 ημέρες.",
            "Η συνδρομή σου δεν θα σε χρεώσει ξανά.",
            "Το έστειλε κάποιος άλλος; Άνοιξε ξανά την ανανέωση από Ρυθμίσεις → Λογαριασμός και \
             γράψε μας.",
            "Κράτησε αυτό το μήνυμα ως απόδειξη. Ερωτήσεις: contact@axonos.dev",
        ),
    };
    let mut lines = vec![intro];
    if receipt.subscription_stopped {
        lines.push(stopped);
        lines.extend((!confirmed).then_some(not_you));
    }
    let details = statement(receipt, lang);
    let paragraphs: String = lines.iter().map(|line| paragraph(line)).collect();
    Mail {
        kind: Kind::Notice,
        to: receipt.email.clone(),
        subject: format!("{subject} ({})", receipt.id),
        text: format!(
            "{title}\n\n{}\n\n{}\n\n{footer}\n",
            lines.join("\n\n"),
            as_text(&details)
        ),
        html: layout(title, &format!("{paragraphs}{}", as_html(&details)), footer),
    }
}

/// Τι αγόρασε, πόσο κάνει, πότε ξαναχρεώνεται, πώς σταματά και από ποιον. Τα ζητά ο νόμος σε
/// μορφή που μένει στα χέρια του πελάτη.
pub fn purchase(
    cfg: &EmailConfig,
    to: &str,
    purchase: &Purchase,
    seller: &Seller,
    lang: Lang,
) -> Mail {
    let base = cfg.public_url.trim_end_matches('/');
    let renews = matches!(purchase.plan.as_str(), "monthly" | "yearly");
    let details = purchase_details(purchase, seller, lang);
    let title = match lang {
        Lang::En => "Your Anabasis purchase",
        Lang::El => "Η αγορά σου στο Anabasis",
    };
    let lines = match (lang, renews) {
        (Lang::En, true) => vec![
            format!("The subscription renews until you cancel it. To cancel, open {base}/settings/account and choose “Card, receipts, cancel”. It stays on until the end of the period you paid for."),
            format!("You can change your mind within 14 days, without giving a reason, and get everything back: {base}/withdraw"),
        ],
        (Lang::En, false) => vec![
            "You pay once. Nothing renews.".to_string(),
            format!("You can change your mind within 14 days, without giving a reason, and get everything back: {base}/withdraw"),
        ],
        (Lang::El, true) => vec![
            format!("Η συνδρομή ανανεώνεται μέχρι να την ακυρώσεις. Για να την ακυρώσεις, άνοιξε {base}/settings/account και διάλεξε «Κάρτα, αποδείξεις, ακύρωση». Μένει ενεργή ως το τέλος της περιόδου που πλήρωσες."),
            format!("Μπορείς να αλλάξεις γνώμη μέσα σε 14 ημέρες, χωρίς να εξηγήσεις γιατί, και να πάρεις πίσω όλο το ποσό: {base}/withdraw"),
        ],
        (Lang::El, false) => vec![
            "Πλήρωσες μία φορά. Δεν ανανεώνεται τίποτα.".to_string(),
            format!("Μπορείς να αλλάξεις γνώμη μέσα σε 14 ημέρες, χωρίς να εξηγήσεις γιατί, και να πάρεις πίσω όλο το ποσό: {base}/withdraw"),
        ],
    };
    let footer = match lang {
        Lang::En => format!("The law gives you a legal guarantee that the service matches what we promised, for as long as you have it. The form for changing your mind and the full terms: {base}/legal/refund and {base}/legal/terms. Keep this email."),
        Lang::El => format!("Ο νόμος σου δίνει εγγύηση ότι η υπηρεσία είναι όπως την υποσχεθήκαμε, για όσο την έχεις. Το έντυπο υπαναχώρησης και όλοι οι όροι: {base}/legal/refund και {base}/legal/terms. Κράτησε αυτό το μήνυμα."),
    };
    let paragraphs: String = lines
        .iter()
        .map(|line| paragraph(&escape_html(line)))
        .collect();
    Mail {
        kind: Kind::Notice,
        to: to.to_string(),
        subject: title.to_string(),
        text: format!(
            "{title}\n\n{}\n\n{}\n\n{footer}\n",
            as_text(&details),
            lines.join("\n\n")
        ),
        html: layout(
            title,
            &format!("{}{paragraphs}", as_html(&details)),
            &escape_html(&footer),
        ),
    }
}

fn purchase_details(
    purchase: &Purchase,
    seller: &Seller,
    lang: Lang,
) -> Vec<(&'static str, String)> {
    let greek = lang == Lang::El;
    let pick = |el: &'static str, en: &'static str| if greek { el } else { en };
    let euro = |cents: i64| {
        let amount = format!("{}.{:02}", cents / 100, cents % 100);
        if greek {
            format!("{} €", amount.replace('.', ","))
        } else {
            format!("€{amount}")
        }
    };
    let (plan, per) = match purchase.plan.as_str() {
        "monthly" => (
            pick("Μηνιαία συνδρομή", "Monthly subscription"),
            pick(" τον μήνα", " a month"),
        ),
        "yearly" => (
            pick("Ετήσια συνδρομή", "Yearly subscription"),
            pick(" τον χρόνο", " a year"),
        ),
        _ => (pick("Για πάντα", "Lifetime"), ""),
    };
    let mut rows = vec![
        (pick("Πακέτο", "Plan"), plan.to_string()),
        (
            pick("Τιμή", "Price"),
            format!(
                "{}{per}, {}",
                euro(purchase.price),
                pick("τελική, με κάθε φόρο", "final, all taxes included")
            ),
        ),
    ];
    if let Some(percent) = purchase.percent_off {
        let when = if purchase.every_payment {
            pick("σε κάθε πληρωμή", "on every payment")
        } else {
            pick("στην πρώτη πληρωμή", "on the first payment")
        };
        rows.push((pick("Έκπτωση", "Discount"), format!("{percent}% {when}")));
    }
    rows.push((pick("Πλήρωσες τώρα", "Paid now"), euro(purchase.paid_now)));
    if let Some(day) = purchase.next_charge_at.as_deref().and_then(parse_iso) {
        let label = if purchase.paid_now == 0 {
            pick("Πρώτη χρέωση", "First charge")
        } else {
            pick("Επόμενη χρέωση", "Next charge")
        };
        rows.push((
            label,
            format!("{}/{}/{}", day.day(), u8::from(day.month()), day.year()),
        ));
    }
    rows.push((
        pick("Πωλητής", "Seller"),
        format!(
            "{}, {}, {} {}, {} {}, {} {}, contact@axonos.dev",
            seller.name,
            seller.address,
            pick("τηλ.", "tel."),
            seller.phone,
            pick("ΑΦΜ", "VAT no."),
            seller.vat,
            pick("αρ. ΓΕΜΗ", "GEMI no."),
            seller.gemi
        ),
    ));
    rows
}

/// Η ίδια δήλωση προς τον διαχειριστή, που έχει 14 ημέρες για την επιστροφή.
pub fn withdrawal_notice(admin: &str, receipt: &Receipt, confirmed: bool) -> Mail {
    let title = "Νέα υπαναχώρηση";
    let intro = if confirmed {
        "Κάνε επιστροφή ολόκληρου του ποσού από το Stripe μέσα σε 14 ημέρες και μετά σημείωσέ \
         την ως ολοκληρωμένη στη Διαχείριση."
    } else {
        "Έγινε χωρίς σύνδεση, άρα μπορεί να την έστειλε άλλος. Απάντησε στο email της για να το \
         επιβεβαιώσεις, και μετά κάνε επιστροφή ολόκληρου του ποσού από το Stripe. Έχεις 14 \
         ημέρες."
    };
    let charges = match (receipt.subscription_stopped, confirmed) {
        (true, true) => " Η συνδρομή του σταμάτησε μόνη της.",
        (true, false) => " Η συνδρομή του δεν θα ανανεωθεί.",
        (false, _) => "",
    };
    let intro = format!("{intro}{charges}");
    let details = statement(receipt, Lang::El);
    Mail {
        kind: Kind::Notice,
        to: admin.to_string(),
        subject: format!("{title} {}", receipt.id),
        text: format!("{title}\n\n{intro}\n\n{}\n", as_text(&details)),
        html: layout(title, &as_html(&details), &intro),
    }
}

/// Κάτι που πρέπει να κάνει ο διαχειριστής με το χέρι.
pub fn to_owner(owner: &str, subject: &str, text: &str) -> Mail {
    Mail {
        kind: Kind::Notice,
        to: owner.to_string(),
        subject: format!("Anabasis: {subject}"),
        text: format!("{subject}\n\n{text}\n"),
        html: layout(subject, &paragraph(&escape_html(text)), ""),
    }
}

fn statement(receipt: &Receipt, lang: Lang) -> [(&'static str, String); 5] {
    let labels = match lang {
        Lang::En => ["Reference", "Name", "Email", "Purchase", "Submitted"],
        Lang::El => ["Αριθμός", "Όνομα", "Email", "Αγορά", "Υποβλήθηκε"],
    };
    let plan = match (receipt.plan, lang) {
        ("lifetime", Lang::En) => "Lifetime",
        ("lifetime", Lang::El) => "Για πάντα",
        ("yearly", Lang::En) => "Yearly",
        ("yearly", Lang::El) => "Ετήσια",
        (_, Lang::En) => "Monthly",
        (_, Lang::El) => "Μηνιαία",
    };
    let at = parse_iso(&receipt.created_at).map_or_else(
        || receipt.created_at.clone(),
        |t| {
            format!(
                "{:02}/{:02}/{} {:02}:{:02}:{:02} UTC",
                t.day(),
                u8::from(t.month()),
                t.year(),
                t.hour(),
                t.minute(),
                t.second()
            )
        },
    );
    let values = [
        receipt.id.clone(),
        // Ένα «όνομα» με διεύθυνση μέσα του δεν γίνεται σύνδεσμος σε μήνυμα δικό μας.
        receipt.name.replace('.', ". ").replace(".  ", ". "),
        receipt.email.clone(),
        plan.to_string(),
        at,
    ];
    std::array::from_fn(|i| (labels[i], values[i].clone()))
}

fn as_text(details: &[(&str, String)]) -> String {
    let lines: Vec<String> = details.iter().map(|(k, v)| format!("{k}: {v}")).collect();
    lines.join("\n")
}

fn as_html(details: &[(&str, String)]) -> String {
    let rows: String = details
        .iter()
        .map(|(label, value)| {
            format!(
                "<tr><td style=\"padding:6px 16px 6px 0;color:#6b6480\">{label}</td>\
                 <td style=\"padding:6px 0;color:#1a1328;word-break:break-word\">{}</td></tr>",
                escape_html(value)
            )
        })
        .collect();
    format!(
        "<table style=\"margin:0 0 24px;font-size:14px;border-collapse:collapse\">{rows}</table>"
    )
}

fn paragraph(text: &str) -> String {
    format!("<p style=\"margin:0 0 20px;font-size:16px;line-height:1.5;color:#3d3650\">{text}</p>")
}

fn link_button(link: &str, label: &str) -> String {
    format!(
        "<p style=\"margin:0 0 24px\"><a href=\"{link}\" style=\"display:inline-block;\
         padding:14px 22px;border-radius:12px;background:#6a3df0;color:#fff;\
         font-weight:700;text-decoration:none\">{label}</a></p>\
         <p style=\"margin:0 0 24px;font-size:13px;color:#6b6480;word-break:break-all\">{link}</p>"
    )
}

fn escape_html(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn layout(title: &str, body: &str, footer: &str) -> String {
    format!(
        "<div style=\"background:#faf8ff;padding:32px 16px;\
         font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif\">\
         <div style=\"max-width:440px;margin:0 auto;padding:28px;border-radius:20px;background:#fff\">\
         <p style=\"margin:0 0 20px;font-size:14px;font-weight:700;color:#6a3df0\">Anabasis</p>\
         <h1 style=\"margin:0 0 10px;font-size:22px;line-height:1.25;color:#1a1328\">{title}</h1>\
         {body}\
         <p style=\"margin:0;font-size:13px;line-height:1.5;color:#6b6480\">{footer}</p>\
         </div></div>"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cfg(port: u16) -> EmailConfig {
        EmailConfig {
            host: "smtp.example.com".into(),
            port,
            username: "user@example.com".into(),
            password: "secret".into(),
            from: "Anabasis <user@example.com>".into(),
            public_url: "https://anabasis.axonos.dev/".into(),
        }
    }

    #[test]
    fn port_465_uses_implicit_tls_and_others_starttls() {
        assert!(uses_implicit_tls(465));
        assert!(!uses_implicit_tls(587));
        assert!(build_mailer(&cfg(465)).is_ok());
        assert!(build_mailer(&cfg(587)).is_ok());
    }

    #[test]
    fn only_deliverable_addresses_pass() {
        assert_eq!(
            parse_email("  Athlete@Example.COM ").as_deref(),
            Some("athlete@example.com")
        );
        for bad in [
            "",
            "plain",
            "a@b",
            "@example.com",
            "a@",
            "a b@example.com",
            "a@example.com\nBcc: x@y.com",
        ] {
            assert_eq!(parse_email(bad), None, "{bad:?}");
        }
        assert_eq!(
            parse_email(&format!("{}@example.com", "a".repeat(250))),
            None
        );
    }

    #[test]
    fn the_code_is_in_the_subject_in_both_languages() {
        let en = code("a@b.gr", "012345", CodeFor::SignIn, Lang::En);
        assert_eq!(en.subject, "012 345 is your Anabasis code");
        assert!(en.text.contains("012 345") && en.html.contains("012 345"));
        let el = code("a@b.gr", "012345", CodeFor::SignIn, Lang::El);
        assert!(el.subject.starts_with("012 345") && el.text.contains("10 λεπτά"));
    }

    #[test]
    fn reset_link_keeps_the_token_out_of_the_query_string() {
        let mail = password_reset(&cfg(587), "a@b.gr", "tok", Lang::En);
        assert!(mail
            .text
            .contains("https://anabasis.axonos.dev/reset-password#reset=tok"));
    }

    #[test]
    fn withdrawal_receipt_states_what_was_declared_and_when() {
        let receipt = Receipt {
            id: "W-1234ABCD".into(),
            name: "Άννα \"Παπά\" & Σία".into(),
            email: "anna@example.com".into(),
            plan: "lifetime",
            created_at: "2026-12-23T09:05:07.123Z".into(),
            emailed: false,
            subscription_stopped: false,
        };
        let el = withdrawal_receipt(&receipt, true, Lang::El);
        assert_eq!(el.to, "anna@example.com");
        for part in [
            "W-1234ABCD",
            "Άννα \"Παπά\" & Σία",
            "anna@example.com",
            "Για πάντα",
            "23/12/2026 09:05:07 UTC",
        ] {
            assert!(el.text.contains(part), "{part}");
        }
        assert!(el.html.contains("Άννα &quot;Παπά&quot; &amp; Σία"));
        assert!(withdrawal_receipt(&receipt, true, Lang::En)
            .text
            .contains("Purchase: Lifetime"));
    }

    #[test]
    fn unknown_language_falls_back_to_english() {
        assert_eq!(serde_json::from_str::<Lang>("\"el\"").unwrap(), Lang::El);
        assert_eq!(serde_json::from_str::<Lang>("\"de\"").unwrap(), Lang::En);
    }
}
