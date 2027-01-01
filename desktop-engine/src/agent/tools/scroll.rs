use crate::agent::provider::ToolDef;
use crate::agent::tools::{err, map_and_move_pointer, ok, Tool, ToolContext, ToolOutcome};
use enigo::{Axis, Mouse};
use serde_json::{json, Value};

pub struct ScrollTool;

impl Tool for ScrollTool {
    fn name(&self) -> &'static str {
        "scroll"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "Scroll vertically or horizontally. Optionally pass (x, y) in the latest screenshot's pixel coordinates to place the pointer over a specific area before scrolling.".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "direction": {
                        "type": "string",
                        "enum": ["up", "down", "left", "right"],
                        "description": "Scroll direction."
                    },
                    "amount": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": 10,
                        "description": "Scroll steps (1 to 10, defaults to 3)."
                    },
                    "x": { "type": "number", "description": "Optional X coordinate in the latest screenshot." },
                    "y": { "type": "number", "description": "Optional Y coordinate in the latest screenshot." }
                },
                "required": ["direction"]
            }),
        }
    }

    fn changes_screen(&self) -> bool {
        true
    }

    fn execute(&self, args: &Value, ctx: &ToolContext) -> ToolOutcome {
        let dir = args["direction"].as_str().unwrap_or("");
        if !matches!(dir, "up" | "down" | "left" | "right") {
            return err("direction must be up, down, left, or right.", "Pass a valid scroll direction.");
        }
        if let (Some(x), Some(y)) = (args["x"].as_f64(), args["y"].as_f64()) {
            if let Err(e) = map_and_move_pointer(ctx, x, y) {
                return err(e, "Call take_screenshot first to get valid coordinates.");
            }
        }
        let amount = args["amount"].as_u64().unwrap_or(3).clamp(1, 10) as i32;
        let (steps, axis) = match dir {
            "up" => (-amount, Axis::Vertical),
            "down" => (amount, Axis::Vertical),
            "left" => (-amount, Axis::Horizontal),
            _ => (amount, Axis::Horizontal),
        };
        let Ok(mut enigo) = ctx.input.lock() else {
            return err("Input controller is busy.", "Try again.");
        };
        if let Err(e) = enigo.scroll(steps, axis) {
            return err(format!("Scroll failed: {e}"), "Try again.");
        }
        ok(json!({ "scrolled": dir, "amount": amount }))
    }
}
