use crate::agent::provider::ToolDef;
use crate::agent::tools::{
    err, is_protected_system_path, is_sensitive_path, ok, resolve_user_path, RiskLevel, Tool,
    ToolContext, ToolOutcome,
};
use serde_json::{json, Value};

pub struct MoveFileTool;

impl Tool for MoveFileTool {
    fn name(&self) -> &'static str {
        "move_file"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "Move or rename a file or folder. Always requires user approval first and blocks sensitive/system paths.".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "from": { "type": "string", "description": "Source file or folder path." },
                    "to": { "type": "string", "description": "Destination file or folder path." }
                },
                "required": ["from", "to"]
            }),
        }
    }

    fn risk(&self, args: &Value) -> RiskLevel {
        let from_raw = args["from"].as_str().unwrap_or("");
        let to_raw = args["to"].as_str().unwrap_or("");
        if let (Ok(from), Ok(to)) = (resolve_user_path(from_raw), resolve_user_path(to_raw)) {
            if is_sensitive_path(&from)
                || is_sensitive_path(&to)
                || is_protected_system_path(&from)
                || is_protected_system_path(&to)
            {
                return RiskLevel::Safe; // Hard-denied cleanly inside execute()
            }
            let warn = if to.exists() { " (destination exists and may be overwritten)" } else { "" };
            return RiskLevel::NeedsApproval(format!(
                "Approve moving/renaming '{from_raw}' to '{to_raw}'{warn}?"
            ));
        }
        RiskLevel::Safe
    }

    fn execute(&self, args: &Value, _ctx: &ToolContext) -> ToolOutcome {
        let from = match resolve_user_path(args["from"].as_str().unwrap_or("")) {
            Ok(p) => p,
            Err(e) => return err(e, "Provide a valid source path."),
        };
        let to = match resolve_user_path(args["to"].as_str().unwrap_or("")) {
            Ok(p) => p,
            Err(e) => return err(e, "Provide a valid destination path."),
        };
        if is_sensitive_path(&from)
            || is_sensitive_path(&to)
            || is_protected_system_path(&from)
            || is_protected_system_path(&to)
        {
            return err("Blocked moving sensitive or protected system paths.", "Choose standard user files/folders.");
        }
        if let Some(parent) = to.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        match std::fs::rename(&from, &to) {
            Ok(()) => ok(json!({ "from": from.to_string_lossy(), "to": to.to_string_lossy() })),
            Err(e) => err(format!("Could not move/rename: {e}"), "Check that source exists and destination is on the same drive."),
        }
    }
}
