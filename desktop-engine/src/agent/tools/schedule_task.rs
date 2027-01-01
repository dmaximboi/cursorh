use crate::agent::provider::ToolDef;
use crate::agent::tools::{err, ok, RiskLevel, Tool, ToolContext, ToolOutcome};
use crate::store;
use serde_json::{json, Value};
use std::time::{SystemTime, UNIX_EPOCH};

pub struct ScheduleTaskTool;

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

impl Tool for ScheduleTaskTool {
    fn name(&self) -> &'static str {
        "schedule_task"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "Manage persistent saved task schedules (list, create, enable, pause, delete) stored in CURSORH. Creating, enabling, or deleting schedules always requires user approval first. Note: saved schedules persist locally and require the desktop engine running to execute.".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "action": { "type": "string", "enum": ["list", "create", "enable", "pause", "delete"] },
                    "id": { "type": "string", "description": "Schedule ID (for enable, pause, delete)." },
                    "title": { "type": "string", "description": "Short task name (for create)." },
                    "task": { "type": "string", "description": "Task instruction to run (for create)." },
                    "when": { "type": "string", "description": "Human-readable schedule such as 'daily 09:00', 'weekdays 08:30', 'every 30m', or ISO timestamp." }
                },
                "required": ["action"]
            }),
        }
    }

    fn risk(&self, args: &Value) -> RiskLevel {
        match args["action"].as_str().unwrap_or("list") {
            "list" | "pause" => RiskLevel::Safe,
            "create" => {
                let task_preview: String = args["task"].as_str().unwrap_or("").chars().take(120).collect();
                RiskLevel::NeedsApproval(format!(
                    "Approve saving schedule '{}' ({}): \"{task_preview}\"?",
                    args["title"].as_str().unwrap_or("task"),
                    args["when"].as_str().unwrap_or("unspecified time")
                ))
            }
            "enable" => RiskLevel::NeedsApproval("Approve enabling this scheduled task?".to_string()),
            "delete" => RiskLevel::NeedsApproval("Approve deleting this scheduled task?".to_string()),
            _ => RiskLevel::Safe,
        }
    }

    fn execute(&self, args: &Value, _ctx: &ToolContext) -> ToolOutcome {
        let action = args["action"].as_str().unwrap_or("list");
        match action {
            "list" => {
                let items = store::read()["aiSchedules"].clone();
                let count = items.as_array().map(|a| a.len()).unwrap_or(0);
                ok(json!({ "count": count, "schedules": items }))
            }
            "create" => {
                let title = args["title"].as_str().unwrap_or("").trim();
                let task = args["task"].as_str().unwrap_or("").trim();
                let when = args["when"].as_str().unwrap_or("").trim();
                if title.is_empty() || task.is_empty() || when.is_empty() {
                    return err("title, task, and when are required.", "Pass all three fields for action='create'.");
                }
                let id = format!("sch-{}", now_secs());
                let entry = json!({
                    "id": id,
                    "title": title.chars().take(80).collect::<String>(),
                    "task": task.chars().take(800).collect::<String>(),
                    "when": when.chars().take(80).collect::<String>(),
                    "enabled": false,
                    "createdAt": now_secs()
                });
                let mut added = false;
                store::update(|data| {
                    if !data["aiSchedules"].is_array() {
                        data["aiSchedules"] = json!([]);
                    }
                    if let Some(arr) = data["aiSchedules"].as_array_mut() {
                        if arr.len() < 30 {
                            arr.push(entry.clone());
                            added = true;
                        }
                    }
                });
                if !added {
                    return err("Reached maximum of 30 saved schedules.", "Delete an old schedule first.");
                }
                ok(json!({
                    "created": true,
                    "id": id,
                    "enabled": false,
                    "note": "Saved disabled. Use enable after user confirmation to arm it."
                }))
            }
            "enable" | "pause" => {
                let target = args["id"].as_str().unwrap_or("").trim();
                if target.is_empty() {
                    return err("Missing schedule id.", "Call action='list' to find the id.");
                }
                let enable = action == "enable";
                let mut found = false;
                store::update(|data| {
                    if let Some(arr) = data["aiSchedules"].as_array_mut() {
                        if let Some(item) = arr.iter_mut().find(|v| v["id"].as_str() == Some(target)) {
                            item["enabled"] = json!(enable);
                            found = true;
                        }
                    }
                });
                if !found {
                    return err(format!("Schedule '{target}' not found."), "Call action='list' to see valid IDs.");
                }
                ok(json!({ "id": target, "enabled": enable }))
            }
            "delete" => {
                let target = args["id"].as_str().unwrap_or("").trim();
                if target.is_empty() {
                    return err("Missing schedule id.", "Call action='list' to find the id.");
                }
                let mut removed = false;
                store::update(|data| {
                    if let Some(arr) = data["aiSchedules"].as_array_mut() {
                        let before = arr.len();
                        arr.retain(|v| v["id"].as_str() != Some(target));
                        removed = arr.len() < before;
                    }
                });
                if !removed {
                    return err(format!("Schedule '{target}' not found."), "Call action='list' to see valid IDs.");
                }
                ok(json!({ "deleted": target }))
            }
            _ => err("Unsupported scheduler action.", "Use list, create, enable, pause, or delete."),
        }
    }
}
