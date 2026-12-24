//! Από ποιο δίκτυο έρχεται ένα αίτημα, για τα όρια.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};

use axum::extract::{ConnectInfo, FromRequestParts};
use axum::http::request::Parts;
use axum::http::{Extensions, HeaderMap};

use crate::app::AppState;

/// `CF-Connecting-IP` πίσω από το cloudflared, αλλιώς η διεύθυνση της σύνδεσης. Χωρίς
/// καμία, κοινός κουβάς.
pub fn client(headers: &HeaderMap, extensions: &Extensions, trust_cf_ip: bool) -> IpAddr {
    let forwarded = || {
        let value = headers.get("cf-connecting-ip")?.to_str().ok()?;
        value.trim().parse::<IpAddr>().ok()
    };
    let peer = || Some(extensions.get::<ConnectInfo<SocketAddr>>()?.0.ip());
    let ip = trust_cf_ip
        .then(forwarded)
        .flatten()
        .or_else(peer)
        .unwrap_or(IpAddr::V4(Ipv4Addr::UNSPECIFIED));
    prefix(ip, 64)
}

/// Μία συνδρομή IPv6 έχει ολόκληρο /64 (και ένας πάροχος δίνει εύκολα /48): ανά διεύθυνση,
/// κανένα όριο δεν θα έπιανε.
fn prefix(ip: IpAddr, bits: u32) -> IpAddr {
    match ip.to_canonical() {
        IpAddr::V6(v6) => IpAddr::V6(Ipv6Addr::from_bits(
            v6.to_bits() & (u128::MAX << (128 - bits)),
        )),
        v4 => v4,
    }
}

/// Το δίκτυο ενός αιτήματος, όπως γράφεται στη βάση.
pub struct Network {
    pub home: String,
    /// Το ευρύτερο /48 ενός IPv6.
    pub provider: Option<String>,
}

impl Network {
    fn of(ip: IpAddr) -> Self {
        Self {
            home: ip.to_string(),
            provider: ip.is_ipv6().then(|| prefix(ip, 48).to_string()),
        }
    }
}

impl FromRequestParts<AppState> for Network {
    type Rejection = std::convert::Infallible;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let ip = client(&parts.headers, &parts.extensions, state.trust_cf_ip);
        Ok(Self::of(ip))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_home_is_one_ipv4_or_one_ipv6_64() {
        let home = |raw: &str| prefix(raw.parse().unwrap(), 64);
        assert_eq!(home("203.0.113.7"), home("::ffff:203.0.113.7"));
        assert_ne!(home("203.0.113.7"), home("203.0.113.8"));
        assert_eq!(home("2001:db8:1:2::1"), home("2001:db8:1:2:ffff::9"));
        assert_ne!(home("2001:db8:1:2::1"), home("2001:db8:1:3::1"));
    }

    #[test]
    fn the_provider_is_the_wider_ipv6_block() {
        let network = |raw: &str| Network::of(prefix(raw.parse().unwrap(), 64));
        let (a, b) = (network("2001:db8:1:2::1"), network("2001:db8:1:9::1"));
        assert_ne!(a.home, b.home);
        assert_eq!(a.provider, b.provider);
        assert_ne!(a.provider, network("2001:db8:2:2::1").provider);
        assert_eq!(network("203.0.113.7").provider, None);
    }
}
