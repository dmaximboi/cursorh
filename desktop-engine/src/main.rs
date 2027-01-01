#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

mod agent;
#[cfg(windows)]
mod arrow;
#[cfg(windows)]
mod media;
#[cfg(target_os = "linux")]
mod media_linux;
#[cfg(windows)]
mod overlay;
mod secure;
mod store;
mod update;

use axum::{
    extract::{
        ConnectInfo, Request,
        ws::{Message, WebSocket, WebSocketUpgrade},
        State,
    },
    http::{header, Method, StatusCode},
    middleware::{self, Next},
    response::{Html, IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use enigo::{Axis, Button, Coordinate, Direction, Enigo, Key, Keyboard, Mouse, Settings};
use qrcode::{render::svg, render::unicode, QrCode};
use rand::{Rng, RngCore};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    net::{IpAddr, SocketAddr},
    process::Command,
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc, Mutex as StdMutex,
    },
};
use tokio::sync::Mutex;
use tower_http::cors::{Any, CorsLayer};

const PORT: u16 = 47832;
const PROTOCOL: &str = "1.0.0";
const LOGO_SVG: &str = include_str!("../../public/cursorh-logo-white.svg");

#[derive(Clone)]
struct Device {
    name: String,
    platform: String,
    token_hash: String,
    connected: bool,
    authenticated: bool,
    links: u32,
}

static CONNECTED: AtomicUsize = AtomicUsize::new(0);

/// The latest "now playing", with a number that grows on each change.
static MEDIA: StdMutex<(u64, Value)> = StdMutex::new((0, Value::Null));

#[cfg_attr(target_os = "macos", allow(dead_code))]
pub fn set_media(state: Value) {
    let mut media = MEDIA.lock().unwrap();
    if media.1 != state {
        *media = (media.0 + 1, state);
    }
}

#[cfg_attr(not(windows), allow(dead_code))]
pub fn phone_connected() -> bool {
    CONNECTED.load(Ordering::Relaxed) > 0
}

struct Session {
    id: String,
    pin: String,
    pin_hash: String,
    pin_expires: u64,
    attempts: u8,
    host_name: String,
    host_os: String,
    expires: u64,
    consumed: bool,
    qr_payload: String,
    devices: HashMap<String, Device>,
}

struct AppState {
    sessions: Mutex<HashMap<String, Session>>,
    active_session_id: Mutex<String>,
    input: Arc<StdMutex<Enigo>>,
    agent: Arc<agent::AgentManager>,
    host_info: Value,
    local_ips: Vec<String>,
}

fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis() as u64
}

fn random_hex(n: usize) -> String {
    let mut b = vec![0u8; n];
    rand::thread_rng().fill_bytes(&mut b);
    hex::encode(b)
}

fn hash(s: &str) -> String {
    hex::encode(Sha256::digest(s.as_bytes()))
}

fn secure_eq(a: &str, b: &str) -> bool {
    let aa = a.as_bytes();
    let bb = b.as_bytes();
    if aa.len() != bb.len() {
        return false;
    }
    let mut x = 0u8;
    for i in 0..aa.len() {
        x |= aa[i] ^ bb[i];
    }
    x == 0
}

fn ip_priority(ip: &str) -> u8 {
    // Prefer standard home/office LAN Wi-Fi/Ethernet subnets over VPN/Docker/WSL virtual bridges.
    if ip.starts_with("192.168.") {
        0
    } else if ip.starts_with("10.") {
        1
    } else if ip.starts_with("172.") {
        let second = ip
            .split('.')
            .nth(1)
            .and_then(|s| s.parse::<u8>().ok())
            .unwrap_or(0);
        if (16..=31).contains(&second) {
            2
        } else {
            3
        }
    } else {
        4
    }
}

fn collect_local_ips() -> Vec<String> {
    let mut ips: Vec<String> = Vec::new();
    if let Ok(list) = local_ip_address::list_afinet_netifas() {
        for (_name, addr) in list {
            if let IpAddr::V4(v4) = addr {
                if !v4.is_loopback() && !v4.is_link_local() && !v4.is_unspecified() {
                    let s = v4.to_string();
                    if !ips.contains(&s) {
                        ips.push(s);
                    }
                }
            }
        }
    }
    if let Ok(IpAddr::V4(primary)) = local_ip_address::local_ip() {
        let s = primary.to_string();
        if !primary.is_loopback() && !ips.contains(&s) {
            ips.push(s);
        }
    }
    ips.sort_by_key(|ip| ip_priority(ip));
    if ips.is_empty() {
        ips.push("127.0.0.1".into());
    }
    ips
}

fn build_host_info(ips: &[String]) -> Value {
    let name = hostname::get()
        .unwrap_or_default()
        .to_string_lossy()
        .to_string();
    let os = std::env::consts::OS.to_string();
    json!({
        "hostname": name,
        "platform": os,
        "release": "native",
        "arch": std::env::consts::ARCH,
        "localIps": ips,
        "protocolVersion": PROTOCOL,
        "port": PORT
    })
}


fn make_qr_payload(sid: &str, pin: &str, nonce: &str, host: &str, ips: &[String]) -> String {
    let primary = ips.first().map(|s| s.as_str()).unwrap_or("127.0.0.1");
    let base = format!("http://{}:{}", primary, PORT);
    json!({
        "v": PROTOCOL,
        "s": sid,
        "p": pin,
        "n": nonce,
        "k": secure::public_key(),
        "h": host,
        "u": base,
        "ips": ips,
        "port": PORT
    })
    .to_string()
}

async fn create_fresh_session(st: &Arc<AppState>) -> Session {
    let sid = random_hex(12);
    let pin = format!("{:06}", rand::thread_rng().gen_range(0..1_000_000u32));
    let nonce = random_hex(16);
    let host = st.host_info["hostname"]
        .as_str()
        .unwrap_or("CURSORH Desktop")
        .to_string();
    let os = st.host_info["platform"]
        .as_str()
        .unwrap_or("desktop")
        .to_string();
    let expires = now() + 600_000; // 10 minutes
    let payload = make_qr_payload(&sid, &pin, &nonce, &host, &st.local_ips);

    if let Ok(qr) = QrCode::new(payload.as_bytes()) {
        println!("{}", qr.render::<unicode::Dense1x2>().build());
    }
    println!("\nCURSORH Desktop Engine is ready.");
    println!("Pairing code: {} (valid for 10 minutes)", pin);
    println!("Dashboard:    http://127.0.0.1:{}", PORT);
    for ip in &st.local_ips {
        println!("LAN endpoint: http://{}:{}", ip, PORT);
    }
    println!("Keep the engine running while connected.\n");

    let pin_hash = hash(&pin);
    let session = Session {
        id: sid.clone(),
        pin,
        pin_hash,
        pin_expires: expires,
        attempts: 0,
        host_name: host,
        host_os: os,
        expires: now() + 86_400_000,
        consumed: false,
        qr_payload: payload,
        devices: HashMap::new(),
    };

    // Only the newest code works.
    st.sessions.lock().await.retain(|_, s| s.consumed);
    st.sessions.lock().await.insert(sid.clone(), Session {
        id: session.id.clone(),
        pin: session.pin.clone(),
        pin_hash: session.pin_hash.clone(),
        pin_expires: session.pin_expires,
        attempts: session.attempts,
        host_name: session.host_name.clone(),
        host_os: session.host_os.clone(),
        expires: session.expires,
        consumed: session.consumed,
        qr_payload: session.qr_payload.clone(),
        devices: HashMap::new(),
    });
    *st.active_session_id.lock().await = sid;
    session
}

async fn health(State(st): State<Arc<AppState>>) -> Json<Value> {
    Json(json!({
        "ok": true,
        "protocolVersion": PROTOCOL,
        "port": PORT,
        "localIps": st.local_ips,
        "hostname": st.host_info["hostname"]
    }))
}

async fn logo_svg() -> Response {
    (
        [(header::CONTENT_TYPE, "image/svg+xml; charset=utf-8")],
        LOGO_SVG,
    )
        .into_response()
}

async fn status_json(State(st): State<Arc<AppState>>) -> Json<Value> {
    let mut sessions = st.sessions.lock().await;
    let active_id = st.active_session_id.lock().await.clone();
    let needs_refresh = sessions
        .get(&active_id)
        .map(|s| s.consumed || now() > s.pin_expires || s.attempts >= 5)
        .unwrap_or(true);

    let (pin, sid, qr_svg, qr_payload, expires_at, host_name) = if let Some(s) =
        sessions.get(&active_id)
    {
        let svg_str = QrCode::new(s.qr_payload.as_bytes())
            .map(|code| {
                code.render::<svg::Color>()
                    .min_dimensions(260, 260)
                    .dark_color(svg::Color("#050505"))
                    .light_color(svg::Color("#ffffff"))
                    .build()
            })
            .unwrap_or_default();
        (
            s.pin.clone(),
            s.id.clone(),
            svg_str,
            s.qr_payload.clone(),
            s.pin_expires,
            s.host_name.clone(),
        )
    } else {
        (
            String::new(),
            String::new(),
            String::new(),
            String::new(),
            0,
            "CURSORH Desktop".into(),
        )
    };

    let mut devices: Vec<Value> = Vec::new();
    for s in sessions.values_mut() {
        for (id, d) in s.devices.iter() {
            devices.push(json!({
                "id": id,
                "name": d.name,
                "platform": d.platform,
                "connected": d.connected
            }));
        }
    }

    Json(json!({
        "sessionId": sid,
        "pin": pin,
        "pinExpired": needs_refresh,
        "pinExpiresAt": expires_at,
        "qrPayload": qr_payload,
        "qrSvg": qr_svg,
        "hostName": host_name,
        "platform": st.host_info["platform"],
        "arch": st.host_info["arch"],
        "port": PORT,
        "localIps": st.local_ips,
        "devices": devices,
        "pending": PENDING.lock().unwrap().as_ref().map(|(name, ..)| name.clone()),
        "version": update::VERSION,
        "latest": update::latest(),
        "updateAvailable": update::available(),
        "pendingCode": PENDING.lock().unwrap().as_ref().map(|p| p.2.clone())
    }))
}

async fn desktop_dashboard() -> Html<String> {
    let html = r#"<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>CURSORH Desktop</title>
<link rel="icon" type="image/svg+xml" href="/cursorh-logo-white.svg">
<style>
:root{color-scheme:dark;--bg:#080a0d;--panel:#11151b;--well:#0b0e12;--line:#232b36;--text:#f3f5f8;--muted:#8e9aa9;--blue:#2878f0}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;background:radial-gradient(ellipse at 50% 0,#122238 0,transparent 55%),var(--bg);color:var(--text);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased;display:flex;flex-direction:column}
header{height:58px;padding:0 24px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid var(--line);background:#080a0de8;backdrop-filter:blur(12px)}
.brand{display:flex;align-items:center;gap:10px;font-weight:800;font-size:13px;letter-spacing:.16em}
.brand img{width:28px;height:28px;background:#050505;border-radius:7px;padding:4px;border:1px solid var(--line)}
.nav{display:flex;align-items:center;gap:16px;font-size:12px;color:var(--muted)}
.nav a{color:inherit;text-decoration:none}.nav a:hover{color:white}
main{flex:1;width:min(940px,calc(100% - 32px));margin:36px auto;display:grid;grid-template-columns:320px 1fr;gap:24px;align-items:start}
.card{background:var(--panel);border:1px solid var(--line);border-radius:18px;padding:22px}
.qr-box{background:#ffffff;border-radius:14px;padding:12px;display:grid;place-items:center;width:100%;aspect-ratio:1}
.qr-box svg{width:100%;height:100%;display:block}
.pin{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:38px;font-weight:700;letter-spacing:.22em;text-align:center;margin:16px 0 4px}
.sub{text-align:center;font-size:12px;color:var(--muted)}
.btn{width:100%;margin-top:16px;height:42px;border:0;border-radius:10px;background:var(--blue);color:white;font-weight:650;font-size:13px;cursor:pointer;transition:background .15s}
.btn:hover{background:#3a87f7}
h1{font-size:24px;margin:0 0 6px;letter-spacing:-.03em}
p{margin:0;color:var(--muted);font-size:13px;line-height:1.6}
.section{margin-top:22px;padding-top:18px;border-top:1px solid var(--line)}
.label{font-size:11px;color:var(--muted);margin-bottom:8px;letter-spacing:.04em}
.ip-list{display:flex;flex-direction:column;gap:8px}
.ip{background:var(--well);border:1px solid var(--line);border-radius:10px;padding:10px 12px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;display:flex;align-items:center;justify-content:space-between;gap:12px}
.ip button{background:none;border:1px solid var(--line);color:var(--text);border-radius:6px;padding:4px 10px;font-size:11px;cursor:pointer}
.ip button:hover{border-color:var(--blue)}
.dev{background:var(--well);border:1px solid var(--line);border-radius:10px;padding:10px 12px;display:flex;align-items:center;justify-content:space-between;font-size:13px}
.dot{width:8px;height:8px;border-radius:50%;display:inline-block;margin-right:8px}
.dot.on{background:#22c55e}.dot.off{background:#64748b}
@media(max-width:760px){main{grid-template-columns:1fr;margin:20px auto}}
</style>
</head>
<body>
<header>
  <div class="brand"><img src="/cursorh-logo-white.svg" alt="CURSORH"><span>CURSORH</span></div>
  <nav class="nav">
    <button class="tab on" data-tab="pair">Pair</button>
    <button class="tab" data-tab="devices">Devices</button>
    <button class="tab" data-tab="cursor">Cursor</button>
    <button class="tab" data-tab="ai" id="aiTab">AI</button>
    <button class="tab" data-tab="updates" id="updTab">Updates</button>
    <span id="hostMeta">Desktop Engine</span>
    <a href="https://cursorh.vercel.app/download/android" target="_blank" rel="noreferrer">Get Android App ↗</a>
  </nav>
</header>
<style>
.tab{background:none;border:0;border-bottom:2px solid transparent;color:var(--muted);font:inherit;padding:6px 2px;cursor:pointer}
.tab.on{color:var(--text);border-color:var(--blue)}
.pane{display:none;width:min(640px,92vw);margin:24px auto}
.pane h2{font-size:14px;margin:22px 0 8px}
.line{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:9px 0;border-bottom:1px solid var(--line);font-size:13px}
.line small{color:var(--muted)}
.link{background:none;border:0;color:var(--blue);font:inherit;cursor:pointer;padding:4px 0}
#splash{position:fixed;inset:0;background:var(--bg);display:grid;place-content:center;justify-items:center;gap:24px;z-index:9;animation:out .25s 1.75s forwards}
#splash img{width:84px}
#splash i{width:28px;height:28px;border-radius:50%;border:3px solid #ffffff22;border-top-color:var(--blue);animation:spin .8s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}@keyframes out{to{opacity:0;visibility:hidden}}
</style>
<div id="splash"><img src="/cursorh-logo-white.svg" alt=""><i></i></div>
<div id="upd" class="card" hidden style="position:fixed;right:16px;bottom:16px;width:min(320px,90vw);z-index:9;border-color:var(--blue)">
  <h1>Update available</h1>
  <p>CURSORH <b class="newV"></b> is ready.</p>
  <div style="display:flex;gap:12px"><button class="btn doUpdate" type="button">Update now</button><button class="btn" id="later" type="button" style="background:var(--line)">Later</button></div>
</div>
<div class="pane" id="p-updates">
  <h2>Updates</h2>
  <div class="line"><span>Installed version</span><b id="curV"></b></div>
  <div class="line"><span>Latest version</span><b id="latV">Not checked</b></div>
  <p id="updMsg" style="font-size:13px;color:var(--muted)"></p>
  <div style="display:flex;gap:12px"><button class="btn" id="checkBtn" type="button">Check now</button><button class="btn doUpdate" id="updBtn" type="button" hidden>Update now</button></div>
</div>
<div id="ask" class="card" hidden style="width:min(640px,92vw);margin:24px auto 0;border-color:var(--blue)">
  <h1>Allow this device?</h1>
  <p><b id="askName"></b> wants to control this PC. Allow it only if your phone shows <b id="askCode" style="font-size:20px;letter-spacing:.1em"></b></p>
  <div style="display:flex;gap:12px"><button class="btn" id="allowBtn" type="button">Allow</button><button class="btn" id="denyBtn" type="button" style="background:var(--line)">Deny</button></div>
</div>
<main>
  <section class="card">
    <div class="qr-box" id="qr"></div>
    <div class="pin" id="pin">------</div>
    <div class="sub" id="expiry">Preparing pairing code…</div>
    <button class="btn" id="regenBtn" type="button">Generate new code</button>
  </section>
  <section class="card">
    <h1>Ready to pair your phone</h1>
    <p>Open CURSORH on your Android device (same Wi-Fi network) and scan the QR code or enter one of the addresses below with the 6-digit code.</p>
    <div class="section">
      <div class="label">Reachable local addresses</div>
      <div class="ip-list" id="ips"></div>
    </div>
    <div class="section">
      <div class="label">Connected controllers</div>
      <div class="ip-list" id="devices"></div>
    </div>
    <div class="section">
      <div class="label">Firewall tip</div>
      <p>If your phone cannot connect, allow CURSORH Desktop on Private Networks (TCP port 47832) in your firewall settings and confirm both devices share the same Wi-Fi.</p>
    </div>
  </section>
</main>
<section class="pane" id="p-devices">
  <h2>Paired phones</h2><div id="paired"></div>
  <p><button class="link" id="removeAll">Remove all phones and history</button></p>
  <h2>Connection history</h2><div id="history"></div>
  <p><button class="link" id="quit">Quit CURSORH (it otherwise keeps running when you close this window)</button></p>
</section>
<section class="pane" id="p-cursor">
  <h2>Arrow design</h2>
  <p id="unsupported" hidden>Arrow designs and the halo are available on Windows only for now.</p>
  <form id="cursorForm">
    <div class="line" style="flex-wrap:wrap;justify-content:flex-start;gap:18px"><label style="text-align:center;cursor:pointer;font-size:12px"><svg viewBox="0 0 32 32" width="36" height="36" style="display:block;margin:0 auto 4px;background:#3a4150;border-radius:6px;padding:3px"><text x="16" y="22" text-anchor="middle" font-size="16" fill='#fff'>—</text></svg><input type="radio" name="arrow" value="system"> Windows</label><label style="text-align:center;cursor:pointer;font-size:12px"><svg viewBox="0 0 32 32" width="36" height="36" style="display:block;margin:0 auto 4px;background:#3a4150;border-radius:6px;padding:3px"><polygon points="2,2 2,25 8,19.5 12,29 16.5,27 12.5,18 21,18" fill='#fff' stroke='#111' stroke-width="1.6" stroke-linejoin="round"/></svg><input type="radio" name="arrow" value="classic"> Classic</label><label style="text-align:center;cursor:pointer;font-size:12px"><svg viewBox="0 0 32 32" width="36" height="36" style="display:block;margin:0 auto 4px;background:#3a4150;border-radius:6px;padding:3px"><polygon points="2,2 2,25 8,19.5 12,29 16.5,27 12.5,18 21,18" fill='#2878f0' stroke='#fff' stroke-width="1.6" stroke-linejoin="round"/></svg><input type="radio" name="arrow" value="solid"> Solid</label><label style="text-align:center;cursor:pointer;font-size:12px"><svg viewBox="0 0 32 32" width="36" height="36" style="display:block;margin:0 auto 4px;background:#3a4150;border-radius:6px;padding:3px"><polygon points="2,2 28,13 16,16 13,28" fill='#2878f0' stroke='#fff' stroke-width="1.6" stroke-linejoin="round"/></svg><input type="radio" name="arrow" value="dart"> Dart</label><label style="text-align:center;cursor:pointer;font-size:12px"><svg viewBox="0 0 32 32" width="36" height="36" style="display:block;margin:0 auto 4px;background:#3a4150;border-radius:6px;padding:3px"><polygon points="2,2 28,13 16,16 13,28" fill='#111' stroke='#2878f0' stroke-width="2.4" stroke-linejoin="round"/></svg><input type="radio" name="arrow" value="soft"> Soft</label><label style="text-align:center;cursor:pointer;font-size:12px"><svg viewBox="0 0 32 32" width="36" height="36" style="display:block;margin:0 auto 4px;background:#3a4150;border-radius:6px;padding:3px"><polygon points="2,2 2,25 8,19.5 12,29 16.5,27 12.5,18 21,18" fill="none" stroke='#2878f0' stroke-width="2.8" stroke-linejoin="round"/></svg><input type="radio" name="arrow" value="outline"> Outline</label></div>
    <label class="line">Arrow size<input type="range" name="arrowSize" min="24" max="96"></label>
    <h2>Halo around the pointer</h2>
    <label class="line">Show while a phone is connected<input type="checkbox" name="enabled"></label>
    <div class="line">Style<span><label><input type="radio" name="style" value="ring"> Ring</label> <label><input type="radio" name="style" value="dot"> Dot</label> <label><input type="radio" name="style" value="glow"> Glow</label></span></div>
    <label class="line">Colour<input type="color" name="color"></label>
    <label class="line">Size<input type="range" name="size" min="20" max="120"></label>
    <label class="line">Breathing<input type="checkbox" name="breathe"></label>
  </form>
</section>
<section class="pane" id="p-ai">
  <style>
    .ai-row{display:flex;gap:10px;align-items:center;margin-top:10px}
    .ai-in{flex:1;height:38px;border:1px solid var(--line);border-radius:8px;background:var(--well);color:var(--text);padding:0 12px;font:inherit;font-size:13px}
    .ai-in:focus{outline:none;border-color:var(--blue)}
    .ai-btn{height:38px;padding:0 14px;border:1px solid var(--line);border-radius:8px;background:var(--panel);color:var(--text);font:inherit;font-size:13px;font-weight:600;cursor:pointer;white-space:nowrap}
    .ai-btn:hover{border-color:var(--blue)}
    .ai-btn.primary{background:var(--blue);border-color:var(--blue);color:#fff}
    .ai-btn.stop{background:#dc2626;border-color:#dc2626;color:#fff}
    .ai-btn:disabled{opacity:.45;cursor:not-allowed}
    .ai-note{font-size:12px;color:var(--muted);line-height:1.5;margin-top:8px}
    .ai-note a{color:var(--blue);text-decoration:underline}
    .ai-box{border:1px solid var(--line);border-radius:10px;background:var(--panel);padding:14px;margin-top:14px}
    .ai-box.alert{border-color:var(--blue)}
    .ai-msg{margin-top:8px;font-size:13px;color:var(--text);line-height:1.5}
    .ai-list{margin-top:8px;border-top:1px solid var(--line)}
    .ai-item{padding:8px 0;border-bottom:1px solid var(--line);font-size:12px;display:flex;justify-content:space-between;gap:10px}
    .ai-item span{color:var(--text);word-break:break-word}
    .ai-item small{color:var(--muted);white-space:nowrap}
    .ai-err{color:#f87171;font-size:12px;margin-top:6px}
  </style>
  <h2>AI Assistant (39 Tools · Full-PC Control)</h2>
  <p class="ai-note">Runs on this PC using your own API key (Google Gemini, OpenAI, DeepSeek, or Anthropic). 39 tools covering 120+ PC actions: files &amp; coding, clipboard, notes, windows, display, system/power, processes, network, browser, media, UI Automation, screenshots, voice, task schedules, and approval-gated shell commands.</p>
  <div class="ai-box">
    <label class="line" style="border-bottom:0;padding-top:0">
      <span>Enable AI assistant <small id="aiStatusLabel">Off</small></span>
      <input type="checkbox" id="aiEnabled">
    </label>
    <label style="display:flex;gap:10px;align-items:flex-start;font-size:12px;color:var(--muted);line-height:1.5;margin-top:8px;cursor:pointer">
      <input type="checkbox" id="aiConsent" style="margin-top:3px">
      <span>I understand that tasks, screenshots, and voice clips sent to the AI assistant go directly from this PC to my chosen AI provider (Google Gemini, OpenAI, DeepSeek, or Anthropic) using my own API key. CURSORH servers do not see or store them. Read our <a href="https://cursorh.vercel.app/privacy" target="_blank" rel="noreferrer">Privacy Policy</a> and <a href="https://cursorh.vercel.app/terms" target="_blank" rel="noreferrer">Terms</a>.</span>
    </label>
  </div>
  <div class="ai-box">
    <div class="line" style="border-bottom:0;padding-top:0">
      <span>AI provider</span>
      <select class="ai-in" id="aiProvider" style="flex:0 0 240px"></select>
    </div>
    <div class="line" style="border-bottom:0;padding:4px 0 0"><span id="aiKeyLabel">API key</span><small id="aiKeyState">Not saved</small></div>
    <div class="ai-row">
      <input class="ai-in" type="password" id="aiKeyInput" placeholder="Paste API key (encrypted in OS credential store)" autocomplete="off" spellcheck="false">
      <button class="ai-btn primary" type="button" id="aiKeySave">Save key</button>
      <button class="ai-btn" type="button" id="aiKeyDel">Delete key</button>
    </div>
    <div id="aiKeyPending" class="ai-box alert" hidden style="margin-top:10px;margin-bottom:0">
      <div class="label" style="color:var(--text);font-weight:600">Confirm on your phone</div>
      <div class="ai-msg" id="aiKeyPendingMsg"></div>
      <div class="ai-row">
        <button class="ai-btn" type="button" id="aiKeyCancel">Cancel request</button>
      </div>
    </div>
    <div class="line" style="border-bottom:0;padding-bottom:0;margin-top:10px">
      <span>Model</span>
      <select class="ai-in" id="aiModel" style="flex:0 0 240px"></select>
    </div>
    <div class="ai-row" style="margin-top:8px">
      <input class="ai-in" type="text" id="aiCustomModel" placeholder="Optional custom model ID (e.g. gpt-5.6)" maxlength="80" autocomplete="off" spellcheck="false">
      <button class="ai-btn" type="button" id="aiCustomModelBtn">Use model</button>
    </div>
    <div class="ai-note">Keys are encrypted in your OS credential store and can never be read back once saved. Changing or deleting a saved key sends an approval prompt to your paired phone. Voice input uses your saved Google Gemini key when available.</div>
    <div class="ai-err" id="aiKeyErr" hidden></div>
    <div class="ai-note" id="aiKeyOk" hidden style="color:var(--text)"></div>
  </div>
  <div class="ai-box">
    <div class="label" style="margin-bottom:4px">Give a task</div>
    <div class="ai-row">
      <input class="ai-in" type="text" id="aiTaskInput" placeholder="e.g. Open YouTube and search for lofi music, or set volume to 25" maxlength="1200">
      <button class="ai-btn primary" type="button" id="aiRunBtn">Run</button>
      <button class="ai-btn stop" type="button" id="aiStopBtn">Stop</button>
    </div>
    <div class="ai-note">Stop ends the task right away, even while waiting on the model. Moving your real mouse also stops it.</div>
    <div class="ai-err" id="aiTaskErr" hidden></div>
    <div class="ai-msg" id="aiLastMsg" hidden></div>
    <div id="aiApproval" class="ai-box alert" hidden>
      <div class="label" style="color:var(--text);font-weight:600">Approval needed</div>
      <div class="ai-msg" id="aiAppSummary"></div>
      <div class="ai-note" id="aiAppReason"></div>
      <div class="ai-row">
        <button class="ai-btn primary" type="button" id="aiAppAllow">Allow</button>
        <button class="ai-btn" type="button" id="aiAppDeny">Deny</button>
      </div>
    </div>
    <div id="aiQuestion" class="ai-box alert" hidden>
      <div class="label" style="color:var(--text);font-weight:600">Question from assistant</div>
      <div class="ai-msg" id="aiQText"></div>
      <div class="ai-row">
        <input class="ai-in" type="text" id="aiQInput" placeholder="Type your reply" maxlength="500">
        <button class="ai-btn primary" type="button" id="aiQSend">Send reply</button>
      </div>
    </div>
    <div class="ai-list" id="aiSteps"></div>
  </div>
  <div class="ai-box">
    <div class="line" style="border-bottom:0;padding:0">
      <span>Action log <small id="aiLogCount">0</small></span>
      <button class="link" type="button" id="aiLogClear">Clear log</button>
    </div>
    <div class="ai-list" id="aiLog"></div>
    <p class="ai-note" id="aiPlatform"></p>
  </div>
</section>
<script>
const post=(u,b)=>fetch(u,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b||{})});
document.querySelectorAll('.tab').forEach(t=>t.onclick=()=>{
  document.querySelectorAll('.tab').forEach(x=>x.classList.toggle('on',x===t));
  document.querySelector('main').style.display=t.dataset.tab==='pair'?'':'none';
  ['devices','cursor','updates','ai'].forEach(n=>document.getElementById('p-'+n).style.display=t.dataset.tab===n?'block':'none');
  if(t.dataset.tab==='ai')loadAi();
});
const line=(left,small,action,run)=>{const r=document.createElement('div');r.className='line';const a=document.createElement('span');a.textContent=left+' ';const s=document.createElement('small');s.textContent=small;a.appendChild(s);r.appendChild(a);if(action){const b=document.createElement('button');b.className='link';b.textContent=action;b.onclick=run;r.appendChild(b)}return r};
const lasted=ms=>{const s=Math.round(ms/1000);return s<60?s+'s':s<3600?Math.floor(s/60)+'m '+s%60+'s':Math.floor(s/3600)+'h '+Math.floor(s%3600/60)+'m'};
const form=document.getElementById('cursorForm');let filled=false;
async function saved(){
  const d=await (await fetch('/api/saved',{cache:'no-store'})).json();
  const paired=document.getElementById('paired'),history=document.getElementById('history');
  paired.replaceChildren(...d.devices.map(x=>line(x.name,x.platform,'Remove',async()=>{await post('/api/devices/remove',{id:x.id});saved()})));
  history.replaceChildren(...d.history.slice().reverse().map(x=>line(x.name,new Date(x.start).toLocaleString()+' · '+lasted(x.end-x.start))));
  if(!d.devices.length)paired.textContent='No paired phones.';
  if(!d.history.length)history.textContent='No connections yet.';
  document.getElementById('unsupported').hidden=d.cursorSupported;
  if(!filled){filled=true;const c=d.cursor;form.enabled.checked=c.enabled;form.breathe.checked=c.breathe;form.color.value=c.color;form.size.value=c.size;form.arrowSize.value=c.arrowSize||32;form.querySelector('[name=arrow][value='+(c.arrow||'system')+']').checked=true;form.querySelector('[value='+c.style+']').checked=true}
}
form.oninput=()=>post('/api/cursor',{enabled:form.enabled.checked,breathe:form.breathe.checked,color:form.color.value,size:+form.size.value,arrow:form.querySelector('[name=arrow]:checked').value,arrowSize:+form.arrowSize.value,style:form.querySelector('[name=style]:checked').value});
document.getElementById('removeAll').onclick=async()=>{if(confirm('Remove every paired phone?')){await post('/api/devices/remove',{all:true,history:true});saved()}};
document.getElementById('quit').onclick=async()=>{await post('/api/quit');document.body.textContent='CURSORH has stopped.'};
saved();setInterval(saved,3000);
</script>
<script>
const qrEl=document.getElementById('qr'),pinEl=document.getElementById('pin'),expEl=document.getElementById('expiry'),ipsEl=document.getElementById('ips'),devEl=document.getElementById('devices'),hostMeta=document.getElementById('hostMeta');
async function load(){
  try{
    const r=await fetch('/api/status',{cache:'no-store'});
    const d=await r.json();
    hostMeta.textContent=(d.hostName||'PC')+' · '+d.platform;
    qrEl.innerHTML=d.qrSvg||'';
    pinEl.textContent=d.pin||'------';
    if(d.pinExpired){expEl.textContent='Code used or expired — click below for a new one.';}
    else{const sec=Math.max(0,Math.round((d.pinExpiresAt-Date.now())/1000));expEl.textContent='Expires in '+Math.floor(sec/60)+':'+String(sec%60).padStart(2,'0');}
    ipsEl.innerHTML='';
    (d.localIps||[]).forEach(ip=>{
      const addr='http://'+ip+':'+d.port;
      const row=document.createElement('div');row.className='ip';
      const label=document.createElement('span');label.textContent=ip+':'+d.port;
      const copyBtn=document.createElement('button');copyBtn.type='button';copyBtn.textContent='Copy';
      copyBtn.onclick=()=>{navigator.clipboard?.writeText(addr);copyBtn.textContent='Copied';setTimeout(()=>copyBtn.textContent='Copy',1200)};
      row.append(label,copyBtn);
      ipsEl.appendChild(row);
    });
    document.getElementById('ask').hidden=!d.pending;
    document.getElementById('curV').textContent=d.version;
    document.getElementById('latV').textContent=d.latest||'Not checked';
    document.querySelectorAll('.newV').forEach(e=>e.textContent=d.latest);
    document.getElementById('updBtn').hidden=!d.updateAvailable;
    document.getElementById('upd').hidden=!d.updateAvailable||dismissed;
    document.getElementById('updTab').textContent=d.updateAvailable?'Updates •':'Updates';
    document.getElementById('askName').textContent=d.pending||'';
    document.getElementById('askCode').textContent=d.pendingCode||'';
    devEl.innerHTML='';
    if(!d.devices||d.devices.length===0){devEl.innerHTML='<p>No mobile controller connected yet.</p>';}
    else{d.devices.forEach(x=>{const row=document.createElement('div');row.className='dev';row.innerHTML='<span><i class="dot '+(x.connected?'on':'off')+'"></i></span><span style="color:var(--muted);font-size:11px">'+(x.connected?'Online':'Paired')+'</span>';row.firstChild.append(x.name);devEl.appendChild(row)});}
  }catch{expEl.textContent='Waiting for desktop engine…'}
}
document.getElementById('regenBtn').onclick=async()=>{await fetch('/api/pair/create',{method:'POST'});await load();};
const answer=async allow=>{await post('/api/approve',{allow});document.getElementById('ask').hidden=true};
document.getElementById('allowBtn').onclick=()=>answer(true);
document.getElementById('denyBtn').onclick=()=>answer(false);
let dismissed=false;
const say=t=>document.getElementById('updMsg').textContent=t;
document.getElementById('later').onclick=()=>{dismissed=true;document.getElementById('upd').hidden=true};
document.getElementById('checkBtn').onclick=async()=>{say('Checking…');const r=await (await post('/api/update/check')).json();await load();say(r.error||'Checked.')};
document.querySelectorAll('.doUpdate').forEach(b=>b.onclick=async()=>{document.querySelector('[data-tab=updates]').click();dismissed=true;say('Downloading…');const r=await (await post('/api/update/install')).json();say(r.error||'Follow the prompt on your screen.')});
load();setInterval(load,1000);
let aiProvidersSig='',aiCurProvider='gemini',aiModelsProvider='',aiCurAppId='',aiCurQId='';
const aiErr=(id,msg)=>{const el=document.getElementById(id);el.hidden=!msg;el.textContent=msg||'';};
const aiNote=(msg)=>{const el=document.getElementById('aiKeyOk');el.hidden=!msg;el.textContent=msg||'';};
const aiStatusText=s=>({off:'Off',idle:'Ready',running:'Working…',waiting_approval:'Waiting for approval',waiting_answer:'Waiting for reply',done:'Done',stopped:'Stopped',error:'Error'})[s]||s||'Off';
const renderAiList=(el,items,empty)=>{
  el.replaceChildren();
  if(!items||!items.length){const d=document.createElement('div');d.className='ai-note';d.textContent=empty;el.appendChild(d);return;}
  items.forEach(it=>{
    const r=document.createElement('div');r.className='ai-item';
    const a=document.createElement('span');a.textContent=(it.ok===false?'! ':'')+(it.summary||it.tool||'');
    const b=document.createElement('small');b.textContent=it.detail||(it.n?'#'+it.n:'');
    r.appendChild(a);r.appendChild(b);el.appendChild(r);
  });
};
async function loadAi(){
  try{
    const d=await (await fetch('/api/ai/status',{cache:'no-store'})).json();
    aiCurProvider=d.provider||'gemini';
    const provLabel=d.providerLabel||'Google Gemini';
    document.getElementById('aiEnabled').checked=!!d.enabled;
    document.getElementById('aiConsent').checked=!!d.consentAccepted;
    document.getElementById('aiStatusLabel').textContent=aiStatusText(d.status);
    document.getElementById('aiKeyLabel').textContent=provLabel+' API key';
    document.getElementById('aiKeyState').textContent=d.hasKey?'Saved (encrypted, hidden)':'No key saved';
    document.getElementById('aiKeySave').textContent=d.hasKey?'Rotate key':'Save key';
    document.getElementById('aiKeyDel').disabled=!d.hasKey;
    document.getElementById('aiTab').textContent=d.running||d.pendingKeyApproval?'AI •':'AI';
    document.getElementById('aiRunBtn').disabled=!d.enabled||!d.hasKey||!!d.running;
    document.getElementById('aiStopBtn').disabled=!d.running;
    document.getElementById('aiPlatform').textContent=d.platformNotes||'';
    if(Array.isArray(d.providers)){
      const sig=d.providers.map(p=>p.id).join(',');
      if(sig!==aiProvidersSig){
        aiProvidersSig=sig;
        const psel=document.getElementById('aiProvider');
        psel.replaceChildren();
        d.providers.forEach(p=>{const o=document.createElement('option');o.value=p.id;o.textContent=p.label;psel.appendChild(o);});
      }
      document.getElementById('aiProvider').value=aiCurProvider;
    }
    if(aiModelsProvider!==aiCurProvider&&Array.isArray(d.models)){
      aiModelsProvider=aiCurProvider;
      const sel=document.getElementById('aiModel');
      sel.replaceChildren();
      d.models.forEach(m=>{const o=document.createElement('option');o.value=m.id;o.textContent=m.label;sel.appendChild(o);});
    }
    if(d.model){
      const sel=document.getElementById('aiModel');
      const hasOpt=Array.from(sel.options).some(o=>o.value===d.model);
      if(!hasOpt){const o=document.createElement('option');o.value=d.model;o.textContent=d.model+' (custom)';sel.appendChild(o);}
      sel.value=d.model;
    }
    const pk=d.pendingKeyApproval;
    document.getElementById('aiKeyPending').hidden=!pk;
    if(pk){
      const verb=pk.action==='delete'?'deleting':'changing';
      document.getElementById('aiKeyPendingMsg').textContent='Waiting for you to tap Allow or Deny on your paired phone for '+verb+' your '+(pk.providerLabel||pk.provider)+' API key.';
    }
    const msgEl=document.getElementById('aiLastMsg');
    msgEl.hidden=!d.lastMessage;msgEl.textContent=d.lastMessage||'';
    const ap=d.pendingApproval;
    document.getElementById('aiApproval').hidden=!ap;
    if(ap){aiCurAppId=ap.id;document.getElementById('aiAppSummary').textContent=ap.summary||'';document.getElementById('aiAppReason').textContent=ap.reason||'';}
    const pq=d.pendingQuestion;
    document.getElementById('aiQuestion').hidden=!pq;
    if(pq){aiCurQId=pq.id;document.getElementById('aiQText').textContent=pq.question||'';}
    renderAiList(document.getElementById('aiSteps'),(d.steps||[]).slice().reverse(),'No steps yet.');
    const log=(d.log||[]).slice().reverse();
    document.getElementById('aiLogCount').textContent=String(log.length);
    renderAiList(document.getElementById('aiLog'),log,'No logged actions yet.');
  }catch{}
}
document.getElementById('aiConsent').onchange=async e=>{
  aiErr('aiKeyErr','');aiNote('');
  await post('/api/ai/config',{consentAccepted:e.target.checked,enabled:e.target.checked?document.getElementById('aiEnabled').checked:false});
  loadAi();
};
document.getElementById('aiEnabled').onchange=async e=>{
  aiErr('aiKeyErr','');aiNote('');
  const r=await (await post('/api/ai/config',{enabled:e.target.checked})).json();
  if(r.error){aiErr('aiKeyErr',r.error);}
  loadAi();
};
document.getElementById('aiProvider').onchange=async e=>{
  aiErr('aiKeyErr','');aiNote('');
  aiModelsProvider='';
  const r=await (await post('/api/ai/config',{provider:e.target.value})).json();
  if(r.error){aiErr('aiKeyErr',r.error);}
  loadAi();
};
document.getElementById('aiModel').onchange=async e=>{
  aiErr('aiKeyErr','');aiNote('');
  const r=await (await post('/api/ai/config',{model:e.target.value})).json();
  if(r.error){aiErr('aiKeyErr',r.error);}
  loadAi();
};
document.getElementById('aiCustomModelBtn').onclick=async()=>{
  aiErr('aiKeyErr','');aiNote('');
  const inp=document.getElementById('aiCustomModel');
  const val=inp.value.trim();
  if(!val){aiErr('aiKeyErr','Enter a model ID first.');return;}
  const r=await (await post('/api/ai/config',{model:val})).json();
  if(r.error){aiErr('aiKeyErr',r.error);}else{inp.value='';aiNote('Model set to '+val+'.');}
  loadAi();
};
document.getElementById('aiKeySave').onclick=async()=>{
  aiErr('aiKeyErr','');aiNote('');
  const inp=document.getElementById('aiKeyInput');
  const r=await (await post('/api/ai/key',{provider:aiCurProvider,key:inp.value})).json();
  if(r.error){aiErr('aiKeyErr',r.error);}else{inp.value='';if(r.message)aiNote(r.message);}
  loadAi();
};
document.getElementById('aiKeyDel').onclick=async()=>{
  aiErr('aiKeyErr','');aiNote('');
  const r=await (await post('/api/ai/key/delete',{provider:aiCurProvider})).json();
  if(r.error){aiErr('aiKeyErr',r.error);}else if(r.message){aiNote(r.message);}
  loadAi();
};
document.getElementById('aiKeyCancel').onclick=async()=>{
  aiErr('aiKeyErr','');aiNote('');
  await post('/api/ai/key/cancel',{});
  loadAi();
};
const runAiTask=async()=>{
  aiErr('aiTaskErr','');
  const inp=document.getElementById('aiTaskInput');
  const r=await (await post('/api/ai/task',{task:inp.value})).json();
  if(r.error){aiErr('aiTaskErr',r.error);}else{inp.value='';}
  loadAi();
};
document.getElementById('aiRunBtn').onclick=runAiTask;
document.getElementById('aiTaskInput').onkeydown=e=>{if(e.key==='Enter')runAiTask();};
document.getElementById('aiStopBtn').onclick=async()=>{await post('/api/ai/stop',{});loadAi();};
document.getElementById('aiAppAllow').onclick=async()=>{await post('/api/ai/approve',{id:aiCurAppId,allow:true});loadAi();};
document.getElementById('aiAppDeny').onclick=async()=>{await post('/api/ai/approve',{id:aiCurAppId,allow:false});loadAi();};
document.getElementById('aiQSend').onclick=async()=>{
  const inp=document.getElementById('aiQInput');
  await post('/api/ai/answer',{id:aiCurQId,text:inp.value});
  inp.value='';loadAi();
};
document.getElementById('aiLogClear').onclick=async()=>{await post('/api/ai/log/clear',{});loadAi();};
loadAi();setInterval(()=>{if(document.getElementById('p-ai').style.display==='block')loadAi();},1200);
</script>
</body>
</html>"#.to_string();
    Html(html)
}

async fn create_pair(State(st): State<Arc<AppState>>) -> impl IntoResponse {
    let s = create_fresh_session(&st).await;
    (
        StatusCode::CREATED,
        Json(json!({
            "sessionId": s.id,
            "pin": s.pin,
            "expiresAt": s.pin_expires,
            "hostInfo": st.host_info,
            "qrPayload": s.qr_payload
        })),
    )
}

/// Keys that go unused this long stop working.
const KEY_LIFE: u64 = 30 * 86_400_000;

/// Check a pairing code and register the phone, not yet approved.
async fn pair_device(st: &Arc<AppState>, body: &Value) -> Result<(String, String, String, String), &'static str> {
    let pin = body["pin"].as_str().unwrap_or("").trim();
    let requested = body["sessionId"].as_str().unwrap_or("").trim();
    let text = |key: &str, fallback: &str| {
        let value = body[key].as_str().map(str::trim).filter(|v| !v.is_empty());
        value.unwrap_or(fallback).chars().take(64).collect::<String>()
    };
    // A typed code carries no session id, so it is checked against the code on screen.
    let active = st.active_session_id.lock().await.clone();
    let sid = if requested.is_empty() { active } else { requested.to_string() };
    let mut sessions = st.sessions.lock().await;
    let s = sessions
        .get_mut(&sid)
        .filter(|s| !s.consumed && now() <= s.pin_expires)
        .ok_or("Pairing code expired. Click 'Generate new code' in CURSORH Desktop.")?;
    if s.attempts >= 5 {
        return Err("Too many wrong codes. Click 'Generate new code' in CURSORH Desktop.");
    }
    if !secure_eq(&s.pin_hash, &hash(pin)) {
        s.attempts += 1;
        drop(sessions);
        tokio::time::sleep(std::time::Duration::from_millis(700)).await;
        return Err("Incorrect pairing code.");
    }
    let did = random_hex(8);
    let token = random_hex(32);
    s.devices.insert(
        did.clone(),
        Device {
            name: text("deviceName", "Mobile Controller"),
            platform: text("devicePlatform", "Android"),
            token_hash: hash(&token),
            connected: false,
            authenticated: false,
            links: 0,
        },
    );
    Ok((sid, did, token, text("deviceName", "Mobile Controller")))
}

async fn discover(State(st): State<Arc<AppState>>) -> Json<Value> {
    let sessions = st.sessions.lock().await;
    let hosts: Vec<Value> = sessions
        .iter()
        .filter(|(_, s)| !s.consumed && now() < s.pin_expires)
        .map(|(id, s)| {
            json!({
                "sessionId": id,
                "hostName": s.host_name,
                "hostOs": s.host_os,
                "online": true
            })
        })
        .collect();
    Json(json!({ "hosts": hosts }))
}

static ACTIVE: StdMutex<Option<(String, u64)>> = StdMutex::new(None);
static NEXT_CONN: AtomicUsize = AtomicUsize::new(1);
/// A new phone waiting for Allow or Deny on this PC.
static PENDING: StdMutex<Option<(String, Option<bool>, String)>> = StdMutex::new(None);

fn claim(did: &str) -> Option<u64> {
    let mut active = ACTIVE.lock().unwrap();
    if active.as_ref().is_some_and(|(id, _)| id != did) {
        return None;
    }
    let conn = NEXT_CONN.fetch_add(1, Ordering::Relaxed) as u64;
    *active = Some((did.to_string(), conn));
    Some(conn)
}

fn owns_slot(conn: u64) -> bool {
    ACTIVE.lock().unwrap().as_ref().is_some_and(|(_, c)| *c == conn)
}

fn release_slot(conn: u64) {
    let mut active = ACTIVE.lock().unwrap();
    if active.as_ref().is_some_and(|(_, c)| *c == conn) {
        *active = None;
    }
}

async fn refuse(mut socket: secure::Channel, kind: &str, message: &str) {
    let text = json!({"v":PROTOCOL,"type":kind,"code":kind,"message":message}).to_string();
    let _ = socket.send(Message::Text(text)).await;
    let _ = socket.close().await;
}

async fn ask_on_pc(socket: &mut secure::Channel, name: &str) -> bool {
    *PENDING.lock().unwrap() = Some((name.to_string(), None, socket.code.clone()));
    let text = json!({"v":PROTOCOL,"type":"approval_wait"}).to_string();
    let _ = socket.send(Message::Text(text)).await;
    open_local_dashboard(&format!("http://127.0.0.1:{}", PORT));
    let mut allowed = false;
    for _ in 0..120 {
        let decision = PENDING.lock().unwrap().as_ref().and_then(|(_, d, _)| *d);
        if let Some(d) = decision {
            allowed = d;
            break;
        }
        let wait = std::time::Duration::from_millis(500);
        if let Ok(event) = tokio::time::timeout(wait, socket.recv()).await {
            if matches!(event, None | Some(Err(_)) | Some(Ok(Message::Close(_)))) {
                break;
            }
        }
    }
    *PENDING.lock().unwrap() = None;
    allowed
}

async fn approve(Json(body): Json<Value>) -> StatusCode {
    match PENDING.lock().unwrap().as_mut() {
        Some(pending) => {
            pending.1 = Some(body["allow"].as_bool().unwrap_or(false));
            StatusCode::OK
        }
        None => StatusCode::NOT_FOUND,
    }
}

async fn run_update(task: fn() -> Result<(), String>) -> Json<Value> {
    let result = tokio::task::spawn_blocking(task).await.unwrap_or_else(|e| Err(e.to_string()));
    Json(json!({ "error": result.err() }))
}

async fn ai_status(State(st): State<Arc<AppState>>) -> Json<Value> {
    Json(st.agent.status_json(true))
}

async fn ai_config(State(st): State<Arc<AppState>>, Json(body): Json<Value>) -> Json<Value> {
    match st.agent.update_config(&body) {
        Ok(()) => Json(json!({ "ok": true })),
        Err(e) => Json(json!({ "ok": false, "error": e })),
    }
}

async fn ai_key_save(State(st): State<Arc<AppState>>, Json(body): Json<Value>) -> Json<Value> {
    let provider = body["provider"].as_str().unwrap_or("gemini");
    let key = body["key"].as_str().unwrap_or("");
    match st.agent.request_key_change(provider, key) {
        Ok(val) => Json(val),
        Err(e) => Json(json!({ "ok": false, "error": e })),
    }
}

async fn ai_key_delete(State(st): State<Arc<AppState>>, Json(body): Json<Value>) -> Json<Value> {
    let provider = body["provider"].as_str().unwrap_or("gemini");
    match st.agent.request_key_delete(provider) {
        Ok(val) => Json(val),
        Err(e) => Json(json!({ "ok": false, "error": e })),
    }
}

async fn ai_key_cancel(State(st): State<Arc<AppState>>) -> Json<Value> {
    st.agent.cancel_key_approval();
    Json(json!({ "ok": true }))
}

async fn ai_task(State(st): State<Arc<AppState>>, Json(body): Json<Value>) -> Json<Value> {
    let task = body["task"].as_str().unwrap_or("").to_string();
    match st.agent.start_task(task, "pc", Arc::clone(&st.input)) {
        Ok(()) => Json(json!({ "ok": true })),
        Err(e) => Json(json!({ "ok": false, "error": e })),
    }
}

async fn ai_stop(State(st): State<Arc<AppState>>) -> Json<Value> {
    st.agent.stop();
    Json(json!({ "ok": true }))
}

async fn ai_approve(State(st): State<Arc<AppState>>, Json(body): Json<Value>) -> Json<Value> {
    let id = body["id"].as_str().unwrap_or("");
    let allow = body["allow"].as_bool().unwrap_or(false);
    let ok = st.agent.answer_approval(id, allow);
    Json(json!({ "ok": ok }))
}

async fn ai_answer(State(st): State<Arc<AppState>>, Json(body): Json<Value>) -> Json<Value> {
    let id = body["id"].as_str().unwrap_or("");
    let text = body["text"].as_str().unwrap_or("");
    let ok = st.agent.answer_question(id, text);
    Json(json!({ "ok": ok }))
}

async fn ai_log_clear() -> Json<Value> {
    agent::clear_action_log();
    Json(json!({ "ok": true }))
}

async fn ws_route(ws: WebSocketUpgrade, State(st): State<Arc<AppState>>) -> impl IntoResponse {
    ws.max_message_size(1024 * 1024)
        .on_upgrade(move |socket| handle_socket(socket, st))
}

async fn handle_socket(raw: WebSocket, st: Arc<AppState>) {
    // Nothing is read or written in the clear after this.
    let Some(mut socket) = secure::Channel::accept(raw).await else {
        return;
    };
    let first = tokio::time::timeout(std::time::Duration::from_secs(10), socket.recv()).await;
    let Ok(Some(Ok(Message::Text(text)))) = first else {
        let _ = socket.close().await;
        return;
    };
    let Ok(auth) = serde_json::from_str::<Value>(&text) else {
        let _ = socket.close().await;
        return;
    };
    let mut new_token = None;
    let (sid, did, device_name, approved) = if auth["type"] == "pair" {
        match pair_device(&st, &auth).await {
            Ok((sid, did, token, name)) => {
                new_token = Some(token);
                (sid, did, name, false)
            }
            Err(message) => {
                refuse(socket, "auth_error", message).await;
                return;
            }
        }
    } else {
        let sid = auth["sessionId"].as_str().unwrap_or("").to_string();
        let token_hash = hash(auth["token"].as_str().unwrap_or(""));
        let found = {
            let sessions = st.sessions.lock().await;
            sessions.get(&sid).and_then(|s| {
                s.devices
                    .iter()
                    .find(|(_, d)| d.authenticated && secure_eq(&d.token_hash, &token_hash))
                    .map(|(id, d)| (id.clone(), d.name.clone()))
            })
        };
        match found {
            Some((did, name)) if !expired(&did) => (sid, did, name, true),
            _ => {
                refuse(socket, "auth_error", "This pairing is no longer valid. Pair again.").await;
                return;
            }
        }
    };
    // One phone at a time: another one has to disconnect first.
    let Some(conn) = claim(&did) else {
        refuse(socket, "busy", "Another phone is connected. Disconnect it first.").await;
        return;
    };
    if !approved && !ask_on_pc(&mut socket, &device_name).await {
        release_slot(conn);
        if let Some(s) = st.sessions.lock().await.get_mut(&sid) {
            s.devices.remove(&did);
        }
        refuse(socket, "auth_error", "The PC did not allow this phone.").await;
        return;
    }
    let admitted = {
        let mut sessions = st.sessions.lock().await;
        sessions.get_mut(&sid).is_some_and(|s| {
            let Some(dev) = s.devices.get_mut(&did) else { return false };
            // First successful authentication consumes the PIN. Approved
            // devices remain eligible for later reconnects.
            dev.authenticated = true;
            dev.connected = true;
            dev.links += 1;
            remember(&sid, &did, dev);
            s.consumed = true;
            s.expires = u64::MAX;
            true
        })
    };
    if admitted {
        // Say on the PC that a phone is now in control.
        let name = device_name.clone();
        std::thread::spawn(move || {
            let _ = notify_rust::Notification::new()
                .summary("CURSORH")
                .body(&format!("{name} connected"))
                .show();
        });
    }
    if !admitted {
        release_slot(conn);
        refuse(socket, "auth_error", "The pairing code was replaced. Pair again.").await;
        return;
    }
    let _ = socket
        .send(Message::Text(
            json!({
                "v": PROTOCOL,
                "type": "auth_ok",
                "role": "controller",
                "sessionId": sid,
                "deviceId": did,
                "deviceToken": new_token,
                "hostInfo": st.host_info,
                "hostOnline": true,
                "controllers": [],
                "nowPlaying": null
            })
            .to_string(),
        ))
        .await;
    let init_ai = json!({
        "v": PROTOCOL,
        "type": "ai_status",
        "state": st.agent.status_json(false)
    })
    .to_string();
    let _ = socket.send(Message::Text(init_ai)).await;

    let mut last_seq = 0u64;
    let mut media_sent = 0u64;
    let started = now();
    CONNECTED.fetch_add(1, Ordering::Relaxed);
    let visit = random_hex(6);
    let mut saved_at = started;
    let name = st.sessions.lock().await.get(&sid).and_then(|s| s.devices.get(&did)).map(|d| d.name.clone());
    store::update(|data| {
        if let Some(history) = data["history"].as_array_mut() {
            history.push(json!({"visit": visit, "name": name, "start": started, "end": started}));
            let extra = history.len().saturating_sub(100);
            history.drain(..extra);
        }
    });
    let mut held_keys: HashSet<Key> = HashSet::new();
    let mut move_rem = (0.0_f64, 0.0_f64);
    let mut scroll_rem_x = 0.0_f64;
    let mut scroll_rem_y = 0.0_f64;

    // A sleeping phone can vanish without closing, so give up on silence.
    let mut ai_rx = st.agent.subscribe();
    let init_ai = json!({"v": PROTOCOL, "type": "ai_status", "state": st.agent.status_json(false)}).to_string();
    let _ = socket.send(Message::Text(init_ai)).await;
    let mut last_rx = tokio::time::Instant::now();
    loop {
        if !owns_slot(conn) {
            break;
        }
        let remaining = std::time::Duration::from_secs(20).saturating_sub(last_rx.elapsed());
        if remaining.is_zero() {
            break;
        }
        let msg = tokio::select! {
            ev = ai_rx.recv() => {
                match ev {
                    Ok(payload) => {
                        let _ = socket.send(Message::Text(payload.to_string())).await;
                        continue;
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => continue,
                }
            }
            res = tokio::time::timeout(remaining, socket.recv()) => {
                let Ok(Some(Ok(msg))) = res else {
                    break;
                };
                last_rx = tokio::time::Instant::now();
                msg
            }
        };
        // Push media updates promptly.
        let changed = {
            let media = MEDIA.lock().unwrap();
            (media.0 != media_sent).then(|| media.clone())
        };
        if let Some((version, state)) = changed {
            media_sent = version;
            let text = json!({"v":PROTOCOL,"type":"media_state","state":state}).to_string();
            let _ = socket.send(Message::Text(text)).await;
        }
        match msg {
            Message::Text(raw) => {
                let Ok(v) = serde_json::from_str::<Value>(&raw) else {
                    continue;
                };
                if v["type"] == "ping" {
                    // Saved now and then so a shutdown keeps the duration.
                    if now() - saved_at > 30_000 {
                        saved_at = now();
                        end_visit(&visit);
                    }
                    let known = st
                        .sessions
                        .lock()
                        .await
                        .get(&sid)
                        .is_some_and(|s| s.devices.contains_key(&did));
                    if !known {
                        let _ = socket
                            .send(Message::Text(
                                json!({"v":PROTOCOL,"type":"device_revoked","reason":"This phone was removed on the desktop."})
                                    .to_string(),
                            ))
                            .await;
                        break;
                    }
                    let _ = socket
                        .send(Message::Text(
                            json!({"v":PROTOCOL,"type":"pong","t":v["t"]}).to_string(),
                        ))
                        .await;
                    continue;
                }
                if v["type"] == "ai_status_get" {
                    let text = json!({"v":PROTOCOL,"type":"ai_status","state":st.agent.status_json(false)}).to_string();
                    let _ = socket.send(Message::Text(text)).await;
                    continue;
                }
                if v["type"] == "ai_task" {
                    let task = v["task"].as_str().unwrap_or("").to_string();
                    if let Err(e) = st.agent.start_task(task, "phone", Arc::clone(&st.input)) {
                        let text = json!({"v":PROTOCOL,"type":"ai_error","message":e}).to_string();
                        let _ = socket.send(Message::Text(text)).await;
                    }
                    continue;
                }
                if v["type"] == "ai_stop" {
                    st.agent.stop();
                    continue;
                }
                if v["type"] == "ai_approve" {
                    let id = v["id"].as_str().unwrap_or("");
                    let allow = v["allow"].as_bool().unwrap_or(false);
                    st.agent.answer_approval(id, allow);
                    continue;
                }
                if v["type"] == "ai_key_approve" {
                    let id = v["id"].as_str().unwrap_or("");
                    let allow = v["allow"].as_bool().unwrap_or(false);
                    st.agent.answer_key_approval(id, allow);
                    continue;
                }
                if v["type"] == "ai_answer" {
                    let id = v["id"].as_str().unwrap_or("");
                    let text = v["text"].as_str().unwrap_or("");
                    st.agent.answer_question(id, text);
                    continue;
                }
                if v["type"] == "ai_voice" {
                    let mime = v["mimeType"].as_str().unwrap_or("");
                    let data = v["data"].as_str().unwrap_or("");
                    if let Err(e) = st.agent.transcribe_voice(mime, data) {
                        let text = json!({"v":PROTOCOL,"type":"ai_error","message":e}).to_string();
                        let _ = socket.send(Message::Text(text)).await;
                    }
                    continue;
                }
                if v["type"] == "unpair" {
                    if let Some(s) = st.sessions.lock().await.get_mut(&sid) {
                        s.devices.remove(&did);
                    }
                    store::update(|data| {
                        if let Some(list) = data["devices"].as_array_mut() {
                            list.retain(|d| d["id"] != did);
                        }
                    });
                    break;
                }
                if v["type"] == "disconnect" {
                    break;
                }
                if v["type"] != "input" {
                    continue;
                }
                let seq = v["seq"].as_u64().unwrap_or(0);
                if seq <= last_seq {
                    continue;
                }
                last_seq = seq;
                let result = {
                    let mut input = st.input.lock().unwrap();
                    apply_input(
                        &mut input,
                        &v["payload"],
                        &mut held_keys,
                        &mut move_rem,
                        &mut scroll_rem_x,
                        &mut scroll_rem_y,
                    )
                };
                if let Err(e) = result {
                    let _ = socket
                        .send(Message::Text(
                            json!({"v":PROTOCOL,"type":"error","code":"input_unsupported","message":e})
                                .to_string(),
                        ))
                        .await;
                }
            }
            Message::Close(_) => break,
            _ => {}
        }
    }

    {
        let mut input = st.input.lock().unwrap();
        release_all(&mut input, &mut held_keys);
    }
    let mut sessions = st.sessions.lock().await;
    if let Some(s) = sessions.get_mut(&sid) {
        if let Some(dev) = s.devices.get_mut(&did) {
            dev.links = dev.links.saturating_sub(1);
            dev.connected = dev.links > 0;
        }
    }
    drop(sessions);
    release_slot(conn);
    CONNECTED.fetch_sub(1, Ordering::Relaxed);
    end_visit(&visit);
}

fn end_visit(visit: &str) {
    store::update(|data| {
        for entry in data["history"].as_array_mut().into_iter().flatten() {
            if entry["visit"] == visit {
                entry["end"] = json!(now());
            }
        }
    });
}

fn remember(sid: &str, id: &str, dev: &Device) {
    store::update(|data| {
        if let Some(list) = data["devices"].as_array_mut() {
            list.retain(|d| d["id"] != id);
            list.push(json!({"sid": sid, "id": id, "name": dev.name, "platform": dev.platform, "tokenHash": dev.token_hash, "v": 2, "seen": now()}));
            let extra = list.len().saturating_sub(20);
            list.drain(..extra);
        }
    });
}

fn expired(did: &str) -> bool {
    store::read()["devices"]
        .as_array()
        .and_then(|list| list.iter().find(|d| d["id"] == did))
        .is_some_and(|d| now().saturating_sub(d["seen"].as_u64().unwrap_or(0)) > KEY_LIFE)
}

/// Rebuild sessions for phones paired in an earlier run.
async fn restore(st: &Arc<AppState>) {
    let data = store::read();
    let mut sessions = st.sessions.lock().await;
    for d in data["devices"].as_array().into_iter().flatten() {
        let (Some(sid), Some(id), Some(token_hash)) =
            (d["sid"].as_str(), d["id"].as_str(), d["tokenHash"].as_str())
        else {
            continue;
        };
        // Phones paired before encryption sent their key in the clear.
        if d["v"] != 2 || now().saturating_sub(d["seen"].as_u64().unwrap_or(0)) > KEY_LIFE {
            continue;
        }
        let session = sessions.entry(sid.to_string()).or_insert_with(|| Session {
            id: sid.to_string(),
            pin: String::new(),
            pin_hash: String::new(),
            pin_expires: 0,
            attempts: 0,
            host_name: String::new(),
            host_os: String::new(),
            expires: u64::MAX,
            consumed: true,
            qr_payload: String::new(),
            devices: HashMap::new(),
        });
        session.devices.insert(
            id.to_string(),
            Device {
                name: d["name"].as_str().unwrap_or("Phone").to_string(),
                platform: d["platform"].as_str().unwrap_or("Android").to_string(),
                token_hash: token_hash.to_string(),
                connected: false,
                authenticated: true,
                links: 0,
            },
        );
    }
}

/// The dashboard shows the pairing code, so only this computer may use it.
async fn local_only(
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    request: Request,
    next: Next,
) -> Response {
    let allowed = [format!("127.0.0.1:{PORT}"), format!("localhost:{PORT}")];
    let (host_ok, origin_ok, fetch_site_ok) = {
        let value = |name| request.headers().get(name).and_then(|h| h.to_str().ok());
        (
            value(header::HOST).is_some_and(|h| allowed.iter().any(|a| a == h)),
            value(header::ORIGIN)
                .is_none_or(|o| allowed.iter().any(|a| o == format!("http://{a}"))),
            value(header::HeaderName::from_static("sec-fetch-site"))
                .is_none_or(|s| s != "cross-site"),
        )
    };
    if peer.ip().is_loopback() && host_ok && origin_ok && fetch_site_ok {
        next.run(request).await
    } else {
        StatusCode::FORBIDDEN.into_response()
    }
}

async fn saved_data() -> Json<Value> {
    let mut data = store::read();
    for d in data["devices"].as_array_mut().into_iter().flatten() {
        if let Some(o) = d.as_object_mut() {
            o.remove("tokenHash");
            o.remove("sid");
        }
    }
    if let Some(o) = data.as_object_mut() {
        o.remove("key");
    }
    data["cursorSupported"] = json!(cfg!(windows));
    Json(data)
}

async fn remove_devices(State(st): State<Arc<AppState>>, Json(body): Json<Value>) -> StatusCode {
    let all = body["all"].as_bool().unwrap_or(false);
    let id = body["id"].as_str().unwrap_or("");
    for s in st.sessions.lock().await.values_mut() {
        s.devices.retain(|did, _| !all && did != id);
    }
    store::update(|data| {
        if let Some(list) = data["devices"].as_array_mut() {
            list.retain(|d| !all && d["id"] != id);
        }
        if body["history"].as_bool().unwrap_or(false) {
            data["history"] = json!([]);
        }
    });
    StatusCode::NO_CONTENT
}

async fn save_cursor(Json(body): Json<Value>) -> StatusCode {
    store::update(|data| {
        data["cursor"] = json!({
            "arrow": body["arrow"].as_str().filter(|a| ["classic", "solid", "dart", "soft", "outline"].contains(a)).unwrap_or("system"),
            "arrowSize": body["arrowSize"].as_f64().unwrap_or(32.0),
            "enabled": body["enabled"].as_bool().unwrap_or(true),
            "style": match body["style"].as_str() { Some("dot") => "dot", Some("glow") => "glow", _ => "ring" },
            "color": body["color"].as_str().filter(|c| c.len() == 7).unwrap_or("#2878f0"),
            "size": body["size"].as_f64().unwrap_or(46.0).clamp(20.0, 120.0),
            "breathe": body["breathe"].as_bool().unwrap_or(true)
        });
    });
    StatusCode::NO_CONTENT
}

async fn quit() -> StatusCode {
    #[cfg(windows)]
    arrow::restore();
    tokio::spawn(async {
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        std::process::exit(0);
    });
    StatusCode::NO_CONTENT
}

pub(crate) fn map_key(key: &str, code: &str) -> Option<Key> {
    Some(match key.to_lowercase().as_str() {
        "control" | "ctrl" => Key::Control,
        "shift" => Key::Shift,
        "alt" => Key::Alt,
        "meta" | "command" | "super" => Key::Meta,
        "enter" | "return" => Key::Return,
        "escape" | "esc" => Key::Escape,
        "backspace" => Key::Backspace,
        "tab" => Key::Tab,
        " " | "space" => Key::Space,
        "arrowup" => Key::UpArrow,
        "arrowdown" => Key::DownArrow,
        "arrowleft" => Key::LeftArrow,
        "arrowright" => Key::RightArrow,
        "delete" => Key::Delete,
        "home" => Key::Home,
        "end" => Key::End,
        "pageup" => Key::PageUp,
        "pagedown" => Key::PageDown,
        "f1" => Key::F1,
        "f2" => Key::F2,
        "f3" => Key::F3,
        "f4" => Key::F4,
        "f5" => Key::F5,
        "f6" => Key::F6,
        "f7" => Key::F7,
        "f8" => Key::F8,
        "f9" => Key::F9,
        "f10" => Key::F10,
        "f11" => Key::F11,
        "f12" => Key::F12,
        _ => {
            if code.starts_with("Key") && code.len() == 4 {
                Key::Unicode(code.chars().last()?.to_ascii_lowercase())
            } else if code.starts_with("Digit") && code.len() == 6 {
                Key::Unicode(code.chars().last()?)
            } else if key.chars().count() == 1 {
                Key::Unicode(key.chars().next()?)
            } else {
                return None;
            }
        }
    })
}

fn release_all(e: &mut Enigo, held_keys: &mut HashSet<Key>) {
    for k in held_keys.drain() {
        let _ = e.key(k, Direction::Release);
    }
    for k in [
        Key::Control,
        Key::Shift,
        Key::Alt,
        Key::Meta,
        Key::Space,
        Key::Escape,
        Key::Tab,
        Key::Backspace,
        Key::Return,
        Key::UpArrow,
        Key::DownArrow,
        Key::LeftArrow,
        Key::RightArrow,
    ] {
        let _ = e.key(k, Direction::Release);
    }
    for b in [Button::Left, Button::Right, Button::Middle] {
        let _ = e.button(b, Direction::Release);
    }
}

fn set_key(
    e: &mut Enigo,
    held_keys: &mut HashSet<Key>,
    key: Key,
    pressed: bool,
) -> Result<(), String> {
    if pressed {
        held_keys.insert(key);
    } else {
        held_keys.remove(&key);
    }
    e.key(
        key,
        if pressed {
            Direction::Press
        } else {
            Direction::Release
        },
    )
    .map_err(|x| x.to_string())
}

fn apply_gamepad(e: &mut Enigo, held_keys: &mut HashSet<Key>, p: &Value) -> Result<(), String> {
    let control = p["control"].as_str().unwrap_or("");
    let action = p["action"].as_str().unwrap_or("");
    if action == "axis" {
        let value = p["value"].as_f64().unwrap_or(0.0);
        match control {
            "lt" => set_key(e, held_keys, Key::Control, value > 0.35)?,
            "rt" => set_key(e, held_keys, Key::Alt, value > 0.35)?,
            "left_stick" => {
                let x = p["x"].as_f64().unwrap_or(0.0);
                let y = p["y"].as_f64().unwrap_or(0.0);
                set_key(e, held_keys, Key::Unicode('a'), x < -0.28)?;
                set_key(e, held_keys, Key::Unicode('d'), x > 0.28)?;
                set_key(e, held_keys, Key::Unicode('w'), y < -0.28)?;
                set_key(e, held_keys, Key::Unicode('s'), y > 0.28)?;
            }
            "right_stick" => {
                let x = (p["x"].as_f64().unwrap_or(0.0) * 18.0).round() as i32;
                let y = (p["y"].as_f64().unwrap_or(0.0) * 18.0).round() as i32;
                if x != 0 || y != 0 {
                    e.move_mouse(x, y, Coordinate::Rel)
                        .map_err(|x| x.to_string())?;
                }
            }
            _ => {}
        }
        return Ok(());
    }
    let key = match control {
        "dpad_up" => Key::UpArrow,
        "dpad_down" => Key::DownArrow,
        "dpad_left" => Key::LeftArrow,
        "dpad_right" => Key::RightArrow,
        "a" => Key::Space,
        "b" => Key::Escape,
        "x" => Key::Unicode('e'),
        "y" => Key::Unicode('q'),
        "lb" => Key::Shift,
        "rb" => Key::Tab,
        "ls" => Key::Unicode('c'),
        "rs" => Key::Unicode('v'),
        "select" => Key::Backspace,
        "start" => Key::Return,
        "home" => Key::Meta,
        _ => return Ok(()),
    };
    set_key(e, held_keys, key, action == "down")
}

pub(crate) fn apply_media(e: &mut Enigo, command: &str) -> Result<(), String> {
    let key = match command {
        "play_pause" => Key::MediaPlayPause,
        "prev" => Key::MediaPrevTrack,
        "next" => Key::MediaNextTrack,
        "vol_up" => Key::VolumeUp,
        "vol_down" => Key::VolumeDown,
        "mute" => Key::VolumeMute,
        "stop" => {
            #[cfg(target_os = "macos")]
            {
                return Err("The current macOS Enigo backend does not expose a media-stop key.".into());
            }
            #[cfg(not(target_os = "macos"))]
            {
                Key::MediaStop
            }
        }
        _ => return Err("Unknown media command.".into()),
    };
    e.key(key, Direction::Click).map_err(|x| x.to_string())
}

fn apply_input(
    e: &mut Enigo,
    p: &Value,
    held_keys: &mut HashSet<Key>,
    move_rem: &mut (f64, f64),
    scroll_rem_x: &mut f64,
    scroll_rem_y: &mut f64,
) -> Result<(), String> {
    match p["type"].as_str().unwrap_or("") {
        "mouse_move" => {
            // Carry the fraction over, or slow movements round away to nothing.
            move_rem.0 += p["dx"].as_f64().unwrap_or(0.0).clamp(-4000.0, 4000.0);
            move_rem.1 += p["dy"].as_f64().unwrap_or(0.0).clamp(-4000.0, 4000.0);
            let (x, y) = (move_rem.0.trunc(), move_rem.1.trunc());
            *move_rem = (move_rem.0 - x, move_rem.1 - y);
            if x != 0.0 || y != 0.0 {
                e.move_mouse(x as i32, y as i32, Coordinate::Rel)
                    .map_err(|x| x.to_string())?;
            }
        }
        "mouse_button" => {
            let button = match p["button"].as_str().unwrap_or("left") {
                "right" => Button::Right,
                "middle" => Button::Middle,
                _ => Button::Left,
            };
            let action = p["action"].as_str().unwrap_or("click");
            if action == "dblclick" {
                e.button(button, Direction::Click)
                    .map_err(|x| x.to_string())?;
                e.button(button, Direction::Click)
                    .map_err(|x| x.to_string())?;
            } else {
                let direction = match action {
                    "down" => Direction::Press,
                    "up" => Direction::Release,
                    _ => Direction::Click,
                };
                e.button(button, direction).map_err(|x| x.to_string())?;
            }
        }
        "mouse_scroll" => {
            *scroll_rem_y += p["sy"].as_f64().unwrap_or(0.0) / 14.0;
            *scroll_rem_x += p["sx"].as_f64().unwrap_or(0.0) / 14.0;
            let steps_y = scroll_rem_y.trunc() as i32;
            let steps_x = scroll_rem_x.trunc() as i32;
            *scroll_rem_y -= steps_y as f64;
            *scroll_rem_x -= steps_x as f64;
            if steps_y != 0 {
                e.scroll(steps_y, Axis::Vertical)
                    .map_err(|x| x.to_string())?;
            }
            if steps_x != 0 {
                e.scroll(steps_x, Axis::Horizontal)
                    .map_err(|x| x.to_string())?;
            }
        }
        "key_event" => {
            if let Some(key) = map_key(
                p["key"].as_str().unwrap_or(""),
                p["code"].as_str().unwrap_or(""),
            ) {
                let pressed = p["action"] == "down";
                set_key(e, held_keys, key, pressed)?;
            }
        }
        "text_input" => {
            let text = p["text"].as_str().unwrap_or("");
            if text.len() <= 128 {
                e.text(text).map_err(|x| x.to_string())?;
            }
        }
        "shortcut" => {
            let id = p["id"].as_str().unwrap_or("");
            let mac = cfg!(target_os = "macos");
            let window_combo = match id {
                "task_view" if mac => Some((Key::Control, Key::UpArrow)),
                "task_view" => Some((Key::Meta, Key::Tab)),
                "show_desktop" if mac => Some((Key::Meta, Key::F3)),
                "show_desktop" => Some((Key::Meta, Key::Unicode('d'))),
                "minimize" if mac => Some((Key::Meta, Key::Unicode('m'))),
                "minimize" => Some((Key::Meta, Key::DownArrow)),
                "maximize" if mac => Some((Key::Control, Key::Meta)),
                "maximize" => Some((Key::Meta, Key::UpArrow)),
                _ => None,
            };
            if let Some((modifier, key)) = window_combo {
                e.key(modifier, Direction::Press).map_err(|x| x.to_string())?;
                let clicked = e.key(key, Direction::Click).map_err(|x| x.to_string());
                e.key(modifier, Direction::Release).map_err(|x| x.to_string())?;
                clicked?;
            }
            let key = match id {
                "copy" => Some(Key::Unicode('c')),
                "paste" => Some(Key::Unicode('v')),
                "cut" => Some(Key::Unicode('x')),
                "undo" => Some(Key::Unicode('z')),
                "select_all" => Some(Key::Unicode('a')),
                "save" => Some(Key::Unicode('s')),
                "find" => Some(Key::Unicode('f')),
                "new_tab" => Some(Key::Unicode('t')),
                "refresh" => Some(Key::Unicode('r')),
                "alt_tab" => Some(Key::Tab),
                "alt_f4" => Some(Key::F4),
                "slide_prev" => Some(Key::LeftArrow),
                "slide_next" => Some(Key::RightArrow),
                "present_start" => Some(Key::F5),
                "present_end" => Some(Key::Escape),
                "black_screen" => Some(Key::Unicode('b')),
                _ => None,
            };
            if let Some(key) = key {
                if id == "alt_tab" || id == "alt_f4" {
                    e.key(Key::Alt, Direction::Press)
                        .map_err(|x| x.to_string())?;
                    e.key(key, Direction::Click).map_err(|x| x.to_string())?;
                    e.key(Key::Alt, Direction::Release)
                        .map_err(|x| x.to_string())?;
                } else if matches!(
                    id,
                    "copy"
                        | "paste"
                        | "cut"
                        | "undo"
                        | "select_all"
                        | "save"
                        | "find"
                        | "new_tab"
                        | "refresh"
                ) {
                    let modifier = if cfg!(target_os = "macos") {
                        Key::Meta
                    } else {
                        Key::Control
                    };
                    e.key(modifier, Direction::Press)
                        .map_err(|x| x.to_string())?;
                    e.key(key, Direction::Click).map_err(|x| x.to_string())?;
                    e.key(modifier, Direction::Release)
                        .map_err(|x| x.to_string())?;
                } else {
                    e.key(key, Direction::Click).map_err(|x| x.to_string())?;
                }
            }
        }
        "combo" => {
            let keys: Vec<Key> = p["keys"]
                .as_array()
                .into_iter()
                .flatten()
                .take(4)
                .filter_map(|k| map_key(k.as_str().unwrap_or(""), ""))
                .collect();
            for key in &keys {
                e.key(*key, Direction::Press).map_err(|x| x.to_string())?;
            }
            for key in keys.iter().rev() {
                e.key(*key, Direction::Release).map_err(|x| x.to_string())?;
            }
        }
        "release_all" => release_all(e, held_keys),
        "gamepad" => apply_gamepad(e, held_keys, p)?,
        "media" => apply_media(e, p["command"].as_str().unwrap_or(""))?,
        "presentation" => match p["command"].as_str().unwrap_or("") {
            "start" => e.key(Key::F5, Direction::Click).map_err(|x| x.to_string())?,
            "end" => e
                .key(Key::Escape, Direction::Click)
                .map_err(|x| x.to_string())?,
            "prev" => e
                .key(Key::LeftArrow, Direction::Click)
                .map_err(|x| x.to_string())?,
            "next" => e
                .key(Key::RightArrow, Direction::Click)
                .map_err(|x| x.to_string())?,
            "black_screen" => e
                .key(Key::Unicode('b'), Direction::Click)
                .map_err(|x| x.to_string())?,
            "white_screen" => e
                .key(Key::Unicode('w'), Direction::Click)
                .map_err(|x| x.to_string())?,
            "laser_on" | "laser_off" => {
                let modifier = if cfg!(target_os = "macos") {
                    Key::Meta
                } else {
                    Key::Control
                };
                e.key(modifier, Direction::Press)
                    .map_err(|x| x.to_string())?;
                e.key(Key::Unicode('l'), Direction::Click)
                    .map_err(|x| x.to_string())?;
                e.key(modifier, Direction::Release)
                    .map_err(|x| x.to_string())?;
            }
            "laser_move" => {
                let (width, height) = e.main_display().map_err(|x| x.to_string())?;
                let x = (p["x"].as_f64().unwrap_or(0.5) * width as f64).round() as i32;
                let y = (p["y"].as_f64().unwrap_or(0.5) * height as f64).round() as i32;
                e.move_mouse(x, y, Coordinate::Abs)
                    .map_err(|x| x.to_string())?;
            }
            _ => {}
        },
        "power" | "display" | "system" => {
            return Err("This operating-system action is not implemented by the current desktop engine build.".into());
        }
        _ => {}
    }
    Ok(())
}

fn open_local_dashboard(url: &str) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const NO_WINDOW: u32 = 0x0800_0000;
        let app = format!("--app={url}");
        let opened = Command::new("cmd")
            .args(["/C", "start", "", "msedge", &app])
            .creation_flags(NO_WINDOW)
            .status()
            .is_ok_and(|s| s.success());
        if opened {
            return;
        }
    }
    #[cfg(target_os = "windows")]
    {
        let _ = Command::new("cmd").args(["/C", "start", "", url]).spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = Command::new("open").arg(url).spawn();
    }
    #[cfg(target_os = "linux")]
    {
        let _ = Command::new("xdg-open").arg(url).spawn();
    }
}

#[tokio::main]
async fn main() {
    let input = match Enigo::new(&Settings::default()) {
        Ok(x) => x,
        Err(e) => {
            eprintln!("Could not initialise native input: {e}");
            std::process::exit(2);
        }
    };
    let local_ips = collect_local_ips();
    let host_info = build_host_info(&local_ips);
    let st = Arc::new(AppState {
        sessions: Mutex::new(HashMap::new()),
        active_session_id: Mutex::new(String::new()),
        input: Arc::new(StdMutex::new(input)),
        agent: agent::AgentManager::new(),
        host_info,
        local_ips,
    });

    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods([Method::GET, Method::POST, Method::DELETE, Method::OPTIONS])
        .allow_headers([header::CONTENT_TYPE, header::AUTHORIZATION]);

    let admin = Router::new()
        .route("/", get(desktop_dashboard))
        .route("/api/status", get(status_json))
        .route("/api/pair/create", post(create_pair))
        .route("/api/saved", get(saved_data))
        .route("/api/devices/remove", post(remove_devices))
        .route("/api/cursor", post(save_cursor))
        .route("/api/quit", post(quit))
        .route("/api/approve", post(approve))
        .route("/api/update/check", post(|| run_update(update::check)))
        .route("/api/update/install", post(|| run_update(update::install)))
        .route("/api/ai/status", get(ai_status))
        .route("/api/ai/config", post(ai_config))
        .route("/api/ai/key", post(ai_key_save))
        .route("/api/ai/key/delete", post(ai_key_delete))
        .route("/api/ai/key/cancel", post(ai_key_cancel))
        .route("/api/ai/task", post(ai_task))
        .route("/api/ai/stop", post(ai_stop))
        .route("/api/ai/approve", post(ai_approve))
        .route("/api/ai/answer", post(ai_answer))
        .route("/api/ai/log/clear", post(ai_log_clear))
        .route_layer(middleware::from_fn(local_only));
    let public = Router::new()
        .route("/cursorh-logo-white.svg", get(logo_svg))
        .route("/api/health", get(health))
        .route("/api/discover", get(discover))
        .route("/ws", get(ws_route))
        .layer(cors);
    let app = Router::new()
        .merge(public)
        .merge(admin)
        .with_state(st.clone());

    let addr = SocketAddr::from(([0, 0, 0, 0], PORT));
    println!(
        "CURSORH Native Desktop Engine · {} · {}",
        st.host_info["platform"], st.host_info["arch"]
    );
    println!("Native mouse and keyboard input is initialised. Allow private-network access if prompted.");
    let listener = tokio::net::TcpListener::bind(addr)
        .await;
    let dashboard = format!("http://127.0.0.1:{}", PORT);
    let Ok(listener) = listener else {
        // Already running in the background: just show its window again.
        open_local_dashboard(&dashboard);
        return;
    };
    store::load();
    restore(&st).await;
    update::start();
    #[cfg(windows)]
    overlay::start();
    #[cfg(windows)]
    media::start();
    #[cfg(target_os = "linux")]
    media_linux::start();
    #[cfg(windows)]
    arrow::start();
    let _ = create_fresh_session(&st).await;
    open_local_dashboard(&format!("http://127.0.0.1:{}", PORT));
    let service = app.into_make_service_with_connect_info::<SocketAddr>();
    if let Err(e) = axum::serve(listener, service).tcp_nodelay(true).await {
        eprintln!("Engine stopped: {e}");
    }
}
