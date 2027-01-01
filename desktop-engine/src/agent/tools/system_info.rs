use crate::agent::provider::ToolDef;
use crate::agent::tools::{ok, silent_command, truncate_utf8, Tool, ToolContext, ToolOutcome};
use serde_json::{json, Value};

pub struct SystemInfoTool;

fn run_read(prog: &str, args: &[&str]) -> Option<String> {
    let out = silent_command(prog).args(args).output().ok()?;
    if !out.status.success() {
        return None;
    }
    let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if s.is_empty() { None } else { Some(s) }
}

impl Tool for SystemInfoTool {
    fn name(&self) -> &'static str {
        "system_info"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "Read PC hardware & OS information: OS/arch, hostname, CPU, RAM, disk space, battery status, and uptime. Read-only and safe.".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {}
            }),
        }
    }

    fn execute(&self, _args: &Value, _ctx: &ToolContext) -> ToolOutcome {
        let host = hostname::get()
            .map(|h| h.to_string_lossy().to_string())
            .unwrap_or_else(|_| "unknown".to_string());
        let local_ip = local_ip_address::local_ip()
            .map(|ip| ip.to_string())
            .unwrap_or_else(|_| "unavailable".to_string());

        let details = {
            #[cfg(target_os = "windows")]
            {
                run_read(
                    "powershell",
                    &[
                        "-NoProfile",
                        "-Command",
                        "$os=Get-CimInstance Win32_OperatingSystem; $cs=Get-CimInstance Win32_ComputerSystem; $bat=Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1; $d=Get-PSDrive C -ErrorAction SilentlyContinue; [ordered]@{ os=$os.Caption; version=$os.Version; totalRamGB=[math]::Round($cs.TotalPhysicalMemory/1GB,1); freeRamGB=[math]::Round($os.FreePhysicalMemory/1MB,1); diskFreeGB=if($d){[math]::Round($d.Free/1GB,1)}else{$null}; batteryPct=if($bat){$bat.EstimatedChargeRemaining}else{$null}; lastBoot=$os.LastBootUpTime.ToString('o') } | ConvertTo-Json -Compress",
                    ],
                )
            }
            #[cfg(target_os = "macos")]
            {
                run_read(
                    "sh",
                    &[
                        "-c",
                        "echo \"os=$(sw_vers -productName) $(sw_vers -productVersion); mem=$(sysctl -n hw.memsize); cpus=$(sysctl -n hw.ncpu); uptime=$(uptime); df=$(df -h / | tail -n 1)\"",
                    ],
                )
            }
            #[cfg(target_os = "linux")]
            {
                run_read(
                    "sh",
                    &[
                        "-c",
                        "echo \"kernel=$(uname -sr); cpus=$(nproc); mem=$(free -h | awk 'NR==2{print $2\" total, \"$7\" avail\"}'); disk=$(df -h / | awk 'NR==2{print $4\" free\"}'); uptime=$(uptime -p 2>/dev/null || uptime)\"",
                    ],
                )
            }
        };

        ok(json!({
            "hostname": host,
            "os": std::env::consts::OS,
            "arch": std::env::consts::ARCH,
            "localIp": local_ip,
            "details": details.map(|d| truncate_utf8(&d, 2000)).unwrap_or_else(|| "Limited OS stats available.".to_string())
        }))
    }
}
