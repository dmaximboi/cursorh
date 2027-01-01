use crate::agent::provider::ToolDef;
use crate::agent::tools::{err, map_and_move_pointer, ok, Tool, ToolContext, ToolOutcome};
use enigo::{Button, Direction, Mouse};
use serde_json::{json, Value};

pub struct DoubleClickTool;

impl Tool for DoubleClickTool {
    fn name(&self) -> &'static str {
        "double_click"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "Double-click the left mouse button at (x, y) in the latest screenshot's pixel coordinates.".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "x": { "type": "number", "description": "Horizontal pixel coordinate in the latest screenshot." },
                    "y": { "type": "number", "description": "Vertical pixel coordinate in the latest screenshot." }
                },
                "required": ["x", "y"]
            }),
        }
    }

    fn changes_screen(&self) -> bool {
        true
    }

    fn execute(&self, args: &Value, ctx: &ToolContext) -> ToolOutcome {
        let (Some(x), Some(y)) = (args["x"].as_f64(), args["y"].as_f64()) else {
            return err("Both x and y numbers are required.", "Call take_screenshot first and read coordinates from that image.");
        };
        let (sx, sy) = match map_and_move_pointer(ctx, x, y) {
            Ok(pos) => pos,
            Err(e) => return err(e, "Call take_screenshot to get valid image bounds."),
        };
        let Ok(mut enigo) = ctx.input.lock() else {
            return err("Input controller is busy.", "Try again.");
        };
        if let Err(e) = enigo.button(Button::Left, Direction::Click) {
            return err(format!("First click failed: {e}"), "Try again.");
        }
        std::thread::sleep(std::time::Duration::from_millis(60));
        if let Err(e) = enigo.button(Button::Left, Direction::Click) {
            return err(format!("Second click failed: {e}"), "Try again.");
        }
        ok(json!({ "doubleClicked": true, "screenX": sx, "screenY": sy }))
    }
}
