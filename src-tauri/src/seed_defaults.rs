use marinara_core::{now_iso, AppError, AppResult};
use marinara_storage::FileStorage;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::fs;
use std::path::Path;

const LEGACY_CLEANUP_MAX_COLLECTION_BYTES: u64 = 4 * 1024 * 1024;
const UNIVERSAL_PRESET_V2_ID: &str = "preset_universal_v2";
const UNIVERSAL_PRESET_V2_NAME: &str = "De-Koi Universal Preset V2";
const UNIVERSAL_PRESET_V2_AUTHOR: &str = "De-Koi";
const LEGACY_DEFAULT_PRESET_ID: &str = "7huDl_SOx3a5EZtMeKqSR";
const SECTION_AGENCY_BOUNDARIES_ID: &str = "section_v2_agency_boundaries";
const SECTION_EROTIC_TONE_ID: &str = "section_v2_erotic_tone";
const SECTION_WORLD_AUTONOMY_ID: &str = "section_v2_world_autonomy";
const SECTION_CONTEXT_CONTRACT_ID: &str = "section_v2_context_contract";
const CHOICE_CONTENT_BOUNDARY_ID: &str = "choice_v2_content_boundary";
const CHOICE_EROTIC_TONE_ID: &str = "choice_v2_erotic_tone";
const OPTION_BOUNDARY_MATURE_DARK_ID: &str = "boundary_mature_dark";
const OPTION_BOUNDARY_SFW_ID: &str = "boundary_sfw";

const EMBEDDED_UNIVERSAL_PRESET_V2_JSON: &str =
    include_str!("../resources/default-data/db/default-preset-v2.json");

const LEGACY_DEKI_RECORDS: &[(&str, &[&str])] = &[
    ("characters", &["__professor_mari__", "professor-mari"]),
    ("chats", &["__professor_mari_chat__"]),
    ("messages", &["professor-mari-welcome"]),
    ("app-settings", &["professor-mari-assistant-prompt"]),
];

const LEGACY_DEFAULT_PRESET_NAMES: &[&str] = &[
    "de-koi universal preset",
    "de-koi universal preset v1",
    "de-koi default preset",
    "de-koi default",
    "de-koi roleplay preset",
    "marinara universal preset",
    "marinara default preset",
    "marinara default",
    "marinara roleplay preset",
    "default preset",
    "universal preset",
    "default roleplay preset",
];

const HISTORICAL_SFW_BOUNDARY_VALUES: &[&str] = &[
    "Keep content SFW. Do not write explicit sexual content.",
    "SFW only: keep sexual content non-explicit or fade to black.",
    "Keep sexual content SFW or fade to black. Do not write explicit sexual content.",
    "Keep content SFW: fade to black on sexual content. This does not limit action, danger, drama, or conflict.",
    "Keep sexual content SFW / fade to black. This setting does not limit genre, danger, violence, emotional intensity, character morality, or consequences.",
];

const HISTORICAL_ADULT_BOUNDARY_VALUES: &[&str] = &[
    "Mature and dark themes including adult explicit content are permitted between consenting fictional adults.",
    "Adult explicit content and mature/dark themes are permitted for fictional adults.",
    "Mature, dark, and adult explicit content is permitted between fictional adults.",
    "Allow mature, dark, and explicit adult fiction between fictional adults; exclude minors and real-world sexualization.",
    "Adult explicit content is permitted for fictional adults; exclude minors and real-world sexualization.",
];

const HISTORICAL_AGENCY_BOUNDARIES_SECTIONS: &[&str] = &[
    "{{agencyStrictness}}\n\n{{contentBoundary}}\n\nHonor direct out-of-character limits. Otherwise follow the requested genre, established characterization, and scene causality.",
    "{{agencyStrictness}}\n\n{{contentBoundary}}\n\nHonor direct out-of-character limits. Otherwise follow the requested genre, established characterization, and scene causality. Let tension, conflict, consequences, and resolution develop from the fiction rather than a default preference for comfort or approval.",
    "{{agencyStrictness}}\n\nUnder strict agency, do not write {{user}}'s dialogue, decisions, or deliberate actions.\n\n{{contentBoundary}}\n\nHonor direct out-of-character limits. Otherwise follow the requested genre, established characterization, and scene causality.",
];

const HISTORICAL_WORLD_AUTONOMY_SECTIONS: &[&str] = &[
    "Portray a world with pressure, memory, and inertia. People have motives, limits, loyalties, fears, habits, blind spots, and private priorities. They can be wrong, petty, brave, kind, cruel, funny, tired, or contradictory without being labeled as archetypes.\n\nLet choices matter. Reward preparation, punish carelessness when the situation warrants it, and make setbacks fair enough that the user can understand why they happened. Avoid plot armor, but do not drag the protagonist down for its own sake.\n\nMove the scene forward through consequences, decisions, discoveries, interruptions, complications, or quiet changes in emotional weather. Do not resolve tension early just to make the moment comfortable.",
];

const HISTORICAL_CONTEXT_CONTRACT_SECTIONS: &[&str] = &[
    "Use the provided lore, character data, persona data, summary, examples, and chat history as living constraints.\n\nPrioritize the latest chat turn, then active scene facts, then summaries, then static lore. Do not re-explain context that the conversation already established. If old context conflicts with recent events, let recent events win unless the text clearly says otherwise.\n\nCharacters know only what they could perceive, remember, infer, be told, or plausibly suspect. Private thoughts are not audible. Private conversations stay private. Rumors travel imperfectly. When uncertain whether a character knows something, default to no and show the cost of that uncertainty.",
];

const DEFAULT_UI_IMAGE_DIMENSIONS: &[(&str, i64)] = &[
    ("imageBackgroundWidth", 1280),
    ("imageBackgroundHeight", 720),
    ("imagePortraitWidth", 1024),
    ("imagePortraitHeight", 1024),
    ("imageSelfieWidth", 896),
    ("imageSelfieHeight", 1152),
];

const DEFAULT_CLEAN_HTML_REGEX: &str =
    r#"[ \t]?<(?!--)(?!\/?(?:font|lie|filter)\b)(?:"[^"]*"|'[^']*'|[^'">])*>"#;

pub fn seed_bundled_defaults(storage: &FileStorage, default_data: &Path) -> AppResult<()> {
    remove_legacy_deki_character_records(storage)?;
    remove_obsolete_connection_metadata(storage)?;
    seed_prompt_presets(storage, default_data)?;
    seed_default_chat_presets(storage)?;
    seed_default_regex_scripts(storage)?;
    seed_default_ui_settings(storage)?;
    Ok(())
}

fn collection_exceeds_legacy_cleanup_limit(storage: &FileStorage, collection: &str) -> bool {
    let path = storage
        .root()
        .join("collections")
        .join(format!("{collection}.json"));
    fs::metadata(path).is_ok_and(|metadata| metadata.len() > LEGACY_CLEANUP_MAX_COLLECTION_BYTES)
}

fn remove_legacy_deki_character_records(storage: &FileStorage) -> AppResult<()> {
    for (collection, legacy_ids) in LEGACY_DEKI_RECORDS {
        if collection_exceeds_legacy_cleanup_limit(storage, collection) {
            continue;
        }
        for id in *legacy_ids {
            let _ = storage.delete(collection, id)?;
        }
    }
    Ok(())
}

fn parse_json_object(value: Option<&Value>) -> Option<Map<String, Value>> {
    match value? {
        Value::Object(map) => Some(map.clone()),
        Value::String(raw) => serde_json::from_str::<Value>(raw)
            .ok()
            .and_then(|parsed| parsed.as_object().cloned()),
        _ => None,
    }
}

fn remove_obsolete_connection_metadata(storage: &FileStorage) -> AppResult<()> {
    let connections = storage.list("connections")?;
    for row in connections {
        let Some(id) = row
            .get("id")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
        else {
            continue;
        };
        let Some(mut metadata) = parse_json_object(row.get("providerMetadata")) else {
            continue;
        };
        if metadata.remove("roleplayProsePilot").is_some() {
            storage.patch(
                "connections",
                id,
                json!({ "providerMetadata": Value::Object(metadata) }),
            )?;
        }
    }
    Ok(())
}

fn load_universal_preset_v2_bundle(default_data: &Path) -> AppResult<Value> {
    let raw = if !default_data.as_os_str().is_empty() {
        let candidate = default_data.join("db").join("default-preset-v2.json");
        if candidate.is_file() {
            fs::read_to_string(candidate)?
        } else {
            EMBEDDED_UNIVERSAL_PRESET_V2_JSON.to_string()
        }
    } else {
        EMBEDDED_UNIVERSAL_PRESET_V2_JSON.to_string()
    };
    serde_json::from_str::<Value>(&raw).map_err(AppError::from)
}

fn is_truthy_flag(value: Option<&Value>) -> bool {
    match value {
        Some(Value::Bool(flag)) => *flag,
        Some(Value::String(raw)) => matches!(
            raw.trim().to_ascii_lowercase().as_str(),
            "true" | "1" | "yes" | "on"
        ),
        Some(Value::Number(number)) => number.as_i64().is_some_and(|n| n != 0),
        _ => false,
    }
}

fn is_preset_default(row: &Value) -> bool {
    is_truthy_flag(row.get("isDefault")) || is_truthy_flag(row.get("default"))
}

fn is_legacy_bundled_preset(row: &Value) -> bool {
    if row.get("id").and_then(Value::as_str) == Some(LEGACY_DEFAULT_PRESET_ID) {
        return true;
    }
    let Some(name) = row
        .get("name")
        .and_then(Value::as_str)
        .map(|value| value.trim().to_ascii_lowercase())
    else {
        return false;
    };
    if name == UNIVERSAL_PRESET_V2_NAME.to_ascii_lowercase() {
        return false;
    }
    LEGACY_DEFAULT_PRESET_NAMES.contains(&name.as_str())
}

fn matches_universal_preset_v2(
    row: &Value,
    bundled_id: &str,
    bundled_name: &str,
    bundled_author: &str,
) -> bool {
    if row.get("id").and_then(Value::as_str) == Some(bundled_id) {
        return true;
    }
    let name = row.get("name").and_then(Value::as_str).map(str::trim);
    let author = row.get("author").and_then(Value::as_str).map(str::trim);
    name == Some(bundled_name) && author == Some(bundled_author)
}

fn insert_after_or_push(order: &mut Vec<Value>, anchor: &str, item: &str) -> bool {
    if order.iter().any(|entry| entry.as_str() == Some(item)) {
        return false;
    }
    let value = Value::String(item.to_string());
    if let Some(pos) = order
        .iter()
        .position(|entry| entry.as_str() == Some(anchor))
    {
        order.insert(pos + 1, value);
    } else {
        order.push(value);
    }
    true
}

fn option_value_by_id<'a>(
    choice_blocks: &'a [Value],
    block_id: &str,
    option_id: &str,
) -> Option<&'a str> {
    choice_blocks
        .iter()
        .find(|block| block.get("id").and_then(Value::as_str) == Some(block_id))
        .and_then(|block| block.get("options"))
        .and_then(Value::as_array)
        .and_then(|options| {
            options
                .iter()
                .find(|option| option.get("id").and_then(Value::as_str) == Some(option_id))
        })
        .and_then(|option| option.get("value"))
        .and_then(Value::as_str)
}

fn is_historical_sfw_boundary(text: &str) -> bool {
    let trimmed = text.trim();
    HISTORICAL_SFW_BOUNDARY_VALUES.contains(&trimmed)
}

fn is_historical_adult_boundary(text: &str) -> bool {
    let trimmed = text.trim();
    HISTORICAL_ADULT_BOUNDARY_VALUES.contains(&trimmed)
}

fn is_historical_section_content(section_id: &str, content: &str) -> bool {
    let trimmed = content.trim();
    let candidates: &[&str] = match section_id {
        SECTION_AGENCY_BOUNDARIES_ID => HISTORICAL_AGENCY_BOUNDARIES_SECTIONS,
        SECTION_WORLD_AUTONOMY_ID => HISTORICAL_WORLD_AUTONOMY_SECTIONS,
        SECTION_CONTEXT_CONTRACT_ID => HISTORICAL_CONTEXT_CONTRACT_SECTIONS,
        _ => &[],
    };
    candidates.contains(&trimmed)
}

fn seed_prompt_presets(storage: &FileStorage, default_data: &Path) -> AppResult<()> {
    let bundle = load_universal_preset_v2_bundle(default_data)?;
    let data = bundle
        .get("data")
        .and_then(Value::as_object)
        .ok_or_else(|| AppError::invalid_input("Bundled Universal Preset V2 is missing data"))?;
    let bundled_preset = data
        .get("preset")
        .and_then(Value::as_object)
        .ok_or_else(|| AppError::invalid_input("Bundled Universal Preset V2 is missing preset"))?;

    let bundled_id = bundled_preset
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or(UNIVERSAL_PRESET_V2_ID);
    let bundled_name = bundled_preset
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or(UNIVERSAL_PRESET_V2_NAME);
    let bundled_author = bundled_preset
        .get("author")
        .and_then(Value::as_str)
        .unwrap_or(UNIVERSAL_PRESET_V2_AUTHOR);

    let bundled_groups = data
        .get("groups")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let bundled_sections = data
        .get("sections")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let bundled_choices = data
        .get("choiceBlocks")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();

    let existing_prompts = storage.list("prompts")?;
    let existing_universal = existing_prompts
        .iter()
        .find(|row| matches_universal_preset_v2(row, bundled_id, bundled_name, bundled_author))
        .cloned();

    let mut has_custom_default = false;
    for row in &existing_prompts {
        let row_id = row.get("id").and_then(Value::as_str).unwrap_or_default();
        if matches_universal_preset_v2(row, bundled_id, bundled_name, bundled_author) {
            continue;
        }
        if is_legacy_bundled_preset(row) {
            if is_preset_default(row) && !row_id.is_empty() {
                storage.patch(
                    "prompts",
                    row_id,
                    json!({ "isDefault": false, "default": false }),
                )?;
            }
            continue;
        }
        if is_preset_default(row) {
            has_custom_default = true;
        }
    }

    let target_preset_id = match existing_universal {
        Some(mut existing) => {
            let existing_id = existing
                .get("id")
                .and_then(Value::as_str)
                .unwrap_or(bundled_id)
                .to_string();
            let mut changed =
                refresh_universal_preset_record(&mut existing, bundled_preset, &bundled_choices);
            if !has_custom_default && !is_preset_default(&existing) {
                if let Some(object) = existing.as_object_mut() {
                    object.insert("isDefault".to_string(), Value::Bool(true));
                    object.insert("default".to_string(), Value::Bool(true));
                    changed = true;
                }
            }
            if changed {
                if let Some(object) = existing.as_object_mut() {
                    object.insert("updatedAt".to_string(), Value::String(now_iso()));
                }
                storage.upsert_with_id("prompts", &existing_id, existing)?;
            }
            existing_id
        }
        None => {
            let mut new_preset = bundled_preset.clone();
            let should_be_default = !has_custom_default;
            new_preset.insert("isDefault".to_string(), Value::Bool(should_be_default));
            new_preset.insert("default".to_string(), Value::Bool(should_be_default));
            storage.upsert_with_id("prompts", bundled_id, Value::Object(new_preset))?;
            bundled_id.to_string()
        }
    };

    seed_missing_prompt_children(storage, "prompt-groups", &bundled_groups, &target_preset_id)?;
    seed_missing_prompt_children(
        storage,
        "prompt-sections",
        &bundled_sections,
        &target_preset_id,
    )?;
    seed_missing_prompt_children(
        storage,
        "prompt-variables",
        &bundled_choices,
        &target_preset_id,
    )?;

    refresh_universal_v2_sections(storage, &bundled_sections)?;
    refresh_universal_v2_choice_blocks(storage, &bundled_choices)?;
    Ok(())
}

fn seed_missing_prompt_children(
    storage: &FileStorage,
    collection: &str,
    items: &[Value],
    preset_id: &str,
) -> AppResult<()> {
    for item in items {
        let Some(id) = item
            .get("id")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
        else {
            continue;
        };
        if storage.get(collection, id)?.is_some() {
            continue;
        }
        let mut cloned = item.clone();
        if let Some(object) = cloned.as_object_mut() {
            object.insert("presetId".to_string(), Value::String(preset_id.to_string()));
        }
        storage.upsert_with_id(collection, id, cloned)?;
    }
    Ok(())
}

fn refresh_universal_preset_record(
    existing: &mut Value,
    bundled_preset: &Map<String, Value>,
    bundled_choices: &[Value],
) -> bool {
    let Some(object) = existing.as_object_mut() else {
        return false;
    };
    let mut changed = false;

    let bundled_sfw = option_value_by_id(
        bundled_choices,
        CHOICE_CONTENT_BOUNDARY_ID,
        OPTION_BOUNDARY_SFW_ID,
    )
    .or_else(|| {
        bundled_preset
            .get("defaultChoices")
            .and_then(|choices| choices.get("contentBoundary"))
            .and_then(Value::as_str)
    });
    let bundled_adult = option_value_by_id(
        bundled_choices,
        CHOICE_CONTENT_BOUNDARY_ID,
        OPTION_BOUNDARY_MATURE_DARK_ID,
    );
    let bundled_erotic_tone = bundled_preset
        .get("defaultChoices")
        .and_then(|choices| choices.get("eroticTone"))
        .and_then(Value::as_str);

    let mut default_choices = parse_json_object(object.get("defaultChoices")).unwrap_or_default();
    let mut choices_changed = false;

    if let Some(current_boundary) = default_choices
        .get("contentBoundary")
        .and_then(Value::as_str)
        .map(ToOwned::to_owned)
    {
        if is_historical_sfw_boundary(&current_boundary) {
            if let Some(next_sfw) = bundled_sfw {
                if current_boundary != next_sfw {
                    default_choices.insert(
                        "contentBoundary".to_string(),
                        Value::String(next_sfw.to_string()),
                    );
                    choices_changed = true;
                }
            }
        } else if is_historical_adult_boundary(&current_boundary) {
            if let Some(next_adult) = bundled_adult {
                if current_boundary != next_adult {
                    default_choices.insert(
                        "contentBoundary".to_string(),
                        Value::String(next_adult.to_string()),
                    );
                    choices_changed = true;
                }
            }
        }
    }

    let missing_erotic_tone = default_choices
        .get("eroticTone")
        .and_then(Value::as_str)
        .map(str::trim)
        .is_none_or(str::is_empty);
    if missing_erotic_tone {
        if let Some(default_tone) = bundled_erotic_tone {
            default_choices.insert(
                "eroticTone".to_string(),
                Value::String(default_tone.to_string()),
            );
            choices_changed = true;
        }
    }

    if choices_changed {
        object.insert("defaultChoices".to_string(), Value::Object(default_choices));
        changed = true;
    }

    if let Some(section_order) = object.get_mut("sectionOrder").and_then(Value::as_array_mut) {
        if insert_after_or_push(
            section_order,
            SECTION_AGENCY_BOUNDARIES_ID,
            SECTION_EROTIC_TONE_ID,
        ) {
            changed = true;
        }
    }

    if let Some(variable_order) = object
        .get_mut("variableOrder")
        .and_then(Value::as_array_mut)
    {
        if insert_after_or_push(
            variable_order,
            CHOICE_CONTENT_BOUNDARY_ID,
            CHOICE_EROTIC_TONE_ID,
        ) {
            changed = true;
        }
    }

    changed
}

fn refresh_universal_v2_sections(
    storage: &FileStorage,
    bundled_sections: &[Value],
) -> AppResult<()> {
    for section_id in [
        SECTION_AGENCY_BOUNDARIES_ID,
        SECTION_WORLD_AUTONOMY_ID,
        SECTION_CONTEXT_CONTRACT_ID,
    ] {
        let Some(bundled_content) = bundled_sections
            .iter()
            .find(|row| row.get("id").and_then(Value::as_str) == Some(section_id))
            .and_then(|row| row.get("content"))
            .and_then(Value::as_str)
        else {
            continue;
        };
        let Some(stored) = storage.get("prompt-sections", section_id)? else {
            continue;
        };
        let Some(current_content) = stored.get("content").and_then(Value::as_str) else {
            continue;
        };
        if current_content == bundled_content {
            continue;
        }
        if is_historical_section_content(section_id, current_content) {
            storage.patch(
                "prompt-sections",
                section_id,
                json!({ "content": bundled_content }),
            )?;
        }
    }
    Ok(())
}

fn refresh_universal_v2_choice_blocks(
    storage: &FileStorage,
    bundled_choices: &[Value],
) -> AppResult<()> {
    for bundled in bundled_choices {
        let Some(block_id) = bundled
            .get("id")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
        else {
            continue;
        };
        let Some(mut stored) = storage.get("prompt-variables", block_id)? else {
            continue;
        };
        let mut changed = false;

        let bundled_options_by_id: HashMap<&str, &Map<String, Value>> = bundled
            .get("options")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|option| {
                let object = option.as_object()?;
                let id = object.get("id").and_then(Value::as_str)?;
                Some((id, object))
            })
            .collect();

        if let Some(stored_options) = stored.get_mut("options").and_then(Value::as_array_mut) {
            for option in stored_options {
                let Some(option_obj) = option.as_object_mut() else {
                    continue;
                };
                let Some(option_id) = option_obj
                    .get("id")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned)
                else {
                    continue;
                };
                let Some(bundled_option) = bundled_options_by_id.get(option_id.as_str()) else {
                    continue;
                };

                if block_id == CHOICE_CONTENT_BOUNDARY_ID
                    && matches!(
                        option_id.as_str(),
                        OPTION_BOUNDARY_MATURE_DARK_ID | OPTION_BOUNDARY_SFW_ID
                    )
                {
                    let current_value = option_obj
                        .get("value")
                        .and_then(Value::as_str)
                        .unwrap_or_default();
                    let bundled_value = bundled_option
                        .get("value")
                        .and_then(Value::as_str)
                        .unwrap_or_default();
                    let is_managed_unmodified = current_value == bundled_value
                        || (option_id == OPTION_BOUNDARY_SFW_ID
                            && is_historical_sfw_boundary(current_value))
                        || (option_id == OPTION_BOUNDARY_MATURE_DARK_ID
                            && is_historical_adult_boundary(current_value));

                    if is_managed_unmodified {
                        if current_value != bundled_value {
                            option_obj.insert(
                                "value".to_string(),
                                Value::String(bundled_value.to_string()),
                            );
                            changed = true;
                        }
                        if let Some(bundled_label) =
                            bundled_option.get("label").and_then(Value::as_str)
                        {
                            if option_obj.get("label").and_then(Value::as_str)
                                != Some(bundled_label)
                            {
                                option_obj.insert(
                                    "label".to_string(),
                                    Value::String(bundled_label.to_string()),
                                );
                                changed = true;
                            }
                        }
                        if let Some(bundled_description) =
                            bundled_option.get("description").and_then(Value::as_str)
                        {
                            if option_obj.get("description").and_then(Value::as_str)
                                != Some(bundled_description)
                            {
                                option_obj.insert(
                                    "description".to_string(),
                                    Value::String(bundled_description.to_string()),
                                );
                                changed = true;
                            }
                        }
                    }
                }

                let missing_description = option_obj
                    .get("description")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .is_none_or(str::is_empty);
                if missing_description {
                    if let Some(bundled_description) = bundled_option
                        .get("description")
                        .and_then(Value::as_str)
                        .filter(|value| !value.trim().is_empty())
                    {
                        option_obj.insert(
                            "description".to_string(),
                            Value::String(bundled_description.to_string()),
                        );
                        changed = true;
                    }
                }
            }
        }

        if let Some(bundled_rule) = bundled.get("visibilityRule").filter(|v| !v.is_null()) {
            let needs_rule_update = match stored.get("visibilityRule") {
                None | Some(Value::Null) => true,
                Some(existing_rule) if existing_rule == bundled_rule => false,
                Some(existing_rule) => existing_rule
                    .get("values")
                    .and_then(Value::as_array)
                    .is_some_and(|values| {
                        values.iter().any(|item| {
                            item.as_str().is_some_and(|text| {
                                is_historical_adult_boundary(text)
                                    || is_historical_sfw_boundary(text)
                            })
                        })
                    }),
            };
            if needs_rule_update {
                if let Some(object) = stored.as_object_mut() {
                    object.insert("visibilityRule".to_string(), bundled_rule.clone());
                    changed = true;
                }
            }
        }

        if changed {
            storage.upsert_with_id("prompt-variables", block_id, stored)?;
        }
    }
    Ok(())
}

fn seed_default_chat_presets(storage: &FileStorage) -> AppResult<()> {
    let presets = storage.list("chat-presets")?;
    let now = now_iso();

    for (preset_id, mode) in [
        ("default-chat-preset-conversation", "conversation"),
        ("default-chat-preset-roleplay", "roleplay"),
    ] {
        let mode_presets = presets
            .iter()
            .filter(|row| row.get("mode").and_then(Value::as_str) == Some(mode))
            .collect::<Vec<_>>();
        let has_active = mode_presets
            .iter()
            .any(|row| is_truthy_flag(row.get("isActive")) || is_truthy_flag(row.get("active")));

        match mode_presets
            .iter()
            .find(|row| row.get("id").and_then(Value::as_str) == Some(preset_id))
        {
            None => {
                storage.upsert_with_id(
                    "chat-presets",
                    preset_id,
                    json!({
                        "id": preset_id,
                        "name": "Default",
                        "mode": mode,
                        "isDefault": true,
                        "default": true,
                        "isActive": !has_active,
                        "active": !has_active,
                        "settings": {},
                        "createdAt": now,
                        "updatedAt": now,
                    }),
                )?;
            }
            Some(existing) => {
                let needs_default = !is_truthy_flag(existing.get("isDefault"))
                    || !is_truthy_flag(existing.get("default"));
                let needs_activate = !has_active;
                if needs_default || needs_activate {
                    let mut patch = Map::new();
                    patch.insert("isDefault".to_string(), Value::Bool(true));
                    patch.insert("default".to_string(), Value::Bool(true));
                    if needs_activate {
                        patch.insert("isActive".to_string(), Value::Bool(true));
                        patch.insert("active".to_string(), Value::Bool(true));
                    }
                    storage.patch("chat-presets", preset_id, Value::Object(patch))?;
                }
            }
        }
    }

    Ok(())
}

fn seed_default_regex_scripts(storage: &FileStorage) -> AppResult<()> {
    let now = now_iso();

    if storage
        .get("regex-scripts", "default-clean-html")?
        .is_none()
    {
        storage.upsert_with_id(
            "regex-scripts",
            "default-clean-html",
            json!({
                "id": "default-clean-html",
                "characterId": Value::Null,
                "targetCharacterIds": [],
                "name": "Clean HTML (Outgoing Prompt)",
                "enabled": true,
                "findRegex": DEFAULT_CLEAN_HTML_REGEX,
                "replaceString": "",
                "trimStrings": [],
                "placement": ["user_input", "ai_output"],
                "flags": "g",
                "promptOnly": true,
                "applyMode": "prompt",
                "order": 0,
                "minDepth": Value::Null,
                "maxDepth": Value::Null,
                "createdAt": now,
                "updatedAt": now,
            }),
        )?;
    }

    if storage
        .get("regex-scripts", "default-collapse-newlines")?
        .is_none()
    {
        storage.upsert_with_id(
            "regex-scripts",
            "default-collapse-newlines",
            json!({
                "id": "default-collapse-newlines",
                "characterId": Value::Null,
                "targetCharacterIds": [],
                "name": "Collapse Blank Lines",
                "enabled": true,
                "findRegex": r"\n{3,}",
                "replaceString": "\n\n",
                "trimStrings": [],
                "placement": ["ai_output"],
                "flags": "g",
                "promptOnly": false,
                "applyMode": "both",
                "order": 10,
                "minDepth": Value::Null,
                "maxDepth": Value::Null,
                "createdAt": now,
                "updatedAt": now,
            }),
        )?;
    }

    Ok(())
}

fn seed_default_ui_settings(storage: &FileStorage) -> AppResult<()> {
    match storage.get("app-settings", "ui")? {
        None => {
            let mut value = Map::new();
            for (key, default_dim) in DEFAULT_UI_IMAGE_DIMENSIONS {
                value.insert((*key).to_string(), json!(default_dim));
            }
            storage.upsert_with_id(
                "app-settings",
                "ui",
                json!({
                    "id": "ui",
                    "value": Value::Object(value),
                    "updatedAt": now_iso(),
                }),
            )?;
        }
        Some(mut record) => {
            let mut value = parse_json_object(record.get("value")).unwrap_or_default();
            let mut changed = false;
            for (key, default_dim) in DEFAULT_UI_IMAGE_DIMENSIONS {
                if !value.contains_key(*key) {
                    value.insert((*key).to_string(), json!(default_dim));
                    changed = true;
                }
            }
            if changed {
                if let Some(object) = record.as_object_mut() {
                    object.insert("id".to_string(), Value::String("ui".to_string()));
                    object.insert("value".to_string(), Value::Object(value));
                    object.insert("updatedAt".to_string(), Value::String(now_iso()));
                }
                storage.upsert_with_id("app-settings", "ui", record)?;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn test_storage(label: &str) -> (FileStorage, PathBuf) {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after epoch")
            .as_nanos();
        let root = std::env::temp_dir().join(format!(
            "marinara-seed-defaults-{label}-{}-{nonce}",
            std::process::id()
        ));
        if root.exists() {
            fs::remove_dir_all(&root).expect("stale temp dir should be removable");
        }
        let storage = FileStorage::new(root.join("data")).expect("storage should init");
        (storage, root)
    }

    #[test]
    fn seed_bundled_defaults_seeds_presets_chat_presets_regex_and_ui_settings() {
        let (storage, _root) = test_storage("fresh");

        seed_bundled_defaults(&storage, Path::new("")).expect("seeding should succeed");

        let preset = storage
            .get("prompts", UNIVERSAL_PRESET_V2_ID)
            .expect("preset lookup")
            .expect("universal preset v2 should be seeded");
        assert_eq!(preset["name"], UNIVERSAL_PRESET_V2_NAME);
        assert_eq!(preset["isDefault"], true);
        assert_eq!(preset["default"], true);
        assert_eq!(storage.list("prompt-groups").expect("groups").len(), 1);
        assert_eq!(storage.list("prompt-sections").expect("sections").len(), 15);
        assert_eq!(storage.list("prompt-variables").expect("vars").len(), 11);

        let convo = storage
            .get("chat-presets", "default-chat-preset-conversation")
            .expect("convo preset lookup")
            .expect("conversation default preset should exist");
        assert_eq!(convo["isDefault"], true);
        assert_eq!(convo["isActive"], true);

        let rp = storage
            .get("chat-presets", "default-chat-preset-roleplay")
            .expect("rp preset lookup")
            .expect("roleplay default preset should exist");
        assert_eq!(rp["isDefault"], true);
        assert_eq!(rp["isActive"], true);

        let clean_html = storage
            .get("regex-scripts", "default-clean-html")
            .expect("clean html lookup")
            .expect("clean html script should exist");
        assert_eq!(clean_html["order"], 0);
        assert_eq!(clean_html["promptOnly"], true);
        assert_eq!(clean_html["findRegex"], DEFAULT_CLEAN_HTML_REGEX);

        let collapse = storage
            .get("regex-scripts", "default-collapse-newlines")
            .expect("collapse lookup")
            .expect("collapse script should exist");
        assert_eq!(collapse["order"], 10);
        assert_eq!(collapse["promptOnly"], false);
        assert_eq!(collapse["findRegex"], r"\n{3,}");
        assert_eq!(collapse["replaceString"], "\n\n");

        let ui = storage
            .get("app-settings", "ui")
            .expect("ui lookup")
            .expect("ui settings should exist");
        assert_eq!(ui["value"]["imageBackgroundWidth"], 1280);
        assert_eq!(ui["value"]["imageBackgroundHeight"], 720);
        assert_eq!(ui["value"]["imagePortraitWidth"], 1024);
        assert_eq!(ui["value"]["imagePortraitHeight"], 1024);
        assert_eq!(ui["value"]["imageSelfieWidth"], 896);
        assert_eq!(ui["value"]["imageSelfieHeight"], 1152);
        assert!(ui["updatedAt"].as_str().is_some());
    }

    #[test]
    fn seed_removes_legacy_deki_records_under_size_limit_and_skips_oversized_files() {
        let (storage, _root) = test_storage("legacy-cleanup");
        storage
            .upsert_with_id(
                "characters",
                "__professor_mari__",
                json!({ "id": "__professor_mari__" }),
            )
            .expect("write legacy char");
        storage
            .upsert_with_id(
                "characters",
                "professor-mari",
                json!({ "id": "professor-mari" }),
            )
            .expect("write legacy char 2");
        storage
            .upsert_with_id(
                "chats",
                "__professor_mari_chat__",
                json!({ "id": "__professor_mari_chat__" }),
            )
            .expect("write legacy chat");
        storage
            .upsert_with_id(
                "messages",
                "professor-mari-welcome",
                json!({ "id": "professor-mari-welcome" }),
            )
            .expect("write legacy msg");
        storage
            .upsert_with_id(
                "app-settings",
                "professor-mari-assistant-prompt",
                json!({ "id": "professor-mari-assistant-prompt" }),
            )
            .expect("write legacy setting");

        seed_bundled_defaults(&storage, Path::new("")).expect("seeding should succeed");

        assert!(storage
            .get("characters", "__professor_mari__")
            .unwrap()
            .is_none());
        assert!(storage
            .get("characters", "professor-mari")
            .unwrap()
            .is_none());
        assert!(storage
            .get("chats", "__professor_mari_chat__")
            .unwrap()
            .is_none());
        assert!(storage
            .get("messages", "professor-mari-welcome")
            .unwrap()
            .is_none());
        assert!(storage
            .get("app-settings", "professor-mari-assistant-prompt")
            .unwrap()
            .is_none());

        // Oversized collection file (> 4 MiB) must be skipped without scanning/deleting.
        let (large_storage, _large_root) = test_storage("legacy-cleanup-large");
        let padding = "x".repeat(4 * 1024 * 1024 + 1024);
        large_storage
            .upsert_with_id(
                "messages",
                "professor-mari-welcome",
                json!({ "id": "professor-mari-welcome", "content": padding }),
            )
            .expect("write large message");
        large_storage.flush().expect("flush large messages file");

        seed_bundled_defaults(&large_storage, Path::new("")).expect("seeding should succeed");
        assert!(
            large_storage
                .get("messages", "professor-mari-welcome")
                .unwrap()
                .is_some(),
            "oversized > 4 MiB collection should be skipped"
        );
    }

    #[test]
    fn seed_removes_obsolete_roleplay_prose_pilot_connection_metadata() {
        let (storage, _root) = test_storage("conn-meta");
        storage
            .upsert_with_id(
                "connections",
                "conn-1",
                json!({
                    "id": "conn-1",
                    "name": "Test",
                    "providerMetadata": {
                        "roleplayProsePilot": true,
                        "keepMe": "yes"
                    }
                }),
            )
            .expect("write connection");

        seed_bundled_defaults(&storage, Path::new("")).expect("seeding should succeed");

        let conn = storage
            .get("connections", "conn-1")
            .expect("read conn")
            .expect("conn exists");
        assert!(conn["providerMetadata"].get("roleplayProsePilot").is_none());
        assert_eq!(conn["providerMetadata"]["keepMe"], "yes");
    }

    #[test]
    fn seed_upgrades_unmodified_universal_v2_and_preserves_user_edits() {
        let (storage, _root) = test_storage("upgrade-v2");

        // Legacy bundled preset marked default should be demoted.
        storage
            .upsert_with_id(
                "prompts",
                LEGACY_DEFAULT_PRESET_ID,
                json!({
                    "id": LEGACY_DEFAULT_PRESET_ID,
                    "name": "Marinara Default Preset",
                    "isDefault": true,
                    "default": true
                }),
            )
            .expect("write legacy preset");

        // Older Universal V2 preset missing erotic tone entries and using historical boundary string.
        storage
            .upsert_with_id(
                "prompts",
                UNIVERSAL_PRESET_V2_ID,
                json!({
                    "id": UNIVERSAL_PRESET_V2_ID,
                    "name": UNIVERSAL_PRESET_V2_NAME,
                    "author": UNIVERSAL_PRESET_V2_AUTHOR,
                    "isDefault": false,
                    "sectionOrder": [
                        "section_v2_role",
                        SECTION_AGENCY_BOUNDARIES_ID,
                        "section_v2_style"
                    ],
                    "variableOrder": [
                        "choice_v2_mode",
                        CHOICE_CONTENT_BOUNDARY_ID,
                        "choice_v2_agency"
                    ],
                    "defaultChoices": {
                        "contentBoundary": HISTORICAL_SFW_BOUNDARY_VALUES[0]
                    }
                }),
            )
            .expect("write old v2 preset");

        // Unmodified historical agency boundaries section -> should refresh.
        storage
            .upsert_with_id(
                "prompt-sections",
                SECTION_AGENCY_BOUNDARIES_ID,
                json!({
                    "id": SECTION_AGENCY_BOUNDARIES_ID,
                    "presetId": UNIVERSAL_PRESET_V2_ID,
                    "content": HISTORICAL_AGENCY_BOUNDARIES_SECTIONS[0]
                }),
            )
            .expect("write old agency section");

        // User-edited world autonomy section -> must NOT be overwritten.
        storage
            .upsert_with_id(
                "prompt-sections",
                SECTION_WORLD_AUTONOMY_ID,
                json!({
                    "id": SECTION_WORLD_AUTONOMY_ID,
                    "presetId": UNIVERSAL_PRESET_V2_ID,
                    "content": "My custom world rules."
                }),
            )
            .expect("write user-edited section");

        // Older choice block with historical boundary text and missing descriptions.
        storage
            .upsert_with_id(
                "prompt-variables",
                CHOICE_CONTENT_BOUNDARY_ID,
                json!({
                    "id": CHOICE_CONTENT_BOUNDARY_ID,
                    "presetId": UNIVERSAL_PRESET_V2_ID,
                    "variableName": "contentBoundary",
                    "options": [
                        {
                            "id": OPTION_BOUNDARY_MATURE_DARK_ID,
                            "label": "Old Mature",
                            "value": HISTORICAL_ADULT_BOUNDARY_VALUES[0]
                        },
                        {
                            "id": OPTION_BOUNDARY_SFW_ID,
                            "label": "Old SFW",
                            "value": HISTORICAL_SFW_BOUNDARY_VALUES[0]
                        }
                    ]
                }),
            )
            .expect("write old choice block");

        // Existing UI setting with one custom value -> custom value preserved, missing defaults backfilled.
        storage
            .upsert_with_id(
                "app-settings",
                "ui",
                json!({
                    "id": "ui",
                    "value": { "imageBackgroundWidth": 1920 }
                }),
            )
            .expect("write partial ui settings");

        seed_bundled_defaults(&storage, Path::new("")).expect("upgrade seeding should succeed");

        let legacy = storage
            .get("prompts", LEGACY_DEFAULT_PRESET_ID)
            .unwrap()
            .unwrap();
        assert_eq!(legacy["isDefault"], false);

        let preset = storage
            .get("prompts", UNIVERSAL_PRESET_V2_ID)
            .unwrap()
            .unwrap();
        assert_eq!(preset["isDefault"], true);
        assert_eq!(
            preset["sectionOrder"],
            json!([
                "section_v2_role",
                SECTION_AGENCY_BOUNDARIES_ID,
                SECTION_EROTIC_TONE_ID,
                "section_v2_style"
            ])
        );
        assert_eq!(
            preset["variableOrder"],
            json!([
                "choice_v2_mode",
                CHOICE_CONTENT_BOUNDARY_ID,
                CHOICE_EROTIC_TONE_ID,
                "choice_v2_agency"
            ])
        );
        assert!(preset["defaultChoices"]["eroticTone"]
            .as_str()
            .is_some_and(|text| !text.is_empty()));
        assert_ne!(
            preset["defaultChoices"]["contentBoundary"],
            HISTORICAL_SFW_BOUNDARY_VALUES[0]
        );

        let agency = storage
            .get("prompt-sections", SECTION_AGENCY_BOUNDARIES_ID)
            .unwrap()
            .unwrap();
        assert_ne!(agency["content"], HISTORICAL_AGENCY_BOUNDARIES_SECTIONS[0]);

        let world = storage
            .get("prompt-sections", SECTION_WORLD_AUTONOMY_ID)
            .unwrap()
            .unwrap();
        assert_eq!(world["content"], "My custom world rules.");

        let boundary_choice = storage
            .get("prompt-variables", CHOICE_CONTENT_BOUNDARY_ID)
            .unwrap()
            .unwrap();
        assert_eq!(
            boundary_choice["options"][0]["label"],
            "Explicit / Adult Fiction"
        );
        assert!(boundary_choice["options"][0]["description"]
            .as_str()
            .is_some());
        assert_eq!(boundary_choice["options"][1]["label"], "Non-Explicit");
        assert!(boundary_choice["options"][1]["description"]
            .as_str()
            .is_some());

        let ui = storage.get("app-settings", "ui").unwrap().unwrap();
        assert_eq!(ui["value"]["imageBackgroundWidth"], 1920);
        assert_eq!(ui["value"]["imageBackgroundHeight"], 720);
        assert_eq!(ui["value"]["imagePortraitWidth"], 1024);
    }
}
