use crate::agent::provider::ToolDef;
use crate::agent::tools::{err, ok, user_home_dir, Tool, ToolContext, ToolOutcome};
use serde_json::{json, Value};
use std::io::Write;
use std::time::{SystemTime, UNIX_EPOCH};

pub struct TakeNoteTool;

fn notes_dir() -> Result<std::path::PathBuf, String> {
    let home = user_home_dir().ok_or_else(|| "Could not locate home directory.".to_string())?;
    let dir = home.join("Documents").join("CURSORH Notes");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Could not create notes folder: {e}"))?;
    Ok(dir)
}

fn sanitize_slug(title: &str) -> String {
    let mut out = String::new();
    for ch in title.trim().chars() {
        if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
            out.push(ch);
        } else if ch.is_whitespace() && !out.ends_with('-') {
            out.push('-');
        }
    }
    let clean = out.trim_matches('-').to_string();
    if clean.is_empty() {
        "quick-note".to_string()
    } else {
        clean.chars().take(60).collect()
    }
}

impl Tool for TakeNoteTool {
    fn name(&self) -> &'static str {
        "take_note"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "Save, append, or list quick markdown notes directly inside Documents/CURSORH Notes/.".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "action": { "type": "string", "enum": ["save", "list"], "description": "Action to perform (default save)." },
                    "title": { "type": "string", "description": "Short note title (used for the filename)." },
                    "text": { "type": "string", "description": "Note body text to save/append." }
                }
            }),
        }
    }

    fn execute(&self, args: &Value, _ctx: &ToolContext) -> ToolOutcome {
        let dir = match notes_dir() {
            Ok(d) => d,
            Err(e) => return err(e, "Check Documents folder permissions."),
        };
        let action = args["action"].as_str().unwrap_or("save");
        if action == "list" {
            let mut files: Vec<String> = std::fs::read_dir(&dir)
                .ok()
                .into_iter()
                .flatten()
                .flatten()
                .filter_map(|e| e.file_name().into_string().ok())
                .collect();
            files.sort();
            return ok(json!({ "folder": dir.to_string_lossy(), "notes": files }));
        }
        let title = args["title"].as_str().unwrap_or("Quick Note");
        let text = args["text"].as_str().unwrap_or("").trim();
        if text.is_empty() {
            return err("Note text cannot be empty.", "Provide text to save in the note.");
        }
        if text.len() > 20_000 {
            return err("Note text exceeds 20,000 bytes.", "Split long notes into smaller entries.");
        }
        let slug = sanitize_slug(title);
        let file = dir.join(format!("{slug}.md"));
        if file.parent() != Some(dir.as_path()) {
            return err("Invalid note title.", "Use a simple alphanumeric title.");
        }
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        let entry = format!("\n## {title} (ts:{ts})\n{text}\n");
        let res = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&file)
            .and_then(|mut f| f.write_all(entry.as_bytes()));
        match res {
            Ok(()) => ok(json!({ "saved": file.to_string_lossy(), "title": title })),
            Err(e) => err(format!("Could not save note: {e}"), "Try opening Notepad as a fallback."),
        }
    }
}
