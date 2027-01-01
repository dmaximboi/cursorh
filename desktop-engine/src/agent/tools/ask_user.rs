use crate::agent::provider::ToolDef;
use crate::agent::tools::{err, Tool, ToolContext, ToolOutcome};
use serde_json::{json, Value};

pub struct AskUserTool;

impl Tool for AskUserTool {
    fn name(&self) -> &'static str {
        "ask_user"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "Ask the user one short clarifying question when the request is ambiguous or needs a choice before continuing.".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "question": {
                        "type": "string",
                        "description": "One clear question for the user."
                    }
                },
                "required": ["question"]
            }),
        }
    }

    fn execute(&self, args: &Value, _ctx: &ToolContext) -> ToolOutcome {
        let q = args["question"].as_str().unwrap_or("").trim();
        if q.is_empty() {
            return err("Question cannot be empty.", "Provide a short, specific question.");
        }
        ToolOutcome::AskUser(q.chars().take(300).collect())
    }
}
