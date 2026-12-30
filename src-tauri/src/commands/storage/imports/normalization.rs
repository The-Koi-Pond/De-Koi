use super::lorebook_normalization::lorebook_entry_count;
use serde_json::{json, Value};
use std::collections::HashSet;

pub(super) fn string_field(value: &Value, key: &str) -> String {
    value
        .get(key)
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string()
}

pub(super) fn string_array(value: Option<&Value>) -> Vec<String> {
    match value {
        Some(Value::Array(items)) => items
            .iter()
            .filter_map(Value::as_str)
            .map(ToOwned::to_owned)
            .collect(),
        Some(Value::String(raw)) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                return Vec::new();
            }
            if let Ok(Value::Array(items)) = serde_json::from_str::<Value>(trimmed) {
                return items
                    .iter()
                    .filter_map(Value::as_str)
                    .map(ToOwned::to_owned)
                    .collect();
            }
            vec![trimmed.to_string()]
        }
        _ => Vec::new(),
    }
}

pub(super) fn unique_nonempty_strings(values: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut result = Vec::new();
    for value in values {
        let trimmed = value.trim();
        if !trimmed.is_empty() && seen.insert(trimmed.to_string()) {
            result.push(trimmed.to_string());
        }
    }
    result
}

pub(super) fn first_string(values: Vec<Option<&Value>>) -> String {
    values
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::trim)
        .find(|value| !value.is_empty())
        .unwrap_or("")
        .to_string()
}

pub(super) fn source_character_data(payload: &Value) -> Value {
    let is_wrapped_spec = payload
        .get("spec")
        .and_then(Value::as_str)
        .is_some_and(|spec| matches!(spec, "chara_card_v2" | "chara_card_v3"));
    let is_character_type = payload
        .get("type")
        .and_then(Value::as_str)
        .is_some_and(|kind| kind == "character");
    if is_wrapped_spec || is_character_type {
        return payload
            .get("data")
            .filter(|value| value.is_object())
            .cloned()
            .unwrap_or_else(|| payload.clone());
    }
    payload.clone()
}

pub(super) fn embedded_lorebook(payload: &Value) -> Option<Value> {
    let wrapped = source_character_data(payload);
    let candidates = [
        payload.get("character_book"),
        wrapped.get("character_book"),
        payload
            .get("data")
            .and_then(|data| data.get("character_book")),
    ];
    let mut best: Option<(usize, Value)> = None;
    for candidate in candidates.into_iter().flatten() {
        if !candidate.is_object() {
            continue;
        }
        let count = lorebook_entry_count(candidate);
        if count > 0
            && best
                .as_ref()
                .is_none_or(|(best_count, _)| count > *best_count)
        {
            best = Some((count, candidate.clone()));
        }
    }
    best.map(|(_, book)| book)
}

pub(super) fn alt_descriptions(data: &Value) -> Value {
    let extensions = data.get("extensions");
    for candidate in [
        extensions.and_then(|ext| ext.get("altDescriptions")),
        extensions.and_then(|ext| ext.get("alt_descriptions")),
        data.get("altDescriptions"),
        data.get("alternate_descriptions"),
    ] {
        if let Some(array) = candidate.filter(|value| value.is_array()) {
            return array.clone();
        }
    }
    json!([])
}

pub(super) fn strip_stale_embedded_lorebook_pointer(data: &mut Value) {
    if let Some(embedded) = data
        .pointer_mut("/extensions/importMetadata/embeddedLorebook")
        .and_then(Value::as_object_mut)
    {
        embedded.remove("lorebookId");
    }
}

pub(super) fn character_import_extensions(
    payload: &Value,
    data: &Value,
    embedded: Option<&Value>,
) -> Value {
    let mut extensions = data
        .get("extensions")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();

    if let Some(public_profile) = extensions
        .get_mut("publicProfile")
        .and_then(Value::as_object_mut)
    {
        let sanitized_banner = public_profile
            .get("bannerImage")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|banner| {
                let lower = banner.to_ascii_lowercase();
                lower.starts_with("data:image/")
                    || ((lower.starts_with("http://") || lower.starts_with("https://"))
                        && marinara_security::is_allowed_outbound_url(banner, false))
            })
            .map(ToOwned::to_owned);
        match sanitized_banner {
            Some(banner) => {
                public_profile.insert("bannerImage".to_string(), Value::String(banner));
            }
            None => {
                public_profile.remove("bannerImage");
            }
        }
    }

    extensions.insert("altDescriptions".to_string(), alt_descriptions(data));

    if let Some(source) = payload
        .get("_botBrowserSource")
        .or_else(|| data.get("_botBrowserSource"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        extensions.insert(
            "botBrowserSource".to_string(),
            Value::String(source.to_string()),
        );
    }

    let spec = first_string(vec![payload.get("spec")]);
    let spec = if spec.is_empty() {
        "chara_card_v2".to_string()
    } else {
        spec
    };
    let spec_version = first_string(vec![
        payload.get("spec_version"),
        payload.get("specVersion"),
    ]);
    let spec_version = if spec_version.is_empty() {
        "2.0".to_string()
    } else {
        spec_version
    };
    let format = first_string(vec![payload.get("format"), payload.get("spec")]);
    let format = if format.is_empty() {
        "chara_card_v2".to_string()
    } else {
        format
    };

    let mut import_metadata = extensions
        .get("importMetadata")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    import_metadata.insert(
        "card".to_string(),
        json!({
            "spec": spec,
            "specVersion": spec_version,
            "format": format,
        }),
    );
    if let Some(book) = embedded {
        import_metadata.insert(
            "embeddedLorebook".to_string(),
            json!({
                "hasEmbeddedLorebook": true,
                "entries": lorebook_entry_count(book),
            }),
        );
    }
    extensions.insert("importMetadata".to_string(), Value::Object(import_metadata));

    Value::Object(extensions)
}

pub(super) fn normalize_character_data(
    payload: &Value,
    tag_mode: &str,
    existing_tags: impl IntoIterator<Item = impl AsRef<str>>,
) -> Value {
    let data = source_character_data(payload);
    let embedded = embedded_lorebook(payload);

    let raw_tags = unique_nonempty_strings(string_array(
        data.get("tags").or_else(|| payload.get("tags")),
    ));
    let tags: Vec<String> = match tag_mode {
        "none" => Vec::new(),
        "existing" => {
            let allowed: HashSet<String> = existing_tags
                .into_iter()
                .map(|tag| tag.as_ref().trim().to_ascii_lowercase())
                .filter(|tag| !tag.is_empty())
                .collect();
            raw_tags
                .into_iter()
                .filter(|tag| allowed.contains(&tag.to_ascii_lowercase()))
                .collect()
        }
        _ => raw_tags,
    };

    let name = first_string(vec![
        data.get("name"),
        data.get("char_name"),
        payload.get("name"),
        payload.get("char_name"),
    ]);
    let name = if name.is_empty() {
        "Imported Character".to_string()
    } else {
        name
    };

    let character_version = first_string(vec![
        data.get("character_version"),
        data.get("characterVersion"),
        payload.get("character_version"),
        payload.get("characterVersion"),
    ]);
    let character_version = if character_version.is_empty() {
        "1.0".to_string()
    } else {
        character_version
    };

    let alternate_greetings = string_array(
        data.get("alternate_greetings")
            .filter(|value| !value.is_null())
            .or_else(|| data.get("alternateGreetings"))
            .or_else(|| payload.get("alternate_greetings"))
            .or_else(|| payload.get("alternateGreetings")),
    );

    let extensions = character_import_extensions(payload, &data, embedded.as_ref());

    let mut normalized = json!({
        "name": name,
        "description": first_string(vec![
            data.get("description"),
            data.get("char_persona"),
            payload.get("description"),
            payload.get("char_persona"),
        ]),
        "personality": first_string(vec![
            data.get("personality"),
            payload.get("personality"),
        ]),
        "scenario": first_string(vec![
            data.get("scenario"),
            data.get("world_scenario"),
            payload.get("scenario"),
            payload.get("world_scenario"),
        ]),
        "first_mes": first_string(vec![
            data.get("first_mes"),
            data.get("firstMessage"),
            data.get("char_greeting"),
            payload.get("first_mes"),
            payload.get("firstMessage"),
            payload.get("char_greeting"),
        ]),
        "mes_example": first_string(vec![
            data.get("mes_example"),
            data.get("exampleMessage"),
            data.get("example_dialogue"),
            payload.get("mes_example"),
            payload.get("exampleMessage"),
            payload.get("example_dialogue"),
        ]),
        "creator_notes": first_string(vec![
            data.get("creator_notes"),
            data.get("creatorNotes"),
            payload.get("creator_notes"),
            payload.get("creatorNotes"),
        ]),
        "system_prompt": first_string(vec![
            data.get("system_prompt"),
            data.get("systemPrompt"),
            payload.get("system_prompt"),
            payload.get("systemPrompt"),
        ]),
        "post_history_instructions": first_string(vec![
            data.get("post_history_instructions"),
            data.get("postHistoryInstructions"),
            payload.get("post_history_instructions"),
            payload.get("postHistoryInstructions"),
        ]),
        "tags": tags,
        "creator": first_string(vec![data.get("creator"), payload.get("creator")]),
        "character_version": character_version,
        "alternate_greetings": alternate_greetings,
        "extensions": extensions,
        "character_book": embedded.unwrap_or(Value::Null),
    });
    strip_stale_embedded_lorebook_pointer(&mut normalized);
    normalized
}

pub(super) fn number(value: Option<&Value>, fallback: i64) -> i64 {
    match value {
        Some(Value::Number(num)) => num
            .as_i64()
            .or_else(|| {
                num.as_f64()
                    .filter(|n| n.is_finite())
                    .map(|n| n.round() as i64)
            })
            .unwrap_or(fallback),
        Some(Value::String(raw)) => {
            let trimmed = raw.trim();
            trimmed
                .parse::<i64>()
                .ok()
                .or_else(|| {
                    trimmed
                        .parse::<f64>()
                        .ok()
                        .filter(|n| n.is_finite())
                        .map(|n| n.round() as i64)
                })
                .unwrap_or(fallback)
        }
        _ => fallback,
    }
}

pub(super) fn optional_number(value: Option<&Value>) -> Value {
    match value {
        Some(Value::Number(num)) => {
            if let Some(int_val) = num.as_i64() {
                json!(int_val)
            } else if let Some(float_val) = num.as_f64().filter(|n| n.is_finite()) {
                json!(float_val)
            } else {
                Value::Null
            }
        }
        Some(Value::String(raw)) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                Value::Null
            } else if let Ok(int_val) = trimmed.parse::<i64>() {
                json!(int_val)
            } else if let Some(float_val) = trimmed.parse::<f64>().ok().filter(|n| n.is_finite()) {
                json!(float_val)
            } else {
                Value::Null
            }
        }
        _ => Value::Null,
    }
}

pub(super) fn bool_field(value: Option<&Value>, fallback: bool) -> bool {
    match value {
        Some(Value::Bool(flag)) => *flag,
        Some(Value::Number(num)) => num
            .as_i64()
            .map(|n| n != 0)
            .or_else(|| num.as_f64().map(|n| n != 0.0))
            .unwrap_or(fallback),
        Some(Value::String(raw)) => match raw.trim().to_ascii_lowercase().as_str() {
            "true" | "1" | "yes" | "on" => true,
            "false" | "0" | "no" | "off" => false,
            _ => fallback,
        },
        _ => fallback,
    }
}
