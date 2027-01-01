use crate::agent::provider::ToolDef;
use crate::agent::screen::map_image_to_screen;
use crate::agent::tools::{err, ok, Tool, ToolContext, ToolOutcome};
use enigo::{Button, Coordinate, Direction, Mouse};
use serde_json::{json, Value};
use std::sync::atomic::Ordering;
use std::time::Duration;

pub struct DragTool;

impl Tool for DragTool {
    fn name(&self) -> &'static str {
        "drag"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "Hold the left mouse button at (from_x, from_y), move smoothly to (to_x, to_y), and release. Coordinates are in the latest screenshot's pixel space.".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "from_x": { "type": "number", "description": "Start X in latest screenshot." },
                    "from_y": { "type": "number", "description": "Start Y in latest screenshot." },
                    "to_x": { "type": "number", "description": "End X in latest screenshot." },
                    "to_y": { "type": "number", "description": "End Y in latest screenshot." }
                },
                "required": ["from_x", "from_y", "to_x", "to_y"]
            }),
        }
    }

    fn changes_screen(&self) -> bool {
        true
    }

    fn execute(&self, args: &Value, ctx: &ToolContext) -> ToolOutcome {
        let (Some(fx), Some(fy), Some(tx), Some(ty)) = (
            args["from_x"].as_f64(),
            args["from_y"].as_f64(),
            args["to_x"].as_f64(),
            args["to_y"].as_f64(),
        ) else {
            return err("from_x, from_y, to_x, and to_y are all required.", "Call take_screenshot first.");
        };

        let meta = {
            let Ok(guard) = ctx.last_screen.lock() else {
                return err("Screen state lock failed.", "Try again.");
            };
            let Some(m) = guard.clone() else {
                return err("No screenshot has been taken yet.", "Call take_screenshot first.");
            };
            m
        };

        let (sx, sy) = match map_image_to_screen(&meta, fx, fy) {
            Ok(p) => p,
            Err(e) => return err(e, "Check from_x and from_y bounds."),
        };
        let (ex, ey) = match map_image_to_screen(&meta, tx, ty) {
            Ok(p) => p,
            Err(e) => return err(e, "Check to_x and to_y bounds."),
        };

        {
            let Ok(mut enigo) = ctx.input.lock() else {
                return err("Input controller is busy.", "Try again.");
            };
            let _ = enigo.move_mouse(sx, sy, Coordinate::Abs);
            let _ = enigo.button(Button::Left, Direction::Press);
        }

        let steps = 12i32;
        for i in 1..=steps {
            if ctx.stop.load(Ordering::Relaxed) {
                if let Ok(mut enigo) = ctx.input.lock() {
                    let _ = enigo.button(Button::Left, Direction::Release);
                }
                return ok(json!({ "interrupted": true }));
            }
            let t = i as f64 / steps as f64;
            let cx = sx + ((ex - sx) as f64 * t).round() as i32;
            let cy = sy + ((ey - sy) as f64 * t).round() as i32;
            if let Ok(mut enigo) = ctx.input.lock() {
                let _ = enigo.move_mouse(cx, cy, Coordinate::Abs);
            }
            std::thread::sleep(Duration::from_millis(16));
        }

        if let Ok(mut enigo) = ctx.input.lock() {
            let _ = enigo.button(Button::Left, Direction::Release);
            let actual = enigo.location().unwrap_or((ex, ey));
            drop(enigo);
            if let Ok(mut exp) = ctx.expected_mouse.lock() {
                *exp = Some(actual);
            }
        }
        ok(json!({ "dragged": true, "from": [sx, sy], "to": [ex, ey] }))
    }
}
