//! What is playing on Linux, read through `playerctl` (the MPRIS standard).
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::io::Read;

pub fn start() {
    std::thread::spawn(|| {
        // Art is fetched once per address, not on every check.
        let mut art = (String::new(), None::<String>);
        loop {
            std::thread::sleep(std::time::Duration::from_millis(1500));
            if !crate::phone_connected() {
                continue;
            }
            let format = "{{status}}\u{1f}{{title}}\u{1f}{{mpris:artUrl}}";
            let Ok(out) = std::process::Command::new("playerctl")
                .args(["metadata", "--format", format])
                .output()
            else {
                return; // playerctl is not installed
            };
            let text = String::from_utf8_lossy(&out.stdout);
            let fields: Vec<&str> = text.trim_end().split('\u{1f}').collect();
            if !out.status.success() || fields.len() != 3 {
                crate::set_media(Value::Null);
                continue;
            }
            if art.0 != fields[2] {
                art = (fields[2].to_string(), picture(fields[2]));
            }
            crate::set_media(json!({
                "title": fields[1],
                "kind": if art.1.is_some() { "audio" } else { "video" },
                "playing": fields[0] == "Playing",
                "muted": false,
                "volume": 0,
                "thumbnailDataUrl": art.1,
            }));
        }
    });
}

/// Only web addresses and image files are read; anything else is ignored.
fn picture(url: &str) -> Option<String> {
    let mut bytes = Vec::new();
    if let Some(path) = url.strip_prefix("file://") {
        std::fs::File::open(path).ok()?.take(1_500_001).read_to_end(&mut bytes).ok()?;
    } else if url.starts_with("https://") {
        let reply = ureq::get(url).timeout(std::time::Duration::from_secs(5)).call().ok()?;
        reply.into_reader().take(1_500_001).read_to_end(&mut bytes).ok()?;
    }
    let kind = match bytes.get(..4)? {
        [0xFF, 0xD8, ..] => "image/jpeg",
        [0x89, b'P', b'N', b'G'] => "image/png",
        [b'R', b'I', b'F', b'F'] => "image/webp",
        _ => return None,
    };
    (bytes.len() <= 1_500_000).then(|| format!("data:{kind};base64,{}", STANDARD.encode(bytes)))
}
