use crate::agent::provider::ToolDef;
use crate::agent::tools::{err, ok, Tool, ToolContext, ToolOutcome};
use serde_json::{json, Value};

pub struct SetVolumeTool;

#[cfg(target_os = "windows")]
fn apply_volume(level: u32, ctx: &ToolContext) -> Result<(), String> {
    use enigo::{Direction, Key, Keyboard};
    use std::sync::atomic::Ordering;
    use std::time::Duration;

    // Step down 50 presses (~2% per Windows volume step) to reach 0%, then up to the target.
    for _ in 0..50 {
        if ctx.stop.load(Ordering::Relaxed) {
            return Err("Stopped by user.".to_string());
        }
        let mut enigo = ctx.input.lock().map_err(|_| "Input lock failed.".to_string())?;
        let _ = enigo.key(Key::VolumeDown, Direction::Click);
        drop(enigo);
        std::thread::sleep(Duration::from_millis(4));
    }
    let up_steps = (level + 1) / 2;
    for _ in 0..up_steps {
        if ctx.stop.load(Ordering::Relaxed) {
            return Err("Stopped by user.".to_string());
        }
        let mut enigo = ctx.input.lock().map_err(|_| "Input lock failed.".to_string())?;
        let _ = enigo.key(Key::VolumeUp, Direction::Click);
        drop(enigo);
        std::thread::sleep(Duration::from_millis(4));
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn apply_volume(level: u32, _ctx: &ToolContext) -> Result<(), String> {
    let script = format!("set volume output volume {level}");
    let out = std::process::Command::new("osascript")
        .args(["-e", &script])
        .output()
        .map_err(|e| format!("Could not set macOS volume: {e}"))?;
    if !out.status.success() {
        return Err("osascript could not set output volume.".to_string());
    }
    Ok(())
}

#[cfg(target_os = "linux")]
fn apply_volume(level: u32, _ctx: &ToolContext) -> Result<(), String> {
    let pct = format!("{level}%");
    if let Ok(status) = std::process::Command::new("pactl")
        .args(["set-sink-volume", "@DEFAULT_SINK@", &pct])
        .status()
    {
        if status.success() {
            return Ok(());
        }
    }
    if let Ok(status) = std::process::Command::new("amixer")
        .args(["sset", "Master", &pct])
        .status()
    {
        if status.success() {
            return Ok(());
        }
    }
    Err("Could not set Linux volume (requires pactl or amixer).".to_string())
}

impl Tool for SetVolumeTool {
    fn name(&self) -> &'static str {
        "set_volume"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "Set the system output volume to a percentage from 0 to 100.".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "level": {
                        "type": "integer",
                        "minimum": 0,
                        "maximum": 100,
                        "description": "Target volume percentage between 0 and 100."
                    }
                },
                "required": ["level"]
            }),
        }
    }

    fn execute(&self, args: &Value, ctx: &ToolContext) -> ToolOutcome {
        let Some(raw) = args["level"].as_u64() else {
            return err("Volume level must be an integer between 0 and 100.", "Pass level as a whole number.");
        };
        let level = raw.min(100) as u32;
        match apply_volume(level, ctx) {
            Ok(()) => ok(json!({ "level": level })),
            Err(e) => err(e, "Use media_control with vol_up/vol_down if exact volume fails."),
        }
    }
}
