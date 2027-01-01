use crate::agent::provider::ToolDef;
use crate::agent::tools::{err, ok, RiskLevel, Tool, ToolContext, ToolOutcome};
use serde_json::{json, Value};

pub struct OpenAppTool;

fn normalize_app_id(raw: &str) -> String {
    raw.trim().to_ascii_lowercase().replace(['_', ' '], "-")
}

fn is_system_settings_app(id: &str) -> bool {
    matches!(
        id,
        "settings" | "system-settings" | "control-panel" | "system-preferences"
    )
}

#[cfg(target_os = "windows")]
fn launch_app(id: &str) -> Result<String, String> {
    use std::os::windows::process::CommandExt;
    const NO_WINDOW: u32 = 0x0800_0000;

    let spawn = |prog: &str, args: &[&str]| {
        std::process::Command::new(prog)
            .args(args)
            .creation_flags(NO_WINDOW)
            .spawn()
            .map(|_| prog.to_string())
            .map_err(|e| format!("Could not launch '{id}': {e}"))
    };

    match id {
        "notepad" | "notes" => spawn("notepad.exe", &[]),
        "calc" | "calculator" => spawn("calc.exe", &[]),
        "explorer" | "files" | "file-explorer" => spawn("explorer.exe", &[]),
        "paint" => spawn("mspaint.exe", &[]),
        "edge" | "microsoft-edge" | "browser" => {
            spawn("rundll32", &["url.dll,FileProtocolHandler", "microsoft-edge:"])
        }
        "chrome" | "google-chrome" => spawn("cmd", &["/C", "start", "", "chrome"]),
        "firefox" => spawn("cmd", &["/C", "start", "", "firefox"]),
        "settings" | "system-settings" => {
            spawn("rundll32", &["url.dll,FileProtocolHandler", "ms-settings:"])
        }
        "control-panel" => spawn("control.exe", &[]),
        "terminal" | "windows-terminal" => spawn("wt.exe", &[]),
        "spotify" => spawn("rundll32", &["url.dll,FileProtocolHandler", "spotify:"]),
        "vlc" => spawn("cmd", &["/C", "start", "", "vlc"]),
        "vscode" | "vs-code" | "code" => spawn("cmd", &["/C", "start", "", "code"]),
        "word" => spawn("cmd", &["/C", "start", "", "winword"]),
        "excel" => spawn("cmd", &["/C", "start", "", "excel"]),
        "powerpoint" => spawn("cmd", &["/C", "start", "", "powerpnt"]),
        "task-manager" => spawn("taskmgr.exe", &[]),
        _ => Err(format!(
            "App '{id}' is not in the safe Phase 1 launch list."
        )),
    }
}

#[cfg(target_os = "macos")]
fn launch_app(id: &str) -> Result<String, String> {
    let app_name = match id {
        "notepad" | "notes" | "textedit" => "TextEdit",
        "calc" | "calculator" => "Calculator",
        "explorer" | "files" | "finder" => "Finder",
        "safari" | "browser" => "Safari",
        "chrome" | "google-chrome" => "Google Chrome",
        "firefox" => "Firefox",
        "settings" | "system-settings" | "system-preferences" => "System Settings",
        "terminal" => "Terminal",
        "spotify" => "Spotify",
        "vlc" => "VLC",
        "vscode" | "vs-code" | "code" => "Visual Studio Code",
        "word" => "Microsoft Word",
        "excel" => "Microsoft Excel",
        "powerpoint" => "Microsoft PowerPoint",
        "music" => "Music",
        _ => {
            return Err(format!(
                "App '{id}' is not in the safe Phase 1 launch list."
            ));
        }
    };
    std::process::Command::new("open")
        .args(["-a", app_name])
        .spawn()
        .map(|_| app_name.to_string())
        .map_err(|e| format!("Could not launch '{app_name}': {e}"))
}

#[cfg(target_os = "linux")]
fn launch_app(id: &str) -> Result<String, String> {
    let candidates: &[&str] = match id {
        "notepad" | "notes" => &["gnome-text-editor", "gedit", "kate", "mousepad"],
        "calc" | "calculator" => &["gnome-calculator", "kcalc", "galculator"],
        "explorer" | "files" | "file-explorer" => &["nautilus", "dolphin", "thunar", "xdg-open"],
        "chrome" | "google-chrome" => &["google-chrome", "chromium", "chromium-browser"],
        "firefox" | "browser" => &["firefox", "google-chrome", "chromium"],
        "settings" | "system-settings" => &["gnome-control-center", "systemsettings"],
        "terminal" => &["gnome-terminal", "konsole", "xfce4-terminal", "xterm"],
        "spotify" => &["spotify"],
        "vlc" => &["vlc"],
        "vscode" | "vs-code" | "code" => &["code"],
        _ => {
            return Err(format!(
                "App '{id}' is not in the safe Phase 1 launch list."
            ));
        }
    };
    for bin in candidates {
        let mut cmd = std::process::Command::new(bin);
        if *bin == "xdg-open" {
            if let Ok(home) = std::env::var("HOME") {
                cmd.arg(home);
            }
        }
        if cmd.spawn().is_ok() {
            return Ok((*bin).to_string());
        }
    }
    Err(format!("Could not find an installed Linux app for '{id}'."))
}

impl Tool for OpenAppTool {
    fn name(&self) -> &'static str {
        "open_app"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "Open a known desktop application directly without clicking icons. Supported names: notepad, calculator, explorer, edge, chrome, firefox, safari, paint, settings, terminal, spotify, vlc, vscode, word, excel, powerpoint, task-manager.".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "app": {
                        "type": "string",
                        "description": "Curated application name such as notepad, calculator, chrome, spotify, explorer, vscode, or settings."
                    }
                },
                "required": ["app"]
            }),
        }
    }

    fn risk(&self, args: &Value) -> RiskLevel {
        let id = normalize_app_id(args["app"].as_str().unwrap_or(""));
        if is_system_settings_app(&id) {
            RiskLevel::NeedsApproval("Opening system settings requires your approval.".to_string())
        } else {
            RiskLevel::Safe
        }
    }

    fn changes_screen(&self) -> bool {
        true
    }

    fn execute(&self, args: &Value, _ctx: &ToolContext) -> ToolOutcome {
        let raw = args["app"].as_str().unwrap_or("");
        let id = normalize_app_id(raw);
        if id.is_empty() {
            return err("Missing app name.", "Pass a supported app name such as notepad, chrome, or spotify.");
        }
        match launch_app(&id) {
            Ok(launched) => ok(json!({ "app": id, "launched": launched })),
            Err(e) => err(
                e,
                "Choose one of: notepad, calculator, explorer, edge, chrome, firefox, safari, paint, settings, terminal, spotify, vlc, vscode, word, excel, powerpoint.",
            ),
        }
    }
}
