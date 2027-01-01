use crate::agent::provider::ToolDef;
use crate::agent::tools::{err, ok, silent_command, truncate_utf8, RiskLevel, Tool, ToolContext, ToolOutcome};
use serde_json::{json, Value};

pub struct ProcessManagerTool;

const CRITICAL_PROCS: &[&str] = &[
    "csrss", "wininit", "winlogon", "services", "lsass", "smss", "system", "explorer",
    "systemd", "init", "launchd", "kernel_task", "windowserver", "cursorh-engine",
];

fn is_critical_name(name: &str) -> bool {
    let low = name.trim().to_ascii_lowercase().trim_end_matches(".exe").to_string();
    CRITICAL_PROCS.iter().any(|p| *p == low)
}

impl Tool for ProcessManagerTool {
    fn name(&self) -> &'static str {
        "process_manager"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "List running processes or close/kill a process by PID or name. Listing is safe; killing always requires user approval and refuses critical OS processes or CURSORH itself.".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "action": { "type": "string", "enum": ["list", "kill"], "description": "Action to perform." },
                    "pid": { "type": "integer", "minimum": 1, "description": "Process ID (for kill)." },
                    "name": { "type": "string", "description": "Optional filter (for list) or exact process name (for kill)." }
                },
                "required": ["action"]
            }),
        }
    }

    fn risk(&self, args: &Value) -> RiskLevel {
        if args["action"].as_str() == Some("kill") {
            let target = args["name"]
                .as_str()
                .map(|s| s.to_string())
                .or_else(|| args["pid"].as_u64().map(|p| format!("PID {p}")))
                .unwrap_or_else(|| "process".to_string());
            RiskLevel::NeedsApproval(format!("Approve terminating '{target}'? Unsaved work in that app may be lost."))
        } else {
            RiskLevel::Safe
        }
    }

    fn execute(&self, args: &Value, _ctx: &ToolContext) -> ToolOutcome {
        let action = args["action"].as_str().unwrap_or("list");
        if action == "list" {
            let filter = args["name"].as_str().unwrap_or("").trim().to_ascii_lowercase();
            let raw = {
                #[cfg(target_os = "windows")]
                {
                    silent_command("powershell")
                        .args([
                            "-NoProfile",
                            "-Command",
                            "Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 45 Name,Id,@{N='MemMB';E={[math]::Round($_.WorkingSet64/1MB,1)}} | ConvertTo-Json -Compress",
                        ])
                        .output()
                        .ok()
                        .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
                }
                #[cfg(target_os = "macos")]
                {
                    silent_command("ps")
                        .args(["-eo", "pid,comm,%mem", "-m"])
                        .output()
                        .ok()
                        .map(|o| String::from_utf8_lossy(&o.stdout).lines().take(45).collect::<Vec<_>>().join("\n"))
                }
                #[cfg(target_os = "linux")]
                {
                    silent_command("ps")
                        .args(["-eo", "pid,comm,pmem", "--sort=-pmem"])
                        .output()
                        .ok()
                        .map(|o| String::from_utf8_lossy(&o.stdout).lines().take(45).collect::<Vec<_>>().join("\n"))
                }
            };
            let Some(text) = raw else {
                return err("Could not list processes.", "Try opening Task Manager via open_app.");
            };
            if !filter.is_empty() {
                let matched = text
                    .lines()
                    .filter(|l| l.to_ascii_lowercase().contains(&filter))
                    .collect::<Vec<_>>()
                    .join("\n");
                return ok(json!({ "untrustedData": true, "filter": filter, "processes": truncate_utf8(&matched, 6000) }));
            }
            return ok(json!({ "untrustedData": true, "processes": truncate_utf8(&text, 6000) }));
        }

        // kill
        let pid = args["pid"].as_u64();
        let name = args["name"].as_str().unwrap_or("").trim();
        if pid == Some(std::process::id() as u64) {
            return err("Blocked terminating CURSORH itself.", "Only terminate other user apps.");
        }
        if !name.is_empty() {
            if is_critical_name(name) {
                return err("Blocked terminating a critical OS process or CURSORH itself.", "Only terminate standard user apps.");
            }
            if name.len() < 2 || name.starts_with('-') || name.contains('/') || name.contains('\\') {
                return err("Invalid process name.", "Pass an exact process name (at least 2 chars) or PID.");
            }
        }
        if pid.is_none() && name.is_empty() {
            return err("Provide pid or name to terminate.", "Call process_manager with action='list' first.");
        }
        let res = {
            #[cfg(target_os = "windows")]
            {
                let mut cmd = silent_command("taskkill");
                if let Some(id) = pid {
                    cmd.args(["/PID", &id.to_string(), "/F"]);
                } else {
                    let img = if name.to_ascii_lowercase().ends_with(".exe") {
                        name.to_string()
                    } else {
                        format!("{name}.exe")
                    };
                    cmd.args(["/IM", &img, "/F"]);
                }
                cmd.output()
            }
            #[cfg(not(target_os = "windows"))]
            {
                if let Some(id) = pid {
                    silent_command("kill").args(["-TERM", &id.to_string()]).output()
                } else {
                    silent_command("pkill").args(["-x", name]).output()
                }
            }
        };
        match res {
            Ok(out) if out.status.success() => ok(json!({ "killed": true, "pid": pid, "name": name })),
            Ok(out) => err(
                truncate_utf8(&String::from_utf8_lossy(&out.stderr), 400),
                "Check the exact PID or process name via action='list'.",
            ),
            Err(e) => err(format!("Could not run kill command: {e}"), "Try closing the window via window_control."),
        }
    }
}
