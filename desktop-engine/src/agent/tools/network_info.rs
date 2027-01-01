use crate::agent::provider::ToolDef;
use crate::agent::tools::{err, ok, silent_command, truncate_utf8, Tool, ToolContext, ToolOutcome};
use serde_json::{json, Value};

pub struct NetworkInfoTool;

fn is_disallowed_ip(ip: std::net::IpAddr) -> bool {
    match ip {
        std::net::IpAddr::V4(v4) => {
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_multicast()
                || (v4.octets()[0] == 100 && (64..=127).contains(&v4.octets()[1]))
        }
        std::net::IpAddr::V6(v6) => {
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (v6.segments()[0] & 0xfe00) == 0xfc00
                || (v6.segments()[0] & 0xffc0) == 0xfe80
        }
    }
}

fn validate_public_url(url: &str) -> Result<(), String> {
    use std::net::ToSocketAddrs;
    let lower = url.to_ascii_lowercase();
    let after = if let Some(s) = lower.strip_prefix("https://") {
        s
    } else if let Some(s) = lower.strip_prefix("http://") {
        s
    } else {
        return Err("Only http:// and https:// URLs are allowed.".to_string());
    };
    let authority = after.split('/').next().unwrap_or("").split('?').next().unwrap_or("");
    let host_port = if authority.contains(':') {
        authority.to_string()
    } else if lower.starts_with("https://") {
        format!("{authority}:443")
    } else {
        format!("{authority}:80")
    };
    let host_only = authority.split(':').next().unwrap_or("");
    if host_only == "localhost" {
        return Err("Checking localhost or private network addresses is blocked.".to_string());
    }
    let addrs = host_port
        .to_socket_addrs()
        .map_err(|_| "Could not resolve host name.".to_string())?;
    let mut saw_any = false;
    for addr in addrs {
        saw_any = true;
        if is_disallowed_ip(addr.ip()) {
            return Err("Checking loopback, private LAN, or link-local metadata addresses is blocked.".to_string());
        }
    }
    if !saw_any {
        return Err("Host did not resolve to any public address.".to_string());
    }
    Ok(())
}

impl Tool for NetworkInfoTool {
    fn name(&self) -> &'static str {
        "network_info"
    }

    fn def(&self) -> ToolDef {
        ToolDef {
            name: self.name().to_string(),
            description: "Inspect PC network status: local IP address, active interfaces, or check if a public host/URL is reachable. Read-only and safe.".to_string(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "action": { "type": "string", "enum": ["status", "check_url"], "description": "status (local IP & interfaces) or check_url (HTTP status check)." },
                    "url": { "type": "string", "description": "http:// or https:// URL to check when action=check_url." }
                }
            }),
        }
    }

    fn execute(&self, args: &Value, _ctx: &ToolContext) -> ToolOutcome {
        let action = args["action"].as_str().unwrap_or("status");
        if action == "check_url" {
            let raw = args["url"].as_str().unwrap_or("");
            let url = match crate::agent::tools::validate_http_url(raw) {
                Ok(u) => u,
                Err(e) => return err(e, "Pass a valid http:// or https:// URL."),
            };
            if let Err(e) = validate_public_url(&url) {
                return err(e, "Only public external http:// or https:// URLs can be checked.");
            }
            let agent = ureq::AgentBuilder::new()
                .timeout(std::time::Duration::from_secs(6))
                .redirects(0)
                .build();
            return match agent.head(&url).call() {
                Ok(resp) => ok(json!({ "url": url, "reachable": true, "status": resp.status() })),
                Err(ureq::Error::Status(code, _)) => ok(json!({ "url": url, "reachable": true, "status": code })),
                Err(e) => err(format!("Could not reach URL: {e}"), "Check internet connection or URL spelling."),
            };
        }

        let local_ip = local_ip_address::local_ip()
            .map(|ip| ip.to_string())
            .unwrap_or_else(|_| "unavailable".to_string());
        let ifaces = {
            #[cfg(target_os = "windows")]
            {
                silent_command("ipconfig")
                    .output()
                    .ok()
                    .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
            }
            #[cfg(target_os = "macos")]
            {
                silent_command("ifconfig")
                    .output()
                    .ok()
                    .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
            }
            #[cfg(target_os = "linux")]
            {
                silent_command("ip")
                    .args(["-brief", "addr"])
                    .output()
                    .ok()
                    .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
            }
        };

        ok(json!({
            "localIp": local_ip,
            "interfaces": ifaces.map(|s| truncate_utf8(&s, 2500)).unwrap_or_default()
        }))
    }
}
