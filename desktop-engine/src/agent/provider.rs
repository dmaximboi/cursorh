//! Model provider abstraction and native function-calling REST clients for:
//! - Google Gemini Interactions API (`POST https://generativelanguage.googleapis.com/v1beta/interactions`)
//! - OpenAI Chat Completions API (`POST https://api.openai.com/v1/chat/completions`)
//! - DeepSeek Chat Completions API (`POST https://api.deepseek.com/chat/completions`)
//! - Anthropic Messages API (`POST https://api.anthropic.com/v1/messages`, `anthropic-version: 2026-10-21`)
//!
//! Neutral conversation history inside `ModelRequest.input` uses the Interactions-style
//! step format (`user_input`, `function_call`, `function_result`) so Gemini can replay
//! thought signatures statelessly while OpenAI, DeepSeek, and Anthropic adapters translate
//! into their native tool-calling message formats.

use serde_json::{json, Value};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    thread,
    time::Duration,
};

pub const GEMINI_MODELS: &[(&str, &str)] = &[
    ("gemini-helium", "Gemini Helium (default, fast & capable)"),
    ("gemini-3.5-flash-lite", "Gemini 3.5 Flash Lite (lowest cost)"),
    ("gemini-4-hydrogen", "Gemini 4 Hydrogen (high speed)"),
    ("gemini-4-neon", "Gemini 4 Neon (paid, complex reasoning)"),
];

pub const OPENAI_MODELS: &[(&str, &str)] = &[
    ("gpt-5.6", "GPT-5.6 (default, vision & tools)"),
    ("gpt-5.6-mini", "GPT-5.6 Mini (fast, lower cost)"),
    ("gpt-6.2-sol", "GPT-6.2 Sol (flagship reasoning)"),
    ("gpt-6.3-astra", "GPT-6.3 Astra (complex tasks)"),
];

pub const DEEPSEEK_MODELS: &[(&str, &str)] = &[
    ("deepseek-flash", "DeepSeek Flash V4.1 (default, vision & tools)"),
    ("deepseek-v4-pro", "DeepSeek V4 Pro (text-only reasoning)"),
];

pub const ANTHROPIC_MODELS: &[(&str, &str)] = &[
    ("claude-sonnet-5-6", "Claude Sonnet 5.6 (default, vision & tools)"),
];

pub const ANTHROPIC_API_VERSION: &str = "2026-10-21";

pub fn provider_label(id: &str) -> &'static str {
    match id {
        "gemini" => "Google Gemini",
        "openai" => "OpenAI",
        "deepseek" => "DeepSeek",
        "anthropic" => "Anthropic",
        _ => "Unknown",
    }
}

pub fn models_for(provider: &str) -> &'static [(&'static str, &'static str)] {
    match provider {
        "gemini" => GEMINI_MODELS,
        "openai" => OPENAI_MODELS,
        "deepseek" => DEEPSEEK_MODELS,
        "anthropic" => ANTHROPIC_MODELS,
        _ => GEMINI_MODELS,
    }
}

pub fn default_model_for(provider: &str) -> &'static str {
    models_for(provider).first().map(|(id, _)| *id).unwrap_or("gemini-helium")
}

pub fn is_allowed_gemini_model(model: &str) -> bool {
    is_valid_model_id("gemini", model)
}

/// Accepts preset models for the provider or a safe custom model ID
/// (2–80 chars, ASCII alphanumeric plus `.`, `_`, `-`, not starting with `.` or `-`).
pub fn is_valid_model_id(provider: &str, model: &str) -> bool {
    let trimmed = model.trim();
    if models_for(provider).iter().any(|(id, _)| *id == trimmed) {
        return true;
    }
    let len = trimmed.len();
    if !(2..=80).contains(&len) {
        return false;
    }
    let first = trimmed.chars().next().unwrap_or('-');
    if first == '.' || first == '-' {
        return false;
    }
    trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

pub fn all_providers_json() -> Value {
    let ids = ["gemini", "openai", "deepseek", "anthropic"];
    let list: Vec<Value> = ids
        .iter()
        .map(|id| {
            let models: Vec<Value> = models_for(id)
                .iter()
                .map(|(m_id, label)| json!({ "id": m_id, "label": label }))
                .collect();
            json!({
                "id": id,
                "label": provider_label(id),
                "defaultModel": default_model_for(id),
                "supportsVoice": *id == "gemini",
                "models": models
            })
        })
        .collect();
    Value::Array(list)
}

pub fn build_provider(provider_id: &str, api_key: String) -> Result<Box<dyn Provider>, String> {
    match provider_id {
        "gemini" => Ok(Box::new(GeminiProvider::new(api_key))),
        "openai" => Ok(Box::new(OpenAiCompatProvider::openai(api_key))),
        "deepseek" => Ok(Box::new(OpenAiCompatProvider::deepseek(api_key))),
        "anthropic" => Ok(Box::new(AnthropicProvider::new(api_key))),
        _ => Err("Unsupported AI provider.".to_string()),
    }
}

#[derive(Clone, Debug)]
pub struct ToolDef {
    pub name: String,
    pub description: String,
    pub parameters: Value,
}

#[derive(Clone, Debug)]
pub struct ToolCall {
    pub id: String,
    pub name: String,
    pub arguments: Value,
}

#[derive(Clone, Debug)]
pub struct ModelRequest {
    pub model: String,
    pub system_instruction: String,
    /// Full stateless conversation step history in neutral Interactions-style format.
    pub input: Vec<Value>,
    pub tools: Vec<ToolDef>,
}

#[derive(Clone, Debug)]
pub struct ModelResponse {
    /// Raw steps returned by the provider so thought signatures & calls can be replayed statelessly.
    pub raw_steps: Vec<Value>,
    pub tool_calls: Vec<ToolCall>,
    pub text: String,
    pub tokens_used: u64,
}

#[derive(Clone, Debug)]
pub struct ProviderError {
    pub message: String,
    pub retryable: bool,
    pub cancelled: bool,
}

impl ProviderError {
    pub fn fatal(msg: impl Into<String>) -> Self {
        Self { message: msg.into(), retryable: false, cancelled: false }
    }
    pub fn retryable(msg: impl Into<String>) -> Self {
        Self { message: msg.into(), retryable: true, cancelled: false }
    }
    pub fn cancelled() -> Self {
        Self { message: "Stopped by user.".to_string(), retryable: false, cancelled: true }
    }
}

pub trait Provider: Send + Sync {
    fn id(&self) -> &'static str;
    fn complete(&self, req: &ModelRequest, stop: &AtomicBool) -> Result<ModelResponse, ProviderError>;
    fn transcribe_audio(
        &self,
        _model: &str,
        _mime_type: &str,
        _audio_base64: &str,
        _stop: &AtomicBool,
    ) -> Result<String, ProviderError> {
        Err(ProviderError::fatal("This model provider does not support audio transcription."))
    }
}

/// Normalizes and allow-lists browser/Android audio MIME types (strips codec suffixes like `;codecs=opus`).
pub fn validate_audio_mime(raw: &str) -> Result<String, String> {
    let base = raw.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
    let normalized = match base.as_str() {
        "audio/webm" => "audio/webm",
        "audio/ogg" => "audio/ogg",
        "audio/mp4" | "audio/x-m4a" | "audio/m4a" => "audio/mp4",
        "audio/aac" => "audio/aac",
        "audio/wav" | "audio/x-wav" => "audio/wav",
        "audio/mpeg" | "audio/mp3" => "audio/mp3",
        "audio/flac" => "audio/flac",
        _ => {
            return Err("Unsupported audio format from microphone.".to_string());
        }
    };
    Ok(normalized.to_string())
}

pub fn build_transcribe_body(model: &str, mime_type: &str, audio_base64: &str) -> Value {
    let mut body = json!({
        "model": model,
        "system_instruction": "Transcribe the user's spoken computer task verbatim in plain text. Output only the spoken words with no quotes, markdown, or extra explanation. If there is no clear speech, output an empty string.",
        "input": [
            { "type": "text", "text": "Transcribe this voice command." },
            { "type": "audio", "mime_type": mime_type, "data": audio_base64 }
        ],
        "store": false
    });
    if supports_thinking_level_low(model) {
        body["generation_config"] = json!({ "thinking_level": "low" });
    }
    body
}

fn friendly_status_error(label: &str, code: u16, body: &str) -> ProviderError {
    let parsed_msg = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| {
            v["error"]["message"]
                .as_str()
                .or_else(|| v["message"].as_str())
                .map(|s| s.to_string())
        })
        .unwrap_or_default();

    match code {
        400 if parsed_msg.to_lowercase().contains("api key") => ProviderError::fatal(format!(
            "{label} rejected the API key. Rotate or check it in the AI tab and try again."
        )),
        401 | 403 => ProviderError::fatal(format!(
            "{label} rejected the API key or denied access. Check your key permissions."
        )),
        404 => ProviderError::fatal(format!(
            "Selected model was not found by {label}. Choose another model in the AI tab."
        )),
        429 => ProviderError::retryable(format!(
            "{label} rate limit reached (429). Retrying or switch to a lower-cost model."
        )),
        500..=599 => ProviderError::retryable(format!(
            "{label} service returned a temporary error ({code})."
        )),
        _ => ProviderError::fatal(if parsed_msg.is_empty() {
            format!("{label} request failed (HTTP {code}).")
        } else {
            format!(
                "{label} request failed (HTTP {code}): {}",
                parsed_msg.chars().take(180).collect::<String>()
            )
        }),
    }
}

fn run_interruptible_post<F, T>(
    label: &'static str,
    endpoint: String,
    headers: Vec<(String, String)>,
    body_str: String,
    timeout_secs: u64,
    stop: &AtomicBool,
    parse: F,
) -> Result<T, ProviderError>
where
    F: FnOnce(&Value) -> Result<T, ProviderError> + Send + 'static,
    T: Send + 'static,
{
    if stop.load(Ordering::Relaxed) {
        return Err(ProviderError::cancelled());
    }
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let mut req = ureq::post(&endpoint)
            .set("Content-Type", "application/json")
            .timeout(Duration::from_secs(timeout_secs));
        for (k, v) in headers {
            req = req.set(&k, &v);
        }
        let result = req.send_string(&body_str);
        let mapped = match result {
            Ok(resp) => match resp.into_string() {
                Ok(text) => serde_json::from_str::<Value>(&text)
                    .map_err(|_| ProviderError::fatal(format!("{label} returned unreadable JSON.")))
                    .and_then(|v| parse(&v)),
                Err(_) => Err(ProviderError::retryable(format!(
                    "Connection dropped while reading {label} response."
                ))),
            },
            Err(ureq::Error::Status(code, resp)) => {
                let err_body = resp.into_string().unwrap_or_default();
                Err(friendly_status_error(label, code, &err_body))
            }
            Err(ureq::Error::Transport(_)) => Err(ProviderError::retryable(format!(
                "Could not reach {label}. Check your internet connection."
            ))),
        };
        let _ = tx.send(mapped);
    });

    loop {
        if stop.load(Ordering::Relaxed) {
            return Err(ProviderError::cancelled());
        }
        match rx.recv_timeout(Duration::from_millis(100)) {
            Ok(res) => return res,
            Err(mpsc::RecvTimeoutError::Timeout) => continue,
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                return Err(ProviderError::fatal("Model request worker stopped unexpectedly."));
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Google Gemini Interactions API
// ---------------------------------------------------------------------------

pub struct GeminiProvider {
    api_key: String,
    endpoint: String,
}

impl GeminiProvider {
    pub fn new(api_key: String) -> Self {
        Self {
            api_key,
            endpoint: "https://generativelanguage.googleapis.com/v1beta/interactions".to_string(),
        }
    }

    #[cfg(test)]
    pub fn with_endpoint(api_key: String, endpoint: String) -> Self {
        Self { api_key, endpoint }
    }
}

fn supports_thinking_level_low(model: &str) -> bool {
    matches!(
        model,
        "gemini-helium" | "gemini-4-hydrogen" | "gemini-4-neon" | "gemini-4-argon" | "gemini-4-carbon"
    )
}

pub fn build_gemini_body(req: &ModelRequest) -> Value {
    let tools: Vec<Value> = req
        .tools
        .iter()
        .map(|t| {
            json!({
                "type": "function",
                "name": t.name,
                "description": t.description,
                "parameters": t.parameters
            })
        })
        .collect();

    let mut body = json!({
        "model": req.model,
        "system_instruction": req.system_instruction,
        "input": req.input,
        "tools": tools,
        "store": false
    });

    if supports_thinking_level_low(&req.model) {
        body["generation_config"] = json!({ "thinking_level": "low" });
    }
    body
}

pub fn parse_gemini_response(v: &Value) -> Result<ModelResponse, ProviderError> {
    let raw_steps = v["steps"].as_array().cloned().unwrap_or_default();
    let mut tool_calls = Vec::new();
    let mut text_parts: Vec<String> = Vec::new();

    for (idx, step) in raw_steps.iter().enumerate() {
        match step["type"].as_str().unwrap_or("") {
            "function_call" => {
                let name = step["name"].as_str().unwrap_or("").to_string();
                if name.is_empty() {
                    continue;
                }
                let id = step["id"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| format!("call_{idx}"));
                let arguments = match &step["arguments"] {
                    Value::Object(_) => step["arguments"].clone(),
                    Value::String(s) => serde_json::from_str::<Value>(s).unwrap_or_else(|_| json!({})),
                    _ => json!({}),
                };
                tool_calls.push(ToolCall { id, name, arguments });
            }
            "model_output" => {
                if let Some(blocks) = step["content"].as_array() {
                    for b in blocks {
                        if b["type"] == "text" {
                            if let Some(t) = b["text"].as_str() {
                                if !t.is_empty() {
                                    text_parts.push(t.to_string());
                                }
                            }
                        }
                    }
                }
            }
            _ => {}
        }
    }

    let text = v["output_text"]
        .as_str()
        .map(|s| s.to_string())
        .unwrap_or_else(|| text_parts.join("\n"));

    let tokens_used = v["usage"]["total_tokens"]
        .as_u64()
        .or_else(|| {
            let i = v["usage"]["input_tokens"].as_u64()?;
            let o = v["usage"]["output_tokens"].as_u64().unwrap_or(0);
            Some(i + o)
        })
        .unwrap_or(0);

    Ok(ModelResponse { raw_steps, tool_calls, text, tokens_used })
}

impl Provider for GeminiProvider {
    fn id(&self) -> &'static str {
        "gemini"
    }

    fn complete(&self, req: &ModelRequest, stop: &AtomicBool) -> Result<ModelResponse, ProviderError> {
        let body_str = serde_json::to_string(&build_gemini_body(req))
            .map_err(|_| ProviderError::fatal("Could not serialize model request."))?;
        run_interruptible_post(
            "Gemini",
            self.endpoint.clone(),
            vec![("x-goog-api-key".to_string(), self.api_key.clone())],
            body_str,
            45,
            stop,
            parse_gemini_response,
        )
    }

    fn transcribe_audio(
        &self,
        model: &str,
        mime_type: &str,
        audio_base64: &str,
        stop: &AtomicBool,
    ) -> Result<String, ProviderError> {
        let body_str = serde_json::to_string(&build_transcribe_body(model, mime_type, audio_base64))
            .map_err(|_| ProviderError::fatal("Could not serialize voice request."))?;
        run_interruptible_post(
            "Gemini",
            self.endpoint.clone(),
            vec![("x-goog-api-key".to_string(), self.api_key.clone())],
            body_str,
            30,
            stop,
            |v| parse_gemini_response(v).map(|r| r.text.trim().to_string()),
        )
    }
}

// ---------------------------------------------------------------------------
// OpenAI-compatible Chat Completions (OpenAI + DeepSeek)
// ---------------------------------------------------------------------------

pub struct OpenAiCompatProvider {
    provider_id: &'static str,
    label: &'static str,
    api_key: String,
    endpoint: String,
}

impl OpenAiCompatProvider {
    pub fn openai(api_key: String) -> Self {
        Self {
            provider_id: "openai",
            label: "OpenAI",
            api_key,
            endpoint: "https://api.openai.com/v1/chat/completions".to_string(),
        }
    }

    pub fn deepseek(api_key: String) -> Self {
        Self {
            provider_id: "deepseek",
            label: "DeepSeek",
            api_key,
            endpoint: "https://api.deepseek.com/chat/completions".to_string(),
        }
    }
}

fn supports_vision(provider_id: &str, model: &str) -> bool {
    if provider_id == "deepseek" && model.eq_ignore_ascii_case("deepseek-v4-pro") {
        return false;
    }
    true
}

fn convert_user_content_openai(content: &[Value], allow_images: bool) -> Value {
    let mut parts: Vec<Value> = Vec::new();
    for item in content {
        match item["type"].as_str().unwrap_or("") {
            "text" => {
                let text = item["text"].as_str().unwrap_or("");
                if !text.is_empty() {
                    parts.push(json!({ "type": "text", "text": text }));
                }
            }
            "image" => {
                if allow_images {
                    let mime = item["mime_type"].as_str().unwrap_or("image/jpeg");
                    let data = item["data"].as_str().unwrap_or("");
                    if !data.is_empty() {
                        parts.push(json!({
                            "type": "image_url",
                            "image_url": { "url": format!("data:{mime};base64,{data}") }
                        }));
                    }
                } else {
                    parts.push(json!({
                        "type": "text",
                        "text": "[Screenshot omitted: selected model is text-only; use deepseek-flash or inspect_ui for visual information.]"
                    }));
                }
            }
            _ => {}
        }
    }
    if parts.len() == 1 && parts[0]["type"] == "text" {
        return parts[0]["text"].clone();
    }
    Value::Array(parts)
}

pub fn build_openai_compat_body(provider_id: &str, req: &ModelRequest) -> Value {
    let allow_images = supports_vision(provider_id, &req.model);
    let mut messages: Vec<Value> = vec![json!({
        "role": "system",
        "content": req.system_instruction
    })];

    let mut pending_text: Vec<String> = Vec::new();
    let mut pending_calls: Vec<Value> = Vec::new();
    let mut deferred_users: Vec<Value> = Vec::new();
    let mut in_tool_results = false;

    let flush_assistant = |messages: &mut Vec<Value>, text: &mut Vec<String>, calls: &mut Vec<Value>| {
        if text.is_empty() && calls.is_empty() {
            return;
        }
        let mut msg = json!({ "role": "assistant" });
        if !text.is_empty() {
            msg["content"] = json!(text.join("\n"));
            text.clear();
        } else {
            msg["content"] = Value::Null;
        }
        if !calls.is_empty() {
            msg["tool_calls"] = Value::Array(std::mem::take(calls));
        }
        messages.push(msg);
    };

    let flush_deferred_users = |messages: &mut Vec<Value>, deferred: &mut Vec<Value>| {
        for u in deferred.drain(..) {
            messages.push(u);
        }
    };

    for step in &req.input {
        match step["type"].as_str().unwrap_or("") {
            "model_output" => {
                if in_tool_results {
                    flush_deferred_users(&mut messages, &mut deferred_users);
                    in_tool_results = false;
                }
                if let Some(blocks) = step["content"].as_array() {
                    for b in blocks {
                        if b["type"] == "text" {
                            if let Some(t) = b["text"].as_str().filter(|s| !s.is_empty()) {
                                pending_text.push(t.to_string());
                            }
                        }
                    }
                }
            }
            "function_call" => {
                if in_tool_results {
                    flush_deferred_users(&mut messages, &mut deferred_users);
                    in_tool_results = false;
                }
                let id = step["id"].as_str().unwrap_or("call_0");
                let name = step["name"].as_str().unwrap_or("");
                if name.is_empty() {
                    continue;
                }
                let args_str = match &step["arguments"] {
                    Value::String(s) => s.clone(),
                    other => serde_json::to_string(other).unwrap_or_else(|_| "{}".to_string()),
                };
                pending_calls.push(json!({
                    "id": id,
                    "type": "function",
                    "function": { "name": name, "arguments": args_str }
                }));
            }
            "function_result" => {
                flush_assistant(&mut messages, &mut pending_text, &mut pending_calls);
                in_tool_results = true;
                let call_id = step["call_id"].as_str().unwrap_or("call_0");
                let content = step["result"].as_str().unwrap_or("{}");
                messages.push(json!({
                    "role": "tool",
                    "tool_call_id": call_id,
                    "content": content
                }));
            }
            "user_input" => {
                let content = step["content"].as_array().map(|a| a.as_slice()).unwrap_or(&[]);
                let msg = json!({
                    "role": "user",
                    "content": convert_user_content_openai(content, allow_images)
                });
                if in_tool_results {
                    // OpenAI/DeepSeek require all `tool` replies to stay adjacent to `assistant.tool_calls`.
                    deferred_users.push(msg);
                } else {
                    flush_assistant(&mut messages, &mut pending_text, &mut pending_calls);
                    messages.push(msg);
                }
            }
            _ => {}
        }
    }

    flush_assistant(&mut messages, &mut pending_text, &mut pending_calls);
    flush_deferred_users(&mut messages, &mut deferred_users);

    let tools: Vec<Value> = req
        .tools
        .iter()
        .map(|t| {
            json!({
                "type": "function",
                "function": {
                    "name": t.name,
                    "description": t.description,
                    "parameters": t.parameters
                }
            })
        })
        .collect();

    json!({
        "model": req.model,
        "messages": messages,
        "tools": tools,
        "tool_choice": "auto"
    })
}

pub fn parse_openai_compat_response(v: &Value) -> Result<ModelResponse, ProviderError> {
    let msg = &v["choices"][0]["message"];
    let text = msg["content"].as_str().unwrap_or("").to_string();
    let mut raw_steps: Vec<Value> = Vec::new();
    let mut tool_calls: Vec<ToolCall> = Vec::new();

    if !text.is_empty() {
        raw_steps.push(json!({
            "type": "model_output",
            "content": [{ "type": "text", "text": text }]
        }));
    }

    if let Some(calls) = msg["tool_calls"].as_array() {
        for (idx, tc) in calls.iter().enumerate() {
            let name = tc["function"]["name"].as_str().unwrap_or("").to_string();
            if name.is_empty() {
                continue;
            }
            let id = tc["id"]
                .as_str()
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .unwrap_or_else(|| format!("call_{idx}"));
            let arguments = match &tc["function"]["arguments"] {
                Value::String(s) => serde_json::from_str::<Value>(s).unwrap_or_else(|_| json!({})),
                Value::Object(_) => tc["function"]["arguments"].clone(),
                _ => json!({}),
            };
            raw_steps.push(json!({
                "type": "function_call",
                "id": id,
                "name": name,
                "arguments": arguments
            }));
            tool_calls.push(ToolCall { id, name, arguments });
        }
    }

    let tokens_used = v["usage"]["total_tokens"]
        .as_u64()
        .or_else(|| {
            let p = v["usage"]["prompt_tokens"].as_u64()?;
            let c = v["usage"]["completion_tokens"].as_u64().unwrap_or(0);
            Some(p + c)
        })
        .unwrap_or(0);

    Ok(ModelResponse { raw_steps, tool_calls, text, tokens_used })
}

impl Provider for OpenAiCompatProvider {
    fn id(&self) -> &'static str {
        self.provider_id
    }

    fn complete(&self, req: &ModelRequest, stop: &AtomicBool) -> Result<ModelResponse, ProviderError> {
        let body_str = serde_json::to_string(&build_openai_compat_body(self.provider_id, req))
            .map_err(|_| ProviderError::fatal("Could not serialize model request."))?;
        let auth = format!("Bearer {}", self.api_key);
        run_interruptible_post(
            self.label,
            self.endpoint.clone(),
            vec![("Authorization".to_string(), auth)],
            body_str,
            45,
            stop,
            parse_openai_compat_response,
        )
    }
}

// ---------------------------------------------------------------------------
// Anthropic Messages API (`anthropic-version: 2026-10-21`)
// ---------------------------------------------------------------------------

pub struct AnthropicProvider {
    api_key: String,
    endpoint: String,
}

impl AnthropicProvider {
    pub fn new(api_key: String) -> Self {
        Self {
            api_key,
            endpoint: "https://api.anthropic.com/v1/messages".to_string(),
        }
    }
}

fn push_anthropic_user_blocks(messages: &mut Vec<Value>, mut blocks: Vec<Value>) {
    if blocks.is_empty() {
        return;
    }
    if let Some(last) = messages.last_mut() {
        if last["role"] == "user" {
            if let Some(arr) = last["content"].as_array_mut() {
                arr.append(&mut blocks);
                return;
            }
        }
    }
    messages.push(json!({ "role": "user", "content": blocks }));
}

fn push_anthropic_assistant_blocks(messages: &mut Vec<Value>, mut blocks: Vec<Value>) {
    if blocks.is_empty() {
        return;
    }
    if let Some(last) = messages.last_mut() {
        if last["role"] == "assistant" {
            if let Some(arr) = last["content"].as_array_mut() {
                arr.append(&mut blocks);
                return;
            }
        }
    }
    messages.push(json!({ "role": "assistant", "content": blocks }));
}

fn convert_user_content_anthropic(content: &[Value]) -> Vec<Value> {
    let mut blocks: Vec<Value> = Vec::new();
    for item in content {
        match item["type"].as_str().unwrap_or("") {
            "text" => {
                let text = item["text"].as_str().unwrap_or("");
                if !text.is_empty() {
                    blocks.push(json!({ "type": "text", "text": text }));
                }
            }
            "image" => {
                let mime = item["mime_type"].as_str().unwrap_or("image/jpeg");
                let data = item["data"].as_str().unwrap_or("");
                if !data.is_empty() {
                    blocks.push(json!({
                        "type": "image",
                        "source": {
                            "type": "base64",
                            "media_type": mime,
                            "data": data
                        }
                    }));
                }
            }
            _ => {}
        }
    }
    blocks
}

pub fn build_anthropic_body(req: &ModelRequest) -> Value {
    let mut messages: Vec<Value> = Vec::new();
    let mut pending_tool_results: Vec<Value> = Vec::new();
    let mut deferred_user_blocks: Vec<Value> = Vec::new();

    let flush_user_turn = |messages: &mut Vec<Value>,
                           tool_results: &mut Vec<Value>,
                           user_blocks: &mut Vec<Value>| {
        if tool_results.is_empty() && user_blocks.is_empty() {
            return;
        }
        let mut combined = Vec::with_capacity(tool_results.len() + user_blocks.len());
        combined.append(tool_results);
        combined.append(user_blocks);
        push_anthropic_user_blocks(messages, combined);
    };

    for step in &req.input {
        match step["type"].as_str().unwrap_or("") {
            "user_input" => {
                let content = step["content"].as_array().map(|a| a.as_slice()).unwrap_or(&[]);
                deferred_user_blocks.extend(convert_user_content_anthropic(content));
            }
            "model_output" => {
                flush_user_turn(&mut messages, &mut pending_tool_results, &mut deferred_user_blocks);
                let mut blocks = Vec::new();
                if let Some(arr) = step["content"].as_array() {
                    for b in arr {
                        if b["type"] == "text" {
                            if let Some(t) = b["text"].as_str().filter(|s| !s.is_empty()) {
                                blocks.push(json!({ "type": "text", "text": t }));
                            }
                        }
                    }
                }
                push_anthropic_assistant_blocks(&mut messages, blocks);
            }
            "function_call" => {
                flush_user_turn(&mut messages, &mut pending_tool_results, &mut deferred_user_blocks);
                let id = step["id"].as_str().unwrap_or("toolu_0");
                let name = step["name"].as_str().unwrap_or("");
                if name.is_empty() {
                    continue;
                }
                let input = match &step["arguments"] {
                    Value::Object(_) => step["arguments"].clone(),
                    Value::String(s) => serde_json::from_str::<Value>(s).unwrap_or_else(|_| json!({})),
                    _ => json!({}),
                };
                push_anthropic_assistant_blocks(
                    &mut messages,
                    vec![json!({
                        "type": "tool_use",
                        "id": id,
                        "name": name,
                        "input": input
                    })],
                );
            }
            "function_result" => {
                let call_id = step["call_id"].as_str().unwrap_or("toolu_0");
                let content = step["result"].as_str().unwrap_or("{}");
                pending_tool_results.push(json!({
                    "type": "tool_result",
                    "tool_use_id": call_id,
                    "content": content
                }));
            }
            _ => {}
        }
    }

    flush_user_turn(&mut messages, &mut pending_tool_results, &mut deferred_user_blocks);

    let tools: Vec<Value> = req
        .tools
        .iter()
        .map(|t| {
            json!({
                "name": t.name,
                "description": t.description,
                "input_schema": t.parameters
            })
        })
        .collect();

    // Anthropic API version 2026-10-21 removed legacy sampling params (`temperature`, `top_p`, `top_k`).
    json!({
        "model": req.model,
        "max_tokens": 2048,
        "system": req.system_instruction,
        "tools": tools,
        "messages": messages
    })
}

pub fn parse_anthropic_response(v: &Value) -> Result<ModelResponse, ProviderError> {
    let mut raw_steps: Vec<Value> = Vec::new();
    let mut tool_calls: Vec<ToolCall> = Vec::new();
    let mut text_parts: Vec<String> = Vec::new();

    if let Some(blocks) = v["content"].as_array() {
        for (idx, b) in blocks.iter().enumerate() {
            match b["type"].as_str().unwrap_or("") {
                "text" => {
                    if let Some(t) = b["text"].as_str().filter(|s| !s.is_empty()) {
                        text_parts.push(t.to_string());
                        raw_steps.push(json!({
                            "type": "model_output",
                            "content": [{ "type": "text", "text": t }]
                        }));
                    }
                }
                "tool_use" => {
                    let name = b["name"].as_str().unwrap_or("").to_string();
                    if name.is_empty() {
                        continue;
                    }
                    let id = b["id"]
                        .as_str()
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_string())
                        .unwrap_or_else(|| format!("toolu_{idx}"));
                    let arguments = match &b["input"] {
                        Value::Object(_) => b["input"].clone(),
                        Value::String(s) => serde_json::from_str::<Value>(s).unwrap_or_else(|_| json!({})),
                        _ => json!({}),
                    };
                    raw_steps.push(json!({
                        "type": "function_call",
                        "id": id,
                        "name": name,
                        "arguments": arguments
                    }));
                    tool_calls.push(ToolCall { id, name, arguments });
                }
                _ => {}
            }
        }
    }

    let tokens_used = {
        let i = v["usage"]["input_tokens"].as_u64().unwrap_or(0);
        let o = v["usage"]["output_tokens"].as_u64().unwrap_or(0);
        i + o
    };

    Ok(ModelResponse {
        raw_steps,
        tool_calls,
        text: text_parts.join("\n"),
        tokens_used,
    })
}

impl Provider for AnthropicProvider {
    fn id(&self) -> &'static str {
        "anthropic"
    }

    fn complete(&self, req: &ModelRequest, stop: &AtomicBool) -> Result<ModelResponse, ProviderError> {
        let body_str = serde_json::to_string(&build_anthropic_body(req))
            .map_err(|_| ProviderError::fatal("Could not serialize model request."))?;
        let auth = format!("Bearer {}", self.api_key);
        run_interruptible_post(
            "Anthropic",
            self.endpoint.clone(),
            vec![
                ("Authorization".to_string(), auth),
                ("anthropic-version".to_string(), ANTHROPIC_API_VERSION.to_string()),
            ],
            body_str,
            45,
            stop,
            parse_anthropic_response,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_req(model: &str) -> ModelRequest {
        ModelRequest {
            model: model.to_string(),
            system_instruction: "Be helpful.".to_string(),
            input: vec![
                json!({"type": "user_input", "content": [{"type": "text", "text": "check screen"}]}),
                json!({"type": "function_call", "id": "c1", "name": "click", "arguments": {"x": 10, "y": 20}}),
                json!({"type": "function_call", "id": "c2", "name": "wait", "arguments": {"seconds": 1}}),
                json!({"type": "function_result", "call_id": "c1", "name": "click", "result": "{\"ok\":true}"}),
                json!({"type": "user_input", "content": [{"type": "text", "text": "After click"}, {"type": "image", "mime_type": "image/jpeg", "data": "AAAA"}]}),
                json!({"type": "function_result", "call_id": "c2", "name": "wait", "result": "{\"ok\":true}"}),
            ],
            tools: vec![ToolDef {
                name: "click".to_string(),
                description: "Click".to_string(),
                parameters: json!({"type": "object", "properties": {}}),
            }],
        }
    }

    #[test]
    fn openai_and_deepseek_keep_tool_results_grouped_and_handle_vision() {
        let oa = build_openai_compat_body("openai", &sample_req("gpt-5.6"));
        let msgs = oa["messages"].as_array().unwrap();
        assert_eq!(msgs[0]["role"], "system");
        assert_eq!(msgs[1]["role"], "user");
        assert_eq!(msgs[2]["role"], "assistant");
        assert_eq!(msgs[2]["tool_calls"].as_array().unwrap().len(), 2);
        assert_eq!(msgs[3]["role"], "tool");
        assert_eq!(msgs[4]["role"], "tool");
        assert_eq!(msgs[5]["role"], "user");
        assert_eq!(msgs[5]["content"][1]["type"], "image_url");

        // DeepSeek V4 Pro is text-only: images must be replaced with text placeholder.
        let ds_pro = build_openai_compat_body("deepseek", &sample_req("deepseek-v4-pro"));
        let ds_user = &ds_pro["messages"].as_array().unwrap()[5];
        assert_eq!(ds_user["content"][1]["type"], "text");

        // DeepSeek Flash supports native vision.
        let ds_flash = build_openai_compat_body("deepseek", &sample_req("deepseek-flash"));
        let ds_flash_user = &ds_flash["messages"].as_array().unwrap()[5];
        assert_eq!(ds_flash_user["content"][1]["type"], "image_url");
    }

    #[test]
    fn anthropic_omits_legacy_sampling_params_and_orders_tool_blocks() {
        let body = build_anthropic_body(&sample_req("claude-sonnet-5-6"));
        assert!(body.get("temperature").is_none());
        assert!(body.get("top_p").is_none());
        assert!(body.get("top_k").is_none());
        let msgs = body["messages"].as_array().unwrap();
        assert_eq!(msgs[0]["role"], "user");
        assert_eq!(msgs[1]["role"], "assistant");
        assert_eq!(msgs[1]["content"].as_array().unwrap().len(), 2);
        assert_eq!(msgs[2]["role"], "user");
        // Both tool_result blocks come before the interleaved screenshot block.
        let u_blocks = msgs[2]["content"].as_array().unwrap();
        assert_eq!(u_blocks[0]["type"], "tool_result");
        assert_eq!(u_blocks[1]["type"], "tool_result");
        assert_eq!(u_blocks[2]["type"], "text");
        assert_eq!(u_blocks[3]["type"], "image");
    }

    #[test]
    fn parses_openai_and_anthropic_tool_responses() {
        let oa = json!({
            "choices": [{
                "message": {
                    "content": "Opening",
                    "tool_calls": [{
                        "id": "call_1",
                        "type": "function",
                        "function": { "name": "set_volume", "arguments": "{\"level\":30}" }
                    }]
                }
            }],
            "usage": { "total_tokens": 88 }
        });
        let p_oa = parse_openai_compat_response(&oa).unwrap();
        assert_eq!(p_oa.tokens_used, 88);
        assert_eq!(p_oa.tool_calls[0].name, "set_volume");
        assert_eq!(p_oa.tool_calls[0].arguments["level"], 30);

        let an = json!({
            "content": [
                { "type": "text", "text": "Checking" },
                { "type": "tool_use", "id": "toolu_1", "name": "open_url", "input": { "url": "https://example.com" } }
            ],
            "usage": { "input_tokens": 40, "output_tokens": 15 }
        });
        let p_an = parse_anthropic_response(&an).unwrap();
        assert_eq!(p_an.tokens_used, 55);
        assert_eq!(p_an.tool_calls[0].name, "open_url");
    }

    #[test]
    fn validates_model_ids_safely() {
        assert!(is_valid_model_id("openai", "gpt-5.6"));
        assert!(is_valid_model_id("deepseek", "deepseek-flash"));
        assert!(is_valid_model_id("anthropic", "claude-sonnet-5-6"));
        assert!(is_valid_model_id("openai", "gpt-5.6-custom-2026"));
        assert!(!is_valid_model_id("openai", "../evil"));
        assert!(!is_valid_model_id("openai", "bad model"));
        assert!(!is_valid_model_id("openai", "x"));
    }
}
