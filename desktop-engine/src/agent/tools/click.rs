use crate::agent::provider::ToolDef;
use crate::agent::tools::{err, map_and_move_pointer, ok, Tool, ToolContext, ToolOutcome};
use enigo::{Button, Coordinate, Direction, Mouse};
use serde_json::{json, Value};

pub struct ClickTool;

impl Tool for ClickTool {
    fn name(&self) -> &'static str {
        "click"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "Move the pointer to (x, y) and click. By default (screen_coords=false), x and y are pixel coordinates in the latest screenshot. When using exact screenX/screenY centers returned by inspect_ui, set screen_coords=true. Prefer direct tools and inspect_ui over guessing pixels from screenshots. Never click confirm/delete/send/pay buttons without asking the user first.".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "x": { "type": "number", "description": "Horizontal coordinate (screenshot pixels by default, or OS screenX when screen_coords=true)." },
                    "y": { "type": "number", "description": "Vertical coordinate (screenshot pixels by default, or OS screenY when screen_coords=true)." },
                    "screen_coords": {
                        "type": "boolean",
                        "description": "Set true only when passing exact screenX/screenY values returned by inspect_ui."
                    },
                    "button": {
                        "type": "string",
                        "enum": ["left", "right", "middle"],
                        "description": "Mouse button (defaults to left)."
                    }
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
            return err("Both x and y numbers are required.", "Use inspect_ui (with screen_coords=true) or call take_screenshot first.");
        };
        let screen_coords = args["screen_coords"].as_bool().unwrap_or(false);
        let button = match args["button"].as_str().unwrap_or("left") {
            "right" => Button::Right,
            "middle" => Button::Middle,
            _ => Button::Left,
        };
        let (sx, sy) = if screen_coords {
            if !x.is_finite()
                || !y.is_finite()
                || !(-16_000.0..=32_000.0).contains(&x)
                || !(-16_000.0..=32_000.0).contains(&y)
            {
                return err(
                    "Screen coordinates are out of range.",
                    "Pass exact finite screenX/screenY values returned by inspect_ui.",
                );
            }
            let (tx, ty) = (x.round() as i32, y.round() as i32);
            let Ok(mut enigo) = ctx.input.lock() else {
                return err("Input controller is busy.", "Try again.");
            };
            if let Err(e) = enigo.move_mouse(tx, ty, Coordinate::Abs) {
                return err(format!("Could not move mouse: {e}"), "Try again.");
            }
            let actual = enigo.location().unwrap_or((tx, ty));
            drop(enigo);
            if let Ok(mut exp) = ctx.expected_mouse.lock() {
                *exp = Some(actual);
            }
            (tx, ty)
        } else {
            match map_and_move_pointer(ctx, x, y) {
                Ok(pos) => pos,
                Err(e) => return err(e, "Call take_screenshot to get valid image bounds, or use inspect_ui with screen_coords=true."),
            }
        };
        let Ok(mut enigo) = ctx.input.lock() else {
            return err("Input controller is busy.", "Try again.");
        };
        if let Err(e) = enigo.button(button, Direction::Click) {
            return err(format!("Click failed: {e}"), "Try again.");
        }
        ok(json!({
            "clicked": true,
            "button": args["button"].as_str().unwrap_or("left"),
            "screenCoords": screen_coords,
            "screenX": sx,
            "screenY": sy
        }))
    }
}
