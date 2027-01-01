use crate::agent::provider::ToolDef;
use crate::agent::tools::{ok, Tool, ToolContext, ToolOutcome};
use serde_json::{json, Value};
use std::sync::atomic::Ordering;
use std::time::Duration;

pub struct WaitTool;

impl Tool for WaitTool {
    fn name(&self) -> &'static str {
        "wait"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "Wait briefly (1 to 10 seconds) so an app or page has time to finish opening.".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "seconds": {
                        "type": "number",
                        "minimum": 1,
                        "maximum": 10,
                        "description": "How many seconds to wait (capped between 1 and 10)."
                    }
                },
                "required": ["seconds"]
            }),
        }
    }

    fn execute(&self, args: &Value, ctx: &ToolContext) -> ToolOutcome {
        let secs = args["seconds"].as_f64().unwrap_or(1.0).clamp(1.0, 10.0);
        let chunks = (secs * 10.0).round() as u64;
        for _ in 0..chunks {
            if ctx.stop.load(Ordering::Relaxed) {
                return ok(json!({ "interrupted": true }));
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        ok(json!({ "waitedSeconds": secs }))
    }
}
