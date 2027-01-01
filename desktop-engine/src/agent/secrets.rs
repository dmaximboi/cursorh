//! Operating-system credential store wrapper for user-supplied AI API keys.
//! Keys are stored exclusively in Windows Credential Manager, macOS Keychain,
//! or Linux Secret Service. They are never saved to desktop.json, never logged,
//! never returned by any HTTP endpoint, and never sent to the phone.

use keyring::{Entry, Error as KeyringError};

const SERVICE: &str = "cursorh-ai";

pub const SUPPORTED_PROVIDERS: &[&str] = &["gemini", "openai", "deepseek", "anthropic"];

pub fn is_supported_provider(provider: &str) -> bool {
    SUPPORTED_PROVIDERS.contains(&provider)
}

fn account_for(provider: &str) -> Result<&'static str, String> {
    match provider {
        "gemini" => Ok("gemini-api-key"),
        "openai" => Ok("openai-api-key"),
        "deepseek" => Ok("deepseek-api-key"),
        "anthropic" => Ok("anthropic-api-key"),
        _ => Err("Unsupported AI provider.".to_string()),
    }
}

fn entry(provider: &str) -> Result<Entry, String> {
    let account = account_for(provider)?;
    Entry::new(SERVICE, account)
        .map_err(|_| "Could not access the operating system credential store.".to_string())
}

pub fn validate_key_format(api_key: &str) -> Result<String, String> {
    let trimmed = api_key.trim();
    if trimmed.len() < 12 || trimmed.len() > 512 || trimmed.chars().any(|c| c.is_whitespace()) {
        return Err("That does not look like a valid API key.".to_string());
    }
    Ok(trimmed.to_string())
}

pub fn save_key(provider: &str, api_key: &str) -> Result<(), String> {
    let trimmed = validate_key_format(api_key)?;
    entry(provider)?
        .set_password(&trimmed)
        .map_err(|_| "Could not save the key to the operating system credential store.".to_string())
}

pub fn load_key(provider: &str) -> Result<String, String> {
    match entry(provider)?.get_password() {
        Ok(k) if !k.trim().is_empty() => Ok(k),
        Ok(_) | Err(KeyringError::NoEntry) => Err(format!("No {provider} API key saved yet.")),
        Err(_) => Err("Could not read the key from the operating system credential store.".to_string()),
    }
}

pub fn has_key(provider: &str) -> bool {
    matches!(
        entry(provider).and_then(|e| e.get_password().map_err(|x| x.to_string())),
        Ok(k) if !k.trim().is_empty()
    )
}

pub fn delete_key(provider: &str) -> Result<(), String> {
    match entry(provider)?.delete_credential() {
        Ok(()) | Err(KeyringError::NoEntry) => Ok(()),
        Err(_) => Err("Could not remove the key from the operating system credential store.".to_string()),
    }
}
