use crate::agent::provider::ToolDef;
use crate::agent::tools::{
    dangerous_command_reason, err, ok, resolve_user_path, silent_command, truncate_utf8, RiskLevel,
    Tool, ToolContext, ToolOutcome,
};
use serde_json::{json, Value};
use std::process::Stdio;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

pub struct RunCommandTool;

const MAX_OUTPUT_BYTES: usize = 8_000;
const CMD_TIMEOUT_SECS: u64 = 25;

impl Tool for RunCommandTool {
    fn name(&self) -> &'static str {
        "run_command"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "Run a shell command (PowerShell on Windows, sh on macOS/Linux) with full user approval. ALWAYS pauses for explicit approval before executing, hard-blocks catastrophic destructive/credential-dumping commands, strips API keys from env, and enforces a 25s timeout.".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "command": { "type": "string", "description": "Exact command to execute." },
                    "cwd": { "type": "string", "description": "Optional working directory (supports ~, Desktop, Documents, etc.)." }
                },
                "required": ["command"]
            }),
        }
    }

    fn risk(&self, args: &Value) -> RiskLevel {
        let cmd = args["command"].as_str().unwrap_or("").trim();
        if dangerous_command_reason(cmd).is_some() {
            return RiskLevel::Safe; // Hard-denied cleanly inside execute() without asking
        }
        RiskLevel::NeedsApproval(format!("Approve running command on this PC?\n{cmd}"))
    }

    fn execute(&self, args: &Value, ctx: &ToolContext) -> ToolOutcome {
        let command = args["command"].as_str().unwrap_or("").trim();
        if let Some(reason) = dangerous_command_reason(command) {
            return err(reason, "Do not attempt destructive or credential-accessing commands.");
        }
        if command.len() > 2000 {
            return err("Command is too long (max 2000 chars).", "Break it into simpler commands.");
        }

        #[cfg(target_os = "windows")]
        let mut cmd = {
            let mut c = silent_command("powershell");
            c.args(["-NoProfile", "-NonInteractive", "-Command", command]);
            c
        };
        #[cfg(not(target_os = "windows"))]
        let mut cmd = {
            let mut c = silent_command("sh");
            c.args(["-c", command]);
            c
        };

        if let Some(raw_cwd) = args["cwd"].as_str().filter(|s| !s.trim().is_empty()) {
            match resolve_user_path(raw_cwd) {
                Ok(dir) if dir.is_dir() => {
                    cmd.current_dir(dir);
                }
                Ok(_) => return err("Working directory does not exist.", "Check cwd with list_dir."),
                Err(e) => return err(e, "Provide a valid working directory."),
            }
        }

        // Prevent leaking API keys, tokens, passwords, or internal secrets into child commands.
        for (k, _) in std::env::vars() {
            let up = k.to_ascii_uppercase();
            if up.contains("API_KEY")
                || up.contains("SECRET")
                || up.contains("TOKEN")
                || up.contains("PASSWORD")
                || up.starts_with("CURSORH_")
            {
                cmd.env_remove(k);
            }
        }

        let mut child = match cmd.stdout(Stdio::piped()).stderr(Stdio::piped()).spawn() {
            Ok(c) => c,
            Err(e) => return err(format!("Could not start command: {e}"), "Verify the command exists on this PC."),
        };

        // Drain stdout and stderr concurrently to prevent OS pipe-buffer deadlock on noisy commands.
        fn spawn_drainer<R: std::io::Read + Send + 'static>(
            mut reader: R,
            cap: usize,
        ) -> std::thread::JoinHandle<String> {
            std::thread::spawn(move || {
                let mut collected = Vec::new();
                let mut buf = [0u8; 4096];
                while let Ok(n) = reader.read(&mut buf) {
                    if n == 0 {
                        break;
                    }
                    if collected.len() < cap {
                        let take = (cap - collected.len()).min(n);
                        collected.extend_from_slice(&buf[..take]);
                    }
                }
                String::from_utf8_lossy(&collected).to_string()
            })
        }

        let stdout_handle = child.stdout.take().map(|r| spawn_drainer(r, MAX_OUTPUT_BYTES + 256));
        let stderr_handle = child.stderr.take().map(|r| spawn_drainer(r, MAX_OUTPUT_BYTES + 256));

        let start = Instant::now();
        let status = loop {
            if ctx.stop.load(Ordering::Relaxed) {
                let _ = child.kill();
                let _ = child.wait();
                return err("Command cancelled because Stop was pressed.", "Wait for a new user instruction.");
            }
            if start.elapsed() > Duration::from_secs(CMD_TIMEOUT_SECS) {
                let _ = child.kill();
                let _ = child.wait();
                return err(
                    format!("Command timed out after {CMD_TIMEOUT_SECS}s."),
                    "Use a faster/non-interactive command.",
                );
            }
            match child.try_wait() {
                Ok(Some(st)) => break st,
                Ok(None) => std::thread::sleep(Duration::from_millis(80)),
                Err(e) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return err(format!("Error waiting for command: {e}"), "Try again.");
                }
            }
        };

        let stdout_raw = stdout_handle.and_then(|h| h.join().ok()).unwrap_or_default();
        let stderr_raw = stderr_handle.and_then(|h| h.join().ok()).unwrap_or_default();
        let code = status.code().unwrap_or(-1);

        ok(json!({
            "untrustedData": true,
            "exitCode": code,
            "ok": status.success(),
            "stdout": truncate_utf8(&stdout_raw, MAX_OUTPUT_BYTES),
            "stderr": truncate_utf8(&stderr_raw, MAX_OUTPUT_BYTES)
        }))
    }
}
