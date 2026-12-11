//! HTTP clients use rustls with the ring crypto provider (see Cargo.toml). reqwest is built without a provider of its
//! own, so the process default is installed before the first client; installing twice is harmless.

/// A reqwest client builder, with the ring provider installed as the process default first.
pub fn client_builder() -> reqwest::ClientBuilder {
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    reqwest::Client::builder()
}
