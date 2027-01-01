use crate::agent::provider::ToolDef;
use crate::agent::tools::list_windows::active_window_title;
use crate::agent::tools::{err, looks_sensitive_window, ok, Tool, ToolContext, ToolOutcome};
use enigo::Keyboard;
use serde_json::{json, Value};

pub struct TypeTextTool;

impl Tool for TypeTextTool {
    fn name(&self) -> &'static str {
        "type_text"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "Type plain text into the currently focused window (max 500 characters). Refuses to type when a password manager, sign-in prompt, or credential window is active.".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "text": {
                        "type": "string",
                        "description": "Text to type (max 500 characters)."
                    }
                },
                "required": ["text"]
            }),
        }
    }

    fn changes_screen(&self) -> bool {
        true
    }

    fn execute(&self, args: &Value, ctx: &ToolContext) -> ToolOutcome {
        let text = args["text"].as_str().unwrap_or("");
        if text.is_empty() {
            return err("Text cannot be empty.", "Provide the text to type.");
        }
        let len = text.chars().count();
        if len > 500 {
            return err(
                format!("Text is too long ({len} chars, max 500)."),
                "Break the text into smaller chunks under 500 characters.",
            );
        }
        if let Some(title) = active_window_title() {
            if looks_sensitive_window(&title) {
                return err(
                    "Refused to type because the active window looks like a password or sign-in dialog.",
                    "Focus a non-sensitive window (such as Notepad) or ask the user to type credentials directly.",
                );
            }
        }
        if crate::agent::accessibility::focused_element_is_password() {
            return err(
                "Refused to type because the currently focused control is a password field.",
                "Never enter passwords. Ask the user to type their password directly on the PC.",
            );
        }
        let Ok(mut enigo) = ctx.input.lock() else {
            return err("Input controller is busy.", "Try again.");
        };
        if let Err(e) = enigo.text(text) {
            return err(format!("Could not type text: {e}"), "Make sure a text box is focused.");
        }
        ok(json!({ "typedChars": len }))
    }
}
