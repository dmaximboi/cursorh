use crate::agent::provider::ToolDef;
use crate::agent::tools::{err, ok, Tool, ToolContext, ToolOutcome};
use enigo::{Direction, Key, Keyboard};
use serde_json::{json, Value};

pub struct BrowserActionTool;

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

impl Tool for BrowserActionTool {
    fn name(&self) -> &'static str {
        "browser_action"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "Send fast browser control shortcuts to the focused browser window: new_tab, close_tab, reopen_tab, next_tab, prev_tab, back, forward, refresh, address_bar, find, zoom_in, zoom_out, zoom_reset, fullscreen.".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "action": {
                        "type": "string",
                        "enum": [
                            "new_tab", "close_tab", "reopen_tab", "next_tab", "prev_tab",
                            "back", "forward", "refresh", "address_bar", "find",
                            "zoom_in", "zoom_out", "zoom_reset", "fullscreen"
                        ]
                    }
                },
                "required": ["action"]
            }),
        }
    }

    fn changes_screen(&self) -> bool {
        true
    }

    fn execute(&self, args: &Value, ctx: &ToolContext) -> ToolOutcome {
        let action = args["action"].as_str().unwrap_or("");
        let primary = if cfg!(target_os = "macos") { Key::Meta } else { Key::Control };
        let res = match action {
            "new_tab" => send_combo(ctx, &[primary], Key::Unicode('t')),
            "close_tab" => send_combo(ctx, &[primary], Key::Unicode('w')),
            "reopen_tab" => send_combo(ctx, &[primary, Key::Shift], Key::Unicode('t')),
            "next_tab" => send_combo(ctx, &[Key::Control], Key::Tab),
            "prev_tab" => send_combo(ctx, &[Key::Control, Key::Shift], Key::Tab),
            "back" => {
                if cfg!(target_os = "macos") {
                    send_combo(ctx, &[Key::Meta], Key::LeftArrow)
                } else {
                    send_combo(ctx, &[Key::Alt], Key::LeftArrow)
                }
            }
            "forward" => {
                if cfg!(target_os = "macos") {
                    send_combo(ctx, &[Key::Meta], Key::RightArrow)
                } else {
                    send_combo(ctx, &[Key::Alt], Key::RightArrow)
                }
            }
            "refresh" => send_combo(ctx, &[primary], Key::Unicode('r')),
            "address_bar" => send_combo(ctx, &[primary], Key::Unicode('l')),
            "find" => send_combo(ctx, &[primary], Key::Unicode('f')),
            "zoom_in" => send_combo(ctx, &[primary], Key::Unicode('+')),
            "zoom_out" => send_combo(ctx, &[primary], Key::Unicode('-')),
            "zoom_reset" => send_combo(ctx, &[primary], Key::Unicode('0')),
            "fullscreen" => send_combo(ctx, &[], Key::F11),
            _ => Err("Unsupported browser action.".to_string()),
        };
        match res {
            Ok(()) => ok(json!({ "action": action })),
            Err(e) => err(e, "Focus a browser window first using focus_window or open_url."),
        }
    }
}
