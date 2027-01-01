use crate::agent::provider::ToolDef;
use crate::agent::tools::{
    err, is_protected_system_path, is_sensitive_path, ok, resolve_user_path, RiskLevel, Tool,
    ToolContext, ToolOutcome,
};
use serde_json::{json, Value};

pub struct DeleteFileTool;

impl Tool for DeleteFileTool {
    fn name(&self) -> &'static str {
        "delete_file"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "Delete a specific file or empty/targeted folder. Always requires explicit user approval first. Blocks OS system roots, home root, and sensitive credential files.".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "File or folder path to delete." },
                    "recursive": { "type": "boolean", "description": "Set true only to delete a non-empty folder (default false)." }
                },
                "required": ["path"]
            }),
        }
    }

    fn risk(&self, args: &Value) -> RiskLevel {
        let target = args["path"].as_str().unwrap_or("");
        if let Ok(path) = resolve_user_path(target) {
            if is_sensitive_path(&path) || is_protected_system_path(&path) {
                return RiskLevel::Safe; // Hard-denied cleanly inside execute()
            }
        }
        let recursive = args["recursive"].as_bool().unwrap_or(false);
        let note = if recursive { " (including everything inside)" } else { "" };
        RiskLevel::NeedsApproval(format!("Approve deleting '{target}'{note}? This cannot be undone."))
    }

    fn execute(&self, args: &Value, _ctx: &ToolContext) -> ToolOutcome {
        let path = match resolve_user_path(args["path"].as_str().unwrap_or("")) {
            Ok(p) => p,
            Err(e) => return err(e, "Provide a valid file or folder path."),
        };
        if is_sensitive_path(&path) || is_protected_system_path(&path) {
            return err(
                "Blocked deleting a sensitive or protected system path.",
                "System roots, your home folder, and credential files cannot be deleted.",
            );
        }
        let meta = match std::fs::metadata(&path) {
            Ok(m) => m,
            Err(e) => return err(format!("Target not found: {e}"), "Verify the exact path with list_dir."),
        };
        let res = if meta.is_dir() {
            if args["recursive"].as_bool().unwrap_or(false) {
                std::fs::remove_dir_all(&path)
            } else {
                std::fs::remove_dir(&path)
            }
        } else {
            std::fs::remove_file(&path)
        };
        match res {
            Ok(()) => ok(json!({ "deleted": path.to_string_lossy() })),
            Err(e) => err(format!("Delete failed: {e}"), "If deleting a non-empty folder, confirm recursive=true."),
        }
    }
}
