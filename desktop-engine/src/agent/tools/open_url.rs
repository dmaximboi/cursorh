use crate::agent::provider::ToolDef;
use crate::agent::tools::{err, ok, open_with_os, validate_http_url, Tool, ToolContext, ToolOutcome};
use serde_json::{json, Value};

pub struct OpenUrlTool;

impl Tool for OpenUrlTool {
    fn name(&self) -> &'static str {
        "open_url"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "Open a web page directly in the default browser. Use this for websites, searches (such as YouTube search URLs), and documentation. Only http:// and https:// URLs are allowed.".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "url": {
                        "type": "string",
                        "description": "Full http:// or https:// URL to open."
                    }
                },
                "required": ["url"]
            }),
        }
    }

    fn changes_screen(&self) -> bool {
        true
    }

    fn execute(&self, args: &Value, _ctx: &ToolContext) -> ToolOutcome {
        let raw = args["url"].as_str().unwrap_or("");
        let url = match validate_http_url(raw) {
            Ok(u) => u,
            Err(e) => return err(e, "Provide a full http:// or https:// URL without special characters."),
        };
        match open_with_os(&url) {
            Ok(()) => ok(json!({ "opened": url })),
            Err(e) => err(e, "Check that a default web browser is installed on this PC."),
        }
    }
}
