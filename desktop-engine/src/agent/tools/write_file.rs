use crate::agent::provider::ToolDef;
use crate::agent::tools::{
    err, is_protected_system_path, is_sensitive_path, ok, resolve_user_path, RiskLevel, Tool,
    ToolContext, ToolOutcome,
};
use serde_json::{json, Value};

pub struct WriteFileTool;

const MAX_WRITE_BYTES: usize = 100_000;

impl Tool for WriteFileTool {
    fn name(&self) -> &'static str {
        "write_file"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "Create a new text/code file or overwrite/append to a file (max 100 KB). Creating a brand-new non-sensitive file is allowed directly; overwriting an existing file asks the user for approval first. Blocks system and secret files.".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Target file path (supports ~, Desktop, Documents, Downloads, or absolute path)." },
                    "content": { "type": "string", "description": "UTF-8 text/code content to write." },
                    "append": { "type": "boolean", "description": "Append instead of overwriting (default false)." }
                },
                "required": ["path", "content"]
            }),
        }
    }

    fn risk(&self, args: &Value) -> RiskLevel {
        let raw = args["path"].as_str().unwrap_or("");
        let append = args["append"].as_bool().unwrap_or(false);
        if let Ok(path) = resolve_user_path(raw) {
            if is_sensitive_path(&path) || is_protected_system_path(&path) {
                return RiskLevel::Safe; // Hard-denied cleanly inside execute()
            }
            if path.exists() {
                let verb = if append { "append to" } else { "overwrite" };
                return RiskLevel::NeedsApproval(format!(
                    "File '{}' already exists. Approve to {verb} it?",
                    path.file_name().and_then(|n| n.to_str()).unwrap_or("file")
                ));
            }
        }
        RiskLevel::Safe
    }

    fn execute(&self, args: &Value, _ctx: &ToolContext) -> ToolOutcome {
        let raw = args["path"].as_str().unwrap_or("");
        let content = args["content"].as_str().unwrap_or("");
        let append = args["append"].as_bool().unwrap_or(false);
        if content.len() > MAX_WRITE_BYTES {
            return err(
                format!("Content is too large ({} bytes, max {MAX_WRITE_BYTES}).", content.len()),
                "Split large content into smaller writes or use append=true.",
            );
        }
        let path = match resolve_user_path(raw) {
            Ok(p) => p,
            Err(e) => return err(e, "Provide a valid file path."),
        };
        if is_sensitive_path(&path) {
            return err(
                "Blocked writing to a sensitive credential or secret file.",
                "Never modify .env files, SSH keys, certificates, or password stores.",
            );
        }
        if is_protected_system_path(&path) {
            return err(
                "Blocked writing to a protected OS system path.",
                "Write inside your user folders (Desktop, Documents, project folder).",
            );
        }
        if let Some(parent) = path.parent() {
            if let Err(e) = std::fs::create_dir_all(parent) {
                return err(format!("Could not create parent directory: {e}"), "Check directory permissions.");
            }
        }
        let res = if append {
            use std::io::Write;
            std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(&path)
                .and_then(|mut f| f.write_all(content.as_bytes()))
        } else {
            std::fs::write(&path, content.as_bytes())
        };
        match res {
            Ok(()) => ok(json!({
                "path": path.to_string_lossy(),
                "bytesWritten": content.len(),
                "appended": append
            })),
            Err(e) => err(format!("Could not write file: {e}"), "Check path permissions and disk space."),
        }
    }
}
