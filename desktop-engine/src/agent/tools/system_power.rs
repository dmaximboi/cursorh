use crate::agent::provider::ToolDef;
use crate::agent::tools::{err, ok, silent_command, RiskLevel, Tool, ToolContext, ToolOutcome};
use serde_json::{json, Value};

pub struct SystemPowerTool;

impl Tool for SystemPowerTool {
    fn name(&self) -> &'static str {
        "system_power"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "Control PC power state: lock, sleep, hibernate, sign_out, restart, or shutdown. Lock runs directly; sleep, hibernate, sign_out, restart, and shutdown always ask for user approval first.".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "action": {
                        "type": "string",
                        "enum": ["lock", "sleep", "hibernate", "sign_out", "restart", "shutdown"],
                        "description": "Power action to perform."
                    }
                },
                "required": ["action"]
            }),
        }
    }

    fn risk(&self, args: &Value) -> RiskLevel {
        match args["action"].as_str().unwrap_or("") {
            "lock" => RiskLevel::Safe,
            "sleep" => RiskLevel::NeedsApproval("Put this PC to sleep?".to_string()),
            "hibernate" => RiskLevel::NeedsApproval("Hibernate this PC?".to_string()),
            "sign_out" => RiskLevel::NeedsApproval("Sign out of the current user session?".to_string()),
            "restart" => RiskLevel::NeedsApproval("Restart this PC? Unsaved work may be lost.".to_string()),
            "shutdown" => RiskLevel::NeedsApproval("Shut down this PC? Unsaved work may be lost.".to_string()),
            _ => RiskLevel::NeedsApproval("Confirm this power action?".to_string()),
        }
    }

    fn execute(&self, args: &Value, _ctx: &ToolContext) -> ToolOutcome {
        let action = args["action"].as_str().unwrap_or("");
        let res: Result<(), String> = (|| {
            #[cfg(target_os = "windows")]
            {
                let mut cmd = match action {
                    "lock" => {
                        let mut c = silent_command("rundll32.exe");
                        c.args(["user32.dll,LockWorkStation"]);
                        c
                    }
                    "sleep" => {
                        let mut c = silent_command("rundll32.exe");
                        c.args(["powrprof.dll,SetSuspendState", "0,1,0"]);
                        c
                    }
                    "hibernate" => {
                        let mut c = silent_command("shutdown.exe");
                        c.args(["/h"]);
                        c
                    }
                    "sign_out" => {
                        let mut c = silent_command("shutdown.exe");
                        c.args(["/l"]);
                        c
                    }
                    "restart" => {
                        let mut c = silent_command("shutdown.exe");
                        c.args(["/r", "/t", "5"]);
                        c
                    }
                    "shutdown" => {
                        let mut c = silent_command("shutdown.exe");
                        c.args(["/s", "/t", "5"]);
                        c
                    }
                    _ => return Err("Unsupported power action.".to_string()),
                };
                cmd.spawn().map(|_| ()).map_err(|e| format!("Power action failed: {e}"))
            }
            #[cfg(target_os = "macos")]
            {
                let script = match action {
                    "lock" => "tell application \"System Events\" to keystroke \"q\" using {control down, command down}",
                    "sleep" => "tell application \"System Events\" to sleep",
                    "sign_out" => "tell application \"System Events\" to log out",
                    "restart" => "tell application \"System Events\" to restart",
                    "shutdown" => "tell application \"System Events\" to shut down",
                    _ => return Err("Action not supported on macOS.".to_string()),
                };
                silent_command("osascript")
                    .args(["-e", script])
                    .spawn()
                    .map(|_| ())
                    .map_err(|e| format!("Power action failed: {e}"))
            }
            #[cfg(target_os = "linux")]
            {
                let (bin, args_vec): (&str, Vec<&str>) = match action {
                    "lock" => ("loginctl", vec!["lock-session"]),
                    "sleep" => ("systemctl", vec!["suspend"]),
                    "hibernate" => ("systemctl", vec!["hibernate"]),
                    "restart" => ("systemctl", vec!["reboot"]),
                    "shutdown" => ("systemctl", vec!["poweroff"]),
                    _ => return Err("Action not supported on Linux.".to_string()),
                };
                silent_command(bin)
                    .args(&args_vec)
                    .spawn()
                    .map(|_| ())
                    .map_err(|e| format!("Power action failed: {e}"))
            }
        })();
        match res {
            Ok(()) => ok(json!({ "action": action, "triggered": true })),
            Err(e) => err(e, "Check OS permissions for power actions."),
        }
    }
}
