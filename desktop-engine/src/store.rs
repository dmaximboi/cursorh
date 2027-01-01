//! Paired devices, connection history and cursor style, kept in one JSON file.
//! Only token hashes are written, never tokens.
use serde_json::{json, Value};
use std::{path::PathBuf, sync::Mutex};

static DATA: Mutex<Value> = Mutex::new(Value::Null);

fn path() -> PathBuf {
    let base = if cfg!(windows) {
        std::env::var_os("APPDATA").map(PathBuf::from)
    } else if cfg!(target_os = "macos") {
        std::env::var_os("HOME").map(|h| PathBuf::from(h).join("Library/Application Support"))
    } else {
        std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config"))
    };
    base.unwrap_or_else(std::env::temp_dir).join("cursorh").join("desktop.json")
}

fn defaults() -> Value {
    json!({
        "devices": [],
        "history": [],
        "cursor": {"enabled": true, "style": "ring", "color": "#2878f0", "size": 46, "breathe": true},
        "ai": {"enabled": false, "consentAccepted": false, "provider": "gemini", "model": "gemini-helium"},
        "aiLog": [],
        "aiSchedules": []
    })
}

pub fn load() {
    let mut v = defaults();
    if let Ok(saved) = std::fs::read_to_string(path())
        .map_err(|_| ())
        .and_then(|s| serde_json::from_str::<Value>(&s).map_err(|_| ()))
    {
        for key in ["devices", "history", "cursor", "key", "ai", "aiLog", "aiSchedules"] {
            if !saved[key].is_null() {
                v[key] = saved[key].clone();
            }
        }
    }
    *DATA.lock().unwrap() = v;
}

pub fn read() -> Value {
    DATA.lock().unwrap().clone()
}

/// Apply a change in memory and write it to disk.
pub fn update(change: impl FnOnce(&mut Value)) {
    let mut data = DATA.lock().unwrap();
    change(&mut data);
    let file = path();
    if let Some(dir) = file.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let temp = file.with_extension("tmp");
    if std::fs::write(&temp, data.to_string()).is_ok() {
        let _ = std::fs::rename(&temp, &file);
    }
}
