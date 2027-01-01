//! Desktop updates: compare with the latest build on GitHub and install it.
use std::io::Read;
use std::sync::Mutex;

const RELEASE: &str = "https://github.com/dmaximboi/cursorh/releases/download/v0.1.0";
pub const VERSION: &str = env!("APP_VERSION");

static LATEST: Mutex<Option<String>> = Mutex::new(None);

fn os() -> &'static str {
    if cfg!(windows) { "windows" } else if cfg!(target_os = "macos") { "macos" } else { "linux" }
}

fn fetch(name: &str, limit: u64) -> Result<Vec<u8>, String> {
    let reply = ureq::get(&format!("{RELEASE}/{name}"))
        .timeout(std::time::Duration::from_secs(120))
        .call()
        .map_err(|_| "Could not reach GitHub. Check your internet.".to_string())?;
    let mut bytes = Vec::new();
    reply.into_reader().take(limit).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
    Ok(bytes)
}

fn parts(version: &str) -> Vec<u32> {
    version.split('.').map(|p| p.parse().unwrap_or(0)).collect()
}

pub fn latest() -> Option<String> {
    LATEST.lock().unwrap().clone()
}

pub fn available() -> bool {
    latest().is_some_and(|v| parts(&v) > parts(VERSION))
}

pub fn check() -> Result<(), String> {
    let text = fetch(&format!("version-{}.txt", os()), 64)?;
    let version = String::from_utf8_lossy(&text).trim().to_string();
    *LATEST.lock().unwrap() = Some(version);
    Ok(())
}

/// Look at start and then every six hours.
pub fn start() {
    std::thread::spawn(|| loop {
        let _ = check();
        std::thread::sleep(std::time::Duration::from_secs(6 * 3600));
    });
}

#[cfg(windows)]
pub fn install() -> Result<(), String> {
    use sha2::{Digest, Sha256};
    use std::os::windows::process::CommandExt;
    let setup = fetch("CURSORH-Setup.exe", 200_000_000)?;
    let sum = fetch("CURSORH-Setup.exe.sha256", 200)?;
    if !String::from_utf8_lossy(&sum).trim().eq_ignore_ascii_case(&hex::encode(Sha256::digest(&setup))) {
        return Err("The download was damaged. Try again.".into());
    }
    let path = std::env::temp_dir().join("CURSORH-Setup.exe");
    std::fs::write(&path, setup).map_err(|e| e.to_string())?;
    // "start" lets Windows show its permission prompt. The installer closes this app.
    std::process::Command::new("cmd")
        .args(["/C", "start", ""])
        .arg(path)
        .arg("/SILENT")
        .creation_flags(0x0800_0000)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// macOS and Linux: open the download page.
#[cfg(not(windows))]
pub fn install() -> Result<(), String> {
    let opener = if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
    std::process::Command::new(opener)
        .arg("https://cursorh.vercel.app/download/desktop")
        .spawn()
        .map_err(|_| "Open cursorh.vercel.app/download/desktop in your browser.".to_string())?;
    Ok(())
}
