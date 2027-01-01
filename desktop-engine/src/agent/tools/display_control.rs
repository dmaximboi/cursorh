use crate::agent::provider::ToolDef;
use crate::agent::tools::{err, ok, silent_command, RiskLevel, Tool, ToolContext, ToolOutcome};
use serde_json::{json, Value};

pub struct DisplayControlTool;

impl Tool for DisplayControlTool {
    fn name(&self) -> &'static str {
        "display_control"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "Adjust screen brightness (set/delta) or toggle display modes. Uses native OS controls (Windows WMI / Linux brightnessctl / macOS osascript where supported).".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "action": { "type": "string", "enum": ["brightness_set", "brightness_delta"], "description": "Display action." },
                    "value": { "type": "integer", "minimum": -100, "maximum": 100, "description": "Target 0..100 for brightness_set, or delta -100..100 for brightness_delta." }
                },
                "required": ["action", "value"]
            }),
        }
    }

    fn risk(&self, _args: &Value) -> RiskLevel {
        RiskLevel::Safe
    }

    fn execute(&self, args: &Value, _ctx: &ToolContext) -> ToolOutcome {
        let action = args["action"].as_str().unwrap_or("brightness_set");
        let val = args["value"].as_i64().unwrap_or(50).clamp(-100, 100);
        let res: Result<String, String> = (|| {
            #[cfg(target_os = "windows")]
            {
                let script = if action == "brightness_set" {
                    let level = val.clamp(0, 100);
                    format!(
                        "(Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightnessMethods).WmiSetBrightness(1,{level})"
                    )
                } else {
                    format!(
                        "$cur=(Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightness).CurrentBrightness; $next=[math]::Max(0,[math]::Min(100,$cur+({val}))); (Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightnessMethods).WmiSetBrightness(1,$next); $next"
                    )
                };
                let out = silent_command("powershell")
                    .args(["-NoProfile", "-Command", &script])
                    .output()
                    .map_err(|e| format!("Brightness control failed: {e}"))?;
                if !out.status.success() {
                    return Err("Brightness control is not supported on this monitor (common on external desktop monitors).".to_string());
                }
                Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
            }
            #[cfg(target_os = "linux")]
            {
                let arg = if action == "brightness_set" {
                    format!("{}%", val.clamp(0, 100))
                } else if val >= 0 {
                    format!("+{val}%")
                } else {
                    format!("{}%-", val.abs())
                };
                let out = silent_command("brightnessctl")
                    .args(["set", &arg])
                    .output()
                    .map_err(|_| "Install brightnessctl for Linux screen brightness control.".to_string())?;
                if !out.status.success() {
                    return Err("brightnessctl could not adjust this display.".to_string());
                }
                Ok(arg)
            }
            #[cfg(target_os = "macos")]
            {
                let key = if val >= 0 { 144 } else { 145 };
                let script = format!(
                    "repeat 2 times\ntell application \"System Events\" to key code {key}\nend repeat"
                );
                silent_command("osascript")
                    .args(["-e", &script])
                    .output()
                    .map(|_| format!("adjusted (action={action})"))
                    .map_err(|e| format!("Brightness adjustment failed: {e}"))
            }
        })();
        match res {
            Ok(info) => ok(json!({ "action": action, "value": val, "result": info })),
            Err(e) => err(e, "Use the monitor's physical buttons or OS Display Settings if unsupported."),
        }
    }
}
