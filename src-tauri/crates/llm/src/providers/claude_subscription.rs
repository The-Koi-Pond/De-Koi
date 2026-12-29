use crate::providers::anthropic::process_anthropic_stream_event;
use crate::*;

pub(crate) fn render_claude_subscription_transcript(
    messages: &[LlmMessage],
) -> (Option<String>, String) {
    let mut system = Vec::new();
    let mut turns = Vec::new();
    for message in messages {
        let content = message.content.trim();
        if message.role == "system" {
            if content.is_empty() {
                continue;
            }
            system.push(content.to_string());
            continue;
        }
        let Some(content) = claude_subscription_visible_message_text(message) else {
            continue;
        };
        let label = if message.role == "assistant" {
            "Assistant"
        } else {
            "User"
        };
        turns.push(format!("{label}: {content}"));
    }
    if turns.is_empty() {
        turns.push("User: [Start]".to_string());
    }
    (
        (!system.is_empty()).then(|| system.join("\n\n")),
        turns.join("\n\n"),
    )
}

#[derive(Debug)]
pub(crate) struct ClaudeSubscriptionPrompt {
    pub(crate) system_prompt: Option<String>,
    pub(crate) prompt: String,
    pub(crate) session_id: Option<String>,
    pub(crate) prompt_shape: &'static str,
    /// Images from the request's messages, in order. When any are present the prompt goes to
    /// Claude Code as one stream-json user message with image blocks before the text.
    pub(crate) images: Vec<ClaudeSubscriptionImage>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ClaudeSubscriptionImage {
    pub(crate) media_type: String,
    pub(crate) data: String,
}

impl ClaudeSubscriptionPrompt {
    /// What Claude Code reads on stdin: the plain prompt, or with images one stream-json user
    /// message (which needs `--input-format stream-json` and stream-json output).
    pub(crate) fn stdin_payload(&self) -> Vec<u8> {
        if self.images.is_empty() {
            return self.prompt.clone().into_bytes();
        }
        let mut content = self
            .images
            .iter()
            .map(|image| {
                json!({
                    "type": "image",
                    "source": {
                        "type": "base64",
                        "media_type": image.media_type,
                        "data": image.data,
                    },
                })
            })
            .collect::<Vec<_>>();
        content.push(json!({ "type": "text", "text": self.prompt }));
        let mut line = json!({
            "type": "user",
            "message": { "role": "user", "content": content },
        })
        .to_string();
        line.push('\n');
        line.into_bytes()
    }
}

pub(crate) fn disabled_env_flag(value: &str) -> bool {
    matches!(
        value.trim().to_ascii_lowercase().as_str(),
        "0" | "false" | "no" | "off"
    )
}

pub(crate) fn claude_subscription_resume_enabled() -> bool {
    normalize_env_value(env::var("CLAUDE_SUBSCRIPTION_USE_RESUME").ok())
        .as_deref()
        .map(|value| !disabled_env_flag(value))
        .unwrap_or(true)
}

pub(crate) fn marinara_runtime_metadata(
    parameters: &Value,
) -> Option<&serde_json::Map<String, Value>> {
    parameters.get("_marinara")?.as_object()
}

pub(crate) fn claude_subscription_chat_id(parameters: &Value) -> Option<String> {
    marinara_runtime_metadata(parameters)?
        .get("chatId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
}

pub(crate) fn claude_subscription_should_use_session(parameters: &Value) -> bool {
    let Some(metadata) = marinara_runtime_metadata(parameters) else {
        return false;
    };
    let regenerate = metadata
        .get("regenerateMessageId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .is_some();
    let impersonate = metadata
        .get("impersonate")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    claude_subscription_resume_enabled() && !regenerate && !impersonate
}

pub(crate) fn claude_subscription_session_id(chat_id: &str) -> String {
    Uuid::new_v5(
        &Uuid::NAMESPACE_URL,
        format!("marinara-engine:claude-subscription:{chat_id}").as_bytes(),
    )
    .to_string()
}

pub(crate) fn claude_subscription_visible_message_text(message: &LlmMessage) -> Option<String> {
    let content = message.content.trim();
    if !content.is_empty() {
        return Some(content.to_string());
    }
    None
}

/// The request's images as base64 blocks. Claude Code only takes embedded images, so a linked
/// or non-image attachment is refused with the reason instead of being dropped.
pub(crate) fn claude_subscription_images(
    messages: &[LlmMessage],
) -> AppResult<Vec<ClaudeSubscriptionImage>> {
    let mut images = Vec::new();
    for image in messages.iter().flat_map(|message| message.images.iter()) {
        let Some((media_type, data)) = data_url_image(image) else {
            return Err(AppError::with_details(
                "claude_subscription_unsupported_capability",
                "Claude subscription can only send images embedded in the message (base64 data URLs). One attachment is a link or not an image; attach the image file instead.",
                json!({ "capability": "image_attachments" }),
            ));
        };
        images.push(ClaudeSubscriptionImage {
            media_type: media_type.to_string(),
            data: data.to_string(),
        });
    }
    Ok(images)
}

pub(crate) fn render_claude_subscription_history_turn(message: &LlmMessage) -> Option<String> {
    let content = claude_subscription_visible_message_text(message)?;
    let label = match message.role.as_str() {
        "assistant" => "Assistant",
        "tool" => "Tool result",
        _ => "User",
    };
    Some(format!("{label}: {content}"))
}

pub(crate) fn render_claude_subscription_history_context(
    history: &[&LlmMessage],
) -> Option<String> {
    let turns = history
        .iter()
        .filter_map(|message| render_claude_subscription_history_turn(message))
        .collect::<Vec<_>>();
    (!turns.is_empty()).then(|| turns.join("\n\n"))
}

pub(crate) fn claude_subscription_session_prompt_with_history(
    history: &[&LlmMessage],
    current_prompt: &str,
    current_label: Option<&str>,
) -> String {
    let Some(history) = render_claude_subscription_history_context(history) else {
        return current_prompt.to_string();
    };
    let current = current_label
        .map(|label| format!("{label}: {current_prompt}"))
        .unwrap_or_else(|| current_prompt.to_string());
    format!("Previous Marinara conversation:\n{history}\n\nCurrent turn:\n{current}")
}

pub(crate) fn render_claude_subscription_current_prompt(
    messages: &[LlmMessage],
) -> (Option<String>, String, &'static str) {
    let mut system = Vec::new();
    let mut non_system = Vec::new();
    for message in messages {
        let content = message.content.trim();
        if content.is_empty() && message.images.is_empty() {
            continue;
        }
        if message.role == "system" {
            if !content.is_empty() {
                system.push(content.to_string());
            }
        } else {
            non_system.push(message);
        }
    }

    let Some(trailing) = non_system.last() else {
        return (
            (!system.is_empty()).then(|| system.join("\n\n")),
            "[Start]".to_string(),
            "synthetic-start",
        );
    };
    if trailing.role == "assistant" {
        let prompt =
            claude_subscription_session_prompt_with_history(&non_system, "(continue)", None);
        return (
            (!system.is_empty()).then(|| system.join("\n\n")),
            prompt,
            "trailing-assistant-continue",
        );
    }
    let history = &non_system[..non_system.len().saturating_sub(1)];
    let current_text = claude_subscription_visible_message_text(trailing).unwrap_or_default();
    let current_prompt = if trailing.role == "tool" {
        format!("Tool result: {current_text}")
    } else {
        current_text
    };
    let prompt = claude_subscription_session_prompt_with_history(
        history,
        &current_prompt,
        (trailing.role != "tool").then_some("User"),
    );
    (
        (!system.is_empty()).then(|| system.join("\n\n")),
        prompt,
        if trailing.role == "tool" {
            "trailing-tool"
        } else {
            "trailing-user"
        },
    )
}

pub(crate) fn claude_subscription_prompt(
    request: &LlmRequest,
) -> AppResult<ClaudeSubscriptionPrompt> {
    let messages = request_messages(request);
    let images = claude_subscription_images(&messages)?;
    if claude_subscription_should_use_session(&request.parameters) {
        if let Some(chat_id) = claude_subscription_chat_id(&request.parameters) {
            let (system_prompt, prompt, prompt_shape) =
                render_claude_subscription_current_prompt(&messages);
            return Ok(ClaudeSubscriptionPrompt {
                system_prompt,
                prompt,
                session_id: Some(claude_subscription_session_id(&chat_id)),
                prompt_shape,
                images,
            });
        }
    }
    let (system_prompt, prompt) = render_claude_subscription_transcript(&messages);
    Ok(ClaudeSubscriptionPrompt {
        system_prompt,
        prompt,
        session_id: None,
        prompt_shape: "transcript-fold",
        images,
    })
}

pub(crate) fn claude_subscription_command() -> String {
    env::var("CLAUDE_CODE_COMMAND")
        .or_else(|_| env::var("CLAUDE_COMMAND"))
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "claude".to_string())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ClaudeSubscriptionModelSelection {
    pub(crate) configured_model: String,
    pub(crate) cli_model: String,
    pub(crate) long_context_beta: bool,
}

pub(crate) fn claude_subscription_model_selection(model: &str) -> ClaudeSubscriptionModelSelection {
    let configured_model = model.trim().to_string();
    let Some(base_model) = configured_model
        .strip_suffix(CLAUDE_SUBSCRIPTION_1M_SUFFIX)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    else {
        return ClaudeSubscriptionModelSelection {
            cli_model: configured_model.clone(),
            configured_model,
            long_context_beta: false,
        };
    };
    let cli_model = base_model.to_string();
    ClaudeSubscriptionModelSelection {
        configured_model,
        cli_model,
        long_context_beta: true,
    }
}

pub(crate) fn claude_subscription_model_args(
    selection: &ClaudeSubscriptionModelSelection,
) -> Vec<String> {
    let mut args = vec!["--model".to_string(), selection.cli_model.clone()];
    if selection.long_context_beta {
        args.push("--betas".to_string());
        args.push(CLAUDE_SUBSCRIPTION_1M_BETA.to_string());
    }
    args
}

/// Stands in for Claude Code's own coding-agent instructions when a request carries no system text.
pub(crate) const CLAUDE_SUBSCRIPTION_NEUTRAL_SYSTEM_PROMPT: &str =
    "Continue the conversation below.";

/// Private, empty working directory for one Claude Code request, removed when dropped. Claude Code
/// discovers CLAUDE.md/AGENTS.md from its working directory upward, and the server's own directory is
/// the De-Koi checkout in the container image.
pub(crate) struct ClaudeSubscriptionWorkspace {
    path: PathBuf,
}

impl ClaudeSubscriptionWorkspace {
    pub(crate) fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for ClaudeSubscriptionWorkspace {
    fn drop(&mut self) {
        // The directory only ever exists so Claude Code starts somewhere empty; the prompt goes over
        // stdin and sessions are not persisted. A leftover is harmless but should not go unnoticed.
        if let Err(error) = fs::remove_dir_all(&self.path) {
            if error.kind() != std::io::ErrorKind::NotFound {
                eprintln!(
                    "[claude-subscription] could not remove workspace {}: {}",
                    self.path.display(),
                    redact_sensitive_text(&error.to_string())
                );
            }
        }
    }
}

/// Creates a fresh directory with a random name; creation fails rather than reusing anything (file,
/// directory, or symlink) already at that path, and on Unix only the runtime user can enter it.
pub(crate) fn claude_subscription_workspace_in(
    base: &Path,
) -> AppResult<ClaudeSubscriptionWorkspace> {
    let path = base.join(format!("de-koi-claude-{}", Uuid::new_v4()));
    #[cfg(unix)]
    let builder = {
        use std::os::unix::fs::DirBuilderExt;
        let mut builder = fs::DirBuilder::new();
        builder.mode(0o700);
        builder
    };
    #[cfg(not(unix))]
    let builder = fs::DirBuilder::new();
    builder.create(&path).map_err(|error| {
        AppError::new(
            "claude_subscription_workspace_error",
            format!(
                "Claude Code's private working directory could not be created: {}",
                redact_sensitive_text(&error.to_string())
            ),
        )
    })?;
    Ok(ClaudeSubscriptionWorkspace { path })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct ClaudeSubscriptionCliVersion(pub(crate) u64, pub(crate) u64, pub(crate) u64);

impl std::fmt::Display for ClaudeSubscriptionCliVersion {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(formatter, "{}.{}.{}", self.0, self.1, self.2)
    }
}

/// First release with `--safe-mode`, named in the update message. Support is never decided by the
/// version: Claude Code rejects options it does not know, which is what the probe and chats rely on.
pub(crate) const CLAUDE_SUBSCRIPTION_SAFE_MODE_VERSION: ClaudeSubscriptionCliVersion =
    ClaudeSubscriptionCliVersion(2, 1, 169);

/// The version on the `2.1.299 (Claude Code)` line of `claude --version`, shown by Test Connection.
/// Output from a `CLAUDE_CODE_COMMAND` wrapper without that line returns `None`.
pub(crate) fn claude_subscription_parse_version(
    output: &str,
) -> Option<ClaudeSubscriptionCliVersion> {
    let line = output.lines().find(|line| line.contains("(Claude Code)"))?;
    let token = line.split_whitespace().next()?;
    let core = token.strip_prefix('v').unwrap_or(token);
    let core = core.split(['-', '+']).next()?;
    let mut parts = core.split('.').map(str::parse::<u64>);
    let version = ClaudeSubscriptionCliVersion(
        parts.next()?.ok()?,
        parts.next()?.ok()?,
        parts.next()?.ok()?,
    );
    parts.next().is_none().then_some(version)
}

pub(crate) const CLAUDE_SUBSCRIPTION_EFFORT_REQUIRED: &str = "This Claude Code install does not support --effort, which De-Koi uses to apply this chat's reasoning effort. Run `claude update` (or reinstall @anthropic-ai/claude-code), or set Reasoning Effort back to the default in Chat Settings > Advanced Parameters.";

/// Claude Code effort level for the chat's reasoning effort. Claude Code cannot turn thinking off,
/// so "none" and "minimal" ask for its lowest level. Unset keeps Claude Code's own default.
pub(crate) fn claude_subscription_effort(model: &str, parameters: &Value) -> Option<&'static str> {
    let effort = param_string(parameters, &["reasoningEffort", "reasoning_effort"])?;
    match effort.to_ascii_lowercase().as_str() {
        "none" | "minimal" | "low" => Some("low"),
        "medium" => Some("medium"),
        "high" => Some("high"),
        "xhigh" if is_claude_adaptive_only_model(model) => Some("xhigh"),
        "xhigh" => Some("high"),
        "maximum" | "max" => Some("max"),
        _ => None,
    }
}

/// `install` names what was detected, such as `Claude Code 2.1.150`.
pub(crate) fn claude_subscription_safe_mode_required(install: &str) -> String {
    format!(
        "{install} does not support --safe-mode (added in Claude Code {CLAUDE_SUBSCRIPTION_SAFE_MODE_VERSION}), which De-Koi needs to keep Claude Code's own instruction files (CLAUDE.md, AGENTS.md), skills, and hooks out of your chats. Run `claude update` (or reinstall @anthropic-ai/claude-code), then try again."
    )
}

fn claude_subscription_start_failed(error: std::io::Error) -> AppError {
    AppError::new(
        "claude_subscription_unavailable",
        format!(
            "Claude Code failed to start: {error}. Install @anthropic-ai/claude-code, run `claude login`, or set CLAUDE_CODE_COMMAND."
        ),
    )
}

/// Claude Code exits with `error: unknown option '--safe-mode'` for options it does not know, so an
/// install too old for a flag De-Koi passes fails closed instead of running without it.
pub(crate) fn claude_subscription_rejected_option_error(output: &str) -> Option<AppError> {
    let rejected = |flag: &str| output.contains(&format!("unknown option '{flag}'"));
    let message = if rejected("--safe-mode") {
        claude_subscription_safe_mode_required("This Claude Code install")
    } else if rejected("--effort") {
        CLAUDE_SUBSCRIPTION_EFFORT_REQUIRED.to_string()
    } else {
        return None;
    };
    Some(AppError::new(
        "claude_subscription_unsupported_cli",
        message,
    ))
}

/// Claude Code only warns about an `--effort` level it does not know and uses its default instead.
pub(crate) fn claude_subscription_effort_ignored(output: &str) -> bool {
    output.contains("Unknown --effort value")
}

fn claude_subscription_log_ignored_effort(stderr: &str) {
    if claude_subscription_effort_ignored(stderr) {
        eprintln!(
            "[claude-subscription] Claude Code ignored the requested reasoning effort: {}",
            redact_sensitive_text(stderr.trim())
        );
    }
}

/// Newest effort level De-Koi sends, so the probe also shows whether this install knows it.
const CLAUDE_SUBSCRIPTION_PROBE_EFFORT: &str = "xhigh";
const CLAUDE_SUBSCRIPTION_PROBE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(20);
/// What Claude Code prints for a whitespace-only prompt, after it has accepted every option and
/// before it makes any model call.
const CLAUDE_SUBSCRIPTION_PROBE_ACCEPTED: &str = "Input contained only whitespace";

#[derive(Debug)]
pub(crate) enum ClaudeSubscriptionProbe {
    Accepted { effort_ignored: bool },
    Rejected(AppError),
    Inconclusive,
}

/// Reads the combined output of the probe: `claude -p` with the chat flags and a blank prompt.
pub(crate) fn claude_subscription_classify_probe(output: &str) -> ClaudeSubscriptionProbe {
    if let Some(error) = claude_subscription_rejected_option_error(output) {
        return ClaudeSubscriptionProbe::Rejected(error);
    }
    if output.contains(CLAUDE_SUBSCRIPTION_PROBE_ACCEPTED) {
        return ClaudeSubscriptionProbe::Accepted {
            effort_ignored: claude_subscription_effort_ignored(output),
        };
    }
    ClaudeSubscriptionProbe::Inconclusive
}

/// Stdout and stderr of a probe child, or `None` if it was still running at the timeout and was killed.
fn claude_subscription_probe_output(
    mut child: std::process::Child,
    timeout: std::time::Duration,
) -> AppResult<Option<String>> {
    use std::io::Read;
    fn drain<R: Read + Send + 'static>(
        pipe: Option<R>,
    ) -> AppResult<Option<std::thread::JoinHandle<Vec<u8>>>> {
        pipe.map(|mut pipe| {
            std::thread::Builder::new()
                .name("claude-subscription-probe".to_string())
                .spawn(move || {
                    let mut buffer = Vec::new();
                    // A read error keeps what arrived before it; the classifier only needs the text.
                    let _ = pipe.read_to_end(&mut buffer);
                    buffer
                })
                .map_err(claude_subscription_io_error)
        })
        .transpose()
    }
    let stdout = drain(child.stdout.take());
    let stderr = drain(child.stderr.take());
    let (stdout, stderr) = match (stdout, stderr) {
        (Ok(stdout), Ok(stderr)) => (stdout, stderr),
        (Err(error), _) | (_, Err(error)) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(error);
        }
    };
    if let Some(mut stdin) = child.stdin.take() {
        // A child that exits before reading the prompt still says why on its output.
        let _ = stdin.write_all(b" \n");
    }
    let deadline = std::time::Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if std::time::Instant::now() < deadline => {
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
            // The readers are left to finish on their own: a wrapper's own child can keep the
            // pipes open after the wrapper is killed.
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                return Ok(None);
            }
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(claude_subscription_io_error(error));
            }
        }
    }
    let collect = |reader: Option<std::thread::JoinHandle<Vec<u8>>>| {
        reader
            .map(|reader| reader.join().unwrap_or_default())
            .unwrap_or_default()
    };
    let mut output = collect(stdout);
    output.push(b'\n');
    output.extend(collect(stderr));
    Ok(Some(String::from_utf8_lossy(&output).into_owned()))
}

/// Result of Test Connection for a Claude (Subscription) connection.
#[derive(Debug)]
pub struct ClaudeSubscriptionCheck {
    pub message: String,
    pub warning: bool,
}

/// Test Connection: runs `claude -p` with the flags a chat sends and a blank prompt, which Claude
/// Code rejects after checking every option and before any model call, so no tokens are used.
/// Chats run no such check; they rely on Claude Code rejecting options it does not know.
pub fn check_claude_subscription_available(
    model: &str,
    fast_mode: bool,
) -> AppResult<ClaudeSubscriptionCheck> {
    let command_name = claude_subscription_command();
    let mut version = Command::new(&command_name);
    version
        .arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        version.creation_flags(0x08000000);
    }
    let install = version
        .output()
        .ok()
        .and_then(|output| {
            claude_subscription_parse_version(&String::from_utf8_lossy(&output.stdout))
        })
        .map(|version| format!("Claude Code {version}"))
        .unwrap_or_else(|| "Claude Code".to_string());

    let workspace = claude_subscription_workspace_in(&env::temp_dir())?;
    let child = claude_subscription_command_for(
        &command_name,
        workspace.path(),
        fast_mode,
        &claude_subscription_model_selection(model),
        None,
        ClaudeSubscriptionOutput::Json,
        Some(CLAUDE_SUBSCRIPTION_PROBE_EFFORT),
    )
    .spawn()
    .map_err(claude_subscription_start_failed)?;
    let Some(output) = claude_subscription_probe_output(child, CLAUDE_SUBSCRIPTION_PROBE_TIMEOUT)?
    else {
        return Ok(ClaudeSubscriptionCheck {
            message: format!(
                "{install} did not answer the option check within {} seconds, so De-Koi could not confirm it supports --safe-mode. Chats will still report it if this install is too old.",
                CLAUDE_SUBSCRIPTION_PROBE_TIMEOUT.as_secs()
            ),
            warning: true,
        });
    };
    match claude_subscription_classify_probe(&output) {
        ClaudeSubscriptionProbe::Rejected(error) => Err(error),
        ClaudeSubscriptionProbe::Accepted { effort_ignored: false } => Ok(ClaudeSubscriptionCheck {
            message: format!(
                "{install} accepts the options De-Koi uses. The first chat will fail if `claude login` has not been run on this host."
            ),
            warning: false,
        }),
        ClaudeSubscriptionProbe::Accepted { effort_ignored: true } => Ok(ClaudeSubscriptionCheck {
            message: format!(
                "{install} accepts --safe-mode but not every reasoning effort level De-Koi sends; it uses its default effort instead. Run `claude update` to get them all."
            ),
            warning: true,
        }),
        ClaudeSubscriptionProbe::Inconclusive => {
            let output = match output.trim() {
                "" => "(none)".to_string(),
                output => redact_sensitive_text(&output.chars().take(500).collect::<String>()),
            };
            Ok(ClaudeSubscriptionCheck {
                message: format!(
                    "{install} started, but De-Koi could not confirm it supports --safe-mode. Chats will still report it if this install is too old. Output: {output}"
                ),
                warning: true,
            })
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ClaudeSubscriptionOutput {
    /// One JSON result object once the reply is complete.
    Json,
    /// Newline-delimited events, including the reply text as the model writes it.
    Stream,
}

/// Reads the prompt as stream-json messages, the only stdin form that carries image blocks.
/// Claude Code requires stream-json output with it.
pub(crate) const CLAUDE_SUBSCRIPTION_STREAM_INPUT_ARGS: &[&str] =
    &["--input-format", "stream-json"];

pub(crate) fn claude_subscription_output_args(
    output: ClaudeSubscriptionOutput,
) -> &'static [&'static str] {
    match output {
        ClaudeSubscriptionOutput::Json => &["--output-format", "json"],
        // Claude Code refuses stream-json in print mode without --verbose.
        ClaudeSubscriptionOutput::Stream => &[
            "--output-format",
            "stream-json",
            "--include-partial-messages",
            "--verbose",
        ],
    }
}

/// One-shot `claude -p` invocation that sees only the prompt De-Koi assembled: no tools, slash commands,
/// persisted session, Claude Code system prompt, or instruction files from the working directory.
pub(crate) fn claude_subscription_command_for(
    command_name: &str,
    cwd: &Path,
    fast_mode: bool,
    selection: &ClaudeSubscriptionModelSelection,
    system_prompt: Option<&str>,
    output: ClaudeSubscriptionOutput,
    effort: Option<&str>,
) -> Command {
    let mut command = Command::new(command_name);
    command
        .current_dir(cwd)
        .arg("-p")
        .args(claude_subscription_output_args(output))
        .arg("--settings")
        .arg(json!({ "fastMode": fast_mode }).to_string())
        .arg("--tools")
        .arg("")
        .arg("--disable-slash-commands")
        .arg("--no-session-persistence")
        .arg("--safe-mode")
        .arg("--system-prompt")
        .arg(
            system_prompt
                .map(str::trim)
                .filter(|prompt| !prompt.is_empty())
                .unwrap_or(CLAUDE_SUBSCRIPTION_NEUTRAL_SYSTEM_PROMPT),
        )
        .args(claude_subscription_model_args(selection));
    if let Some(effort) = effort {
        command.arg("--effort").arg(effort);
    }
    command
        .env("ENABLE_CLAUDEAI_MCP_SERVERS", "false")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    command
}

/// The returned workspace must outlive the child process; dropping it deletes the directory. An
/// install without `--safe-mode` or `--effort` rejects the command when it runs; see
/// [`claude_subscription_rejected_option_error`].
fn claude_subscription_isolated_command(
    fast_mode: bool,
    selection: &ClaudeSubscriptionModelSelection,
    system_prompt: Option<&str>,
    output: ClaudeSubscriptionOutput,
    effort: Option<&str>,
) -> AppResult<(Command, ClaudeSubscriptionWorkspace)> {
    let command_name = claude_subscription_command();
    let workspace = claude_subscription_workspace_in(&env::temp_dir())?;
    let command = claude_subscription_command_for(
        &command_name,
        workspace.path(),
        fast_mode,
        selection,
        system_prompt,
        output,
        effort,
    );
    Ok((command, workspace))
}

/// Sends the prompt and collects the child's output. Both output pipes are drained on their own threads
/// while the prompt is written, so a child that writes before it finishes reading cannot deadlock. Every
/// failure kills and reaps the child before returning, so the caller's private workspace is only
/// removed once the process is gone.
pub(crate) fn claude_subscription_run_child(
    mut child: std::process::Child,
    prompt: &[u8],
) -> AppResult<std::process::Output> {
    use std::io::Read;
    type Reader = std::thread::JoinHandle<std::io::Result<Vec<u8>>>;
    fn drain<R: Read + Send + 'static>(pipe: Option<R>) -> std::io::Result<Option<Reader>> {
        pipe.map(|mut pipe| {
            std::thread::Builder::new()
                .name("claude-subscription-output".to_string())
                .spawn(move || {
                    let mut buffer = Vec::new();
                    pipe.read_to_end(&mut buffer).map(|_| buffer)
                })
        })
        .transpose()
    }
    fn collect(reader: Option<Reader>) -> std::io::Result<Vec<u8>> {
        match reader.map(|reader| reader.join()) {
            None => Ok(Vec::new()),
            Some(Ok(result)) => result,
            Some(Err(_)) => Err(std::io::Error::other("Claude Code output reader panicked")),
        }
    }
    fn fail(
        child: &mut std::process::Child,
        readers: [Option<Reader>; 2],
        error: std::io::Error,
    ) -> AppError {
        let _ = child.kill();
        let _ = child.wait();
        // The pipes close with the process, so the readers finish.
        for reader in readers {
            let _ = collect(reader);
        }
        AppError::new("claude_subscription_io_error", error.to_string())
    }

    let stdout_reader = match drain(child.stdout.take()) {
        Ok(reader) => reader,
        Err(error) => return Err(fail(&mut child, [None, None], error)),
    };
    let stderr_reader = match drain(child.stderr.take()) {
        Ok(reader) => reader,
        Err(error) => return Err(fail(&mut child, [stdout_reader, None], error)),
    };
    if let Some(mut stdin) = child.stdin.take() {
        let written = stdin.write_all(prompt);
        drop(stdin);
        if let Err(error) = written {
            return Err(fail(&mut child, [stdout_reader, stderr_reader], error));
        }
    }
    let stdout = match collect(stdout_reader) {
        Ok(stdout) => stdout,
        Err(error) => return Err(fail(&mut child, [None, stderr_reader], error)),
    };
    let stderr = match collect(stderr_reader) {
        Ok(stderr) => stderr,
        Err(error) => return Err(fail(&mut child, [None, None], error)),
    };
    let status = child
        .wait()
        .map_err(|error| fail(&mut child, [None, None], error))?;
    Ok(std::process::Output {
        status,
        stdout,
        stderr,
    })
}

fn claude_subscription_io_error(error: std::io::Error) -> AppError {
    AppError::new("claude_subscription_io_error", error.to_string())
}

/// A running streaming `claude -p` whose stdout arrives line by line from a reader thread while the
/// prompt is written on another, so neither side can block the other. Dropping it before [`finish`]
/// (Stop, or the client going away) kills and reaps the process instead of letting the reply generate
/// to the end; the workspace field is removed only after that.
///
/// [`finish`]: ClaudeSubscriptionStreamingChild::finish
pub(crate) struct ClaudeSubscriptionStreamingChild {
    child: Option<std::process::Child>,
    lines: tokio::sync::mpsc::UnboundedReceiver<std::io::Result<Vec<u8>>>,
    stderr_reader: Option<std::thread::JoinHandle<std::io::Result<Vec<u8>>>>,
    stdin_writer: Option<std::thread::JoinHandle<std::io::Result<()>>>,
    _workspace: Option<ClaudeSubscriptionWorkspace>,
}

pub(crate) struct ClaudeSubscriptionStreamExit {
    pub(crate) success: bool,
    pub(crate) stderr: String,
}

impl ClaudeSubscriptionStreamingChild {
    pub(crate) fn start(
        mut child: std::process::Child,
        prompt: Vec<u8>,
        workspace: Option<ClaudeSubscriptionWorkspace>,
    ) -> AppResult<Self> {
        use std::io::{BufRead, Read};
        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        let stdin = child.stdin.take();
        let (sender, lines) = tokio::sync::mpsc::unbounded_channel();
        // From here on an early return drops `stream`, which kills and reaps the child.
        let mut stream = Self {
            child: Some(child),
            lines,
            stderr_reader: None,
            stdin_writer: None,
            _workspace: workspace,
        };
        if let Some(stdout) = stdout {
            std::thread::Builder::new()
                .name("claude-subscription-stream".to_string())
                .spawn(move || {
                    let mut reader = std::io::BufReader::new(stdout);
                    loop {
                        let mut line = Vec::new();
                        match reader.read_until(b'\n', &mut line) {
                            Ok(0) => break,
                            Ok(_) => {
                                if sender.send(Ok(line)).is_err() {
                                    break;
                                }
                            }
                            Err(error) => {
                                let _ = sender.send(Err(error));
                                break;
                            }
                        }
                    }
                })
                .map_err(claude_subscription_io_error)?;
        }
        if let Some(mut stderr) = stderr {
            stream.stderr_reader = Some(
                std::thread::Builder::new()
                    .name("claude-subscription-stderr".to_string())
                    .spawn(move || {
                        let mut buffer = Vec::new();
                        stderr.read_to_end(&mut buffer).map(|_| buffer)
                    })
                    .map_err(claude_subscription_io_error)?,
            );
        }
        if let Some(mut stdin) = stdin {
            stream.stdin_writer = Some(
                std::thread::Builder::new()
                    .name("claude-subscription-prompt".to_string())
                    .spawn(move || stdin.write_all(&prompt))
                    .map_err(claude_subscription_io_error)?,
            );
        }
        Ok(stream)
    }

    /// The next stdout line, or `None` once the process has closed its output.
    pub(crate) async fn next_line(&mut self) -> Option<AppResult<String>> {
        let line = self.lines.recv().await?;
        Some(
            line.map(|line| String::from_utf8_lossy(&line).into_owned())
                .map_err(claude_subscription_io_error),
        )
    }

    /// Waits for the process to exit after its output closed. A prompt that could not be written only
    /// counts as a failure when the process itself reported success.
    pub(crate) fn finish(mut self) -> AppResult<ClaudeSubscriptionStreamExit> {
        fn join<T>(
            handle: Option<std::thread::JoinHandle<std::io::Result<T>>>,
        ) -> std::io::Result<Option<T>> {
            match handle.map(|handle| handle.join()) {
                None => Ok(None),
                Some(Ok(result)) => result.map(Some),
                Some(Err(_)) => Err(std::io::Error::other("Claude Code pipe thread panicked")),
            }
        }
        let Some(child) = self.child.as_mut() else {
            return Err(AppError::new(
                "claude_subscription_io_error",
                "Claude Code process was already finished.",
            ));
        };
        let status = child.wait().map_err(claude_subscription_io_error)?;
        self.child = None;
        let stderr = join(self.stderr_reader.take())
            .map_err(claude_subscription_io_error)?
            .unwrap_or_default();
        let prompt_written = join(self.stdin_writer.take());
        if status.success() {
            prompt_written.map_err(claude_subscription_io_error)?;
        }
        Ok(ClaudeSubscriptionStreamExit {
            success: status.success(),
            stderr: String::from_utf8_lossy(&stderr).into_owned(),
        })
    }
}

impl Drop for ClaudeSubscriptionStreamingChild {
    fn drop(&mut self) {
        // The pipe threads end on their own once the process's pipes close.
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

/// What a streaming reply has produced so far: the text already sent to the client and Claude Code's
/// final `result` line. With `report_restarts`, a reply Claude Code starts over is reported as a
/// `text_reset` event (see [`crate::stream_events_with_restarts`]) instead of failing.
#[derive(Debug, Default)]
pub(crate) struct ClaudeSubscriptionStreamState {
    pub(crate) streamed_text: String,
    pub(crate) result: Option<Value>,
    pub(crate) report_restarts: bool,
}

/// Handles one stdout line of `claude -p --output-format stream-json --include-partial-messages`.
/// Only the partial-message events become tokens; the complete `assistant` message repeats that text
/// and is ignored, and the `result` line is kept for [`finish_claude_subscription_stream`]. Claude
/// Code hides the thinking text, so its running thinking-token estimate is passed on as
/// `thinking_progress` to show the reply is still being worked on.
pub(crate) fn process_claude_subscription_stream_line(
    line: &str,
    state: &mut ClaudeSubscriptionStreamState,
    emit: &mut (impl FnMut(Value) -> AppResult<()> + Send),
) -> AppResult<()> {
    let line = line.trim();
    if line.is_empty() {
        return Ok(());
    }
    let Ok(value) = serde_json::from_str::<Value>(line) else {
        // A reply without its result line still fails in finish_claude_subscription_stream.
        eprintln!(
            "[claude-subscription] skipped a stream line that is not JSON: {}",
            redact_sensitive_text(&line.chars().take(200).collect::<String>())
        );
        return Ok(());
    };
    match value.get("type").and_then(Value::as_str) {
        Some("stream_event") => {
            if let Some(event) = value.get("event") {
                let streamed_text = &mut state.streamed_text;
                process_anthropic_stream_event(event, "", &mut |event: Value| {
                    if event.get("type").and_then(Value::as_str) == Some("token") {
                        if let Some(text) = event.get("text").and_then(Value::as_str) {
                            streamed_text.push_str(text);
                        }
                    }
                    emit(event)
                })?;
            }
        }
        Some("system")
            if value.get("subtype").and_then(Value::as_str) == Some("thinking_tokens") =>
        {
            if let Some(estimated_tokens) = value.get("estimated_tokens").and_then(Value::as_u64) {
                emit(json!({
                    "type": "thinking_progress",
                    "data": { "estimatedTokens": estimated_tokens }
                }))?;
            }
        }
        // Claude Code answers some bad replies itself with a synthetic user turn (a malformed tool
        // call, a reply cut off mid-stream) and asks again. The text streamed so far belongs to the
        // reply it gave up on.
        Some("user")
            if state.report_restarts
                && !state.streamed_text.is_empty()
                && value.get("isSynthetic").and_then(Value::as_bool) == Some(true) =>
        {
            state.streamed_text.clear();
            emit(json!({ "type": "text_reset" }))?;
        }
        Some("result") => state.result = Some(value),
        _ => {}
    }
    Ok(())
}

/// Settles a streaming reply once Claude Code has exited: errors it reported, a reply that never
/// finished, a reply whose text arrived only in the final result (sent as one token), and a final
/// result that continues or replaces the streamed text.
pub(crate) fn finish_claude_subscription_stream(
    state: ClaudeSubscriptionStreamState,
    exit: &ClaudeSubscriptionStreamExit,
    requested_model: &str,
    emit: &mut (impl FnMut(Value) -> AppResult<()> + Send),
) -> AppResult<()> {
    claude_subscription_log_ignored_effort(&exit.stderr);
    let reported_error = state
        .result
        .as_ref()
        .filter(|result| result.get("is_error").and_then(Value::as_bool) == Some(true));
    if !exit.success || reported_error.is_some() {
        if !exit.success {
            if let Some(error) = claude_subscription_rejected_option_error(&exit.stderr) {
                return Err(error);
            }
        }
        let message = reported_error
            .and_then(|result| result.get("result").and_then(Value::as_str))
            .map(str::trim)
            .filter(|message| !message.is_empty())
            .or_else(|| Some(exit.stderr.trim()).filter(|stderr| !stderr.is_empty()))
            .map(redact_sensitive_text)
            .unwrap_or_else(|| "Claude Code request failed.".to_string());
        return Err(AppError::with_details(
            "claude_subscription_failed",
            message,
            redact_sensitive_json(json!({
                "exitedCleanly": exit.success,
                "subtype": reported_error.and_then(|result| result.get("subtype")),
                "apiErrorStatus": reported_error.and_then(|result| result.get("api_error_status")),
            })),
        ));
    }
    let Some(result) = state.result else {
        return Err(AppError::new(
            "claude_subscription_incomplete",
            "Claude Code exited without finishing the reply. Retry the request.",
        ));
    };
    log_claude_subscription_status(&result, requested_model);
    let final_text = claude_subscription_text_from_json(&result);
    if state.streamed_text.trim().is_empty() {
        let Some(text) = final_text else {
            let diagnostic = claude_subscription_output_diagnostic(&result)
                .unwrap_or_else(|| "no diagnostic fields returned".to_string());
            return Err(AppError::with_details(
                "claude_subscription_empty",
                format!("Claude Code returned no content ({diagnostic})."),
                redact_sensitive_json(result),
            ));
        };
        emit(json!({ "type": "token", "text": text, "data": text }))?;
    } else if let Some(text) = final_text {
        // Claude Code can ask again after a broken stream or a reply it rejects, so the final
        // text can extend or replace what was already sent.
        if let Some(rest) = text.strip_prefix(state.streamed_text.as_str()) {
            if !rest.is_empty() {
                emit(json!({ "type": "token", "text": rest, "data": rest }))?;
            }
        } else if text.trim() != state.streamed_text.trim() && state.report_restarts {
            // Claude Code's result is the reply; the caller drops what it streamed before.
            emit(json!({ "type": "text_reset" }))?;
            emit(json!({ "type": "token", "text": text, "data": text }))?;
        } else if text.trim() != state.streamed_text.trim() {
            return Err(AppError::with_details(
                "claude_subscription_stream_replaced",
                "Claude Code restarted this reply after its stream broke, so the text shown so far is not the final reply. Retry the request.",
                json!({
                    "streamedChars": state.streamed_text.chars().count(),
                    "finalChars": text.chars().count(),
                }),
            ));
        }
    }
    if let Some(usage) = claude_subscription_usage_from_json(&result) {
        emit(json!({ "type": "usage", "data": usage }))?;
    }
    Ok(())
}

pub(crate) fn claude_subscription_text_from_json(value: &Value) -> Option<String> {
    if let Some(text) = value
        .get("result")
        .and_then(Value::as_str)
        .filter(|text| !text.trim().is_empty())
    {
        return Some(text.to_string());
    }
    if let Some(text) = value
        .get("response")
        .and_then(Value::as_str)
        .filter(|text| !text.trim().is_empty())
    {
        return Some(text.to_string());
    }
    if let Some(text) = value
        .get("text")
        .and_then(Value::as_str)
        .filter(|text| !text.trim().is_empty())
    {
        return Some(text.to_string());
    }
    if let Some(message) = value.get("message") {
        if let Some(content) = message.get("content").and_then(Value::as_array) {
            let text = content
                .iter()
                .filter_map(|block| block.get("text").and_then(Value::as_str))
                .collect::<Vec<_>>()
                .join("");
            if !text.trim().is_empty() {
                return Some(text);
            }
        }
    }
    if let Some(content) = value.get("content").and_then(Value::as_array) {
        let text = content
            .iter()
            .filter_map(|block| block.get("text").and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join("");
        if !text.trim().is_empty() {
            return Some(text);
        }
    }
    None
}

pub(crate) fn claude_subscription_output_diagnostic(value: &Value) -> Option<String> {
    let mut parts = Vec::new();
    if let Some(subtype) = value.get("subtype").and_then(Value::as_str) {
        parts.push(format!("subtype={subtype}"));
    }
    if let Some(fast_mode_state) = value.get("fast_mode_state").and_then(Value::as_str) {
        parts.push(format!("fast_mode_state={fast_mode_state}"));
    }
    if let Some(usage) = value.get("usage").and_then(Value::as_object) {
        if let Some(input_tokens) = usage.get("input_tokens").and_then(Value::as_u64) {
            parts.push(format!("input_tokens={input_tokens}"));
        }
        if let Some(output_tokens) = usage.get("output_tokens").and_then(Value::as_u64) {
            parts.push(format!("output_tokens={output_tokens}"));
        }
    }
    if let Some(model_usage) = value.get("modelUsage").and_then(Value::as_object) {
        let models = model_usage.keys().cloned().collect::<Vec<_>>();
        if !models.is_empty() {
            parts.push(format!("billed_models={}", models.join(",")));
        }
    }
    (!parts.is_empty()).then(|| parts.join(", "))
}

pub(crate) fn claude_subscription_json_declares_empty_result(value: &Value) -> bool {
    let has_result_shape = value.get("result").is_some()
        || value.get("response").is_some()
        || value.get("text").is_some()
        || value.get("message").is_some()
        || value.get("content").is_some();
    has_result_shape && claude_subscription_text_from_json(value).is_none()
}

pub(crate) fn log_claude_subscription_status(value: &Value, requested_model: &str) {
    let used_models = value
        .get("modelUsage")
        .and_then(Value::as_object)
        .map(|models| models.keys().cloned().collect::<Vec<_>>())
        .unwrap_or_default();
    let fast_mode_state = value.get("fast_mode_state").and_then(Value::as_str);
    if !used_models.is_empty() && !used_models.iter().any(|model| model == requested_model) {
        eprintln!(
            "[claude-subscription] requested {requested_model} but Claude Code reported billed models {} (fast_mode_state={})",
            used_models.join(","),
            fast_mode_state.unwrap_or("unknown")
        );
    } else if fast_mode_state.is_some_and(|state| state != "off") {
        eprintln!(
            "[claude-subscription] fast_mode_state={} for {requested_model}; output may come from fast-mode routing",
            fast_mode_state.unwrap_or("unknown")
        );
    }
}

pub(crate) fn claude_subscription_usage_from_json(value: &Value) -> Option<Value> {
    let mut usage = value.get("usage").cloned().unwrap_or_else(|| json!({}));
    let Some(usage_object) = usage.as_object_mut() else {
        return Some(usage);
    };
    if let Some(model_usage) = value.get("modelUsage") {
        usage_object.insert("modelUsage".to_string(), model_usage.clone());
    }
    if let Some(fast_mode_state) = value.get("fast_mode_state") {
        usage_object.insert("fastModeState".to_string(), fast_mode_state.clone());
    }
    (!usage_object.is_empty()).then_some(usage)
}

pub(crate) fn claude_subscription_completion_from_json(
    value: &Value,
    requested_model: &str,
) -> Option<LlmCompletion> {
    let content = claude_subscription_text_from_json(value)?;
    log_claude_subscription_status(value, requested_model);
    Some(LlmCompletion {
        content,
        tool_calls: Vec::new(),
        finish_reason: value
            .get("subtype")
            .or_else(|| value.get("finish_reason"))
            .and_then(Value::as_str)
            .map(str::to_string),
        usage: claude_subscription_usage_from_json(value),
        provider_metadata: None,
    })
}

fn claude_subscription_reported_error(value: &Value) -> Option<AppError> {
    if value.get("is_error").and_then(Value::as_bool) != Some(true) {
        return None;
    }
    let message = value
        .get("result")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|message| !message.is_empty())
        .map(redact_sensitive_text)
        .unwrap_or_else(|| "Claude Code request failed.".to_string());
    Some(AppError::with_details(
        "claude_subscription_failed",
        message,
        redact_sensitive_json(json!({
            "exitedCleanly": true,
            "subtype": value.get("subtype"),
            "apiErrorStatus": value.get("api_error_status"),
        })),
    ))
}

pub(crate) fn parse_claude_subscription_output_rich(
    raw: &str,
    requested_model: &str,
) -> AppResult<LlmCompletion> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(AppError::new(
            "claude_subscription_empty",
            "Claude Code returned an empty response.",
        ));
    }
    if let Ok(value) = serde_json::from_str::<Value>(trimmed) {
        if let Some(error) = claude_subscription_reported_error(&value) {
            return Err(error);
        }
        if let Some(completion) = claude_subscription_completion_from_json(&value, requested_model)
        {
            return Ok(completion);
        }
        if claude_subscription_json_declares_empty_result(&value) {
            let diagnostic = claude_subscription_output_diagnostic(&value)
                .unwrap_or_else(|| "no diagnostic fields returned".to_string());
            return Err(AppError::with_details(
                "claude_subscription_empty",
                format!("Claude Code returned no content ({diagnostic})."),
                redact_sensitive_json(value),
            ));
        }
    }
    let mut completion = LlmCompletion {
        content: String::new(),
        tool_calls: Vec::new(),
        finish_reason: None,
        usage: None,
        provider_metadata: None,
    };
    let mut empty_result_diagnostic: Option<Value> = None;
    for line in trimmed.lines() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        if let Ok(value) = serde_json::from_str::<Value>(line) {
            if let Some(error) = claude_subscription_reported_error(&value) {
                return Err(error);
            }
            if let Some(piece) = claude_subscription_completion_from_json(&value, requested_model) {
                completion.content.push_str(&piece.content);
                if piece.finish_reason.is_some() {
                    completion.finish_reason = piece.finish_reason;
                }
                if piece.usage.is_some() {
                    completion.usage = piece.usage;
                }
            } else if claude_subscription_json_declares_empty_result(&value) {
                empty_result_diagnostic = Some(value);
            }
        }
    }
    if !completion.content.trim().is_empty() {
        return Ok(completion);
    }
    if let Some(value) = empty_result_diagnostic {
        let diagnostic = claude_subscription_output_diagnostic(&value)
            .unwrap_or_else(|| "no diagnostic fields returned".to_string());
        return Err(AppError::with_details(
            "claude_subscription_empty",
            format!("Claude Code returned no content ({diagnostic})."),
            redact_sensitive_json(value),
        ));
    }
    Ok(LlmCompletion {
        content: trimmed.to_string(),
        tool_calls: Vec::new(),
        finish_reason: None,
        usage: None,
        provider_metadata: None,
    })
}

pub(crate) fn parse_claude_subscription_json_output(raw: &str) -> Option<Value> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Ok(value) = serde_json::from_str::<Value>(trimmed) {
        return Some(value);
    }
    trimmed
        .lines()
        .filter_map(|line| serde_json::from_str::<Value>(line.trim()).ok())
        .next_back()
}

pub fn diagnose_claude_subscription_model(model: &str, fast_mode: bool) -> AppResult<Value> {
    let selection = claude_subscription_model_selection(model);
    if selection.configured_model.is_empty() {
        return Err(AppError::invalid_input(
            "No model configured. Pick a model first.",
        ));
    }
    let started = std::time::Instant::now();
    let (mut command, _workspace) = claude_subscription_isolated_command(
        fast_mode,
        &selection,
        None,
        ClaudeSubscriptionOutput::Json,
        None,
    )?;
    let child = command.spawn().map_err(|error| {
        AppError::new(
            "claude_subscription_unavailable",
            format!(
                "Failed to start Claude Code. Install @anthropic-ai/claude-code, run `claude login`, or set CLAUDE_CODE_COMMAND. Underlying error: {error}"
            ),
        )
    })?;
    let output = claude_subscription_run_child(child, b"Reply with exactly: OK")?;
    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();
    if !output.status.success() {
        if let Some(error) = claude_subscription_rejected_option_error(&stderr) {
            return Err(error);
        }
        return Err(AppError::with_details(
            "claude_subscription_failed",
            if stderr.trim().is_empty() {
                "Claude Code routing diagnosis failed.".to_string()
            } else {
                redact_sensitive_text(stderr.trim())
            },
            redact_sensitive_json(json!({
                "status": output.status.code(),
                "stdout": stdout.chars().take(1000).collect::<String>(),
            })),
        ));
    }
    let value = parse_claude_subscription_json_output(&stdout).ok_or_else(|| {
        AppError::with_details(
            "claude_subscription_response_error",
            "Claude Code did not return diagnostic JSON.",
            redact_sensitive_json(
                json!({ "stdout": stdout.chars().take(1000).collect::<String>() }),
            ),
        )
    })?;
    let model_usage = value
        .get("modelUsage")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    let models_billed = model_usage.keys().cloned().collect::<Vec<_>>();
    let model_usage_detail = model_usage
        .iter()
        .map(|(model, usage)| {
            json!({
                "model": model,
                "inputTokens": usage.get("input_tokens").and_then(Value::as_u64),
                "outputTokens": usage.get("output_tokens").and_then(Value::as_u64),
                "role": if model == &selection.cli_model { "requested" } else { "auxiliary" },
            })
        })
        .collect::<Vec<_>>();
    let response = claude_subscription_text_from_json(&value).unwrap_or_default();
    let downgraded = !model_usage.is_empty() && !model_usage.contains_key(&selection.cli_model);
    Ok(json!({
        "success": !downgraded,
        "requestedModel": selection.cli_model,
        "configuredModel": selection.configured_model,
        "longContextBeta": selection.long_context_beta,
        "modelsBilled": models_billed,
        "modelUsageDetail": model_usage_detail,
        "fastModeState": value.get("fast_mode_state").and_then(Value::as_str),
        "downgraded": downgraded,
        "response": response,
        "latencyMs": started.elapsed().as_millis(),
    }))
}

pub(crate) async fn complete_claude_subscription_rich(
    request: LlmRequest,
) -> AppResult<LlmCompletion> {
    let prompt_selection = claude_subscription_prompt(&request)?;
    let model_selection = claude_subscription_model_selection(&request.connection.model);
    // Every prompt already carries the chat history, so the command never persists a session:
    // reusing a fixed --session-id fails with "Session ID ... is already in use" from the second turn on.
    // Images go in as a stream-json user message, which Claude Code only accepts with stream-json
    // output; the final `result` line then carries the same completion as the json output.
    let with_images = !prompt_selection.images.is_empty();
    let (mut command, workspace) = claude_subscription_isolated_command(
        request.connection.claude_fast_mode,
        &model_selection,
        prompt_selection.system_prompt.as_deref(),
        if with_images {
            ClaudeSubscriptionOutput::Stream
        } else {
            ClaudeSubscriptionOutput::Json
        },
        claude_subscription_effort(&request.connection.model, &request.parameters),
    )?;
    if with_images {
        command.args(CLAUDE_SUBSCRIPTION_STREAM_INPUT_ARGS);
    }
    if !request.connection.api_key.trim().is_empty() {
        command.env("ANTHROPIC_API_KEY", request.connection.api_key.trim());
    }
    log_prompt_connection_request(
        "claude_subscription",
        "claude-code://local",
        &request,
        &json!({
            "model": model_selection.cli_model.clone(),
            "configuredModel": model_selection.configured_model.clone(),
            "longContextBeta": model_selection.long_context_beta,
            "outputFormat": if with_images { "stream-json" } else { "json" },
            "images": prompt_selection.images.len(),
            "fastMode": request.connection.claude_fast_mode,
            "sessionId": prompt_selection.session_id.as_deref(),
            "promptShape": prompt_selection.prompt_shape
        }),
    );
    let child = command
        .spawn()
        .map_err(|error| {
            AppError::new(
                "claude_subscription_unavailable",
                format!(
                    "Failed to start Claude Code. Install @anthropic-ai/claude-code, run `claude login`, or set CLAUDE_CODE_COMMAND. Underlying error: {error}"
                ),
            )
        })?;
    drop(command);
    // Read the output without blocking the async runtime: callers race this future against
    // timeouts and Stop, and dropping it kills Claude Code instead of letting the call run on.
    let mut running = ClaudeSubscriptionStreamingChild::start(
        child,
        prompt_selection.stdin_payload(),
        Some(workspace),
    )?;
    let mut stdout = String::new();
    let read_timeout = provider_non_stream_read_timeout();
    loop {
        let next = tokio::time::timeout(read_timeout, running.next_line())
            .await
            .map_err(|_| {
                AppError::new(
                    "claude_subscription_timeout",
                    "Claude Code timed out before finishing the response.",
                )
            })?;
        let Some(line) = next else {
            break;
        };
        stdout.push_str(&line?);
    }
    let exit = running.finish()?;
    claude_subscription_log_ignored_effort(&exit.stderr);
    if !exit.success {
        if let Some(error) = claude_subscription_rejected_option_error(&exit.stderr) {
            return Err(error);
        }
        return Err(AppError::with_details(
            "claude_subscription_failed",
            if exit.stderr.trim().is_empty() {
                "Claude Code request failed.".to_string()
            } else {
                redact_sensitive_text(exit.stderr.trim())
            },
            redact_sensitive_json(json!({
                "stdout": stdout.chars().take(1000).collect::<String>(),
            })),
        ));
    }
    // Stream-json output repeats the reply in partial events and the assistant message; only the
    // final `result` line is the completion the json output would have returned.
    let output = if with_images {
        claude_subscription_stream_result_line(&stdout).unwrap_or(&stdout)
    } else {
        &stdout
    };
    parse_claude_subscription_output_rich(output, &model_selection.cli_model)
}

/// The last `{"type":"result",...}` line of stream-json output.
pub(crate) fn claude_subscription_stream_result_line(stdout: &str) -> Option<&str> {
    stdout.lines().rev().map(str::trim).find(|line| {
        serde_json::from_str::<Value>(line)
            .ok()
            .is_some_and(|value| value.get("type").and_then(Value::as_str) == Some("result"))
    })
}

/// Streams a reply from Claude Code as the model writes it. Cancelling the returned future (Stop, or
/// the client disconnecting) drops the running process with it, which kills it.
pub(crate) async fn stream_claude_subscription(
    request: LlmRequest,
    report_restarts: bool,
    emit: &mut (impl FnMut(Value) -> AppResult<()> + Send),
) -> AppResult<()> {
    let prompt_selection = claude_subscription_prompt(&request)?;
    let model_selection = claude_subscription_model_selection(&request.connection.model);
    let (mut command, workspace) = claude_subscription_isolated_command(
        request.connection.claude_fast_mode,
        &model_selection,
        prompt_selection.system_prompt.as_deref(),
        ClaudeSubscriptionOutput::Stream,
        claude_subscription_effort(&request.connection.model, &request.parameters),
    )?;
    if !prompt_selection.images.is_empty() {
        command.args(CLAUDE_SUBSCRIPTION_STREAM_INPUT_ARGS);
    }
    if !request.connection.api_key.trim().is_empty() {
        command.env("ANTHROPIC_API_KEY", request.connection.api_key.trim());
    }
    log_prompt_connection_request(
        "claude_subscription",
        "claude-code://local",
        &request,
        &json!({
            "model": model_selection.cli_model.clone(),
            "configuredModel": model_selection.configured_model.clone(),
            "longContextBeta": model_selection.long_context_beta,
            "outputFormat": "stream-json",
            "images": prompt_selection.images.len(),
            "fastMode": request.connection.claude_fast_mode,
            "sessionId": prompt_selection.session_id.as_deref(),
            "promptShape": prompt_selection.prompt_shape
        }),
    );
    let child = command.spawn().map_err(|error| {
        AppError::new(
            "claude_subscription_unavailable",
            format!(
                "Failed to start Claude Code. Install @anthropic-ai/claude-code, run `claude login`, or set CLAUDE_CODE_COMMAND. Underlying error: {error}"
            ),
        )
    })?;
    drop(command);
    let mut stream = ClaudeSubscriptionStreamingChild::start(
        child,
        prompt_selection.stdin_payload(),
        Some(workspace),
    )?;
    let mut state = ClaudeSubscriptionStreamState {
        report_restarts,
        ..ClaudeSubscriptionStreamState::default()
    };
    let mut line_timeout = provider_response_headers_timeout()
        .max(provider_stream_idle_timeout("claude_subscription"));
    let idle_timeout = provider_stream_idle_timeout("claude_subscription");
    loop {
        let next = tokio::time::timeout(line_timeout, stream.next_line())
            .await
            .map_err(|_| {
                AppError::new(
                    "claude_subscription_timeout",
                    "Claude Code stopped streaming before finishing the response.",
                )
            })?;
        let Some(line) = next else {
            break;
        };
        line_timeout = idle_timeout;
        process_claude_subscription_stream_line(&line?, &mut state, emit)?;
    }
    let exit = stream.finish()?;
    finish_claude_subscription_stream(state, &exit, &model_selection.cli_model, emit)
}
