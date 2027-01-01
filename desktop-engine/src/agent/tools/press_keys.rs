use crate::agent::provider::ToolDef;
use crate::agent::tools::{err, ok, sensitive_key_combo_reason, RiskLevel, Tool, ToolContext, ToolOutcome};
use enigo::{Direction, Key, Keyboard};
use serde_json::{json, Value};

pub struct PressKeysTool;

fn parse_keys_arg(args: &Value) -> Vec<String> {
    args["keys"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

fn resolve_key(name: &str) -> Option<Key> {
    match name.to_ascii_lowercase().as_str() {
        "ctrl" | "control" => Some(Key::Control),
        "shift" => Some(Key::Shift),
        "alt" => Some(Key::Alt),
        "meta" | "win" | "super" | "cmd" | "command" => Some(Key::Meta),
        "enter" | "return" => Some(Key::Return),
        "escape" | "esc" => Some(Key::Escape),
        "tab" => Some(Key::Tab),
        "space" => Some(Key::Space),
        "backspace" => Some(Key::Backspace),
        "delete" | "del" => Some(Key::Delete),
        "up" | "arrowup" => Some(Key::UpArrow),
        "down" | "arrowdown" => Some(Key::DownArrow),
        "left" | "arrowleft" => Some(Key::LeftArrow),
        "right" | "arrowright" => Some(Key::RightArrow),
        "home" => Some(Key::Home),
        "end" => Some(Key::End),
        "pageup" => Some(Key::PageUp),
        "pagedown" => Some(Key::PageDown),
        other => crate::map_key(other, other),
    }
}

impl Tool for PressKeysTool {
    fn name(&self) -> &'static str {
        "press_keys"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "Press a single key or a short keyboard shortcut (1 to 4 keys held together, then released), such as [\"enter\"], [\"ctrl\", \"l\"], or [\"ctrl\", \"s\"].".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "keys": {
                        "type": "array",
                        "items": { "type": "string" },
                        "minItems": 1,
                        "maxItems": 4,
                        "description": "Keys to press in order, e.g. [\"ctrl\", \"t\"] or [\"enter\"]."
                    }
                },
                "required": ["keys"]
            }),
        }
    }

    fn risk(&self, args: &Value) -> RiskLevel {
        let keys = parse_keys_arg(args);
        if let Some(reason) = sensitive_key_combo_reason(&keys) {
            RiskLevel::NeedsApproval(reason)
        } else {
            RiskLevel::Safe
        }
    }

    fn changes_screen(&self) -> bool {
        true
    }

    fn execute(&self, args: &Value, ctx: &ToolContext) -> ToolOutcome {
        let raw_keys = parse_keys_arg(args);
        if raw_keys.is_empty() || raw_keys.len() > 4 {
            return err(
                "Provide between 1 and 4 keys.",
                "Example: [\"ctrl\", \"s\"] or [\"enter\"].",
            );
        }
        let mut mapped = Vec::with_capacity(raw_keys.len());
        for k in &raw_keys {
            let Some(key) = resolve_key(k) else {
                return err(
                    format!("Unrecognized key name '{k}'."),
                    "Use standard names like ctrl, shift, alt, enter, tab, escape, space, delete, or single letters.",
                );
            };
            mapped.push(key);
        }

        let Ok(mut enigo) = ctx.input.lock() else {
            return err("Input controller is busy.", "Try again.");
        };
        if mapped.len() == 1 {
            let _ = enigo.key(mapped[0], Direction::Click);
        } else {
            for k in &mapped {
                let _ = enigo.key(*k, Direction::Press);
            }
            for k in mapped.iter().rev() {
                let _ = enigo.key(*k, Direction::Release);
            }
        }
        ok(json!({ "keys": raw_keys }))
    }
}
