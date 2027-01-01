//! Cursorh AI tool registry (39 live tools covering 120+ PC actions).
//! Adding a tool = adding one file in `src/agent/tools/` and registering it in `registry()`.
//! Medium-strict guardrails (approvals, secret/system path blocks, hard-deny command filter) are enforced in code.

pub mod ask_user;
pub mod browser_action;
pub mod click;
pub mod delete_file;
pub mod discover_capabilities;
pub mod display_control;
pub mod double_click;
pub mod drag;
pub mod edit_file;
pub mod finish;
pub mod focus_window;
pub mod get_clipboard;
pub mod inspect_ui;
pub mod list_dir;
pub mod list_windows;
pub mod media_control;
pub mod move_file;
pub mod network_info;
pub mod open_app;
pub mod open_latest_file;
pub mod open_url;
pub mod press_keys;
pub mod process_manager;
pub mod read_file;
pub mod right_click;
pub mod run_command;
pub mod schedule_task;
pub mod scroll;
pub mod search_files;
pub mod set_clipboard;
pub mod set_volume;
pub mod system_info;
pub mod system_power;
pub mod take_note;
pub mod take_screenshot;
pub mod type_text;
pub mod wait;
pub mod window_control;
pub mod write_file;

use crate::agent::provider::ToolDef;
use crate::agent::screen::{map_image_to_screen, CaptureMeta, CapturedScreen};
use enigo::{Coordinate, Enigo, Mouse};
use serde_json::{json, Value};
use std::sync::{atomic::AtomicBool, Arc, Mutex as StdMutex};

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RiskLevel {
    Safe,
    NeedsApproval(String),
}

pub enum ToolOutcome {
    /// Normal JSON result fed back to the model.
    Result(Value),
    /// Ask the user one clarifying question and feed their answer back to the model.
    AskUser(String),
    /// Finish the task cleanly (`success = true` or `false`).
    Finish { success: bool, summary: String },
}

pub struct ToolContext {
    pub input: Arc<StdMutex<Enigo>>,
    pub stop: Arc<AtomicBool>,
    pub last_screen: Arc<StdMutex<Option<CaptureMeta>>>,
    pub pending_screen: Arc<StdMutex<Option<CapturedScreen>>>,
    pub expected_mouse: Arc<StdMutex<Option<(i32, i32)>>>,
}

pub trait Tool: Send + Sync {
    fn name(&self) -> &'static str;
    fn def(&self) -> ToolDef;
    fn risk(&self, _args: &Value) -> RiskLevel {
        RiskLevel::Safe
    }
    /// Returns true if the engine should capture and return a fresh screenshot after this tool runs.
    fn changes_screen(&self) -> bool {
        false
    }
    fn execute(&self, args: &Value, ctx: &ToolContext) -> ToolOutcome;
}

/// Maps screenshot pixel coordinates using the latest capture metadata and moves the real pointer.
/// Updates `ctx.expected_mouse` so our real-mouse-movement safety stop ignores agent-initiated moves.
pub fn map_and_move_pointer(ctx: &ToolContext, img_x: f64, img_y: f64) -> Result<(i32, i32), String> {
    let meta = ctx
        .last_screen
        .lock()
        .map_err(|_| "Screen state lock failed.".to_string())?
        .clone()
        .ok_or_else(|| "No screenshot has been taken yet. Call take_screenshot first.".to_string())?;
    let (sx, sy) = map_image_to_screen(&meta, img_x, img_y)?;
    let mut enigo = ctx
        .input
        .lock()
        .map_err(|_| "Input controller is busy.".to_string())?;
    enigo
        .move_mouse(sx, sy, Coordinate::Abs)
        .map_err(|e| format!("Could not move mouse: {e}"))?;
    let actual = enigo.location().unwrap_or((sx, sy));
    drop(enigo);
    if let Ok(mut exp) = ctx.expected_mouse.lock() {
        *exp = Some(actual);
    }
    Ok((sx, sy))
}

pub fn ok(mut extra: Value) -> ToolOutcome {
    if let Some(obj) = extra.as_object_mut() {
        obj.entry("ok").or_insert(json!(true));
    }
    ToolOutcome::Result(extra)
}

pub fn err(message: impl Into<String>, hint: impl Into<String>) -> ToolOutcome {
    ToolOutcome::Result(json!({
        "ok": false,
        "error": message.into(),
        "hint": hint.into()
    }))
}

/// Rejects dangerous schemes and shell control characters before opening URLs or files.
pub fn validate_http_url(raw: &str) -> Result<String, String> {
    let url = raw.trim();
    if url.is_empty() || url.len() > 2048 {
        return Err("URL must be between 1 and 2048 characters.".to_string());
    }
    let lower = url.to_ascii_lowercase();
    if !lower.starts_with("https://") && !lower.starts_with("http://") {
        return Err("Only http:// and https:// URLs are allowed.".to_string());
    }
    if url
        .chars()
        .any(|c| c.is_control() || matches!(c, '\n' | '\r' | '"' | '`' | '|'))
    {
        return Err("URL contains unsupported characters.".to_string());
    }
    let after_scheme = if lower.starts_with("https://") {
        &url[8..]
    } else {
        &url[7..]
    };
    let host = after_scheme.split('/').next().unwrap_or("");
    let host_no_port = host.split(':').next().unwrap_or("");
    if host_no_port.is_empty() || (!host_no_port.contains('.') && host_no_port != "localhost") {
        return Err("URL must include a valid host name.".to_string());
    }
    Ok(url.to_string())
}

/// Opens a validated URL or file path directly through the OS handler without invoking a shell.
pub fn open_with_os(target: &str) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const NO_WINDOW: u32 = 0x0800_0000;
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", target])
            .creation_flags(NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Could not open target: {e}"))?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(target)
            .spawn()
            .map_err(|e| format!("Could not open target: {e}"))?;
        return Ok(());
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(target)
            .spawn()
            .map_err(|e| format!("Could not open target: {e}"))?;
        return Ok(());
    }
}

/// Returns true if a window title strongly suggests a password entry or sensitive credential dialog.
pub fn looks_sensitive_window(title: &str) -> bool {
    let t = title.to_ascii_lowercase();
    [
        "password",
        "bitwarden",
        "1password",
        "keepass",
        "lastpass",
        "dashlane",
        "windows security",
        "credential",
        "keychain",
        "sign in",
    ]
    .iter()
    .any(|w| t.contains(w))
}

/// Returns true if a press_keys combo or text action looks like a destructive/system action.
pub fn sensitive_key_combo_reason(keys: &[String]) -> Option<String> {
    let lower: Vec<String> = keys.iter().map(|k| k.to_ascii_lowercase()).collect();
    let has = |name: &str| lower.iter().any(|k| k == name);
    let has_meta = has("meta") || has("win") || has("super") || has("cmd") || has("command");
    if has("delete") && (has("shift") || has("control") || has("ctrl")) {
        return Some("This key shortcut may permanently delete selected items.".to_string());
    }
    if has("alt") && has("f4") {
        return Some("Alt+F4 closes the active window or may shut down Windows.".to_string());
    }
    if has_meta && has("r") {
        return Some("Win+R opens the Run dialog, which can execute arbitrary commands.".to_string());
    }
    if has_meta && has("x") {
        return Some("Win+X opens the system power-user menu.".to_string());
    }
    None
}

/// Returns the user's home directory on Windows, macOS, or Linux.
pub fn user_home_dir() -> Option<std::path::PathBuf> {
    #[cfg(target_os = "windows")]
    {
        if let Ok(profile) = std::env::var("USERPROFILE") {
            return Some(std::path::PathBuf::from(profile));
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        if let Ok(home) = std::env::var("HOME") {
            return Some(std::path::PathBuf::from(home));
        }
    }
    None
}

fn normalize_path_lexical(path: &std::path::Path) -> std::path::PathBuf {
    use std::path::Component;
    let mut out = std::path::PathBuf::new();
    for comp in path.components() {
        match comp {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other.as_os_str()),
        }
    }
    out
}

/// Canonicalizes the deepest existing ancestor so symlinks and `..` cannot bypass security checks.
fn resolve_canonical_with_tail(path: &std::path::Path) -> std::path::PathBuf {
    let mut tail = Vec::new();
    let mut cur = path;
    loop {
        if let Ok(canon) = std::fs::canonicalize(cur) {
            let mut full = canon;
            for seg in tail.into_iter().rev() {
                full.push(seg);
            }
            return normalize_path_lexical(&full);
        }
        let Some(name) = cur.file_name() else {
            return normalize_path_lexical(path);
        };
        tail.push(name.to_os_string());
        let Some(parent) = cur.parent() else {
            return normalize_path_lexical(path);
        };
        cur = parent;
    }
}

/// Resolves user-friendly aliases (`~`, `Desktop`, `Documents`, `Downloads`, `Pictures`, `Music`, `Videos`)
/// and absolute paths, then normalizes `..` and symlinks cleanly.
pub fn resolve_user_path(raw: &str) -> Result<std::path::PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 1024 {
        return Err("Path must be between 1 and 1024 characters.".to_string());
    }
    if trimmed.chars().any(|c| c.is_control()) {
        return Err("Path contains invalid control characters.".to_string());
    }
    let initial = if trimmed == "~" || trimmed.starts_with("~/") || trimmed.starts_with("~\\") {
        let home = user_home_dir().ok_or_else(|| "Could not locate home directory.".to_string())?;
        let rest = trimmed.trim_start_matches('~').trim_start_matches(['/', '\\']);
        if rest.is_empty() { home } else { home.join(rest) }
    } else {
        let lower = trimmed.to_ascii_lowercase();
        let mut matched_alias = None;
        for (alias, folder) in [
            ("desktop", "Desktop"),
            ("documents", "Documents"),
            ("downloads", "Downloads"),
            ("pictures", "Pictures"),
            ("music", "Music"),
            ("videos", "Videos"),
        ] {
            if lower == alias {
                let home = user_home_dir().ok_or_else(|| "Could not locate home directory.".to_string())?;
                matched_alias = Some(home.join(folder));
                break;
            }
            if lower.starts_with(&format!("{alias}/")) || lower.starts_with(&format!("{alias}\\")) {
                let home = user_home_dir().ok_or_else(|| "Could not locate home directory.".to_string())?;
                let rest = &trimmed[alias.len() + 1..];
                matched_alias = Some(home.join(folder).join(rest));
                break;
            }
        }
        if let Some(p) = matched_alias {
            p
        } else {
            let p = std::path::PathBuf::from(trimmed);
            if p.is_absolute() {
                p
            } else {
                let home = user_home_dir().ok_or_else(|| "Could not locate home directory.".to_string())?;
                home.join(p)
            }
        }
    };
    Ok(resolve_canonical_with_tail(&normalize_path_lexical(&initial)))
}

/// Blocks reading, modifying, or deleting credential/secret files so prompt injection cannot steal keys.
pub fn is_sensitive_path(path: &std::path::Path) -> bool {
    let norm = resolve_canonical_with_tail(&normalize_path_lexical(path));
    let s = norm.to_string_lossy().to_ascii_lowercase().replace('\\', "/");
    let name = norm
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if name == ".env" || name.starts_with(".env.") || name == ".envrc" {
        return true;
    }
    if matches!(
        name.as_str(),
        ".npmrc" | ".netrc" | ".pypirc" | ".git-credentials" | "wallet.dat"
            | "login data" | "cookies" | "cookies.sqlite" | "credentials.json" | "secrets.json"
    ) {
        return true;
    }
    if name.starts_with("id_rsa")
        || name.starts_with("id_ed25519")
        || name.starts_with("id_ecdsa")
        || name.starts_with("id_dsa")
    {
        return true;
    }
    if [".pem", ".key", ".pfx", ".p12", ".kdbx", ".jks", ".keystore"]
        .iter()
        .any(|ext| name.ends_with(ext))
    {
        return true;
    }
    ["/.ssh/", "/.aws/", "/.gnupg/", "/keychains/", "/credential"]
        .iter()
        .any(|seg| s.contains(seg))
        || s.ends_with("/.ssh")
        || s.ends_with("/.aws")
        || s.ends_with("/.gnupg")
}

/// Prevents deleting or overwriting OS roots, system folders (and their subpaths), or the user's home root.
pub fn is_protected_system_path(path: &std::path::Path) -> bool {
    let norm_path = resolve_canonical_with_tail(&normalize_path_lexical(path));
    let mut norm = norm_path.to_string_lossy().to_ascii_lowercase().replace('\\', "/");
    if let Some(stripped) = norm.strip_prefix("//?/") {
        norm = stripped.to_string();
    }
    let trimmed = norm.trim_end_matches('/');
    if trimmed.is_empty() || trimmed == "/" || (trimmed.len() == 2 && trimmed.ends_with(':')) {
        return true;
    }
    if let Some(home) = user_home_dir() {
        let h_canon = resolve_canonical_with_tail(&home);
        let h = h_canon.to_string_lossy().to_ascii_lowercase().replace('\\', "/");
        let h_trim = h.strip_prefix("//?/").unwrap_or(&h).trim_end_matches('/');
        if trimmed == h_trim {
            return true;
        }
    }
    const BLOCKED_EXACT: &[&str] = &["/users", "/home", "c:/users"];
    if BLOCKED_EXACT.iter().any(|b| trimmed == *b) {
        return true;
    }
    const BLOCKED_TREES: &[&str] = &[
        "/etc", "/usr", "/bin", "/sbin", "/lib", "/var", "/boot", "/dev", "/proc", "/sys",
        "/system", "/library", "/applications",
        "c:/windows", "c:/program files", "c:/program files (x86)", "c:/programdata",
    ];
    BLOCKED_TREES
        .iter()
        .any(|b| trimmed == *b || trimmed.starts_with(&format!("{b}/")))
}

/// Hard-denies catastrophic destructive or credential-stealing shell commands even if requested.
pub fn dangerous_command_reason(command: &str) -> Option<&'static str> {
    let collapsed = command
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_ascii_lowercase();
    if collapsed.is_empty() {
        return Some("Command cannot be empty.");
    }
    let checks: &[(&str, &str)] = &[
        ("rm -rf /", "Recursive root deletion is hard-blocked."),
        ("rm -fr /", "Recursive root deletion is hard-blocked."),
        ("rm -r -f /", "Recursive root deletion is hard-blocked."),
        ("rm -rf ~", "Recursive home-directory deletion is hard-blocked."),
        ("rm -fr ~", "Recursive home-directory deletion is hard-blocked."),
        ("rm -rf $home", "Recursive home-directory deletion is hard-blocked."),
        ("rm -rf *", "Recursive wildcard deletion is hard-blocked."),
        ("format c:", "Disk formatting is hard-blocked."),
        ("format d:", "Disk formatting is hard-blocked."),
        ("diskpart", "Disk partitioning commands are hard-blocked."),
        ("mkfs", "Filesystem formatting is hard-blocked."),
        ("dd if=", "Raw block-device writes are hard-blocked."),
        ("vssadmin delete shadows", "Deleting shadow backups is hard-blocked."),
        ("bcdedit", "Modifying boot configuration is hard-blocked."),
        ("reg delete", "Deleting Windows registry keys is hard-blocked."),
        ("mimikatz", "Credential-dumping tools are hard-blocked."),
        ("lsass", "Accessing LSASS credentials is hard-blocked."),
        ("certutil -urlcache", "Downloading arbitrary executables via certutil is hard-blocked."),
        ("invoke-expression", "Dynamic PowerShell Invoke-Expression is hard-blocked."),
        ("stop-computer", "Use system_power instead of raw shutdown commands."),
        ("remove-item -recurse -force c:", "Recursive system drive deletion is hard-blocked."),
        (":(){:|:&};:", "Fork bombs are hard-blocked."),
    ];
    for (needle, reason) in checks {
        if collapsed.contains(needle) {
            return Some(*reason);
        }
    }
    let compact = collapsed.replace(' ', "");
    if (collapsed.contains("curl") || collapsed.contains("wget"))
        && (compact.contains("|sh") || compact.contains("|bash") || compact.contains("|zsh"))
    {
        return Some("Piping downloaded scripts straight into a shell is hard-blocked.");
    }
    if (collapsed.contains("iwr") || collapsed.contains("invoke-webrequest"))
        && compact.contains("|iex")
    {
        return Some("Piping downloaded PowerShell scripts straight into iex is hard-blocked.");
    }
    None
}

/// Helper to spawn background system commands silently on Windows (no flashing console window).
pub fn silent_command(program: &str) -> std::process::Command {
    #[allow(unused_mut)]
    let mut cmd = std::process::Command::new(program);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(NO_WINDOW);
    }
    cmd
}

/// Truncates UTF-8 output safely at a character boundary.
pub fn truncate_utf8(s: &str, max_bytes: usize) -> String {
    if s.len() <= max_bytes {
        return s.to_string();
    }
    let mut end = max_bytes;
    while end > 0 && !s.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}...(truncated)", &s[..end])
}

pub fn registry() -> Vec<Box<dyn Tool>> {
    vec![
        Box::new(discover_capabilities::DiscoverCapabilitiesTool),
        Box::new(take_screenshot::TakeScreenshotTool),
        Box::new(inspect_ui::InspectUiTool),
        Box::new(open_url::OpenUrlTool),
        Box::new(browser_action::BrowserActionTool),
        Box::new(open_app::OpenAppTool),
        Box::new(list_windows::ListWindowsTool),
        Box::new(focus_window::FocusWindowTool),
        Box::new(window_control::WindowControlTool),
        Box::new(display_control::DisplayControlTool),
        Box::new(system_info::SystemInfoTool),
        Box::new(system_power::SystemPowerTool),
        Box::new(process_manager::ProcessManagerTool),
        Box::new(network_info::NetworkInfoTool),
        Box::new(list_dir::ListDirTool),
        Box::new(read_file::ReadFileTool),
        Box::new(write_file::WriteFileTool),
        Box::new(edit_file::EditFileTool),
        Box::new(search_files::SearchFilesTool),
        Box::new(move_file::MoveFileTool),
        Box::new(delete_file::DeleteFileTool),
        Box::new(open_latest_file::OpenLatestFileTool),
        Box::new(get_clipboard::GetClipboardTool),
        Box::new(set_clipboard::SetClipboardTool),
        Box::new(take_note::TakeNoteTool),
        Box::new(click::ClickTool),
        Box::new(double_click::DoubleClickTool),
        Box::new(right_click::RightClickTool),
        Box::new(drag::DragTool),
        Box::new(scroll::ScrollTool),
        Box::new(media_control::MediaControlTool),
        Box::new(set_volume::SetVolumeTool),
        Box::new(type_text::TypeTextTool),
        Box::new(press_keys::PressKeysTool),
        Box::new(schedule_task::ScheduleTaskTool),
        Box::new(run_command::RunCommandTool),
        Box::new(wait::WaitTool),
        Box::new(ask_user::AskUserTool),
        Box::new(finish::FinishTool),
    ]
}

pub fn find_tool<'a>(tools: &'a [Box<dyn Tool>], name: &str) -> Option<&'a dyn Tool> {
    tools.iter().find(|t| t.name() == name).map(|t| t.as_ref())
}
