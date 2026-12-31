//! Encrypted channel between phone and PC.
//! X25519 (a one-off key pair plus this PC's long-term key), HKDF-SHA256 and
//! ChaCha20-Poly1305. The PC commits to its random number before seeing the
//! phone's, so the six-digit check code cannot be steered by someone in between.
use crate::store;
use axum::extract::ws::{Message, WebSocket};
use chacha20poly1305::{aead::Aead, ChaCha20Poly1305, KeyInit, Nonce};
use hkdf::Hkdf;
use rand::RngCore;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use x25519_dalek::{PublicKey, StaticSecret};

fn random<const N: usize>() -> [u8; N] {
    let mut b = [0u8; N];
    rand::thread_rng().fill_bytes(&mut b);
    b
}

fn identity() -> StaticSecret {
    let saved = store::read()["key"]
        .as_str()
        .and_then(|k| hex::decode(k).ok())
        .and_then(|k| <[u8; 32]>::try_from(k).ok());
    let bytes = saved.unwrap_or_else(|| {
        let fresh = random::<32>();
        store::update(|data| data["key"] = json!(hex::encode(fresh)));
        fresh
    });
    StaticSecret::from(bytes)
}

/// Shown to the phone through the QR code.
pub fn public_key() -> String {
    hex::encode(PublicKey::from(&identity()).as_bytes())
}

fn sha(parts: &[&[u8]]) -> [u8; 32] {
    let mut h = Sha256::new();
    for p in parts {
        h.update(p);
    }
    h.finalize().into()
}

fn nonce(n: u64) -> Nonce {
    let mut b = [0u8; 12];
    b[4..].copy_from_slice(&n.to_be_bytes());
    b.into()
}

pub struct Channel {
    socket: WebSocket,
    seal: ChaCha20Poly1305,
    open: ChaCha20Poly1305,
    sent: u64,
    received: u64,
    /// The same six digits appear on the phone.
    pub code: String,
}

async fn plain(socket: &mut WebSocket, kind: &str) -> Option<Value> {
    let wait = std::time::Duration::from_secs(10);
    let Ok(Some(Ok(Message::Text(t)))) = tokio::time::timeout(wait, socket.recv()).await else {
        return None;
    };
    serde_json::from_str::<Value>(&t).ok().filter(|v| v["type"] == kind)
}

fn bytes32(v: &Value) -> Option<[u8; 32]> {
    hex::decode(v.as_str()?).ok()?.try_into().ok()
}

impl Channel {
    pub async fn accept(mut socket: WebSocket) -> Option<Channel> {
        let phone = bytes32(&plain(&mut socket, "hello").await?["e"])?;
        let long = identity();
        let once = StaticSecret::from(random::<32>());
        let long_pub = PublicKey::from(&long).to_bytes();
        let once_pub = PublicKey::from(&once).to_bytes();
        let mine = random::<32>();
        let commit = sha(&[b"commit", &mine, &long_pub, &once_pub, &phone]);
        let hello = json!({"type":"hello","s":hex::encode(long_pub),"e":hex::encode(once_pub),"c":hex::encode(commit)});
        socket.send(Message::Text(hello.to_string())).await.ok()?;
        let theirs = bytes32(&plain(&mut socket, "nonce").await?["n"])?;
        let reveal = json!({"type":"nonce","n":hex::encode(mine)});
        socket.send(Message::Text(reveal.to_string())).await.ok()?;

        let phone_key = PublicKey::from(phone);
        let a = once.diffie_hellman(&phone_key);
        let b = long.diffie_hellman(&phone_key);
        if !a.was_contributory() || !b.was_contributory() {
            return None;
        }
        let transcript = sha(&[&phone, &long_pub, &once_pub, &theirs, &mine]);
        let secret = [a.as_bytes().as_slice(), b.as_bytes().as_slice()].concat();
        let mut keys = [0u8; 64];
        Hkdf::<Sha256>::new(Some(&transcript), &secret)
            .expand(b"cursorh1", &mut keys)
            .ok()?;
        let check = sha(&[b"code", &transcript]);
        let code = u32::from_be_bytes(check[..4].try_into().ok()?) % 1_000_000;
        Some(Channel {
            socket,
            open: ChaCha20Poly1305::new_from_slice(&keys[..32]).ok()?,
            seal: ChaCha20Poly1305::new_from_slice(&keys[32..]).ok()?,
            sent: 0,
            received: 0,
            code: format!("{code:06}"),
        })
    }

    /// Decrypted text messages. Anything unencrypted or altered ends the link.
    pub async fn recv(&mut self) -> Option<Result<Message, axum::Error>> {
        loop {
            return match self.socket.recv().await? {
                Ok(Message::Binary(data)) => {
                    let text = self.open.decrypt(&nonce(self.received), data.as_slice()).ok()?;
                    self.received += 1;
                    Some(Ok(Message::Text(String::from_utf8(text).ok()?)))
                }
                Ok(Message::Ping(_) | Message::Pong(_)) => continue,
                Ok(Message::Text(_)) => None,
                other => Some(other),
            };
        }
    }

    pub async fn send(&mut self, message: Message) -> Result<(), axum::Error> {
        let Message::Text(text) = message else {
            return self.socket.send(message).await;
        };
        let Ok(data) = self.seal.encrypt(&nonce(self.sent), text.as_bytes()) else {
            return Ok(());
        };
        self.sent += 1;
        self.socket.send(Message::Binary(data)).await
    }

    pub async fn close(self) -> Result<(), axum::Error> {
        self.socket.close().await
    }
}
