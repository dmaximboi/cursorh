use crate::agent::provider::ToolDef;
use crate::agent::tools::{err, is_sensitive_path, ok, resolve_user_path, Tool, ToolContext, ToolOutcome};
use serde_json::{json, Value};

pub struct ListDirTool;

impl Tool for ListDirTool {
    fn name(&self) -> &'static str {
        "list_dir"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "List files and folders inside a directory. Supports aliases like ~, Desktop, Documents, Downloads, Pictures, Music, Videos, or full absolute paths. Sensitive credential files are flagged and redacted from content tools.".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "path": {
                        "type": "string",
                        "description": "Directory path (defaults to home directory ~)."
                    },
                    "include_hidden": {
                        "type": "boolean",
                        "description": "Include dotfiles/hidden entries (default false)."
                    },
                    "max_entries": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": 200,
                        "description": "Maximum entries to return (default 80)."
                    }
                }
            }),
        }
    }

    fn execute(&self, args: &Value, _ctx: &ToolContext) -> ToolOutcome {
        let raw = args["path"].as_str().unwrap_or("~");
        let dir = match resolve_user_path(raw) {
            Ok(p) => p,
            Err(e) => return err(e, "Pass a valid directory path such as Desktop, Documents, or Downloads."),
        };
        let include_hidden = args["include_hidden"].as_bool().unwrap_or(false);
        let limit = args["max_entries"].as_u64().unwrap_or(80).clamp(1, 200) as usize;

        let rd = match std::fs::read_dir(&dir) {
            Ok(r) => r,
            Err(e) => return err(format!("Could not read directory: {e}"), "Check that the folder exists and you have permission."),
        };

        let mut entries: Vec<Value> = Vec::new();
        for item in rd.flatten() {
            if entries.len() >= limit {
                break;
            }
            let p = item.path();
            let name = item.file_name().to_string_lossy().to_string();
            if !include_hidden && name.starts_with('.') {
                continue;
            }
            let meta = item.metadata().ok();
            let is_dir = meta.as_ref().map(|m| m.is_dir()).unwrap_or(false);
            let size = if is_dir { 0 } else { meta.as_ref().map(|m| m.len()).unwrap_or(0) };
            let sensitive = is_sensitive_path(&p);
            entries.push(json!({
                "name": name,
                "isDir": is_dir,
                "sizeBytes": size,
                "sensitive": sensitive
            }));
        }

        entries.sort_by(|a, b| {
            let da = a["isDir"].as_bool().unwrap_or(false);
            let db = b["isDir"].as_bool().unwrap_or(false);
            db.cmp(&da).then_with(|| {
                a["name"]
                    .as_str()
                    .unwrap_or("")
                    .to_ascii_lowercase()
                    .cmp(&b["name"].as_str().unwrap_or("").to_ascii_lowercase())
            })
        });

        ok(json!({
            "untrustedData": true,
            "path": dir.to_string_lossy(),
            "count": entries.len(),
            "entries": entries
        }))
    }
}
