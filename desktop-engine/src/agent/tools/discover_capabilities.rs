use crate::agent::provider::ToolDef;
use crate::agent::tools::{ok, Tool, ToolContext, ToolOutcome};
use serde_json::{json, Value};

pub struct DiscoverCapabilitiesTool;

const CATALOG: &[(&str, &str, &str)] = &[
    ("files", "list_dir, read_file, write_file, edit_file, search_files, move_file, delete_file, open_latest_file", "Browse folders, read/write/edit source code & documents, search text/filenames, rename/move, delete (approval-gated). Secret files (.env, SSH keys) are hard-blocked."),
    ("coding", "read_file, write_file, edit_file, search_files, run_command, open_app(vscode)", "Full coding workflow: search codebase, inspect lines, create/edit files, launch VS Code, run builds/tests/git via approval-gated run_command."),
    ("clipboard", "get_clipboard, set_clipboard", "Read/write plain text directly to PC clipboard without slow keystrokes."),
    ("notes", "take_note(save|list), open_app(notepad), type_text", "Save/list markdown notes in Documents/CURSORH Notes/ or type drafts into editors."),
    ("windows", "list_windows, focus_window, window_control, open_app", "Switch, minimize, maximize, snap left/right, show desktop, or close windows."),
    ("display", "display_control(brightness_set|brightness_delta), take_screenshot", "Adjust screen brightness and capture multi-monitor DPI-scaled screenshots."),
    ("system", "system_info, system_power(lock|sleep|hibernate|sign_out|restart|shutdown), set_volume", "Inspect CPU/RAM/disk/battery/OS, adjust audio volume, manage power state (approval-gated for sleep/restart/shutdown)."),
    ("processes", "process_manager(list|kill)", "Inspect running apps/memory usage and terminate frozen apps (approval-gated, critical OS processes blocked)."),
    ("network", "network_info(status|check_url)", "Check local IP/interfaces and HTTP reachability of URLs."),
    ("browser", "open_url, browser_action(new_tab|close_tab|reopen_tab|back|forward|refresh|address_bar|find|zoom_in|zoom_out|zoom_reset|fullscreen|next_tab|prev_tab)", "Fast direct web navigation and tab/page control."),
    ("media", "media_control(play_pause|prev|next|stop|mute|vol_up|vol_down), set_volume", "Full playback and audio control."),
    ("ui_pointer", "inspect_ui, take_screenshot, click, double_click, right_click, drag, scroll, type_text, press_keys", "Control any desktop app: prefer Windows UI Automation (inspect_ui + screen_coords=true), fallback to screenshots + pixel coordinates."),
    ("scheduler", "schedule_task(list|create|enable|pause|delete)", "Persistently manage saved task schedules (always approval-gated for create/enable/delete)."),
    ("shell", "run_command", "Execute PowerShell (Windows) or sh (macOS/Linux) commands after explicit user approval with 25s timeout and hard-deny safety filter."),
];

impl Tool for DiscoverCapabilitiesTool {
    fn name(&self) -> &'static str {
        "discover_capabilities"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "Search CURSORH's full capability catalog (39 tools spanning 120+ PC actions across files, coding, shell, clipboard, notes, windows, display, system, processes, network, browser, media, UI Automation, and scheduler).".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "category": {
                        "type": "string",
                        "description": "Optional filter keyword such as files, coding, browser, system, shell, scheduler, or processes."
                    }
                }
            }),
        }
    }

    fn execute(&self, args: &Value, _ctx: &ToolContext) -> ToolOutcome {
        let q = args["category"]
            .as_str()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        let items: Vec<Value> = CATALOG
            .iter()
            .filter(|(cat, tools, desc)| {
                q.is_empty()
                    || cat.contains(&q)
                    || tools.to_ascii_lowercase().contains(&q)
                    || desc.to_ascii_lowercase().contains(&q)
            })
            .map(|(cat, tools, desc)| json!({ "category": cat, "tools": tools, "summary": desc }))
            .collect();
        ok(json!({ "count": items.len(), "capabilities": items }))
    }
}
