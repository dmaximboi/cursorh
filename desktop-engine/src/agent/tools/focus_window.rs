use crate::agent::provider::ToolDef;
use crate::agent::tools::list_windows::enumerate_windows;
use crate::agent::tools::{err, ok, Tool, ToolContext, ToolOutcome};
use serde_json::{json, Value};

pub struct FocusWindowTool;

#[cfg(target_os = "windows")]
fn focus_by_id(id: &str) -> Result<(), String> {
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::WindowsAndMessaging::{SetForegroundWindow, ShowWindow, SW_RESTORE};
    let raw: isize = id.parse().map_err(|_| "Invalid window handle.".to_string())?;
    let hwnd = raw as HWND;
    if hwnd.is_null() {
        return Err("Window handle is no longer valid.".to_string());
    }
    unsafe {
        ShowWindow(hwnd, SW_RESTORE);
        if SetForegroundWindow(hwnd) == 0 {
            return Err("Windows prevented bringing this window to the front.".to_string());
        }
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn focus_by_title(title: &str) -> Result<(), String> {
    let app_name = title.split(" - ").next().unwrap_or(title).trim();
    if app_name.is_empty() {
        return Err("Invalid window title.".to_string());
    }
    // Pass the app name as an argv parameter to avoid AppleScript string injection.
    let script = "on run argv\ntell application (item 1 of argv) to activate\nend run";
    let out = std::process::Command::new("osascript")
        .args(["-e", script, app_name])
        .output()
        .map_err(|e| format!("Could not focus window: {e}"))?;
    if !out.status.success() {
        return Err(format!("macOS could not activate '{app_name}'."));
    }
    Ok(())
}

#[cfg(target_os = "linux")]
fn focus_by_id(id: &str) -> Result<(), String> {
    if let Ok(status) = std::process::Command::new("wmctrl").args(["-ia", id]).status() {
        if status.success() {
            return Ok(());
        }
    }
    if let Ok(status) = std::process::Command::new("xdotool")
        .args(["windowactivate", id])
        .status()
    {
        if status.success() {
            return Ok(());
        }
    }
    Err("Could not focus window. Install 'wmctrl' or 'xdotool' on Linux.".to_string())
}

impl Tool for FocusWindowTool {
    fn name(&self) -> &'static str {
        "focus_window"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "Bring an already open window to the front by matching part of its title (case-insensitive).".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "title": {
                        "type": "string",
                        "description": "Substring of the window title to focus."
                    }
                },
                "required": ["title"]
            }),
        }
    }

    fn changes_screen(&self) -> bool {
        true
    }

    fn execute(&self, args: &Value, _ctx: &ToolContext) -> ToolOutcome {
        let needle = args["title"].as_str().unwrap_or("").trim().to_ascii_lowercase();
        if needle.is_empty() {
            return err("Window title query cannot be empty.", "Call list_windows first to see available titles.");
        }
        let windows = match enumerate_windows() {
            Ok(w) => w,
            Err(e) => return err(e, "Use open_app if window focusing is unavailable."),
        };
        let Some(matched) = windows
            .into_iter()
            .find(|w| w.title.to_ascii_lowercase().contains(&needle))
        else {
            return err(
                format!("No visible window title matches '{needle}'."),
                "Call list_windows to inspect exact window titles, or use open_app.",
            );
        };

        #[cfg(target_os = "macos")]
        let res = focus_by_title(&matched.title);
        #[cfg(not(target_os = "macos"))]
        let res = focus_by_id(&matched.id);

        match res {
            Ok(()) => ok(json!({ "focused": matched.title, "untrustedData": true })),
            Err(e) => err(e, "Try asking the user to click the window once."),
        }
    }
}
