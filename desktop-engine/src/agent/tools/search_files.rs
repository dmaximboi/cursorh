use crate::agent::provider::ToolDef;
use crate::agent::tools::{err, is_sensitive_path, ok, resolve_user_path, Tool, ToolContext, ToolOutcome};
use serde_json::{json, Value};
use std::path::Path;

pub struct SearchFilesTool;

const SKIP_DIRS: &[&str] = &[".git", "node_modules", "target", "dist", "build", ".venv", "__pycache__"];

fn walk(
    dir: &Path,
    name_needle: Option<&str>,
    text_needle: Option<&str>,
    depth: usize,
    max_depth: usize,
    max_results: usize,
    out: &mut Vec<Value>,
) {
    if depth > max_depth || out.len() >= max_results {
        return;
    }
    let Ok(rd) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in rd.flatten() {
        if out.len() >= max_results {
            return;
        }
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if ft.is_symlink() {
            continue;
        }
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if ft.is_dir() {
            if SKIP_DIRS.iter().any(|d| d.eq_ignore_ascii_case(&name)) {
                continue;
            }
            walk(&path, name_needle, text_needle, depth + 1, max_depth, max_results, out);
            continue;
        }
        if is_sensitive_path(&path) {
            continue;
        }
        let name_match = name_needle
            .map(|n| name.to_ascii_lowercase().contains(n))
            .unwrap_or(true);
        if !name_match {
            continue;
        }
        if let Some(tn) = text_needle {
            let Ok(meta) = entry.metadata() else { continue };
            if meta.len() > 512_000 {
                continue;
            }
            let Ok(content) = std::fs::read_to_string(&path) else { continue };
            if let Some((idx, line)) = content
                .lines()
                .enumerate()
                .find(|(_, l)| l.to_ascii_lowercase().contains(tn))
            {
                out.push(json!({
                    "path": path.to_string_lossy(),
                    "line": idx + 1,
                    "snippet": line.chars().take(160).collect::<String>()
                }));
            }
        } else {
            out.push(json!({ "path": path.to_string_lossy(), "name": name }));
        }
    }
}

impl Tool for SearchFilesTool {
    fn name(&self) -> &'static str {
        "search_files"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "Search for files by filename or text content inside a directory tree (skips node_modules, .git, target, and sensitive secret files).".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Root folder to search (defaults to ~)." },
                    "name_query": { "type": "string", "description": "Case-insensitive substring matching filename." },
                    "text_query": { "type": "string", "description": "Case-insensitive substring matching text inside files (max 512 KB per file)." },
                    "max_depth": { "type": "integer", "minimum": 1, "maximum": 6, "description": "Folder recursion depth (default 4)." },
                    "max_results": { "type": "integer", "minimum": 1, "maximum": 60, "description": "Max matches to return (default 25)." }
                }
            }),
        }
    }

    fn execute(&self, args: &Value, _ctx: &ToolContext) -> ToolOutcome {
        let raw = args["path"].as_str().unwrap_or("Documents");
        let root = match resolve_user_path(raw) {
            Ok(p) => p,
            Err(e) => return err(e, "Provide a valid search folder such as Documents, Desktop, or a project path."),
        };
        let name_q = args["name_query"].as_str().map(|s| s.trim().to_ascii_lowercase()).filter(|s| !s.is_empty());
        let text_q = args["text_query"].as_str().map(|s| s.trim().to_ascii_lowercase()).filter(|s| !s.is_empty());
        if name_q.is_none() && text_q.is_none() {
            return err("Provide name_query and/or text_query.", "Pass what filename or text to search for.");
        }
        let max_depth = args["max_depth"].as_u64().unwrap_or(4).clamp(1, 6) as usize;
        let max_results = args["max_results"].as_u64().unwrap_or(25).clamp(1, 60) as usize;
        let mut results = Vec::new();
        walk(&root, name_q.as_deref(), text_q.as_deref(), 0, max_depth, max_results, &mut results);
        ok(json!({
            "untrustedData": true,
            "root": root.to_string_lossy(),
            "count": results.len(),
            "matches": results
        }))
    }
}
