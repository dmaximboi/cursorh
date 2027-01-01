//! Phase 4 OS accessibility inspection (Windows UI Automation first).
//!
//! Security rules:
//! - Element names and labels are returned marked `untrustedData: true`.
//! - Password fields (`CurrentIsPassword() == true`) are NEVER read or echoed;
//!   their names are redacted and `type_text` refuses to type into them.
//! - Caps output size so large apps cannot blow up the model's context budget.

use serde_json::{json, Value};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UiElementInfo {
    pub name: String,
    pub control_type: String,
    pub enabled: bool,
    pub is_password: bool,
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl UiElementInfo {
    pub fn center(&self) -> (i32, i32) {
        (
            self.left + (self.right - self.left) / 2,
            self.top + (self.bottom - self.top) / 2,
        )
    }

    pub fn to_json(&self) -> Value {
        let (cx, cy) = self.center();
        let display_name = if self.is_password {
            "[redacted password field]".to_string()
        } else {
            self.name.chars().take(120).collect()
        };
        json!({
            "name": display_name,
            "type": self.control_type,
            "enabled": self.enabled,
            "isPassword": self.is_password,
            "screenX": cx,
            "screenY": cy,
            "width": (self.right - self.left).max(0),
            "height": (self.bottom - self.top).max(0)
        })
    }
}

pub fn control_type_label(id: i32) -> &'static str {
    match id {
        50000 => "button",
        50002 => "checkbox",
        50003 => "combobox",
        50004 => "edit",
        50005 => "hyperlink",
        50007 => "listitem",
        50009 => "menu",
        50011 => "menuitem",
        50013 => "radio",
        50019 => "tabitem",
        50020 => "text",
        50030 => "document",
        50032 => "window",
        _ => "control",
    }
}

pub fn is_useful_control_type(id: i32) -> bool {
    matches!(
        id,
        50000 | 50002 | 50003 | 50004 | 50005 | 50007 | 50011 | 50013 | 50019 | 50020 | 50030
    )
}

pub fn filter_elements(
    items: Vec<UiElementInfo>,
    query: Option<&str>,
    max_elements: usize,
) -> Vec<UiElementInfo> {
    let needle = query
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty());
    let limit = max_elements.clamp(1, 60);

    items
        .into_iter()
        .filter(|el| {
            let Some(ref q) = needle else {
                return true;
            };
            if el.is_password {
                return false;
            }
            el.name.to_ascii_lowercase().contains(q)
                || el.control_type.to_ascii_lowercase().contains(q)
        })
        .take(limit)
        .collect()
}

#[cfg(target_os = "windows")]
struct ComGuard(bool);

#[cfg(target_os = "windows")]
impl ComGuard {
    fn init() -> Self {
        use windows::Win32::Foundation::RPC_E_CHANGED_MODE;
        use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
        let hr = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
        // Only uninitialize when this thread initialized COM cleanly (S_OK / S_FALSE).
        Self(hr.is_ok() && hr != RPC_E_CHANGED_MODE)
    }
}

#[cfg(target_os = "windows")]
impl Drop for ComGuard {
    fn drop(&mut self) {
        if self.0 {
            unsafe {
                windows::Win32::System::Com::CoUninitialize();
            }
        }
    }
}

#[cfg(target_os = "windows")]
pub fn focused_element_is_password() -> bool {
    use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};
    use windows::Win32::UI::Accessibility::{CUIAutomation, IUIAutomation};

    let _com = ComGuard::init();
    unsafe {
        let Ok(automation): windows::core::Result<IUIAutomation> =
            CoCreateInstance(&CUIAutomation, None, CLSCTX_ALL)
        else {
            return false;
        };
        let Ok(focused) = automation.GetFocusedElement() else {
            return false;
        };
        focused.CurrentIsPassword().map(|b| b.as_bool()).unwrap_or(false)
    }
}

#[cfg(not(target_os = "windows"))]
pub fn focused_element_is_password() -> bool {
    false
}

#[cfg(target_os = "windows")]
pub fn inspect_active_window(
    query: Option<&str>,
    max_elements: usize,
) -> Result<(String, Vec<UiElementInfo>), String> {
    use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};
    use windows::Win32::UI::Accessibility::{
        CUIAutomation, IUIAutomation, TreeScope_Descendants,
    };
    use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;

    let _com = ComGuard::init();
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.is_invalid() {
            return Err("No active window was detected.".to_string());
        }
        let automation: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_ALL)
            .map_err(|_| "Could not start Windows UI Automation.".to_string())?;
        let root = automation
            .ElementFromHandle(hwnd)
            .map_err(|_| "Could not inspect the active window with UI Automation.".to_string())?;

        let window_title = root
            .CurrentName()
            .map(|b| b.to_string())
            .unwrap_or_default()
            .chars()
            .take(180)
            .collect::<String>();

        let cond = automation
            .CreateTrueCondition()
            .map_err(|_| "Could not create UI Automation filter.".to_string())?;
        let arr = root
            .FindAll(TreeScope_Descendants, &cond)
            .map_err(|_| "Could not read elements from the active window.".to_string())?;
        let count = arr.Length().unwrap_or(0).min(450);

        let mut collected = Vec::new();
        for i in 0..count {
            let Ok(el) = arr.GetElement(i) else {
                continue;
            };
            if el.CurrentIsOffscreen().map(|b| b.as_bool()).unwrap_or(false) {
                continue;
            }
            let ctype_id = el.CurrentControlType().map(|c| c.0).unwrap_or(0);
            if !is_useful_control_type(ctype_id) {
                continue;
            }
            let is_password = el.CurrentIsPassword().map(|b| b.as_bool()).unwrap_or(false);
            let name = if is_password {
                String::new()
            } else {
                el.CurrentName().map(|b| b.to_string()).unwrap_or_default().trim().to_string()
            };
            if !is_password && name.is_empty() {
                continue;
            }
            let Ok(rect) = el.CurrentBoundingRectangle() else {
                continue;
            };
            if rect.right <= rect.left || rect.bottom <= rect.top {
                continue;
            }
            let enabled = el.CurrentIsEnabled().map(|b| b.as_bool()).unwrap_or(true);
            collected.push(UiElementInfo {
                name,
                control_type: control_type_label(ctype_id).to_string(),
                enabled,
                is_password,
                left: rect.left,
                top: rect.top,
                right: rect.right,
                bottom: rect.bottom,
            });
            if collected.len() >= 180 {
                break;
            }
        }

        Ok((window_title, filter_elements(collected, query, max_elements)))
    }
}

#[cfg(not(target_os = "windows"))]
pub fn inspect_active_window(
    _query: Option<&str>,
    _max_elements: usize,
) -> Result<(String, Vec<UiElementInfo>), String> {
    Err(
        "Accessibility element inspection is currently implemented on Windows (UI Automation). Use take_screenshot and pointer coordinates on this OS."
            .to_string(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(name: &str, ctype: &str, is_password: bool) -> UiElementInfo {
        UiElementInfo {
            name: name.to_string(),
            control_type: ctype.to_string(),
            enabled: true,
            is_password,
            left: 100,
            top: 200,
            right: 220,
            bottom: 240,
        }
    }

    #[test]
    fn redacts_password_fields_and_filters_by_query() {
        let pw = sample("Master Password", "edit", true);
        let pw_json = pw.to_json();
        assert_eq!(pw_json["name"], "[redacted password field]");
        assert_eq!(pw_json["isPassword"], true);
        assert_eq!(pw_json["screenX"], 160);
        assert_eq!(pw_json["screenY"], 220);

        let list = vec![
            sample("Save Changes", "button", false),
            sample("Cancel", "button", false),
            pw,
        ];
        let matched = filter_elements(list, Some("save"), 10);
        assert_eq!(matched.len(), 1);
        assert_eq!(matched[0].name, "Save Changes");
    }

    #[test]
    fn maps_common_uia_control_type_ids() {
        assert_eq!(control_type_label(50000), "button");
        assert_eq!(control_type_label(50004), "edit");
        assert_eq!(control_type_label(50005), "hyperlink");
        assert!(is_useful_control_type(50000));
        assert!(!is_useful_control_type(50026));
    }
}
