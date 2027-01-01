use crate::agent::provider::ToolDef;
use crate::agent::tools::{
    err, is_protected_system_path, is_sensitive_path, ok, resolve_user_path, RiskLevel, Tool,
    ToolContext, ToolOutcome,
};
use serde_json::{json, Value};

pub struct EditFileTool;

impl Tool for EditFileTool {
    fn name(&self) -> &'static str {
        "edit_file"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "Replace exact text inside an existing text or code file. Asks user approval before modifying existing files. Blocks system and secret files.".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Existing file path." },
                    "target": { "type": "string", "description": "Exact text substring to find." },
                    "replacement": { "type": "string", "description": "Text to replace target with." },
                    "replace_all": { "type": "boolean", "description": "Replace all occurrences (default false)." }
                },
                "required": ["path", "target", "replacement"]
            }),
        }
    }

    fn risk(&self, args: &Value) -> RiskLevel {
        let raw = args["path"].as_str().unwrap_or("");
        if let Ok(path) = resolve_user_path(raw) {
            if is_sensitive_path(&path) || is_protected_system_path(&path) {
                return RiskLevel::Safe; // Hard-denied inside execute()
            }
            let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("file");
            return RiskLevel::NeedsApproval(format!("Approve editing existing file '{name}'?"));
        }
        RiskLevel::NeedsApproval("Approve editing an existing file?".to_string())
    }

    fn execute(&self, args: &Value, _ctx: &ToolContext) -> ToolOutcome {
        let raw = args["path"].as_str().unwrap_or("");
        let target = args["target"].as_str().unwrap_or("");
        let replacement = args["replacement"].as_str().unwrap_or("");
        let replace_all = args["replace_all"].as_bool().unwrap_or(false);

        if target.is_empty() {
            return err("target text cannot be empty.", "Provide the exact existing text to replace.");
        }
        let path = match resolve_user_path(raw) {
            Ok(p) => p,
            Err(e) => return err(e, "Provide a valid file path."),
        };
        if is_sensitive_path(&path) || is_protected_system_path(&path) {
            return err(
                "Blocked editing a sensitive or protected system file.",
                "Only edit non-sensitive user files.",
            );
        }
        let content = match std::fs::read_to_string(&path) {
            Ok(s) => s,
            Err(e) => return err(format!("Could not read file: {e}"), "Check that the file exists and is UTF-8 text."),
        };
        let count = content.matches(target).count();
        if count == 0 {
            return err("Target text was not found in the file.", "Call read_file first to copy the exact text.");
        }
        if count > 1 && !replace_all {
            return err(
                format!("Target text appeared {count} times."),
                "Provide a more specific target block or set replace_all=true.",
            );
        }
        let updated = if replace_all {
            content.replace(target, replacement)
        } else {
            content.replacen(target, replacement, 1)
        };
        if let Err(e) = std::fs::write(&path, updated.as_bytes()) {
            return err(format!("Could not save updated file: {e}"), "Check file permissions.");
        }
        ok(json!({
            "path": path.to_string_lossy(),
            "replacements": if replace_all { count } else { 1 }
        }))
    }
}
