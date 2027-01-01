use crate::agent::provider::ToolDef;
use crate::agent::tools::{err, ok, silent_command, Tool, ToolContext, ToolOutcome};
use serde_json::{json, Value};
use std::io::Write;
use std::process::Stdio;

pub struct SetClipboardTool;

fn write_clipboard(text: &str) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    let mut cmd = {
        let mut c = silent_command("powershell");
        c.args(["-NoProfile", "-Command", "Set-Clipboard -Value ([Console]::In.ReadToEnd())"]);
        c
    };
    #[cfg(target_os = "macos")]
    let mut cmd = silent_command("pbcopy");
    #[cfg(target_os = "linux")]
    let mut cmd = {
        if std::env::var_os("WAYLAND_DISPLAY").is_some() {
            silent_command("wl-copy")
        } else {
            let mut c = silent_command("xclip");
            c.args(["-selection", "clipboard"]);
            c
        }
    };

    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Could not open clipboard command: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(text.as_bytes())
            .map_err(|e| format!("Could not write clipboard text: {e}"))?;
    }
    let status = child.wait().map_err(|e| format!("Clipboard command failed: {e}"))?;
    if !status.success() {
        return Err("Clipboard command exited with an error.".to_string());
    }
    Ok(())
}

impl Tool for SetClipboardTool {
    fn name(&self) -> &'static str {
        "set_clipboard"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "Copy plain text to the PC clipboard (max 20,000 characters) without typing keystrokes.".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "text": { "type": "string", "description": "Text to copy into the clipboard." }
                },
                "required": ["text"]
            }),
        }
    }

    fn execute(&self, args: &Value, _ctx: &ToolContext) -> ToolOutcome {
        let text = args["text"].as_str().unwrap_or("");
        if text.len() > 20_000 {
            return err("Clipboard text exceeds 20,000 bytes.", "Shorten the text or save it to a file with write_file.");
        }
        match write_clipboard(text) {
            Ok(()) => ok(json!({ "copiedBytes": text.len() })),
            Err(e) => err(e, "Use type_text into a focused box as a fallback."),
        }
    }
}
