use crate::agent::provider::ToolDef;
use crate::agent::tools::{err, ok, Tool, ToolContext, ToolOutcome};
use serde_json::{json, Value};

pub struct MediaControlTool;

impl Tool for MediaControlTool {
    fn name(&self) -> &'static str {
        "media_control"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "Control media playback or step volume using OS media keys. Use set_volume instead when the user asks for a specific percentage.".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "command": {
                        "type": "string",
                        "enum": ["play_pause", "prev", "next", "stop", "vol_up", "vol_down", "mute"],
                        "description": "Media command to send."
                    }
                },
                "required": ["command"]
            }),
        }
    }

    fn execute(&self, args: &Value, ctx: &ToolContext) -> ToolOutcome {
        let cmd = args["command"].as_str().unwrap_or("");
        if !matches!(
            cmd,
            "play_pause" | "prev" | "next" | "stop" | "vol_up" | "vol_down" | "mute"
        ) {
            return err(
                format!("Unsupported media command '{cmd}'."),
                "Use one of: play_pause, prev, next, stop, vol_up, vol_down, mute.",
            );
        }
        let Ok(mut enigo) = ctx.input.lock() else {
            return err("Input controller is busy.", "Try again.");
        };
        match crate::apply_media(&mut enigo, cmd) {
            Ok(()) => ok(json!({ "command": cmd })),
            Err(e) => err(e, "Try another media command or use set_volume."),
        }
    }
}
