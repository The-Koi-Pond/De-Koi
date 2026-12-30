use super::chats::messages_for_chat;
use super::connection_secrets;
use super::entity_images;
use super::shared::{find_by_field, json_object_value, prepare_created_record};
use super::*;
use std::collections::HashSet;

struct BuiltInAgentDef {
    agent_type: &'static str,
    name: &'static str,
    description: &'static str,
    credit: &'static str,
    phase: &'static str,
    enabled_by_default: bool,
}

const DEFAULT_AGENT_CREDIT: &str = "Marinara Dev Team";
const DEFAULT_AGENT_MAX_TOKENS: i64 = 4096;
const MIN_RUN_INTERVAL: i64 = 1;
const MAX_RUN_INTERVAL: i64 = 100;
const LEGACY_MUSIC_DJ_NAME: &str = "Assistant DJ";
const CANONICAL_MUSIC_DJ_NAME: &str = "Music Player";
const SECRET_PLOT_DRIVER_TYPE: &str = "secret-plot-driver";
const SECRET_PLOT_OVERARCHING_ARC_KEY: &str = "overarchingArc";
const SECRET_PLOT_ALLOWED_PACING: &[&str] =
    &["slow", "exploration", "building", "climactic", "cooldown"];

const BUILT_IN_AGENTS: &[BuiltInAgentDef] = &[
    BuiltInAgentDef {
        agent_type: "continuity",
        name: "Continuity Checker",
        description: "Checks replies against established canon, lore, and recent scene details.",
        credit: DEFAULT_AGENT_CREDIT,
        phase: "post_processing",
        enabled_by_default: false,
    },
    BuiltInAgentDef {
        agent_type: "echo-chamber",
        name: "Echo Chamber",
        description: "Produces in-world echo commentary or parallel side reactions.",
        credit: DEFAULT_AGENT_CREDIT,
        phase: "parallel",
        enabled_by_default: false,
    },
    BuiltInAgentDef {
        agent_type: "prompt-reviewer",
        name: "Prompt Reviewer",
        description: "Reviews assembled prompt context before generation.",
        credit: DEFAULT_AGENT_CREDIT,
        phase: "pre_generation",
        enabled_by_default: false,
    },
    BuiltInAgentDef {
        agent_type: "world-state",
        name: "World State",
        description: "Tracks date, time, location, weather, temperature, and recent scene events.",
        credit: DEFAULT_AGENT_CREDIT,
        phase: "post_processing",
        enabled_by_default: false,
    },
    BuiltInAgentDef {
        agent_type: "expression",
        name: "Expression Engine",
        description: "Selects character sprite expressions matching each reply.",
        credit: DEFAULT_AGENT_CREDIT,
        phase: "post_processing",
        enabled_by_default: false,
    },
    BuiltInAgentDef {
        agent_type: "quest",
        name: "Quest Tracker",
        description: "Tracks active quests, stage progression, objectives, and rewards.",
        credit: DEFAULT_AGENT_CREDIT,
        phase: "post_processing",
        enabled_by_default: false,
    },
    BuiltInAgentDef {
        agent_type: "background",
        name: "Background",
        description: "Selects matching scene backgrounds based on narrative location changes.",
        credit: DEFAULT_AGENT_CREDIT,
        phase: "post_processing",
        enabled_by_default: false,
    },
    BuiltInAgentDef {
        agent_type: "character-tracker",
        name: "Character Tracker",
        description: "Tracks present characters, moods, outfits, stats, and inner thoughts.",
        credit: DEFAULT_AGENT_CREDIT,
        phase: "post_processing",
        enabled_by_default: false,
    },
    BuiltInAgentDef {
        agent_type: "persona-stats",
        name: "Persona Stats",
        description: "Tracks persona stat bars and status changes over time.",
        credit: DEFAULT_AGENT_CREDIT,
        phase: "post_processing",
        enabled_by_default: false,
    },
    BuiltInAgentDef {
        agent_type: "custom-tracker",
        name: "Custom Tracker",
        description: "Tracks user-defined custom tracker fields and values.",
        credit: DEFAULT_AGENT_CREDIT,
        phase: "post_processing",
        enabled_by_default: false,
    },
    BuiltInAgentDef {
        agent_type: "illustrator",
        name: "Illustrator",
        description: "Generates scene illustrations and visual prompts from the narrative.",
        credit: DEFAULT_AGENT_CREDIT,
        phase: "post_processing",
        enabled_by_default: false,
    },
    BuiltInAgentDef {
        agent_type: "lorebook-keeper",
        name: "Lorebook Keeper",
        description: "Extracts new world facts and updates lorebook entries from the story.",
        credit: DEFAULT_AGENT_CREDIT,
        phase: "post_processing",
        enabled_by_default: false,
    },
    BuiltInAgentDef {
        agent_type: "card-evolution-auditor",
        name: "Card Evolution Auditor",
        description:
            "Suggests updates to character card fields as relationships and events evolve.",
        credit: DEFAULT_AGENT_CREDIT,
        phase: "post_processing",
        enabled_by_default: false,
    },
    BuiltInAgentDef {
        agent_type: "combat",
        name: "Combat",
        description: "Resolves combat mechanics, dice rolls, and HP/stat changes.",
        credit: DEFAULT_AGENT_CREDIT,
        phase: "parallel",
        enabled_by_default: false,
    },
    BuiltInAgentDef {
        agent_type: "html",
        name: "Immersive HTML",
        description: "Injects formatting guidance for rich interactive HTML elements in replies.",
        credit: DEFAULT_AGENT_CREDIT,
        phase: "pre_generation",
        enabled_by_default: false,
    },
    BuiltInAgentDef {
        agent_type: "chat-summary",
        name: "Automated Chat Summary",
        description: "Maintains rolling summaries of the conversation for long-term context.",
        credit: DEFAULT_AGENT_CREDIT,
        phase: "post_processing",
        enabled_by_default: false,
    },
    BuiltInAgentDef {
        agent_type: "music-dj",
        name: CANONICAL_MUSIC_DJ_NAME,
        description: "Selects and controls background music tracks matching the scene mood.",
        credit: DEFAULT_AGENT_CREDIT,
        phase: "post_processing",
        enabled_by_default: false,
    },
    BuiltInAgentDef {
        agent_type: "editor",
        name: "Consistency Editor",
        description: "Revises generated replies to fix consistency and prose issues.",
        credit: DEFAULT_AGENT_CREDIT,
        phase: "post_processing",
        enabled_by_default: false,
    },
    BuiltInAgentDef {
        agent_type: "knowledge-retrieval",
        name: "Knowledge Retrieval",
        description: "Retrieves relevant lorebook entries and canon context before generation.",
        credit: DEFAULT_AGENT_CREDIT,
        phase: "pre_generation",
        enabled_by_default: false,
    },
    BuiltInAgentDef {
        agent_type: "knowledge-router",
        name: "Knowledge Router",
        description: "Selects and routes relevant lorebook context for the current turn.",
        credit: DEFAULT_AGENT_CREDIT,
        phase: "pre_generation",
        enabled_by_default: false,
    },
    BuiltInAgentDef {
        agent_type: "schedule-planner",
        name: "Schedule Planner",
        description: "Plans character daily schedules and availability in Conversation mode.",
        credit: DEFAULT_AGENT_CREDIT,
        phase: "pre_generation",
        enabled_by_default: false,
    },
    BuiltInAgentDef {
        agent_type: "response-orchestrator",
        name: "Response Orchestrator",
        description:
            "Coordinates typing cadence, delays, and multi-character replies in Conversation mode.",
        credit: DEFAULT_AGENT_CREDIT,
        phase: "pre_generation",
        enabled_by_default: false,
    },
    BuiltInAgentDef {
        agent_type: "autonomous-messenger",
        name: "Autonomous Messenger",
        description:
            "Generates unprompted follow-up messages from characters in Conversation mode.",
        credit: DEFAULT_AGENT_CREDIT,
        phase: "parallel",
        enabled_by_default: false,
    },
    BuiltInAgentDef {
        agent_type: "cyoa",
        name: "CYOA Choices",
        description: "Generates suggested next-action choices for roleplay turns.",
        credit: DEFAULT_AGENT_CREDIT,
        phase: "post_processing",
        enabled_by_default: false,
    },
];

fn built_in_agent_def(agent_type: &str) -> Option<&'static BuiltInAgentDef> {
    let trimmed = agent_type.trim();
    BUILT_IN_AGENTS
        .iter()
        .find(|agent| agent.agent_type == trimmed)
}

pub(crate) fn is_built_in_agent_type(agent_type: &str) -> bool {
    built_in_agent_def(agent_type).is_some()
}

fn default_run_interval(agent_type: &str) -> Option<i64> {
    match agent_type {
        "director" | "illustrator" | "chat-summary" => Some(5),
        "lorebook-keeper" | "card-evolution-auditor" => Some(8),
        _ => None,
    }
}

fn default_inject_as_section(agent_type: &str) -> bool {
    matches!(
        agent_type,
        "director"
            | "world-state"
            | "quest"
            | "character-tracker"
            | "persona-stats"
            | "custom-tracker"
            | SECRET_PLOT_DRIVER_TYPE
    )
}

fn default_use_chat_active_lorebooks(agent_type: &str) -> bool {
    matches!(agent_type, "knowledge-retrieval" | "knowledge-router")
}

fn default_enabled_tools(agent_type: &str) -> &'static [&'static str] {
    match agent_type {
        "world-state" | "quest" | "character-tracker" | "persona-stats" | "custom-tracker" => {
            &["update_game_state"]
        }
        "combat" => &["roll_dice", "update_game_state"],
        "continuity" | "lorebook-keeper" | "knowledge-retrieval" => &["search_lorebook"],
        "expression" => &["set_expression"],
        "director" => &["trigger_event"],
        "music-dj" => &[
            "music_get_current_playback",
            "music_resolve_candidates",
            "music_play",
            "music_set_volume",
            "music_feedback",
        ],
        _ => &[],
    }
}

fn default_agent_settings(agent_type: &str) -> Map<String, Value> {
    let mut settings = Map::new();
    settings.insert("maxTokens".to_string(), json!(DEFAULT_AGENT_MAX_TOKENS));
    if default_inject_as_section(agent_type) {
        settings.insert("injectAsSection".to_string(), Value::Bool(true));
    }
    if let Some(interval) = default_run_interval(agent_type) {
        settings.insert("runInterval".to_string(), json!(interval));
    }
    if default_use_chat_active_lorebooks(agent_type) {
        settings.insert("useChatActiveLorebooks".to_string(), Value::Bool(true));
    }
    let tools = default_enabled_tools(agent_type)
        .iter()
        .map(|tool| Value::String((*tool).to_string()))
        .collect::<Vec<_>>();
    settings.insert("enabledTools".to_string(), Value::Array(tools));
    settings
}

fn default_built_in_agent_object(def: &BuiltInAgentDef) -> Map<String, Value> {
    let mut object = Map::new();
    object.insert(
        "type".to_string(),
        Value::String(def.agent_type.to_string()),
    );
    object.insert("name".to_string(), Value::String(def.name.to_string()));
    object.insert(
        "description".to_string(),
        Value::String(def.description.to_string()),
    );
    object.insert("credit".to_string(), Value::String(def.credit.to_string()));
    object.insert("phase".to_string(), Value::String(def.phase.to_string()));
    object.insert("enabled".to_string(), Value::Bool(def.enabled_by_default));
    object.insert("connectionId".to_string(), Value::Null);
    object.insert("promptTemplate".to_string(), Value::String(String::new()));
    object.insert(
        "settings".to_string(),
        Value::Object(default_agent_settings(def.agent_type)),
    );
    object
}

fn record_agent_type(row: &Value) -> Option<&str> {
    row.get("type")
        .or_else(|| row.get("agentType"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

fn normalize_legacy_agent_display_name(value: &mut Value) {
    let Some(object) = value.as_object_mut() else {
        return;
    };
    let is_music_dj = object
        .get("type")
        .or_else(|| object.get("agentType"))
        .and_then(Value::as_str)
        .map(str::trim)
        == Some("music-dj");
    if !is_music_dj {
        return;
    }
    if object.get("name").and_then(Value::as_str).map(str::trim) == Some(LEGACY_MUSIC_DJ_NAME) {
        object.insert(
            "name".to_string(),
            Value::String(CANONICAL_MUSIC_DJ_NAME.to_string()),
        );
    }
}

pub(crate) fn normalize_agent_record_for_read(value: &mut Value) {
    connection_secrets::redact_agent_row_for_export(value);
    normalize_legacy_agent_display_name(value);
}

pub(crate) fn normalize_agent_rows_for_read(rows: &mut [Value]) {
    for row in rows {
        normalize_agent_record_for_read(row);
    }
}

fn settings_map_from_value(value: Option<&Value>) -> Map<String, Value> {
    json_object_value(value)
        .and_then(|parsed| parsed.as_object().cloned())
        .unwrap_or_default()
}

fn find_agent_configs_by_type(state: &AppState, agent_type: &str) -> AppResult<Vec<Value>> {
    let target = agent_type.trim();
    Ok(state
        .storage
        .list("agents")?
        .into_iter()
        .filter(|row| record_agent_type(row) == Some(target))
        .collect())
}

fn find_agent_config_by_type(state: &AppState, agent_type: &str) -> AppResult<Option<Value>> {
    let target = agent_type.trim();
    if let Some(found) = find_by_field(state, "agents", "type", target)? {
        return Ok(Some(found));
    }
    find_by_field(state, "agents", "agentType", target)
}

fn bool_from_value(value: Option<&Value>, default: bool) -> bool {
    match value {
        Some(Value::Bool(flag)) => *flag,
        Some(Value::String(raw)) => match raw.trim().to_ascii_lowercase().as_str() {
            "true" | "1" | "yes" | "on" => true,
            "false" | "0" | "no" | "off" => false,
            _ => default,
        },
        Some(Value::Number(number)) => number
            .as_i64()
            .map(|n| n != 0)
            .or_else(|| number.as_f64().map(|n| !n.is_nan() && n != 0.0))
            .unwrap_or(default),
        _ => default,
    }
}

fn row_matches_chat(row: &Value, chat_id: &str) -> bool {
    row.get("chatId")
        .and_then(Value::as_str)
        .is_some_and(|value| value == chat_id)
        || row
            .get("chat_id")
            .and_then(Value::as_str)
            .is_some_and(|value| value == chat_id)
}

fn row_agent_config_id(row: &Value) -> Option<&str> {
    row.get("agentConfigId")
        .or_else(|| row.get("agent_config_id"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

pub(crate) fn list_agent_runs_for_chat(state: &AppState, chat_id: &str) -> AppResult<Vec<Value>> {
    let mut camel_filter = Map::new();
    camel_filter.insert("chatId".to_string(), Value::String(chat_id.to_string()));
    let rows = state.storage.list_where("agent-runs", &camel_filter)?;

    let mut snake_filter = Map::new();
    snake_filter.insert("chat_id".to_string(), Value::String(chat_id.to_string()));
    let legacy_rows = state.storage.list_where("agent-runs", &snake_filter)?;

    let mut seen_ids = HashSet::new();
    let mut deduped = Vec::with_capacity(rows.len() + legacy_rows.len());
    for row in rows.into_iter().chain(legacy_rows) {
        if let Some(id) = row.get("id").and_then(Value::as_str) {
            if !seen_ids.insert(id.to_string()) {
                continue;
            }
        }
        deduped.push(row);
    }
    Ok(deduped)
}

pub(crate) fn patch_agent_type(
    state: &AppState,
    agent_type: &str,
    body: Value,
) -> AppResult<Value> {
    let agent_type = agent_type.trim();
    if agent_type.is_empty() {
        return Err(AppError::invalid_input("agentType is required"));
    }
    let patch = ensure_object(body)?;
    let existing = find_agent_config_by_type(state, agent_type)?;
    let built_in = built_in_agent_def(agent_type);

    if existing.is_none() && built_in.is_none() {
        return Err(AppError::not_found(format!(
            "Unknown built-in agent type: {agent_type}"
        )));
    }

    let mut merged_settings = built_in
        .map(|def| default_agent_settings(def.agent_type))
        .unwrap_or_default();

    let mut merged = built_in
        .map(default_built_in_agent_object)
        .unwrap_or_default();

    let existing_id = if let Some(existing_value) = existing {
        let existing_object = existing_value
            .as_object()
            .cloned()
            .ok_or_else(|| AppError::invalid_input("Stored agent config is not an object"))?;
        for (key, value) in settings_map_from_value(existing_object.get("settings")) {
            merged_settings.insert(key, value);
        }
        let id = existing_object
            .get("id")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(ToOwned::to_owned);
        for (key, value) in existing_object {
            merged.insert(key, value);
        }
        id
    } else {
        None
    };

    if let Some(patch_settings) = patch.get("settings") {
        for (key, value) in settings_map_from_value(Some(patch_settings)) {
            merged_settings.insert(key, value);
        }
    }

    for (key, value) in patch {
        if key == "settings" || key == "id" || key == "createdAt" {
            continue;
        }
        merged.insert(key, value);
    }

    merged.insert("type".to_string(), Value::String(agent_type.to_string()));
    merged.insert("settings".to_string(), Value::Object(merged_settings));

    let mut record = Value::Object(merged);
    normalize_legacy_agent_display_name(&mut record);

    let mut saved = if let Some(id) = existing_id {
        if let Some(object) = record.as_object_mut() {
            object.insert("id".to_string(), Value::String(id.clone()));
            object.insert("updatedAt".to_string(), Value::String(now_iso()));
        }
        state.storage.upsert_with_id("agents", &id, record)?
    } else {
        let prepared = prepare_created_record(record)?;
        state.storage.create("agents", prepared)?
    };
    normalize_agent_record_for_read(&mut saved);
    Ok(saved)
}

pub(crate) fn toggle_agent_type(state: &AppState, agent_type: &str) -> AppResult<Value> {
    let agent_type = agent_type.trim();
    if agent_type.is_empty() {
        return Err(AppError::invalid_input("agentType is required"));
    }
    let existing = find_agent_config_by_type(state, agent_type)?;
    let built_in = built_in_agent_def(agent_type);
    if existing.is_none() && built_in.is_none() {
        return Err(AppError::not_found(format!(
            "Unknown built-in agent type: {agent_type}"
        )));
    }
    let current_enabled = if let Some(row) = existing.as_ref() {
        bool_from_value(row.get("enabled"), false)
    } else if let Some(def) = built_in {
        def.enabled_by_default
    } else {
        false
    };
    patch_agent_type(state, agent_type, json!({ "enabled": !current_enabled }))
}

pub(crate) fn update_agent_image_by_type(
    state: &AppState,
    agent_type: &str,
    body: Value,
) -> AppResult<Value> {
    let agent_type = agent_type.trim();
    if agent_type.is_empty() {
        return Err(AppError::invalid_input("agentType is required"));
    }
    let config = match find_agent_config_by_type(state, agent_type)? {
        Some(existing) => existing,
        None => {
            if !is_built_in_agent_type(agent_type) {
                return Err(AppError::not_found(format!(
                    "Unknown built-in agent type: {agent_type}"
                )));
            }
            patch_agent_type(state, agent_type, json!({}))?
        }
    };
    let id = config
        .get("id")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| AppError::invalid_input("Agent config is missing an id"))?
        .to_string();
    let mut updated = entity_images::update_entity_image(state, "agents", &id, body)?;
    normalize_agent_record_for_read(&mut updated);
    Ok(updated)
}

fn parse_run_interval(config: Option<&Value>, agent_type: &str) -> i64 {
    let configured = config.and_then(|row| {
        let settings = settings_map_from_value(row.get("settings"));
        settings
            .get("runInterval")
            .or_else(|| settings.get("run_interval"))
            .and_then(|value| match value {
                Value::Number(number) => number
                    .as_i64()
                    .or_else(|| number.as_f64().map(|float| float.round() as i64)),
                Value::String(raw) => raw.trim().parse::<i64>().ok(),
                _ => None,
            })
    });
    configured
        .or_else(|| default_run_interval(agent_type))
        .unwrap_or(1)
        .clamp(MIN_RUN_INTERVAL, MAX_RUN_INTERVAL)
}

fn run_matches_agent(run: &Value, agent_type: &str, agent_config_ids: &HashSet<String>) -> bool {
    if run
        .get("agentType")
        .or_else(|| run.get("agent_type"))
        .and_then(Value::as_str)
        .map(str::trim)
        == Some(agent_type)
    {
        return true;
    }
    row_agent_config_id(run).is_some_and(|id| agent_config_ids.contains(id))
}

pub(crate) fn agent_cadence_status(
    state: &AppState,
    agent_type: &str,
    chat_id: &str,
) -> AppResult<Value> {
    let agent_type = agent_type.trim();
    if agent_type.is_empty() {
        return Err(AppError::invalid_input("agentType is required"));
    }
    let configs = find_agent_configs_by_type(state, agent_type)?;
    if configs.is_empty() && !is_built_in_agent_type(agent_type) {
        return Err(AppError::not_found(format!(
            "Unknown built-in agent type: {agent_type}"
        )));
    }

    let mut agent_config_ids = HashSet::new();
    agent_config_ids.insert(format!("builtin:{agent_type}"));
    for config in &configs {
        if let Some(id) = config
            .get("id")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            agent_config_ids.insert(id.to_string());
        }
    }

    let run_interval = parse_run_interval(configs.first(), agent_type);
    let runs = list_agent_runs_for_chat(state, chat_id)?;

    let mut last_run: Option<(String, String)> = None;
    for run in &runs {
        if !bool_from_value(run.get("success"), false) {
            continue;
        }
        if !run_matches_agent(run, agent_type, &agent_config_ids) {
            continue;
        }
        let message_id = run
            .get("messageId")
            .or_else(|| run.get("message_id"))
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or_default()
            .to_string();
        let created_at = run
            .get("createdAt")
            .or_else(|| run.get("created_at"))
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or_default()
            .to_string();
        let replace = match last_run.as_ref() {
            None => true,
            Some((_, previous_created_at)) => created_at >= *previous_created_at,
        };
        if replace {
            last_run = Some((message_id, created_at));
        }
    }

    let (assistant_messages_since_last_run, last_run_message_found) = match last_run.as_ref() {
        None => (None, None),
        Some((last_message_id, _)) => {
            let messages = messages_for_chat(state, chat_id)?;
            let found_index = if last_message_id.is_empty() {
                None
            } else {
                messages.iter().position(|message| {
                    message.get("id").and_then(Value::as_str) == Some(last_message_id.as_str())
                })
            };
            if let Some(index) = found_index {
                let count = messages[index + 1..]
                    .iter()
                    .filter(|message| {
                        message.get("role").and_then(Value::as_str) == Some("assistant")
                    })
                    .count() as i64;
                (Some(count), Some(true))
            } else {
                (Some(run_interval), Some(false))
            }
        }
    };

    let remaining = if last_run.is_none() || run_interval <= 1 {
        0
    } else {
        (run_interval - (assistant_messages_since_last_run.unwrap_or(0) + 1)).max(0)
    };
    let runs_next_assistant_message = remaining == 0;

    Ok(json!({
        "agentType": agent_type,
        "runInterval": run_interval,
        "lastSuccessfulRun": last_run.map(|(message_id, created_at)| json!({
            "messageId": message_id,
            "createdAt": created_at,
        })),
        "assistantMessagesSinceLastRun": assistant_messages_since_last_run,
        "remainingAssistantMessages": remaining,
        "runsNextAssistantMessage": runs_next_assistant_message,
        "lastRunMessageFound": last_run_message_found,
    }))
}

fn decode_memory_value(value: &Value) -> Value {
    match value {
        Value::String(raw) => serde_json::from_str::<Value>(raw).unwrap_or_else(|_| value.clone()),
        other => other.clone(),
    }
}

fn load_agent_memory_map(
    state: &AppState,
    agent_config_id: &str,
    chat_id: &str,
) -> AppResult<Map<String, Value>> {
    let mut memory = Map::new();
    for row in state.storage.list("agent-memory")? {
        if !row_matches_chat(&row, chat_id) {
            continue;
        }
        if row_agent_config_id(&row) != Some(agent_config_id) {
            continue;
        }
        let Some(key) = row
            .get("key")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
        else {
            continue;
        };
        let value = row
            .get("value")
            .map(decode_memory_value)
            .unwrap_or(Value::Null);
        memory.insert(key.to_string(), value);
    }
    Ok(memory)
}

fn validate_secret_plot_memory_patch(patch: &Map<String, Value>) -> AppResult<Map<String, Value>> {
    if patch.is_empty() {
        return Err(AppError::invalid_input(
            "Secret plot memory patch cannot be empty",
        ));
    }
    let mut normalized = Map::new();
    for (key, value) in patch {
        match key.as_str() {
            "overarchingArc" => match value {
                Value::Null => {
                    normalized.insert(key.clone(), Value::Null);
                }
                Value::String(raw) => {
                    let trimmed = raw.trim();
                    if trimmed.is_empty() {
                        return Err(AppError::invalid_input(
                            "overarchingArc must be a non-empty string, object, or null",
                        ));
                    }
                    normalized.insert(key.clone(), Value::String(trimmed.to_string()));
                }
                Value::Object(_) => {
                    normalized.insert(key.clone(), value.clone());
                }
                _ => {
                    return Err(AppError::invalid_input(
                        "overarchingArc must be a non-empty string, object, or null",
                    ));
                }
            },
            "sceneDirections" => {
                let items = value
                    .as_array()
                    .ok_or_else(|| AppError::invalid_input("sceneDirections must be an array"))?;
                let mut next_items = Vec::with_capacity(items.len());
                for item in items {
                    match item {
                        Value::String(raw) => {
                            let trimmed = raw.trim();
                            if trimmed.is_empty() {
                                return Err(AppError::invalid_input(
                                    "sceneDirections string entries cannot be empty",
                                ));
                            }
                            next_items.push(Value::String(trimmed.to_string()));
                        }
                        Value::Object(map) => {
                            for field in map.keys() {
                                if !matches!(field.as_str(), "direction" | "fulfilled") {
                                    return Err(AppError::invalid_input(format!(
                                        "Unknown field '{field}' in sceneDirections entry"
                                    )));
                                }
                            }
                            let direction = map
                                .get("direction")
                                .and_then(Value::as_str)
                                .map(str::trim)
                                .filter(|value| !value.is_empty())
                                .ok_or_else(|| {
                                    AppError::invalid_input(
                                        "sceneDirections object entry requires a non-empty direction",
                                    )
                                })?;
                            let mut entry = Map::new();
                            entry.insert(
                                "direction".to_string(),
                                Value::String(direction.to_string()),
                            );
                            if let Some(fulfilled) = map.get("fulfilled") {
                                let flag = fulfilled.as_bool().ok_or_else(|| {
                                    AppError::invalid_input(
                                        "sceneDirections entry fulfilled must be a boolean",
                                    )
                                })?;
                                entry.insert("fulfilled".to_string(), Value::Bool(flag));
                            }
                            next_items.push(Value::Object(entry));
                        }
                        _ => {
                            return Err(AppError::invalid_input(
                                "sceneDirections entries must be strings or { direction, fulfilled? } objects",
                            ));
                        }
                    }
                }
                normalized.insert(key.clone(), Value::Array(next_items));
            }
            "recentlyFulfilled" => {
                let items = value.as_array().ok_or_else(|| {
                    AppError::invalid_input("recentlyFulfilled must be an array of strings")
                })?;
                let mut next_items = Vec::with_capacity(items.len());
                for item in items {
                    let text = item
                        .as_str()
                        .map(str::trim)
                        .filter(|value| !value.is_empty())
                        .ok_or_else(|| {
                            AppError::invalid_input(
                                "recentlyFulfilled entries must be non-empty strings",
                            )
                        })?;
                    next_items.push(Value::String(text.to_string()));
                }
                normalized.insert(key.clone(), Value::Array(next_items));
            }
            "staleDetected" => {
                let flag = value
                    .as_bool()
                    .ok_or_else(|| AppError::invalid_input("staleDetected must be a boolean"))?;
                normalized.insert(key.clone(), Value::Bool(flag));
            }
            "pacing" => {
                let pacing = value
                    .as_str()
                    .map(|raw| raw.trim().to_ascii_lowercase())
                    .filter(|raw| SECRET_PLOT_ALLOWED_PACING.contains(&raw.as_str()))
                    .ok_or_else(|| {
                        AppError::invalid_input(
                            "pacing must be one of slow, exploration, building, climactic, cooldown",
                        )
                    })?;
                normalized.insert(key.clone(), Value::String(pacing));
            }
            _ => {
                return Err(AppError::invalid_input(format!(
                    "Unknown secret plot memory field: {key}"
                )));
            }
        }
    }
    Ok(normalized)
}

fn ensure_agent_config_for_memory(state: &AppState, agent_type: &str) -> AppResult<Value> {
    if let Some(existing) = find_agent_config_by_type(state, agent_type)? {
        return Ok(existing);
    }
    if is_built_in_agent_type(agent_type) {
        return patch_agent_type(state, agent_type, json!({}));
    }
    if agent_type == SECRET_PLOT_DRIVER_TYPE {
        let mut object = Map::new();
        object.insert(
            "type".to_string(),
            Value::String(SECRET_PLOT_DRIVER_TYPE.to_string()),
        );
        object.insert(
            "name".to_string(),
            Value::String("Secret Plot Driver".to_string()),
        );
        object.insert(
            "description".to_string(),
            Value::String("Maintains hidden plot arcs and scene directions.".to_string()),
        );
        object.insert(
            "credit".to_string(),
            Value::String(DEFAULT_AGENT_CREDIT.to_string()),
        );
        object.insert(
            "phase".to_string(),
            Value::String("pre_generation".to_string()),
        );
        object.insert("enabled".to_string(), Value::Bool(false));
        object.insert("connectionId".to_string(), Value::Null);
        object.insert("promptTemplate".to_string(), Value::String(String::new()));
        object.insert(
            "settings".to_string(),
            Value::Object(default_agent_settings(SECRET_PLOT_DRIVER_TYPE)),
        );
        let prepared = prepare_created_record(Value::Object(object))?;
        return state.storage.create("agents", prepared);
    }
    Err(AppError::not_found(format!(
        "Unknown built-in agent type: {agent_type}"
    )))
}

fn upsert_agent_memory_entry(
    state: &AppState,
    agent_config_id: &str,
    chat_id: &str,
    key: &str,
    value: Value,
) -> AppResult<()> {
    let matches = state
        .storage
        .list("agent-memory")?
        .into_iter()
        .filter(|row| {
            row_matches_chat(row, chat_id)
                && row_agent_config_id(row) == Some(agent_config_id)
                && row.get("key").and_then(Value::as_str) == Some(key)
        })
        .collect::<Vec<_>>();

    let now = now_iso();
    if let Some(first) = matches.first() {
        let primary_id = first
            .get("id")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned)
            .unwrap_or_else(new_id);
        let created_at = first
            .get("createdAt")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| now.clone());
        state.storage.upsert_with_id(
            "agent-memory",
            &primary_id,
            json!({
                "id": primary_id,
                "agentConfigId": agent_config_id,
                "chatId": chat_id,
                "key": key,
                "value": value,
                "createdAt": created_at,
                "updatedAt": now,
            }),
        )?;
        for duplicate in matches.iter().skip(1) {
            if let Some(duplicate_id) = duplicate.get("id").and_then(Value::as_str) {
                if duplicate_id != primary_id {
                    let _ = state.storage.delete("agent-memory", duplicate_id)?;
                }
            }
        }
    } else {
        let row = prepare_created_record(json!({
            "agentConfigId": agent_config_id,
            "chatId": chat_id,
            "key": key,
            "value": value,
        }))?;
        state.storage.create("agent-memory", row)?;
    }
    Ok(())
}

pub(crate) fn agent_memory(
    state: &AppState,
    method: &str,
    agent_type: &str,
    chat_id: &str,
    body: Value,
) -> AppResult<Value> {
    let agent_type = agent_type.trim();
    if agent_type.is_empty() {
        return Err(AppError::invalid_input("agentType is required"));
    }
    match method {
        "GET" => {
            let config = find_agent_config_by_type(state, agent_type)?
                .ok_or_else(|| AppError::not_found("Agent is not configured"))?;
            let agent_config_id = config
                .get("id")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .ok_or_else(|| AppError::invalid_input("Agent config is missing an id"))?
                .to_string();
            let memory = load_agent_memory_map(state, &agent_config_id, chat_id)?;
            Ok(json!({
                "agentConfigId": agent_config_id,
                "memory": memory,
            }))
        }
        "PATCH" => {
            let patch = body
                .get("patch")
                .and_then(Value::as_object)
                .ok_or_else(|| AppError::invalid_input("patch must be a JSON object"))?;
            let normalized_patch = if agent_type == SECRET_PLOT_DRIVER_TYPE {
                validate_secret_plot_memory_patch(patch)?
            } else {
                patch.clone()
            };
            let config = ensure_agent_config_for_memory(state, agent_type)?;
            let agent_config_id = config
                .get("id")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .ok_or_else(|| AppError::invalid_input("Agent config is missing an id"))?
                .to_string();
            for (key, value) in normalized_patch {
                upsert_agent_memory_entry(state, &agent_config_id, chat_id, &key, value)?;
            }
            let memory = load_agent_memory_map(state, &agent_config_id, chat_id)?;
            Ok(json!({
                "agentConfigId": agent_config_id,
                "memory": memory,
            }))
        }
        "DELETE" => {
            if let Some(config) = find_agent_config_by_type(state, agent_type)? {
                if let Some(agent_config_id) = config
                    .get("id")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|value| !value.is_empty())
                {
                    state.storage.delete_where_matching("agent-memory", |row| {
                        row_matches_chat(row, chat_id)
                            && row_agent_config_id(row) == Some(agent_config_id)
                    })?;
                }
            }
            Ok(json!({ "deleted": true }))
        }
        _ => Err(AppError::new(
            "method_not_allowed",
            format!("Unsupported agent memory method: {method}"),
        )),
    }
}

pub(crate) fn clear_agent_runs_and_memory_for_chat(
    state: &AppState,
    chat_id: &str,
) -> AppResult<Value> {
    let mut secret_plot_config_ids = HashSet::new();
    secret_plot_config_ids.insert(format!("builtin:{SECRET_PLOT_DRIVER_TYPE}"));
    for config in find_agent_configs_by_type(state, SECRET_PLOT_DRIVER_TYPE)? {
        if let Some(id) = config
            .get("id")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            secret_plot_config_ids.insert(id.to_string());
        }
    }

    let preserved_arc = state
        .storage
        .list("agent-memory")?
        .into_iter()
        .find_map(|row| {
            if !row_matches_chat(&row, chat_id) {
                return None;
            }
            let config_id = row_agent_config_id(&row)?;
            if !secret_plot_config_ids.contains(config_id) {
                return None;
            }
            if row.get("key").and_then(Value::as_str) != Some(SECRET_PLOT_OVERARCHING_ARC_KEY) {
                return None;
            }
            let value = row.get("value")?.clone();
            let is_empty =
                value.is_null() || value.as_str().is_some_and(|raw| raw.trim().is_empty());
            if is_empty {
                return None;
            }
            Some((config_id.to_string(), value))
        });

    let deleted_runs = state
        .storage
        .delete_where_matching("agent-runs", |row| row_matches_chat(row, chat_id))?;
    let deleted_memory = state
        .storage
        .delete_where_matching("agent-memory", |row| row_matches_chat(row, chat_id))?;

    let preserved_secret_plot_arc = if let Some((agent_config_id, value)) = preserved_arc {
        let restored = prepare_created_record(json!({
            "agentConfigId": agent_config_id,
            "chatId": chat_id,
            "key": SECRET_PLOT_OVERARCHING_ARC_KEY,
            "value": value,
        }))?;
        state.storage.create("agent-memory", restored)?;
        true
    } else {
        false
    };

    Ok(json!({
        "deletedRuns": deleted_runs,
        "deletedMemory": deleted_memory,
        "preservedSecretPlotArc": preserved_secret_plot_arc,
    }))
}

pub(crate) fn delete_agent_bookkeeping_for_chat(state: &AppState, chat_id: &str) -> AppResult<()> {
    state
        .storage
        .delete_where_matching("agent-runs", |row| row_matches_chat(row, chat_id))?;
    state
        .storage
        .delete_where_matching("agent-memory", |row| row_matches_chat(row, chat_id))?;
    Ok(())
}

fn is_echo_message_run(row: &Value, chat_id: &str) -> bool {
    row_matches_chat(row, chat_id)
        && row
            .get("resultType")
            .or_else(|| row.get("result_type"))
            .and_then(Value::as_str)
            == Some("echo_message")
}

pub(crate) fn echo_messages(state: &AppState, method: &str, chat_id: &str) -> AppResult<Value> {
    match method {
        "GET" => {
            let rows = list_agent_runs_for_chat(state, chat_id)?
                .into_iter()
                .filter(|row| is_echo_message_run(row, chat_id))
                .collect::<Vec<_>>();
            Ok(Value::Array(rows))
        }
        "DELETE" => {
            let deleted = state
                .storage
                .delete_where_matching("agent-runs", |row| is_echo_message_run(row, chat_id))?;
            Ok(json!({ "deleted": deleted }))
        }
        _ => Err(AppError::new(
            "method_not_allowed",
            format!("Unsupported echo messages method: {method}"),
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn test_state(label: &str) -> AppState {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after epoch")
            .as_nanos();
        let path = std::env::temp_dir().join(format!(
            "marinara-agents-{label}-{}-{nonce}",
            std::process::id()
        ));
        if path.exists() {
            std::fs::remove_dir_all(&path).expect("stale temp dir should be removable");
        }
        AppState::from_data_dir(path, Vec::new()).expect("test app state should initialize")
    }

    #[test]
    fn built_in_catalog_has_expected_24_agents_and_defaults() {
        assert_eq!(BUILT_IN_AGENTS.len(), 24);
        assert!(is_built_in_agent_type("illustrator"));
        assert!(is_built_in_agent_type("music-dj"));
        assert!(is_built_in_agent_type("cyoa"));
        assert!(!is_built_in_agent_type("bogus-agent"));
        assert!(!is_built_in_agent_type("secret-plot-driver"));

        let music_def = built_in_agent_def("music-dj").expect("music-dj should exist");
        assert_eq!(music_def.name, "Music Player");
        assert!(!music_def.enabled_by_default);

        let world_settings = default_agent_settings("world-state");
        assert_eq!(world_settings["maxTokens"], 4096);
        assert_eq!(world_settings["injectAsSection"], true);
        assert_eq!(world_settings["enabledTools"], json!(["update_game_state"]));

        let kr_settings = default_agent_settings("knowledge-retrieval");
        assert_eq!(kr_settings["useChatActiveLorebooks"], true);
        assert_eq!(kr_settings["enabledTools"], json!(["search_lorebook"]));

        let combat_settings = default_agent_settings("combat");
        assert_eq!(
            combat_settings["enabledTools"],
            json!(["roll_dice", "update_game_state"])
        );
    }

    #[test]
    fn normalize_agent_read_redacts_legacy_spotify_tokens_and_renames_assistant_dj() {
        let mut row = json!({
            "id": "agent-dj",
            "type": "music-dj",
            "name": "Assistant DJ",
            "spotifyAccessToken": "secret-access",
            "settings": {
                "spotifyRefreshToken": "secret-refresh",
                "volume": 50
            }
        });

        normalize_agent_record_for_read(&mut row);

        assert_eq!(row["name"], "Music Player");
        assert!(row.get("spotifyAccessToken").is_none());
        assert!(row["settings"].get("spotifyRefreshToken").is_none());
        assert_eq!(row["settings"]["volume"], 50);
    }

    #[test]
    fn patch_and_toggle_built_in_agent_deep_merges_settings_and_preserves_type() {
        let state = test_state("patch-toggle");

        let created = patch_agent_type(
            &state,
            "illustrator",
            json!({
                "type": "hijacked",
                "settings": { "customFlag": true }
            }),
        )
        .expect("patch should create built-in agent");

        assert_eq!(created["type"], "illustrator");
        assert_eq!(created["enabled"], false);
        assert_eq!(created["settings"]["runInterval"], 5);
        assert_eq!(created["settings"]["maxTokens"], 4096);
        assert_eq!(created["settings"]["customFlag"], true);

        let toggled = toggle_agent_type(&state, "illustrator").expect("toggle should succeed");
        assert_eq!(toggled["enabled"], true);
        assert_eq!(toggled["settings"]["customFlag"], true);

        let toggled_again =
            toggle_agent_type(&state, "illustrator").expect("second toggle should succeed");
        assert_eq!(toggled_again["enabled"], false);
    }

    #[test]
    fn patch_merges_legacy_stringified_settings() {
        let state = test_state("string-settings");
        state
            .storage
            .upsert_with_id(
                "agents",
                "agent-music",
                json!({
                    "id": "agent-music",
                    "type": "music-dj",
                    "name": "Assistant DJ",
                    "enabled": false,
                    "settings": "{\"volume\":40}"
                }),
            )
            .expect("legacy agent row should write");

        let updated =
            patch_agent_type(&state, "music-dj", json!({ "settings": { "muted": true } }))
                .expect("patch should merge stringified settings");

        assert_eq!(updated["name"], "Music Player");
        assert_eq!(updated["settings"]["volume"], 40);
        assert_eq!(updated["settings"]["muted"], true);
        assert_eq!(updated["settings"]["maxTokens"], 4096);
    }

    #[test]
    fn cadence_status_tracks_assistant_messages_and_missing_last_message() {
        let state = test_state("cadence");
        let chat_id = "chat-cadence";

        // No runs yet -> runs on next assistant message.
        let initial =
            agent_cadence_status(&state, "illustrator", chat_id).expect("cadence should succeed");
        assert_eq!(initial["runInterval"], 5);
        assert_eq!(initial["lastSuccessfulRun"], Value::Null);
        assert_eq!(initial["assistantMessagesSinceLastRun"], Value::Null);
        assert_eq!(initial["remainingAssistantMessages"], 0);
        assert_eq!(initial["runsNextAssistantMessage"], true);
        assert_eq!(initial["lastRunMessageFound"], Value::Null);

        for (id, role, created_at) in [
            ("m1", "assistant", "2026-06-01T00:00:01Z"),
            ("m2", "user", "2026-06-01T00:00:02Z"),
            ("m3", "assistant", "2026-06-01T00:00:03Z"),
            ("m4", "assistant", "2026-06-01T00:00:04Z"),
        ] {
            state
                .storage
                .upsert_with_id(
                    "messages",
                    id,
                    json!({
                        "id": id,
                        "chatId": chat_id,
                        "role": role,
                        "content": id,
                        "createdAt": created_at,
                    }),
                )
                .expect("message should write");
        }

        state
            .storage
            .upsert_with_id(
                "agent-runs",
                "run-1",
                json!({
                    "id": "run-1",
                    "chatId": chat_id,
                    "agentConfigId": "builtin:illustrator",
                    "messageId": "m1",
                    "success": true,
                    "createdAt": "2026-06-01T00:00:01Z",
                }),
            )
            .expect("run should write");

        let mid =
            agent_cadence_status(&state, "illustrator", chat_id).expect("cadence should succeed");
        assert_eq!(mid["lastRunMessageFound"], true);
        assert_eq!(mid["assistantMessagesSinceLastRun"], 2);
        // runInterval 5 - (2 + 1) = 2 remaining
        assert_eq!(mid["remainingAssistantMessages"], 2);
        assert_eq!(mid["runsNextAssistantMessage"], false);

        // Point latest successful run at a missing message -> treated as due.
        state
            .storage
            .upsert_with_id(
                "agent-runs",
                "run-2",
                json!({
                    "id": "run-2",
                    "chatId": chat_id,
                    "agentConfigId": "builtin:illustrator",
                    "messageId": "deleted-msg",
                    "success": true,
                    "createdAt": "2026-06-01T00:00:05Z",
                }),
            )
            .expect("second run should write");

        let missing =
            agent_cadence_status(&state, "illustrator", chat_id).expect("cadence should succeed");
        assert_eq!(missing["lastRunMessageFound"], false);
        assert_eq!(missing["assistantMessagesSinceLastRun"], 5);
        assert_eq!(missing["remainingAssistantMessages"], 0);
        assert_eq!(missing["runsNextAssistantMessage"], true);
    }

    #[test]
    fn agent_memory_supports_get_patch_dedupe_clear_and_secret_plot_validation() {
        let state = test_state("memory");
        let chat_id = "chat-mem";

        let missing = agent_memory(&state, "GET", "world-state", chat_id, Value::Null)
            .expect_err("unconfigured agent GET should return not_found");
        assert_eq!(missing.code, "not_found");

        // Secret plot driver strict validation
        let empty_err = agent_memory(
            &state,
            "PATCH",
            "secret-plot-driver",
            chat_id,
            json!({ "patch": {} }),
        )
        .expect_err("empty secret plot patch should fail");
        assert_eq!(empty_err.code, "invalid_input");

        let unknown_err = agent_memory(
            &state,
            "PATCH",
            "secret-plot-driver",
            chat_id,
            json!({ "patch": { "unknownField": 123 } }),
        )
        .expect_err("unknown secret plot field should fail");
        assert_eq!(unknown_err.code, "invalid_input");

        let bad_pacing = agent_memory(
            &state,
            "PATCH",
            "secret-plot-driver",
            chat_id,
            json!({ "patch": { "pacing": "hyper" } }),
        )
        .expect_err("invalid pacing should fail");
        assert_eq!(bad_pacing.code, "invalid_input");

        let patched = agent_memory(
            &state,
            "PATCH",
            "secret-plot-driver",
            chat_id,
            json!({
                "patch": {
                    "overarchingArc": "  Uncover the sunken archive  ",
                    "sceneDirections": ["  Meet the ferryman  ", { "direction": "  Check the ledger ", "fulfilled": true }],
                    "recentlyFulfilled": ["  Found the key  "],
                    "staleDetected": false,
                    "pacing": "Building"
                }
            }),
        )
        .expect("valid secret plot patch should succeed");

        assert_eq!(
            patched["memory"]["overarchingArc"],
            "Uncover the sunken archive"
        );
        assert_eq!(
            patched["memory"]["sceneDirections"],
            json!(["Meet the ferryman", { "direction": "Check the ledger", "fulfilled": true }])
        );
        assert_eq!(
            patched["memory"]["recentlyFulfilled"],
            json!(["Found the key"])
        );
        assert_eq!(patched["memory"]["staleDetected"], false);
        assert_eq!(patched["memory"]["pacing"], "building");

        let fetched = agent_memory(&state, "GET", "secret-plot-driver", chat_id, Value::Null)
            .expect("GET should return patched memory");
        assert_eq!(
            fetched["memory"]["overarchingArc"],
            "Uncover the sunken archive"
        );

        // Duplicate row deduplication on PATCH
        let config_id = patched["agentConfigId"]
            .as_str()
            .expect("agentConfigId should exist")
            .to_string();
        state
            .storage
            .upsert_with_id(
                "agent-memory",
                "dup-row",
                json!({
                    "id": "dup-row",
                    "agentConfigId": config_id,
                    "chatId": chat_id,
                    "key": "pacing",
                    "value": "\"slow\""
                }),
            )
            .expect("duplicate row should write");

        agent_memory(
            &state,
            "PATCH",
            "secret-plot-driver",
            chat_id,
            json!({ "patch": { "pacing": "climactic" } }),
        )
        .expect("patch should deduplicate");

        let pacing_rows = state
            .storage
            .list("agent-memory")
            .expect("memory list should succeed")
            .into_iter()
            .filter(|row| row.get("key").and_then(Value::as_str) == Some("pacing"))
            .collect::<Vec<_>>();
        assert_eq!(pacing_rows.len(), 1);
        assert_eq!(pacing_rows[0]["value"], "climactic");

        // DELETE clears memory
        let cleared = agent_memory(&state, "DELETE", "secret-plot-driver", chat_id, Value::Null)
            .expect("DELETE should succeed");
        assert_eq!(cleared["deleted"], true);
        let after_clear = agent_memory(&state, "GET", "secret-plot-driver", chat_id, Value::Null)
            .expect("GET after clear should return empty map");
        assert_eq!(after_clear["memory"], json!({}));
    }

    #[test]
    fn clear_agent_runs_preserves_secret_plot_overarching_arc() {
        let state = test_state("clear-preserves-arc");
        let chat_id = "chat-arc";

        agent_memory(
            &state,
            "PATCH",
            "secret-plot-driver",
            chat_id,
            json!({
                "patch": {
                    "overarchingArc": "The lighthouse conspiracy",
                    "pacing": "exploration"
                }
            }),
        )
        .expect("secret plot memory should write");
        state
            .storage
            .upsert_with_id(
                "agent-runs",
                "run-1",
                json!({ "id": "run-1", "chatId": chat_id, "resultType": "echo_message" }),
            )
            .expect("run should write");

        let result =
            clear_agent_runs_and_memory_for_chat(&state, chat_id).expect("clear should succeed");
        assert_eq!(result["deletedRuns"], 1);
        assert_eq!(result["deletedMemory"], 2);
        assert_eq!(result["preservedSecretPlotArc"], true);

        let after = agent_memory(&state, "GET", "secret-plot-driver", chat_id, Value::Null)
            .expect("GET should return preserved arc");
        assert_eq!(
            after["memory"],
            json!({ "overarchingArc": "The lighthouse conspiracy" })
        );
    }

    #[test]
    fn echo_messages_get_and_delete_scope_to_echo_result_type() {
        let state = test_state("echo");
        let chat_id = "chat-echo";
        for (id, result_type) in [
            ("e1", "echo_message"),
            ("e2", "echo_message"),
            ("other", "continuity_check"),
        ] {
            state
                .storage
                .upsert_with_id(
                    "agent-runs",
                    id,
                    json!({ "id": id, "chatId": chat_id, "resultType": result_type }),
                )
                .expect("run should write");
        }

        let listed = echo_messages(&state, "GET", chat_id).expect("GET echo should succeed");
        assert_eq!(listed.as_array().expect("array").len(), 2);

        let deleted = echo_messages(&state, "DELETE", chat_id).expect("DELETE echo should succeed");
        assert_eq!(deleted["deleted"], 2);

        let remaining = list_agent_runs_for_chat(&state, chat_id).expect("list runs");
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0]["id"], "other");
    }
}
