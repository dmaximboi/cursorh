use crate::agent::provider::ToolDef;
use crate::agent::tools::{err, ok, RiskLevel, Tool, ToolContext, ToolOutcome};
use enigo::{Direction, Key, Keyboard};
use serde_json::{json, Value};

pub struct WindowControlTool;

fn send_combo(ctx: &ToolContext, mods: &[Key], key: Key) -> Result<(), String> {
    let mut enigo = ctx.input.lock().map_err(|_| "Input controller is busy.".to_string())?;
    for m in mods {
        enigo.key(*m, Direction::Press).map_err(|e| format!("Key press failed: {e}"))?;
    }
    let click_res = enigo.key(key, Direction::Click);
    for m in mods.iter().rev() {
        let _ = enigo.key(*m, Direction::Release);
    }
    click_res.map_err(|e| format!("Key click failed: {e}"))
}

impl Tool for WindowControlTool {
    fn name(&self) -> &'static str {
        "window_control"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "Manage the active window: minimize, maximize, restore, snap_left, snap_right, show_desktop, switch_window, or close. Closing a window asks user approval first.".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "action": {
                        "type": "string",
                        "enum": ["minimize", "maximize", "restore", "snap_left", "snap_right", "show_desktop", "switch_window", "close"]
                    }
                },
                "required": ["action"]
            }),
        }
    }

    fn risk(&self, args: &Value) -> RiskLevel {
        if args["action"].as_str() == Some("close") {
            RiskLevel::NeedsApproval("Close the active window? Unsaved changes may be lost.".to_string())
        } else {
            RiskLevel::Safe
        }
    }

    fn changes_screen(&self) -> bool {
        true
    }

    fn execute(&self, args: &Value, ctx: &ToolContext) -> ToolOutcome {
        let action = args["action"].as_str().unwrap_or("");
        let primary = Key::Meta;
        let res = match action {
            "minimize" => {
                if cfg!(target_os = "macos") {
                    send_combo(ctx, &[Key::Meta], Key::Unicode('m'))
                } else {
                    send_combo(ctx, &[primary], Key::DownArrow)
                }
            }
            "maximize" => send_combo(ctx, &[primary], Key::UpArrow),
            "restore" => send_combo(ctx, &[primary], Key::DownArrow),
            "snap_left" => send_combo(ctx, &[primary], Key::LeftArrow),
            "snap_right" => send_combo(ctx, &[primary], Key::RightArrow),
            "show_desktop" => {
                if cfg!(target_os = "macos") {
                    send_combo(ctx, &[], Key::F11)
                } else {
                    send_combo(ctx, &[primary], Key::Unicode('d'))
                }
            }
            "switch_window" => {
                if cfg!(target_os = "macos") {
                    send_combo(ctx, &[Key::Meta], Key::Tab)
                } else {
                    send_combo(ctx, &[Key::Alt], Key::Tab)
                }
            }
            "close" => {
                if cfg!(target_os = "macos") {
                    send_combo(ctx, &[Key::Meta], Key::Unicode('w'))
                } else {
                    send_combo(ctx, &[Key::Alt], Key::F4)
                }
            }
            _ => Err("Unsupported window_control action.".to_string()),
        };
        match res {
            Ok(()) => ok(json!({ "action": action })),
            Err(e) => err(e, "Check that the target window is active."),
        }
    }
}
