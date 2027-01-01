use crate::agent::provider::ToolDef;
use crate::agent::tools::{Tool, ToolContext, ToolOutcome};
use serde_json::{json, Value};

pub struct FinishTool;

impl Tool for FinishTool {
    fn name(&self) -> &'static str {
        "finish"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "Complete the task and tell the user clearly what was done, or why it could not be finished.".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "success": {
                        "type": "boolean",
                        "description": "True if the requested task succeeded, false if it could not be completed."
                    },
                    "summary": {
                        "type": "string",
                        "description": "Concise, plain-language summary for the user."
                    }
                },
                "required": ["success", "summary"]
            }),
        }
    }

    fn execute(&self, args: &Value, _ctx: &ToolContext) -> ToolOutcome {
        let success = args["success"].as_bool().unwrap_or(true);
        let summary = args["summary"]
            .as_str()
            .unwrap_or("Done.")
            .trim()
            .chars()
            .take(500)
            .collect::<String>();
        ToolOutcome::Finish {
            success,
            summary: if summary.is_empty() { "Done.".to_string() } else { summary },
        }
    }
}
