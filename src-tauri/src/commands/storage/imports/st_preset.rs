use super::rollback::created_record_id;
use super::timestamps::apply_timestamp_overrides;
use crate::state::AppState;
use crate::storage_commands::prompts::persist_prepared_prompt_tree;
use crate::storage_commands::shared::{prepare_created_record, with_entity_defaults};
use marinara_core::{AppError, AppResult};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};

const GROUP_OPEN_CHARS: &[char] = &['┌', '┎', '⌈', '⌜'];
const GROUP_CLOSE_CHARS: &[char] = &['└', '┖', '⌊', '⌞'];
const BOX_DRAWING_TRIM_CHARS: &[char] = &[
    '┌', '┎', '⌈', '⌜', '└', '┖', '⌊', '⌞', '─', '━', '═', '│', '┃', '┐', '┒', '⌉', '⌝', '┘', '┚',
    '⌋', '⌟', '├', '┤', '┬', '┴', '┼', '╭', '╮', '╯', '╰',
];

const VALID_REASONING_EFFORTS: &[&str] = &[
    "none", "minimal", "low", "medium", "high", "xhigh", "maximum",
];

fn first_number(raw: &Value, keys: &[&str]) -> Option<f64> {
    for key in keys {
        let Some(value) = raw.get(*key) else {
            continue;
        };
        if let Some(number) = value.as_f64().filter(|number| number.is_finite()) {
            return Some(number);
        }
    }
    None
}

fn first_bool(raw: &Value, keys: &[&str], default: bool) -> bool {
    for key in keys {
        if let Some(value) = raw.get(*key).and_then(Value::as_bool) {
            return value;
        }
    }
    default
}

fn first_string_value<'a>(raw: &'a Value, keys: &[&str]) -> Option<&'a str> {
    for key in keys {
        if let Some(value) = raw.get(*key).and_then(Value::as_str) {
            return Some(value);
        }
    }
    None
}

fn readme_comment_name(prompts: &[Value]) -> Option<String> {
    for prompt in prompts {
        let is_readme = [
            prompt.get("name").and_then(Value::as_str),
            prompt.get("identifier").and_then(Value::as_str),
        ]
        .into_iter()
        .flatten()
        .any(|label| {
            let lower = label.to_ascii_lowercase();
            lower.contains("read-me") || lower.contains("readme")
        });
        if !is_readme {
            continue;
        }
        let Some(content) = prompt.get("content").and_then(Value::as_str) else {
            continue;
        };
        for line in content.lines() {
            let trimmed = line.trim();
            if let Some(rest) = trimmed.strip_prefix("{{//") {
                let cleaned = rest.trim_end_matches("}}").trim();
                if !cleaned.is_empty() {
                    return Some(cleaned.to_string());
                }
            }
        }
    }
    None
}

fn resolve_preset_name(raw: &Value, prompts: &[Value], file_name: Option<&str>) -> String {
    let base = raw
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
        .or_else(|| readme_comment_name(prompts))
        .or_else(|| {
            file_name
                .map(str::trim)
                .map(|name| {
                    name.strip_suffix(".json")
                        .or_else(|| name.strip_suffix(".JSON"))
                        .unwrap_or(name)
                        .trim()
                })
                .filter(|value| !value.is_empty())
                .map(ToOwned::to_owned)
        })
        .unwrap_or_else(|| "SillyTavern Preset".to_string());
    format!("Imported: {base}")
}

fn humanize_variable_label(name: &str) -> String {
    let spaced = name.replace(['_', '-'], " ");
    let trimmed = spaced.trim();
    if trimmed.is_empty() {
        name.to_string()
    } else {
        trimmed.to_string()
    }
}

fn extract_variable_groups(prompts: &[Value]) -> Vec<Value> {
    let mut order: Vec<String> = Vec::new();
    let mut options_by_var: HashMap<String, Vec<(String, String)>> = HashMap::new();

    for prompt in prompts {
        let Some(content) = prompt.get("content").and_then(Value::as_str) else {
            continue;
        };
        let prompt_name = prompt
            .get("name")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("");
        let lower = content.to_ascii_lowercase();
        let mut search_from = 0usize;
        while let Some(rel) = lower[search_from..].find("{{setvar::") {
            let start = search_from + rel + "{{setvar::".len();
            let Some(end_rel) = content[start..].find("}}") else {
                break;
            };
            let body = &content[start..start + end_rel];
            search_from = start + end_rel + 2;
            let Some((raw_name, raw_value)) = body.split_once("::") else {
                continue;
            };
            let var_name = raw_name.trim();
            let var_value = raw_value.trim();
            if var_name.is_empty() {
                continue;
            }
            let entry = options_by_var
                .entry(var_name.to_string())
                .or_insert_with(|| {
                    order.push(var_name.to_string());
                    Vec::new()
                });
            if !entry.iter().any(|(_, existing)| existing == var_value) {
                let label = if !var_value.is_empty() {
                    var_value.to_string()
                } else if !prompt_name.is_empty() {
                    prompt_name.to_string()
                } else {
                    "(empty)".to_string()
                };
                entry.push((label, var_value.to_string()));
            }
        }
    }

    order
        .into_iter()
        .filter_map(|name| {
            let options = options_by_var.remove(&name)?;
            if options.is_empty() {
                return None;
            }
            let option_values = options
                .into_iter()
                .map(|(label, value)| json!({ "label": label, "value": value }))
                .collect::<Vec<_>>();
            Some(json!({
                "name": name,
                "label": humanize_variable_label(&name),
                "options": option_values,
            }))
        })
        .collect()
}

fn ordered_prompts<'a>(raw: &'a Value, prompts: &'a [Value]) -> Vec<(&'a Value, bool)> {
    let prompt_order_entry =
        raw.get("prompt_order")
            .and_then(Value::as_array)
            .and_then(|entries| {
                entries
                    .iter()
                    .find(|entry| {
                        entry.get("character_id").and_then(|id| {
                            id.as_i64()
                                .or_else(|| id.as_str().and_then(|raw| raw.trim().parse().ok()))
                        }) == Some(100001)
                    })
                    .or_else(|| entries.first())
            });

    let Some(order_items) = prompt_order_entry
        .and_then(|entry| entry.get("order"))
        .and_then(Value::as_array)
        .filter(|items| !items.is_empty())
    else {
        return prompts
            .iter()
            .map(|prompt| {
                let enabled = prompt
                    .get("enabled")
                    .and_then(Value::as_bool)
                    .unwrap_or(true);
                (prompt, enabled)
            })
            .collect();
    };

    let mut by_identifier: HashMap<&str, &Value> = HashMap::new();
    for prompt in prompts {
        if let Some(identifier) = prompt
            .get("identifier")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            by_identifier.entry(identifier).or_insert(prompt);
        }
    }

    let mut ordered = Vec::new();
    for item in order_items {
        let Some(identifier) = item
            .get("identifier")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
        else {
            continue;
        };
        let Some(prompt) = by_identifier.get(identifier).copied() else {
            continue;
        };
        let enabled = item
            .get("enabled")
            .and_then(Value::as_bool)
            .or_else(|| prompt.get("enabled").and_then(Value::as_bool))
            .unwrap_or(true);
        ordered.push((prompt, enabled));
    }
    ordered
}

fn clean_box_group_name(name: &str) -> String {
    let cleaned = name
        .trim()
        .trim_matches(|ch: char| ch.is_whitespace() || BOX_DRAWING_TRIM_CHARS.contains(&ch))
        .trim();
    if cleaned.is_empty() {
        "Group".to_string()
    } else {
        cleaned.to_string()
    }
}

fn st_marker_mapping(identifier: &str) -> Option<(&'static str, &'static str)> {
    match identifier {
        "chatHistory" => Some(("chat_history", "Chat History")),
        "charDescription" | "charPersonality" | "scenario" | "enhanceDefinitions" => {
            Some(("character", "Character Info"))
        }
        "personaDescription" => Some(("persona", "Persona")),
        "worldInfoBefore" | "worldInfoAfter" => Some(("lorebook", "World Info")),
        "dialogueExamples" => Some(("dialogue_examples", "Chat Examples")),
        _ => None,
    }
}

fn normalize_section_role(prompt: &Value) -> &'static str {
    match prompt
        .get("role")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("system")
        .to_ascii_lowercase()
        .as_str()
    {
        "user" => "user",
        "assistant" => "assistant",
        _ => "system",
    }
}

fn normalize_injection_position(prompt: &Value) -> &'static str {
    match prompt.get("injection_position") {
        Some(Value::Number(number)) if number.as_i64() == Some(1) => "depth",
        Some(Value::String(raw))
            if raw.trim().eq_ignore_ascii_case("depth") || raw.trim() == "1" =>
        {
            "depth"
        }
        _ => "ordered",
    }
}

fn map_sampling_parameters(raw: &Value) -> Value {
    let temperature = first_number(raw, &["temperature"])
        .unwrap_or(1.0)
        .clamp(0.0, 2.0);
    let raw_top_p = first_number(raw, &["top_p", "topP"]).unwrap_or(1.0);
    let top_p = if raw_top_p <= 0.0 {
        1.0
    } else {
        raw_top_p.min(1.0)
    };
    let top_k = first_number(raw, &["top_k", "topK"])
        .map(|value| (value.round() as i64).max(0))
        .unwrap_or(0);
    let min_p = first_number(raw, &["min_p", "minP"])
        .unwrap_or(0.0)
        .clamp(0.0, 1.0);
    let max_tokens = first_number(raw, &["openai_max_tokens", "max_tokens", "maxTokens"])
        .map(|value| (value.round() as i64).max(1))
        .unwrap_or(4096);
    let max_context = first_number(raw, &["openai_max_context", "max_context", "maxContext"])
        .map(|value| (value.round() as i64).max(1))
        .unwrap_or(128000);
    let frequency_penalty = first_number(raw, &["frequency_penalty", "frequencyPenalty"])
        .unwrap_or(0.0)
        .clamp(-2.0, 2.0);
    let presence_penalty = first_number(raw, &["presence_penalty", "presencePenalty"])
        .unwrap_or(0.0)
        .clamp(-2.0, 2.0);
    let reasoning_effort = first_string_value(raw, &["reasoning_effort", "reasoningEffort"])
        .map(|value| value.trim().to_ascii_lowercase())
        .filter(|value| value != "auto" && VALID_REASONING_EFFORTS.contains(&value.as_str()))
        .map(Value::String)
        .unwrap_or(Value::Null);
    let assistant_prefill = first_string_value(raw, &["assistant_prefill", "assistantPrefill"])
        .unwrap_or("")
        .to_string();
    let squash_system_messages = first_bool(
        raw,
        &["squash_system_messages", "squashSystemMessages"],
        true,
    );
    let show_thoughts = first_bool(raw, &["show_thoughts", "showThoughts"], true);

    let mut params = Map::new();
    params.insert("temperature".to_string(), json!(temperature));
    params.insert("topP".to_string(), json!(top_p));
    params.insert("topK".to_string(), json!(top_k));
    params.insert("minP".to_string(), json!(min_p));
    params.insert("maxTokens".to_string(), json!(max_tokens));
    params.insert("maxContext".to_string(), json!(max_context));
    params.insert("frequencyPenalty".to_string(), json!(frequency_penalty));
    params.insert("presencePenalty".to_string(), json!(presence_penalty));
    params.insert("reasoningEffort".to_string(), reasoning_effort);
    params.insert("verbosity".to_string(), Value::Null);
    params.insert("serviceTier".to_string(), Value::Null);
    params.insert(
        "assistantPrefill".to_string(),
        Value::String(assistant_prefill),
    );
    if let Some(seed) = first_number(raw, &["seed"]) {
        let rounded = seed.round() as i64;
        if rounded >= 0 {
            params.insert("seed".to_string(), json!(rounded));
        }
    }
    params.insert("customParameters".to_string(), json!({}));
    params.insert(
        "squashSystemMessages".to_string(),
        Value::Bool(squash_system_messages),
    );
    params.insert("showThoughts".to_string(), Value::Bool(show_thoughts));
    params.insert("useMaxContext".to_string(), Value::Bool(false));
    params.insert("stopSequences".to_string(), json!([]));
    params.insert("strictRoleFormatting".to_string(), Value::Bool(true));
    params.insert("singleUserMessage".to_string(), Value::Bool(false));
    Value::Object(params)
}

pub(super) fn import_st_preset_payload(
    state: &AppState,
    raw: Value,
    file_name: Option<&str>,
) -> AppResult<Value> {
    if !raw.is_object() {
        return Err(AppError::invalid_input(
            "SillyTavern preset payload must be a JSON object",
        ));
    }

    let prompts = raw
        .get("prompts")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let name = resolve_preset_name(&raw, &prompts, file_name);
    let variable_groups = extract_variable_groups(&prompts);
    let parameters = map_sampling_parameters(&raw);

    let mut preset_map = Map::new();
    preset_map.insert("name".to_string(), Value::String(name));
    preset_map.insert(
        "description".to_string(),
        Value::String(
            raw.get("description")
                .and_then(Value::as_str)
                .unwrap_or("Imported from SillyTavern")
                .to_string(),
        ),
    );
    preset_map.insert("sectionOrder".to_string(), json!([]));
    preset_map.insert("groupOrder".to_string(), json!([]));
    preset_map.insert("variableOrder".to_string(), json!([]));
    preset_map.insert(
        "variableGroups".to_string(),
        Value::Array(variable_groups.clone()),
    );
    preset_map.insert("variableValues".to_string(), json!({}));
    preset_map.insert("parameters".to_string(), parameters);
    preset_map.insert("wrapFormat".to_string(), Value::String("xml".to_string()));
    preset_map.insert("defaultChoices".to_string(), json!({}));
    preset_map.insert("author".to_string(), Value::String(String::new()));
    preset_map.insert("folderId".to_string(), Value::Null);
    if let Some(is_default) = raw.get("isDefault") {
        preset_map.insert("isDefault".to_string(), is_default.clone());
    }
    if let Some(legacy_default) = raw.get("default") {
        preset_map.insert("default".to_string(), legacy_default.clone());
    }

    let preset = with_entity_defaults("prompts", Value::Object(preset_map))?;
    let mut preset = prepare_created_record(preset)?;
    apply_timestamp_overrides(&mut preset, &raw, &raw);
    let preset_id = created_record_id(&preset, "prompt preset")?;

    let ordered = ordered_prompts(&raw, &prompts);
    let mut group_stack: Vec<String> = Vec::new();
    let mut group_order: Vec<String> = Vec::new();
    let mut group_records: Vec<Value> = Vec::new();
    let mut section_order: Vec<String> = Vec::new();
    let mut section_records: Vec<Value> = Vec::new();
    let mut seen_markers: HashSet<&'static str> = HashSet::new();

    for (prompt, enabled) in ordered {
        let prompt_name = prompt.get("name").and_then(Value::as_str).unwrap_or("");
        let trimmed_name = prompt_name.trim();
        let content = prompt.get("content").and_then(Value::as_str).unwrap_or("");
        let first_char = trimmed_name.chars().next();

        if first_char.is_some_and(|ch| GROUP_OPEN_CHARS.contains(&ch)) {
            let parent_group_id = group_stack
                .last()
                .cloned()
                .map(Value::String)
                .unwrap_or(Value::Null);
            let group_record = prepare_created_record(json!({
                "presetId": preset_id,
                "name": clean_box_group_name(trimmed_name),
                "parentGroupId": parent_group_id,
                "order": (group_records.len() as i64) * 100,
                "enabled": enabled,
            }))?;
            let group_id = created_record_id(&group_record, "prompt group")?;
            group_stack.push(group_id.clone());
            group_order.push(group_id);
            group_records.push(group_record);
            if content.trim().is_empty() {
                continue;
            }
        } else if first_char.is_some_and(|ch| GROUP_CLOSE_CHARS.contains(&ch)) {
            group_stack.pop();
            if content.trim().is_empty() {
                continue;
            }
        }

        let identifier = prompt
            .get("identifier")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| format!("section_{}", section_records.len() + 1));
        let group_id = group_stack
            .last()
            .cloned()
            .map(Value::String)
            .unwrap_or(Value::Null);
        let forbid_overrides = prompt
            .get("forbid_overrides")
            .and_then(Value::as_bool)
            .unwrap_or(false);

        let section = if let Some((marker_type, default_name)) = st_marker_mapping(&identifier) {
            if !seen_markers.insert(marker_type) {
                continue;
            }
            prepare_created_record(json!({
                "presetId": preset_id,
                "identifier": marker_type,
                "name": default_name,
                "content": "",
                "role": "system",
                "enabled": enabled,
                "isMarker": true,
                "groupId": group_id,
                "markerConfig": { "type": marker_type },
                "injectionPosition": "ordered",
                "injectionDepth": 0,
                "injectionOrder": (section_records.len() as i64) * 100,
                "forbidOverrides": forbid_overrides,
            }))?
        } else {
            let section_name = if trimmed_name.is_empty() {
                identifier.clone()
            } else {
                trimmed_name.to_string()
            };
            let injection_depth = prompt
                .get("injection_depth")
                .and_then(Value::as_i64)
                .map(|depth| depth.max(0))
                .unwrap_or(0);
            let injection_order = prompt
                .get("injection_order")
                .and_then(Value::as_i64)
                .unwrap_or((section_records.len() as i64) * 100);
            prepare_created_record(json!({
                "presetId": preset_id,
                "identifier": identifier,
                "name": section_name,
                "content": content,
                "role": normalize_section_role(prompt),
                "enabled": enabled,
                "isMarker": false,
                "groupId": group_id,
                "markerConfig": Value::Null,
                "injectionPosition": normalize_injection_position(prompt),
                "injectionDepth": injection_depth,
                "injectionOrder": injection_order,
                "forbidOverrides": forbid_overrides,
            }))?
        };
        let section_id = created_record_id(&section, "prompt section")?;
        section_order.push(section_id);
        section_records.push(section);
    }

    if let Some(object) = preset.as_object_mut() {
        object.insert("groupOrder".to_string(), json!(group_order));
        object.insert("sectionOrder".to_string(), json!(section_order));
    }

    let groups_imported = group_records.len();
    let sections_imported = section_records.len();
    let preset =
        persist_prepared_prompt_tree(state, preset, group_records, section_records, Vec::new())?;

    Ok(json!({
        "success": true,
        "type": "st_preset",
        "presetId": preset_id,
        "id": preset_id,
        "sectionsImported": sections_imported,
        "groupsImported": groups_imported,
        "variableGroups": variable_groups,
        "preset": preset,
    }))
}
