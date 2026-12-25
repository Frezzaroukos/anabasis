//! Ποιος πουλά. Ο νόμος θέλει τα στοιχεία του πριν από κάθε αγορά, στην επιβεβαίωση και στο
//! έντυπο υπαναχώρησης (ν. 2251/1994 άρθρο 3β, π.δ. 131/2003 άρθρο 4). Μπαίνουν στις ρυθμίσεις
//! του server και όχι στον κώδικα, που είναι δημόσιος.

use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Seller {
    pub name: String,
    pub address: String,
    pub phone: String,
    pub vat: String,
    pub gemi: String,
}

impl Seller {
    /// `None` = δεν έχουν γραφτεί. Μισά στοιχεία είναι λάθος ρύθμισης: ο server δεν ξεκινά.
    pub fn resolve(get: impl Fn(&str) -> Option<String>) -> Result<Option<Self>, String> {
        const KEYS: [&str; 5] = ["NAME", "ADDRESS", "PHONE", "VAT", "GEMI"];
        let found = KEYS.map(|key| {
            get(&format!("ANABASIS_SELLER_{key}"))
                .map(|value| value.trim().to_string())
                .filter(|value| !value.is_empty())
        });
        if found.iter().all(Option::is_none) {
            return Ok(None);
        }
        let missing: Vec<_> = KEYS
            .iter()
            .zip(&found)
            .filter(|(_, value)| value.is_none())
            .map(|(key, _)| format!("ANABASIS_SELLER_{key}"))
            .collect();
        if !missing.is_empty() {
            return Err(format!("Λείπουν στοιχεία πωλητή: {}", missing.join(", ")));
        }
        let [name, address, phone, vat, gemi] = found.map(Option::unwrap_or_default);
        Ok(Some(Self {
            name,
            address,
            phone,
            vat,
            gemi,
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_the_details_or_none() {
        let one = |key: &str| (key == "ANABASIS_SELLER_NAME").then(|| "Δοκιμή".to_string());
        let all = |key: &str| Some(format!(" {key} "));
        assert_eq!(Seller::resolve(|_| None), Ok(None));
        assert_eq!(Seller::resolve(|_| Some(" ".into())), Ok(None));
        assert!(Seller::resolve(one)
            .unwrap_err()
            .contains("ANABASIS_SELLER_GEMI"));
        let seller = Seller::resolve(all).unwrap().unwrap();
        assert_eq!(seller.vat, "ANABASIS_SELLER_VAT");
    }
}
