use super::agents;
use super::chat_memory;
use super::game_state_snapshots;
use super::media_uploads::remove_managed_record_file;
use super::message_swipes as message_swipe_storage;
use super::shared::*;
use super::*;
use crate::builtins::is_protected_record;
use marinara_storage::AtomicCollectionRows;
use std::collections::{HashMap, HashSet};

pub(crate) fn messages_for_chat(state: &AppState, chat_id: &str) -> AppResult<Vec<Value>> {
    let mut rows = state.storage.list_messages_for_chat(chat_id)?;
    rows.sort_by(|a, b| {
        let a_time = a.get("createdAt").and_then(Value::as_str).unwrap_or("");
        let b_time = b.get("createdAt").and_then(Value::as_str).unwrap_or("");
        a_time.cmp(b_time)
    });
    message_swipe_storage::materialize_messages(state, &mut rows, true)?;
    Ok(rows)
}

const CROSS_CHAT_MAX_CANDIDATES: usize = 24;
const CROSS_CHAT_MAX_SECTIONS: usize = 6;
const CROSS_CHAT_MAX_MESSAGES_PER_CHAT: usize = 8;

fn chat_string<'a>(value: &'a Value, key: &str) -> &'a str {
    value
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or_default()
}

fn conversation_chat(chat: &Value) -> bool {
    let mode = chat_string(chat, "mode");
    let mode = if mode.is_empty() {
        chat_string(chat, "chatMode")
    } else {
        mode
    };
    mode.is_empty() || mode == "conversation"
}

fn chat_character_ids(chat: &Value) -> HashSet<&str> {
    let inactive = chat
        .get("metadata")
        .and_then(Value::as_object)
        .and_then(|metadata| metadata.get("inactiveCharacterIds"))
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::trim)
        .collect::<HashSet<_>>();
    chat.get("characterIds")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::trim)
        .filter(|id| !id.is_empty() && !inactive.contains(id))
        .collect()
}

fn chat_recency(chat: &Value) -> &str {
    for key in ["lastActivityAt", "updatedAt", "lastMessageAt", "createdAt"] {
        let value = chat_string(chat, key);
        if !value.is_empty() {
            return value;
        }
    }
    ""
}

fn compare_chat_recency(left: &Value, right: &Value) -> std::cmp::Ordering {
    chat_recency(left)
        .cmp(chat_recency(right))
        .then_with(|| chat_string(left, "id").cmp(chat_string(right, "id")))
}

fn compare_message_recency(left: &Value, right: &Value) -> std::cmp::Ordering {
    left.get("createdAt")
        .and_then(Value::as_str)
        .unwrap_or("")
        .cmp(right.get("createdAt").and_then(Value::as_str).unwrap_or(""))
        .then_with(|| {
            left.get("id")
                .and_then(Value::as_str)
                .unwrap_or("")
                .cmp(right.get("id").and_then(Value::as_str).unwrap_or(""))
        })
}

/// Retains the most recent rows without ever temporarily growing past `limit`.
/// Rows remain ordered oldest-to-newest, so the first row is the replacement threshold.
fn retain_most_recent(
    rows: &mut Vec<Value>,
    row: Value,
    limit: usize,
    compare: impl Fn(&Value, &Value) -> std::cmp::Ordering,
) {
    if rows.len() < limit {
        rows.push(row);
        rows.sort_by(compare);
        return;
    }
    if compare(&row, &rows[0]).is_gt() {
        rows[0] = row;
        rows.sort_by(compare);
    }
}

#[derive(Default)]
struct SiblingContextScanStats {
    chat_rows_examined: usize,
    message_rows_examined: usize,
    retained_candidate_peak: usize,
    retained_message_peak: usize,
}

fn bounded_positive(body: &Map<String, Value>, key: &str, maximum: usize) -> AppResult<usize> {
    let value = body
        .get(key)
        .and_then(Value::as_u64)
        .ok_or_else(|| AppError::invalid_input(format!("{key} must be a positive integer")))?
        as usize;
    if value == 0 || value > maximum {
        return Err(AppError::invalid_input(format!(
            "{key} must be between 1 and {maximum}"
        )));
    }
    Ok(value)
}

pub(crate) fn sibling_conversation_context(state: &AppState, body: Value) -> AppResult<Value> {
    sibling_conversation_context_with_stats(state, body).map(|(context, _)| context)
}

fn sibling_conversation_context_with_stats(
    state: &AppState,
    body: Value,
) -> AppResult<(Value, SiblingContextScanStats)> {
    let body = marinara_core::ensure_object(body)?;
    let chat_id = body
        .get("chatId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| AppError::invalid_input("chatId is required"))?;
    let character_ids = body
        .get("characterIds")
        .and_then(Value::as_array)
        .ok_or_else(|| AppError::invalid_input("characterIds must be an array"))?
        .iter()
        .filter_map(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .collect::<HashSet<_>>();
    if character_ids.is_empty() {
        return Ok((Value::Array(Vec::new()), SiblingContextScanStats::default()));
    }
    let candidate_limit = bounded_positive(&body, "candidateLimit", CROSS_CHAT_MAX_CANDIDATES)?;
    let max_chats = bounded_positive(&body, "maxChats", CROSS_CHAT_MAX_SECTIONS)?;
    let messages_per_chat =
        bounded_positive(&body, "messagesPerChat", CROSS_CHAT_MAX_MESSAGES_PER_CHAT)?;
    let mut scan = SiblingContextScanStats::default();
    let mut candidates = Vec::with_capacity(candidate_limit);
    // The JSON collection has no character/recency index, so an uncached read must
    // inspect each row. The storage visitor parses it one row at a time and this
    // owner retains only the bounded top-K candidates.
    state.storage.visit_collection_rows("chats", &mut |chat| {
        scan.chat_rows_examined += 1;
        if chat_string(chat, "id") == chat_id
            || !conversation_chat(chat)
            || !chat_character_ids(chat)
                .iter()
                .any(|id| character_ids.contains(id))
        {
            return Ok(());
        }
        retain_most_recent(
            &mut candidates,
            chat.clone(),
            candidate_limit,
            compare_chat_recency,
        );
        scan.retained_candidate_peak = scan.retained_candidate_peak.max(candidates.len());
        Ok(())
    })?;
    candidates.sort_by(|left, right| compare_chat_recency(right, left));
    let candidate_ids = candidates
        .iter()
        .map(|chat| chat_string(chat, "id").to_string())
        .filter(|id| !id.is_empty())
        .collect::<HashSet<_>>();
    let mut messages_by_chat = HashMap::<String, Vec<Value>>::new();
    state
        .storage
        .visit_collection_rows("messages", &mut |message| {
            scan.message_rows_examined += 1;
            let Some(message_chat_id) = message.get("chatId").and_then(Value::as_str) else {
                return Ok(());
            };
            if !candidate_ids.contains(message_chat_id) {
                return Ok(());
            }
            let rows = messages_by_chat
                .entry(message_chat_id.to_string())
                .or_default();
            retain_most_recent(
                rows,
                message.clone(),
                messages_per_chat,
                compare_message_recency,
            );
            scan.retained_message_peak = scan
                .retained_message_peak
                .max(messages_by_chat.values().map(Vec::len).sum());
            Ok(())
        })?;
    let mut messages = messages_by_chat.into_values().flatten().collect::<Vec<_>>();
    message_swipe_storage::materialize_messages(state, &mut messages, true)?;
    let mut messages_by_chat = HashMap::<String, Vec<Value>>::new();
    for message in messages {
        if let Some(message_chat_id) = message.get("chatId").and_then(Value::as_str) {
            messages_by_chat
                .entry(message_chat_id.to_string())
                .or_default()
                .push(message);
        }
    }
    let mut rows = Vec::new();
    for chat in candidates {
        if rows.len() >= max_chats {
            break;
        }
        let id = chat_string(&chat, "id");
        let messages = messages_by_chat.remove(id).unwrap_or_default();
        if messages.is_empty() {
            continue;
        }
        rows.push(json!({ "chat": chat, "messages": messages }));
    }
    Ok((Value::Array(rows), scan))
}

const PROMPT_SNAPSHOT_KEYS: [&str; 2] = [
    "generationPromptSnapshot",
    "generationPromptSnapshotsBySwipe",
];

/// Drop saved prompt snapshots from an `extra` object, returning the rewritten
/// object only when something was actually removed. Leaves every other field
/// (including legacy `cachedPrompt`) untouched.
pub(crate) fn strip_snapshot_from_extra(extra: Option<&Value>) -> Option<Value> {
    let object = json_object_value(extra)?;
    let mut next = object.as_object()?.clone();
    let mut changed = false;
    for key in PROMPT_SNAPSHOT_KEYS {
        if next.remove(key).is_some() {
            changed = true;
        }
    }
    changed.then_some(Value::Object(next))
}

/// Build targeted patches that clear prompt snapshots from a message and its
/// swipes. Legacy embedded swipes stay on the message row; migrated swipes are
/// patched directly in the sidecar collection.
fn strip_prompt_snapshot_patches(
    message: &Value,
    has_embedded_swipes: bool,
) -> (Option<Value>, Vec<(String, Value)>) {
    let mut message_patch = Map::new();
    if let Some(next_extra) = strip_snapshot_from_extra(message.get("extra")) {
        message_patch.insert("extra".to_string(), next_extra);
    }
    let mut sidecar_patches = Vec::new();
    if let Some(swipes) = message.get("swipes").and_then(Value::as_array) {
        if has_embedded_swipes {
            let mut next_swipes = swipes.clone();
            let mut swipes_changed = false;
            for swipe in next_swipes.iter_mut() {
                if let Some(next_extra) = strip_snapshot_from_extra(swipe.get("extra")) {
                    if let Some(object) = swipe.as_object_mut() {
                        object.insert("extra".to_string(), next_extra);
                        swipes_changed = true;
                    }
                }
            }
            if swipes_changed {
                message_patch.insert("swipes".to_string(), Value::Array(next_swipes));
            }
        } else {
            for swipe in swipes {
                let Some(next_extra) = strip_snapshot_from_extra(swipe.get("extra")) else {
                    continue;
                };
                let Some(id) = swipe.get("id").and_then(Value::as_str) else {
                    continue;
                };
                sidecar_patches.push((id.to_string(), json!({ "extra": next_extra })));
            }
        }
    }
    (
        (!message_patch.is_empty()).then_some(Value::Object(message_patch)),
        sidecar_patches,
    )
}

/// Evict saved prompt snapshots from older assistant messages, retaining only
/// the most recent `keep_last`. Mirrors v1.6.1, which kept `cachedPrompt` for
/// just the last 2 assistant messages to bound storage growth; the refactor
/// renamed the field to `generationPromptSnapshot` but never ported the
/// eviction, so native chats accumulate a full snapshot per message/swipe.
///
/// Non-destructive to every other field, including legacy `cachedPrompt` (so
/// imported v1.6.1 chats keep inspector fidelity via synthesis). Patches only
/// stale message rows and their swipe sidecars; it does not run a global swipe
/// migration or rewrite unrelated chat data.
pub(crate) fn evict_prompt_snapshots(
    state: &AppState,
    chat_id: &str,
    keep_last: usize,
) -> AppResult<Value> {
    state.with_message_mutations_lock(|| {
        let mut messages = state.storage.list_messages_for_chat(chat_id)?;
        let embedded_swipe_messages = messages
            .iter()
            .filter(|message| message.get("swipes").and_then(Value::as_array).is_some())
            .filter_map(|message| {
                message
                    .get("id")
                    .and_then(Value::as_str)
                    .map(str::to_string)
            })
            .collect::<HashSet<_>>();
        message_swipe_storage::materialize_messages(state, &mut messages, true)?;
        messages.sort_by(|a, b| {
            let a_time = a.get("createdAt").and_then(Value::as_str).unwrap_or("");
            let b_time = b.get("createdAt").and_then(Value::as_str).unwrap_or("");
            a_time.cmp(b_time).then_with(|| {
                let a_id = a.get("id").and_then(Value::as_str).unwrap_or("");
                let b_id = b.get("id").and_then(Value::as_str).unwrap_or("");
                a_id.cmp(b_id)
            })
        });
        let assistant_ids: Vec<String> = messages
            .iter()
            .filter(|message| message.get("role").and_then(Value::as_str) == Some("assistant"))
            .filter_map(|message| {
                message
                    .get("id")
                    .and_then(Value::as_str)
                    .map(str::to_string)
            })
            .collect();
        let stale_cutoff = assistant_ids.len().saturating_sub(keep_last);
        let stale: HashSet<&str> = assistant_ids[..stale_cutoff]
            .iter()
            .map(String::as_str)
            .collect();
        let mut message_patches = Vec::new();
        let mut sidecar_patches = Vec::new();
        let mut evicted: u64 = 0;
        for message in &messages {
            let Some(id) = message.get("id").and_then(Value::as_str) else {
                continue;
            };
            if !stale.contains(id) {
                continue;
            }
            let (message_patch, mut message_sidecar_patches) =
                strip_prompt_snapshot_patches(message, embedded_swipe_messages.contains(id));
            if message_patch.is_some() || !message_sidecar_patches.is_empty() {
                evicted += 1;
            }
            if let Some(patch) = message_patch {
                message_patches.push((id.to_string(), patch));
            }
            sidecar_patches.append(&mut message_sidecar_patches);
        }
        if !sidecar_patches.is_empty() {
            state
                .storage
                .patch_many(message_swipe_storage::COLLECTION, sidecar_patches)?;
        }
        if !message_patches.is_empty() {
            state.storage.patch_many("messages", message_patches)?;
        }
        Ok(json!({ "evicted": evicted }))
    })
}

fn active_swipe_index(message: &Value) -> i64 {
    swipe_index_value(message)
}

fn active_swipe_update_response(message: &Value) -> Value {
    let mut response = Map::new();
    for field in [
        "id",
        "content",
        "characterId",
        "activeSwipeIndex",
        "swipeCount",
        "extra",
        "updatedAt",
    ] {
        if let Some(value) = message.get(field) {
            response.insert(field.to_string(), value.clone());
        }
    }
    Value::Object(response)
}

fn prune_branch_summary_metadata(chat: &mut Value) {
    let Some(metadata) = chat.get_mut("metadata").and_then(Value::as_object_mut) else {
        return;
    };
    for key in ["summary", "summaryEntries", "daySummaries", "weekSummaries"] {
        metadata.remove(key);
    }
}

fn initialize_branch_display_name(chat: &mut Value) {
    let Some(object) = chat.as_object_mut() else {
        return;
    };
    let metadata = object
        .entry("metadata".to_string())
        .or_insert_with(|| Value::Object(Map::new()));
    if !metadata.is_object() {
        *metadata = Value::Object(Map::new());
    }
    let Some(metadata) = metadata.as_object_mut() else {
        return;
    };
    metadata.insert(
        "branchName".to_string(),
        Value::String("New Branch".to_string()),
    );
}

fn object_extra(value: Option<&Value>) -> Option<Value> {
    json_object_value(value)
}

fn preserve_active_swipe_extra(swipes: &mut [Value], active_index: usize, extra: Option<Value>) {
    let Some(extra) = swipe_scoped_extra(extra.as_ref()) else {
        return;
    };
    let Some(Value::Object(swipe)) = swipes.get_mut(active_index) else {
        return;
    };
    let merged = merge_active_swipe_extra(swipe.get("extra"), extra);
    swipe.insert("extra".to_string(), merged);
}

fn should_activate_new_swipe(body: &Value) -> bool {
    if let Some(activate) = body.get("activate").and_then(Value::as_bool) {
        return activate;
    }
    !body.get("silent").and_then(Value::as_bool).unwrap_or(false)
}

fn owned_message_chat_id(message: &Value, route_chat_id: &str) -> AppResult<String> {
    let message_chat_id = message
        .get("chatId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|id| !id.is_empty())
        .ok_or_else(|| AppError::invalid_input("Message is missing a chat id"))?;
    if message_chat_id != route_chat_id {
        return Err(AppError::invalid_input(
            "Message does not belong to the requested chat",
        ));
    }
    Ok(message_chat_id.to_string())
}

fn update_chat_metadata(
    state: &AppState,
    chat_id: &str,
    update: impl FnOnce(&mut Map<String, Value>),
) -> AppResult<Value> {
    let mut update = Some(update);
    state
        .storage
        .patch_if("chats", chat_id, |chat| {
            let mut metadata = metadata_map(&Value::Object(chat.clone()));
            let update = update.take().ok_or_else(|| {
                AppError::new("storage_error", "Chat metadata update already ran")
            })?;
            update(&mut metadata);
            chat.insert("metadata".to_string(), Value::Object(metadata));
            Ok(true)
        })?
        .ok_or_else(|| AppError::not_found(format!("chats/{chat_id} was not found")))
}

fn merge_chat_metadata(
    state: &AppState,
    chat_id: &str,
    patch: Map<String, Value>,
) -> AppResult<Value> {
    update_chat_metadata(state, chat_id, |metadata| {
        for (key, value) in patch {
            metadata.insert(key, value);
        }
    })
}

pub(crate) fn validate_summary_map_entries(
    field: &str,
    entries: &Map<String, Value>,
) -> AppResult<()> {
    for (entry_key, value) in entries {
        let entry = value.as_object().ok_or_else(|| {
            AppError::invalid_input(format!(
                "{field}.{entry_key} summary entry must be an object"
            ))
        })?;
        if !entry.get("summary").is_some_and(Value::is_string) {
            return Err(AppError::invalid_input(format!(
                "{field}.{entry_key}.summary must be a string"
            )));
        }
        let key_details = entry
            .get("keyDetails")
            .and_then(Value::as_array)
            .ok_or_else(|| {
                AppError::invalid_input(format!(
                    "{field}.{entry_key}.keyDetails must be an array of strings"
                ))
            })?;
        if !key_details.iter().all(Value::is_string) {
            return Err(AppError::invalid_input(format!(
                "{field}.{entry_key}.keyDetails must be an array of strings"
            )));
        }
    }
    Ok(())
}

pub(crate) fn patch_chat_summary_maps(
    state: &AppState,
    chat_id: &str,
    patch: Value,
) -> AppResult<Value> {
    const SUMMARY_MAP_FIELDS: [&str; 2] = ["daySummaries", "weekSummaries"];

    let patch = patch
        .as_object()
        .ok_or_else(|| AppError::invalid_input("Summary patch must be an object"))?;
    if patch.is_empty() {
        return Err(AppError::invalid_input("Summary patch must not be empty"));
    }

    let mut deltas = Vec::with_capacity(patch.len());
    for (field, value) in patch {
        if !SUMMARY_MAP_FIELDS.contains(&field.as_str()) {
            return Err(AppError::invalid_input(format!(
                "Unsupported summary patch field: {field}"
            )));
        }
        let entries = value.as_object().ok_or_else(|| {
            AppError::invalid_input(format!("{field} summary delta must be an object"))
        })?;
        validate_summary_map_entries(field, entries)?;
        deltas.push((field.clone(), entries.clone()));
    }

    update_chat_metadata(state, chat_id, |metadata| {
        for (field, entries) in deltas {
            let mut summaries = metadata
                .get(&field)
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            summaries.extend(entries);
            metadata.insert(field, Value::Object(summaries));
        }
    })
}

fn apply_deleted_swipe_tracker_cleanup_in_collections(
    collections: &mut [AtomicCollectionRows],
    chat_id: &str,
    message_id: &str,
    deleted_swipe_index: i64,
) -> AppResult<()> {
    let deleted_swipe_index = deleted_swipe_index.max(0);
    {
        let snapshots = collections
            .get_mut(3)
            .ok_or_else(|| AppError::new("storage_error", "Snapshot collection missing"))?
            .rows_mut();
        let mut retained = Vec::with_capacity(snapshots.len());
        for mut row in std::mem::take(snapshots) {
            if game_state_snapshots::row_matches_tracker_message(&row, chat_id, message_id) {
                let Some(swipe_index) = non_negative_i64_value(row.get("swipeIndex")) else {
                    retained.push(row);
                    continue;
                };
                if swipe_index == deleted_swipe_index {
                    continue;
                }
                if swipe_index > deleted_swipe_index {
                    if let Some(object) = row.as_object_mut() {
                        object.insert("swipeIndex".to_string(), json!(swipe_index - 1));
                    }
                }
            }
            retained.push(row);
        }
        #[cfg(test)]
        if retained.iter().any(|row| {
            row.get("id").and_then(Value::as_str) == Some("__fail_after_swipe_tracker_mutation__")
        }) {
            return Err(AppError::invalid_input(
                "injected swipe tracker cleanup failure",
            ));
        }
        *snapshots = retained;
    }

    let visible_tracker = {
        let messages = collections
            .first()
            .ok_or_else(|| AppError::new("storage_error", "Message collection missing"))?
            .rows();
        let snapshots = collections
            .get(3)
            .ok_or_else(|| AppError::new("storage_error", "Snapshot collection missing"))?
            .rows();
        game_state_snapshots::visible_tracker_snapshot_from_rows(messages, snapshots, chat_id)
            .unwrap_or(Value::Null)
    };
    let chat = collections
        .get_mut(2)
        .and_then(|collection| {
            collection
                .rows_mut()
                .iter_mut()
                .find(|row| row.get("id").and_then(Value::as_str) == Some(chat_id))
        })
        .ok_or_else(|| AppError::not_found(format!("chats/{chat_id} was not found")))?;
    if let Some(object) = chat.as_object_mut() {
        object.insert("gameState".to_string(), visible_tracker);
    }
    Ok(())
}

struct MessageReplacementCleanup {
    prune_memories: bool,
    deleted_swipe_index: Option<i64>,
    invalidate_story: bool,
}

fn replace_message_with_swipes_and_chat_cleanup(
    state: &AppState,
    chat_id: &str,
    message_id: &str,
    message: Value,
    swipes: Vec<Value>,
    cleanup: MessageReplacementCleanup,
) -> AppResult<Value> {
    let MessageReplacementCleanup {
        prune_memories,
        deleted_swipe_index,
        invalidate_story,
    } = cleanup;
    let mut updated = if prune_memories || deleted_swipe_index.is_some() || invalidate_story {
        let mut extra_collections = vec!["chats"];
        if deleted_swipe_index.is_some() {
            extra_collections.push("game-state-snapshots");
        }
        let story_collection_index = 2 + extra_collections.len();
        if invalidate_story {
            extra_collections.extend([
                canonical_memory::MEMORY_COLLECTION,
                canonical_memory::INDEX_COLLECTION,
                canonical_memory::STORY_JOBS_COLLECTION,
                knowledge_edges::COLLECTION,
            ]);
        }
        message_swipe_storage::replace_message_with_swipes_and_update_collections(
            state,
            message,
            swipes,
            extra_collections,
            |collections, written_message| {
                if prune_memories {
                    chat_memory::apply_message_memory_invalidation_in_collections(
                        collections,
                        chat_id,
                        written_message,
                    )?;
                }
                if let Some(index) = deleted_swipe_index {
                    apply_deleted_swipe_tracker_cleanup_in_collections(
                        collections,
                        chat_id,
                        message_id,
                        index,
                    )?;
                }
                if invalidate_story {
                    canonical_memory::stale_story_projections_in_collections(
                        collections,
                        story_collection_index,
                        story_collection_index + 1,
                        story_collection_index + 2,
                        &[message_id.to_string()],
                        "source_message_edited",
                    )?;
                    if prune_memories {
                        canonical_memory::forget_automatic_memories_for_edited_messages_in_collections(
                            collections,
                            story_collection_index,
                            Some(story_collection_index + 1),
                            story_collection_index + 3,
                            &[message_id.to_string()],
                        )?;
                    }
                    knowledge_edges::invalidate_message_sources_in_collections(
                        collections,
                        story_collection_index + 3,
                        &[message_id.to_string()],
                        "source_message_edited",
                    )?;
                }
                Ok(())
            },
        )?
    } else {
        message_swipe_storage::replace_message_with_swipes(state, message, swipes)?
    };
    message_swipe_storage::materialize_message(state, &mut updated, true)?;
    Ok(updated)
}

pub(crate) fn message_swipes(
    state: &AppState,
    _method: &str,
    chat_id: &str,
    message_id: &str,
    body: Value,
) -> AppResult<Value> {
    if body.is_null() {
        let mut message = get_required(state, "messages", message_id)?;
        message_swipe_storage::materialize_message(state, &mut message, true)?;
        let _ = owned_message_chat_id(&message, chat_id)?;
        return Ok(message.get("swipes").cloned().unwrap_or_else(|| json!([])));
    }
    state.with_message_mutations_lock(|| {
        let mut message = get_required(state, "messages", message_id)?;
        message_swipe_storage::materialize_message(state, &mut message, true)?;
        let previous_story_source = story_projection_source_signature(&message);
        let append_only_storage_compatible =
            message_swipe_storage::has_canonical_append_only_swipes(&message);
        let owner_chat_id = owned_message_chat_id(&message, chat_id)?;
        let content = body
            .get("content")
            .cloned()
            .unwrap_or_else(|| Value::String(String::new()));
        let new_extra = object_extra(body.get("extra")).unwrap_or_else(|| json!({}));
        let object = message
            .as_object_mut()
            .ok_or_else(|| AppError::invalid_input("Message is not an object"))?;
        let current_content = object
            .get("content")
            .cloned()
            .unwrap_or_else(|| Value::String(String::new()));
        let previous_visible_content = current_content.as_str().unwrap_or("").to_string();
        let current_extra = object_extra(object.get("extra"));
        let current_character_id = object.get("characterId").cloned();
        let original_created_at = object
            .get("createdAt")
            .and_then(Value::as_str)
            .filter(|value| !value.trim().is_empty())
            .map(ToOwned::to_owned)
            .unwrap_or_else(now_iso);
        let new_character_id = if body
            .as_object()
            .map(|body| body.contains_key("characterId"))
            .unwrap_or(false)
        {
            body.get("characterId").cloned()
        } else {
            current_character_id.clone()
        };
        let current_active_index = object
            .get("activeSwipeIndex")
            .and_then(Value::as_u64)
            .map(|value| value as usize)
            .unwrap_or(0);
        let activate_new_swipe = should_activate_new_swipe(&body);
        let has_original_swipe_data = !previous_visible_content.is_empty()
            || swipe_scoped_extra(current_extra.as_ref()).is_some();
        let (active_index, swipe_count, active_content, active_extra, active_character_id) = {
            let swipes = object
                .entry("swipes".to_string())
                .or_insert_with(|| json!([]))
                .as_array_mut()
                .ok_or_else(|| AppError::invalid_input("Message swipes is not an array"))?;
            if swipes.is_empty() && (!activate_new_swipe || has_original_swipe_data) {
                let mut original_swipe = Map::new();
                original_swipe.insert("content".to_string(), current_content);
                original_swipe.insert("createdAt".to_string(), Value::String(original_created_at));
                if let Some(character_id) = current_character_id.clone() {
                    original_swipe.insert("characterId".to_string(), character_id);
                }
                swipes.push(Value::Object(original_swipe));
            }
            let previous_swipe_count = swipes.len();
            if !swipes.is_empty() {
                let preserve_index = current_active_index.min(swipes.len().saturating_sub(1));
                preserve_active_swipe_extra(swipes, preserve_index, current_extra.clone());
                if let Some(Value::Object(swipe)) = swipes.get_mut(preserve_index) {
                    if let Some(character_id) = current_character_id.clone() {
                        swipe
                            .entry("characterId".to_string())
                            .or_insert(character_id);
                    }
                }
            }
            let mut new_swipe = Map::new();
            new_swipe.insert("content".to_string(), content);
            new_swipe.insert("createdAt".to_string(), Value::String(now_iso()));
            new_swipe.insert("extra".to_string(), new_extra);
            if let Some(character_id) = new_character_id {
                new_swipe.insert("characterId".to_string(), character_id);
            }
            swipes.push(Value::Object(new_swipe));
            let appended_index = swipes.len().saturating_sub(1);
            let active_index = if activate_new_swipe || previous_swipe_count == 0 {
                appended_index
            } else {
                current_active_index.min(previous_swipe_count.saturating_sub(1))
            };
            (
                active_index,
                swipes.len(),
                swipes[active_index]["content"].clone(),
                swipes[active_index]["extra"].clone(),
                swipes[active_index].get("characterId").cloned(),
            )
        };
        let visible_content_changed =
            active_content.as_str() != Some(previous_visible_content.as_str());
        object.insert("activeSwipeIndex".to_string(), json!(active_index));
        object.insert("swipeCount".to_string(), json!(swipe_count));
        object.insert("content".to_string(), active_content);
        object.insert(
            "extra".to_string(),
            merge_active_swipe_extra(object.get("extra"), active_extra),
        );
        if let Some(character_id) = active_character_id {
            object.insert("characterId".to_string(), character_id);
        }
        let story_source_changed =
            story_projection_source_signature(&message) != previous_story_source;
        let swipes =
            message_swipe_storage::take_swipes_for_storage(&mut message)?.unwrap_or_default();
        let updated = if append_only_storage_compatible {
            let message_for_memory_cleanup = message.clone();
            let mut extra_collections = vec!["chats"];
            if story_source_changed {
                extra_collections.extend([
                    canonical_memory::MEMORY_COLLECTION,
                    canonical_memory::STORY_JOBS_COLLECTION,
                    knowledge_edges::COLLECTION,
                ]);
            }
            message_swipe_storage::append_message_with_swipes_and_update_collections(
                state,
                message,
                swipes,
                extra_collections,
                move |collections, _written_message| {
                    let chat = collections[0].rows_mut().iter_mut().find(|row| {
                        row.get("id").and_then(Value::as_str) == Some(owner_chat_id.as_str())
                    });
                    if visible_content_changed {
                        let chat = chat.ok_or_else(|| {
                            AppError::not_found(format!("chats/{owner_chat_id} was not found"))
                        })?;
                        chat_memory::apply_chat_memory_invalidation_from_message(
                            chat,
                            &message_for_memory_cleanup,
                        )?;
                    }
                    if story_source_changed {
                        canonical_memory::stale_story_projections_in_journaled_collections(
                            collections,
                            1,
                            2,
                            &[message_id.to_string()],
                            "source_message_edited",
                        )?;
                        if visible_content_changed {
                            canonical_memory::forget_automatic_memories_for_edited_messages_in_collections(
                                collections,
                                1,
                                None,
                                3,
                                &[message_id.to_string()],
                            )?;
                        }
                        knowledge_edges::invalidate_message_sources_in_collections(
                            collections,
                            3,
                            &[message_id.to_string()],
                            "source_message_edited",
                        )?;
                    }
                    Ok(())
                },
            )?
        } else {
            replace_message_with_swipes_and_chat_cleanup(
                state,
                &owner_chat_id,
                message_id,
                message,
                swipes,
                MessageReplacementCleanup {
                    prune_memories: visible_content_changed,
                    deleted_swipe_index: None,
                    invalidate_story: story_source_changed,
                },
            )?
        };
        Ok(updated)
    })
}

pub(crate) fn update_message_content_if_unchanged(
    state: &AppState,
    chat_id: &str,
    message_id: &str,
    expected_content: &str,
    content: &str,
) -> AppResult<Value> {
    state.with_message_mutations_lock(|| {
        let normalized_content = collapse_excess_blank_lines(content);
        let invalidate_story = expected_content != normalized_content;
        let mut extra_collections = vec!["chats"];
        if invalidate_story {
            extra_collections.extend([
                canonical_memory::MEMORY_COLLECTION,
                canonical_memory::INDEX_COLLECTION,
                canonical_memory::STORY_JOBS_COLLECTION,
                knowledge_edges::COLLECTION,
            ]);
        }
        let Some(mut message) =
            message_swipe_storage::update_message_content_if_current_and_update_collections(
                state,
                message_id,
                extra_collections,
                chat_id,
                expected_content,
                &normalized_content,
                |collections, written_message, visible_content_changed| {
                    if visible_content_changed {
                        chat_memory::apply_message_memory_invalidation_in_collections(
                            collections,
                            chat_id,
                            written_message,
                        )?;
                    }
                    if invalidate_story {
                        canonical_memory::stale_story_projections_in_collections(
                            collections,
                            3,
                            4,
                            5,
                            &[message_id.to_string()],
                            "source_message_edited",
                        )?;
                        if visible_content_changed {
                            canonical_memory::forget_automatic_memories_for_edited_messages_in_collections(
                                collections,
                                3,
                                Some(4),
                                6,
                                &[message_id.to_string()],
                            )?;
                        }
                        knowledge_edges::invalidate_message_sources_in_collections(
                            collections,
                            6,
                            &[message_id.to_string()],
                            "source_message_edited",
                        )?;
                    }
                    Ok(())
                },
            )?
        else {
            return Ok(json!({ "updated": false }));
        };
        message_swipe_storage::materialize_message(state, &mut message, true)?;
        Ok(json!({ "updated": true, "message": message }))
    })
}

fn message_patch_requires_swipe_transaction(patch: &Map<String, Value>) -> bool {
    [
        "id",
        "chatId",
        "role",
        "content",
        "characterId",
        "activeSwipeIndex",
        "swipes",
        "swipeCount",
        "swipePreviews",
    ]
    .into_iter()
    .any(|field| patch.contains_key(field))
}

fn story_projection_source_signature(message: &Value) -> (String, String, String, bool, bool) {
    let extra = message.get("extra").and_then(Value::as_object);
    let hidden_from_ai = extra.is_some_and(|extra| {
        extra.get("hiddenFromAI").and_then(Value::as_bool) == Some(true)
            || extra.get("hiddenFromAi").and_then(Value::as_bool) == Some(true)
    });
    let hidden_from_user = extra.is_some_and(|extra| {
        extra.get("hiddenFromUser").and_then(Value::as_bool) == Some(true)
            || extra.get("hidden_from_user").and_then(Value::as_bool) == Some(true)
    });
    (
        message
            .get("role")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string(),
        message
            .get("content")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string(),
        message
            .get("createdAt")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string(),
        hidden_from_ai,
        hidden_from_user,
    )
}

fn message_extra_patch_changes_active_swipe(message: &Value, patch: &Map<String, Value>) -> bool {
    let patch_extra = patch
        .get("extra")
        .and_then(|extra| json_object_value(Some(extra)));
    if patch_extra
        .as_ref()
        .is_some_and(|extra| extra.get("generationPromptSnapshotsBySwipe").is_some())
    {
        return true;
    }
    let Some(Value::Object(patched_extra)) = swipe_scoped_extra(patch_extra.as_ref()) else {
        return false;
    };
    let active_index = message
        .get("activeSwipeIndex")
        .and_then(Value::as_u64)
        .unwrap_or(0) as usize;
    let active_extra = message
        .get("swipes")
        .and_then(Value::as_array)
        .and_then(|swipes| swipes.get(active_index.min(swipes.len().saturating_sub(1))))
        .and_then(|swipe| json_object_value(swipe.get("extra")))
        .unwrap_or(Value::Null);
    patched_extra
        .iter()
        .any(|(key, value)| active_extra.get(key) != Some(value))
}

fn journal_backed_message_patch(
    state: &AppState,
    message_id: &str,
    mut patch: Map<String, Value>,
    materialized_message: &Value,
) -> AppResult<Value> {
    let has_swipes = materialized_message
        .get("swipes")
        .and_then(Value::as_array)
        .is_some_and(|swipes| !swipes.is_empty());
    if has_swipes && patch.contains_key("extra") {
        let base_extra = clear_swipe_scoped_extra(patch.get("extra"));
        patch.insert("extra".to_string(), base_extra);
    }
    let mut updated =
        state
            .storage
            .patch_journaled("messages", message_id, Value::Object(patch))?;
    message_swipe_storage::materialize_message(state, &mut updated, true)?;
    Ok(updated)
}

pub(crate) fn patch_message_update_with_memory_prune(
    state: &AppState,
    message_id: &str,
    patch: Value,
) -> AppResult<Value> {
    state.with_message_mutations_lock(|| {
        let normalized = normalize_update_patch("messages", patch)?;
        let mut patch_object = normalized.as_object().cloned().unwrap_or_default();
        let mut message = get_required(state, "messages", message_id)?;
        message_swipe_storage::materialize_message(state, &mut message, true)?;
        let previous_story_source = story_projection_source_signature(&message);
        if !message_patch_requires_swipe_transaction(&patch_object)
            && !message_extra_patch_changes_active_swipe(&message, &patch_object)
        {
            let has_swipes = message
                .get("swipes")
                .and_then(Value::as_array)
                .is_some_and(|swipes| !swipes.is_empty());
            if has_swipes && patch_object.contains_key("extra") {
                let base_extra = clear_swipe_scoped_extra(patch_object.get("extra"));
                patch_object.insert("extra".to_string(), base_extra);
            }
            let mut preview = message.clone();
            let object = preview
                .as_object_mut()
                .ok_or_else(|| AppError::invalid_input("Message is not an object"))?;
            for (key, value) in patch_object.clone() {
                object.insert(key, value);
            }
            if story_projection_source_signature(&preview) != previous_story_source {
                if let Some(chat_id) = preview
                    .get("chatId")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|id| !id.is_empty())
                    .map(ToOwned::to_owned)
                {
                    let swipes = message_swipe_storage::take_swipes_for_storage(&mut preview)?
                        .unwrap_or_default();
                    return replace_message_with_swipes_and_chat_cleanup(
                        state,
                        &chat_id,
                        message_id,
                        preview,
                        swipes,
                        MessageReplacementCleanup {
                            prune_memories: false,
                            deleted_swipe_index: None,
                            invalidate_story: true,
                        },
                    );
                }
            }
            return journal_backed_message_patch(state, message_id, patch_object, &message);
        }
        let previous_visible_content = message
            .get("content")
            .and_then(Value::as_str)
            .map(str::to_string);
        {
            let object = message
                .as_object_mut()
                .ok_or_else(|| AppError::invalid_input("Message is not an object"))?;
            for (key, value) in patch_object.clone() {
                object.insert(key, value);
            }
            sync_message_patch_content_to_active_swipe(object, &patch_object);
        }
        materialize_message_swipe_fields(&mut message);
        let story_source_changed =
            story_projection_source_signature(&message) != previous_story_source;
        let next_visible_content = message
            .get("content")
            .and_then(Value::as_str)
            .map(str::to_string);
        let owner_chat_id = message
            .get("chatId")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|id| !id.is_empty())
            .map(ToOwned::to_owned);
        let swipes =
            message_swipe_storage::take_swipes_for_storage(&mut message)?.unwrap_or_default();
        if let Some(chat_id) = owner_chat_id {
            let updated = replace_message_with_swipes_and_chat_cleanup(
                state,
                &chat_id,
                message_id,
                message,
                swipes,
                MessageReplacementCleanup {
                    prune_memories: previous_visible_content != next_visible_content,
                    deleted_swipe_index: None,
                    invalidate_story: story_source_changed,
                },
            )?;
            return Ok(updated);
        }
        let mut updated =
            message_swipe_storage::replace_message_with_swipes(state, message, swipes)?;
        message_swipe_storage::materialize_message(state, &mut updated, true)?;
        Ok(updated)
    })
}

pub(crate) fn set_active_swipe(
    state: &AppState,
    chat_id: &str,
    message_id: &str,
    body: Value,
) -> AppResult<Value> {
    let requested_index = body
        .get("index")
        .and_then(Value::as_u64)
        .map(|value| value as usize)
        .unwrap_or(0);
    state.with_message_mutations_lock(|| {
        let mut message = get_required(state, "messages", message_id)?;
        message_swipe_storage::materialize_message(state, &mut message, true)?;
        let previous_story_source = story_projection_source_signature(&message);
        let owner_chat_id = owned_message_chat_id(&message, chat_id)?;
        let object = message
            .as_object_mut()
            .ok_or_else(|| AppError::invalid_input("Message is not an object"))?;
        let current_extra = object_extra(object.get("extra"));
        let current_active_index = object
            .get("activeSwipeIndex")
            .and_then(Value::as_u64)
            .map(|value| value as usize)
            .unwrap_or(0);
        let previous_visible_content = object
            .get("content")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let Some((active_index, swipe_count, active_content, active_extra, active_character_id)) =
            object
                .get_mut("swipes")
                .and_then(Value::as_array_mut)
                .map(|swipes| {
                    if swipes.is_empty() {
                        (0, 0, None, None, None)
                    } else {
                        let preserve_index =
                            current_active_index.min(swipes.len().saturating_sub(1));
                        preserve_active_swipe_extra(swipes, preserve_index, current_extra);
                        let active_index = requested_index.min(swipes.len().saturating_sub(1));
                        let active_swipe = swipes.get(active_index);
                        (
                            active_index,
                            swipes.len(),
                            active_swipe.and_then(|swipe| swipe.get("content")).cloned(),
                            active_swipe
                                .and_then(|swipe| swipe.get("extra"))
                                .filter(|extra| extra.is_object())
                                .cloned(),
                            active_swipe
                                .and_then(|swipe| swipe.get("characterId"))
                                .cloned(),
                        )
                    }
                })
        else {
            let mut updated = state.storage.patch(
                "messages",
                message_id,
                json!({ "activeSwipeIndex": requested_index }),
            )?;
            materialize_message_swipe_fields(&mut updated);
            return Ok(active_swipe_update_response(&updated));
        };
        object.insert("activeSwipeIndex".to_string(), json!(active_index));
        object.insert("swipeCount".to_string(), json!(swipe_count));
        if let Some(content) = active_content {
            object.insert("content".to_string(), content);
        }
        if let Some(character_id) = active_character_id {
            object.insert("characterId".to_string(), character_id);
        }
        if let Some(extra) = active_extra {
            object.insert(
                "extra".to_string(),
                merge_active_swipe_extra(object.get("extra"), extra),
            );
        } else if swipe_count > 1 {
            object.insert(
                "extra".to_string(),
                clear_swipe_scoped_extra(object.get("extra")),
            );
        }
        let visible_content_changed = object.get("content").and_then(Value::as_str)
            != Some(previous_visible_content.as_str());
        let story_source_changed =
            story_projection_source_signature(&message) != previous_story_source;
        let swipes =
            message_swipe_storage::take_swipes_for_storage(&mut message)?.unwrap_or_default();
        let updated = replace_message_with_swipes_and_chat_cleanup(
            state,
            &owner_chat_id,
            message_id,
            message,
            swipes,
            MessageReplacementCleanup {
                prune_memories: visible_content_changed,
                deleted_swipe_index: None,
                invalidate_story: story_source_changed,
            },
        )?;
        Ok(active_swipe_update_response(&updated))
    })
}

pub(crate) fn delete_swipe(
    state: &AppState,
    chat_id: &str,
    message_id: &str,
    index: &str,
) -> AppResult<Value> {
    let index = index
        .parse::<usize>()
        .map_err(|_| AppError::invalid_input("Invalid swipe index"))?;
    state.with_message_mutations_lock(|| {
        let mut message = get_required(state, "messages", message_id)?;
        message_swipe_storage::materialize_message(state, &mut message, true)?;
        let previous_story_source = story_projection_source_signature(&message);
        let owner_chat_id = owned_message_chat_id(&message, chat_id)?;
        let previous_visible_content = message
            .get("content")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        {
            let object = message
                .as_object_mut()
                .ok_or_else(|| AppError::invalid_input("Message is not an object"))?;
            let current_active_index = object
                .get("activeSwipeIndex")
                .and_then(Value::as_u64)
                .map(|value| value as usize)
                .unwrap_or(0);
            let Some(swipes) = object.get_mut("swipes").and_then(Value::as_array_mut) else {
                return Err(AppError::invalid_input(
                    "Cannot delete the last remaining swipe",
                ));
            };
            if swipes.len() <= 1 {
                return Err(AppError::invalid_input(
                    "Cannot delete the last remaining swipe",
                ));
            }
            if index >= swipes.len() {
                return Err(AppError::not_found("Swipe not found"));
            }
            swipes.remove(index);
            let next_active_index = if current_active_index > index {
                current_active_index - 1
            } else if current_active_index == index {
                index.min(swipes.len().saturating_sub(1))
            } else {
                current_active_index.min(swipes.len().saturating_sub(1))
            };
            object.insert("activeSwipeIndex".to_string(), json!(next_active_index));
        }
        materialize_message_swipe_fields(&mut message);
        let visible_content_changed = message.get("content").and_then(Value::as_str)
            != Some(previous_visible_content.as_str());
        let story_source_changed =
            story_projection_source_signature(&message) != previous_story_source;
        let swipes =
            message_swipe_storage::take_swipes_for_storage(&mut message)?.unwrap_or_default();
        let updated = replace_message_with_swipes_and_chat_cleanup(
            state,
            &owner_chat_id,
            message_id,
            message,
            swipes,
            MessageReplacementCleanup {
                prune_memories: visible_content_changed,
                deleted_swipe_index: Some(index as i64),
                invalidate_story: story_source_changed,
            },
        )?;
        Ok(updated)
    })
}

pub(crate) fn delete_message_rows_with_memory_prune(
    state: &AppState,
    chat_id: &str,
    candidate_messages: &[Value],
) -> AppResult<(usize, Vec<String>)> {
    let requested_ids = candidate_messages
        .iter()
        .filter_map(|message| message.get("id").and_then(Value::as_str))
        .map(str::trim)
        .filter(|id| !id.is_empty())
        .map(ToOwned::to_owned)
        .collect::<HashSet<_>>();
    if requested_ids.is_empty() {
        return Ok((0, Vec::new()));
    }

    state.with_message_mutations_lock(|| {
        let now = now_iso();
        let result = state.storage.update_collections_atomically(
            vec![
                "messages",
                message_swipe_storage::COLLECTION,
                "chats",
                "game-state-snapshots",
                canonical_memory::MEMORY_COLLECTION,
                canonical_memory::INDEX_COLLECTION,
                canonical_memory::STORY_JOBS_COLLECTION,
                knowledge_edges::COLLECTION,
            ],
            move |collections| {
                let messages = collections[0].rows_mut();
                let mut deleted_messages = Vec::new();
                messages.retain(|row| {
                    let should_delete = row
                        .get("id")
                        .and_then(Value::as_str)
                        .is_some_and(|id| requested_ids.contains(id))
                        && row.get("chatId").and_then(Value::as_str) == Some(chat_id);
                    if should_delete {
                        deleted_messages.push(row.clone());
                    }
                    !should_delete
                });

                let deleted_ids = deleted_messages
                    .iter()
                    .filter_map(|message| message.get("id").and_then(Value::as_str))
                    .map(str::to_string)
                    .collect::<HashSet<_>>();
                if deleted_ids.is_empty() {
                    return Ok((0, Vec::new()));
                }

                let remaining_messages = messages.clone();
                collections[1].rows_mut().retain(|row| {
                    row.get("messageId")
                        .and_then(Value::as_str)
                        .is_none_or(|message_id| !deleted_ids.contains(message_id))
                });

                let snapshots = collections[3].rows_mut();
                snapshots.retain(|row| {
                    !deleted_ids.iter().any(|message_id| {
                        game_state_snapshots::row_matches_tracker_message(row, chat_id, message_id)
                    })
                });
                let visible_tracker = game_state_snapshots::visible_tracker_snapshot_from_rows(
                    &remaining_messages,
                    snapshots,
                    chat_id,
                )
                .unwrap_or(Value::Null);

                if let Some(chat) = collections[2]
                    .rows_mut()
                    .iter_mut()
                    .find(|row| row.get("id").and_then(Value::as_str) == Some(chat_id))
                {
                    let memories = chat_memory::chat_memory_values_for_mutation(chat)?;
                    if let Some(retained) =
                        chat_memory::prune_chat_memory_values_for_deleted_messages(
                            memories,
                            &deleted_messages,
                        )
                    {
                        #[cfg(test)]
                        if retained.iter().any(|memory| {
                            memory.get("id").and_then(Value::as_str)
                                == Some("__fail_after_delete_mutation__")
                        }) {
                            return Err(AppError::invalid_input(
                                "injected message delete cleanup failure",
                            ));
                        }
                        let object = chat
                            .as_object_mut()
                            .ok_or_else(|| AppError::invalid_input("Chat is not an object"))?;
                        object.insert("memories".to_string(), Value::Array(retained));
                    }
                    if let Some(object) = chat.as_object_mut() {
                        object.insert("lastMessageAt".to_string(), Value::String(now.clone()));
                        object.insert("gameState".to_string(), visible_tracker);
                    }
                }

                let mut ids = deleted_ids.into_iter().collect::<Vec<_>>();
                ids.sort();
                canonical_memory::stale_story_projections_in_collections(
                    collections,
                    4,
                    5,
                    6,
                    &ids,
                    "source_message_deleted",
                )?;
                canonical_memory::delete_automatic_memories_for_deleted_messages_in_collections(
                    collections,
                    4,
                    5,
                    7,
                    &ids,
                )?;
                knowledge_edges::invalidate_message_sources_in_collections(
                    collections,
                    7,
                    &ids,
                    "source_message_deleted",
                )?;
                Ok((deleted_messages.len(), ids))
            },
        )?;
        Ok(result)
    })
}

pub(crate) fn bulk_delete_messages(
    state: &AppState,
    chat_id: &str,
    body: Value,
) -> AppResult<Value> {
    let ids = body
        .get("messageIds")
        .and_then(Value::as_array)
        .ok_or_else(|| AppError::invalid_input("messageIds must be an array of strings"))?;
    if ids.iter().any(|id| !id.is_string()) {
        return Err(AppError::invalid_input(
            "messageIds must be an array of strings",
        ));
    }
    let mut deleted_messages = Vec::new();
    let requested_ids: Vec<&str> = ids
        .iter()
        .filter_map(Value::as_str)
        .map(str::trim)
        .filter(|id| !id.is_empty())
        .collect();
    if requested_ids.is_empty() {
        return Err(AppError::invalid_input(
            "Deleting messages requires at least one message",
        ));
    }
    for id in requested_ids {
        // Only delete messages that actually belong to this chat. Without the chatId check a
        // caller could pass message ids from another chat and destroy that chat's messages
        // (and their swipe sidecars) — the pre-scan must gate on parentage, not mere existence.
        if let Some(message) = state.storage.get("messages", id)? {
            if message.get("chatId").and_then(Value::as_str) == Some(chat_id) {
                deleted_messages.push(message);
            }
        }
    }
    deleted_messages.sort_by(|a, b| {
        let a_id = a.get("id").and_then(Value::as_str).unwrap_or("");
        let b_id = b.get("id").and_then(Value::as_str).unwrap_or("");
        a_id.cmp(b_id)
    });
    deleted_messages.dedup_by(|a, b| {
        a.get("id").and_then(Value::as_str) == b.get("id").and_then(Value::as_str)
    });
    let (deleted, _) = delete_message_rows_with_memory_prune(state, chat_id, &deleted_messages)?;
    Ok(json!({ "deleted": deleted }))
}

fn autonomous_unread_increment(body: &Value) -> AppResult<i64> {
    match body.get("count") {
        None | Some(Value::Null) => Ok(1),
        Some(value) => {
            let Some(count) = value.as_i64() else {
                return Err(AppError::invalid_input(
                    "Autonomous unread count must be an integer",
                ));
            };
            if !(1..=100).contains(&count) {
                return Err(AppError::invalid_input(
                    "Autonomous unread count must be between 1 and 100",
                ));
            }
            Ok(count)
        }
    }
}

fn autonomous_unread_character_id(body: &Value) -> AppResult<Option<String>> {
    match body.get("characterId") {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(id)) => {
            let id = id.trim();
            if id.is_empty() {
                return Err(AppError::invalid_input(
                    "Autonomous unread characterId must be non-empty",
                ));
            }
            Ok(Some(id.to_string()))
        }
        Some(_) => Err(AppError::invalid_input(
            "Autonomous unread characterId must be a string",
        )),
    }
}

fn current_autonomous_unread_count(metadata: &Map<String, Value>) -> i64 {
    metadata
        .get("autonomousUnreadCount")
        .and_then(Value::as_i64)
        .filter(|count| *count > 0)
        .unwrap_or(0)
}

fn current_autonomous_unread_character_ids(metadata: &Map<String, Value>) -> Vec<String> {
    let mut ids = Vec::new();
    let Some(values) = metadata
        .get("autonomousUnreadCharacterIds")
        .and_then(Value::as_array)
    else {
        return ids;
    };
    for value in values {
        let Some(id) = value.as_str().map(str::trim).filter(|id| !id.is_empty()) else {
            continue;
        };
        if !ids.iter().any(|existing| existing == id) {
            ids.push(id.to_string());
        }
    }
    ids
}

pub(crate) fn mark_autonomous_unread(
    state: &AppState,
    chat_id: &str,
    body: Value,
) -> AppResult<Value> {
    let increment = autonomous_unread_increment(&body)?;
    let character_id = autonomous_unread_character_id(&body)?;
    let timestamp = now_iso();
    update_chat_metadata(state, chat_id, |metadata| {
        let count = current_autonomous_unread_count(metadata).saturating_add(increment);
        let mut character_ids = current_autonomous_unread_character_ids(metadata);
        if let Some(id) = character_id {
            if !character_ids.iter().any(|existing| existing == &id) {
                character_ids.push(id);
            }
        }
        metadata.insert("autonomousUnreadCount".to_string(), json!(count));
        metadata.insert(
            "autonomousUnreadCharacterIds".to_string(),
            json!(character_ids),
        );
        metadata.insert("autonomousUnreadAt".to_string(), Value::String(timestamp));
    })
}

pub(crate) fn clear_autonomous_unread(state: &AppState, chat_id: &str) -> AppResult<Value> {
    let mut patch = Map::new();
    patch.insert("autonomousUnreadCount".to_string(), json!(0));
    patch.insert("autonomousUnreadCharacterIds".to_string(), json!([]));
    patch.insert("autonomousUnreadAt".to_string(), Value::Null);
    merge_chat_metadata(state, chat_id, patch)
}

pub(crate) fn set_chat_array_field(
    state: &AppState,
    chat_id: &str,
    field: &str,
    values: Vec<Value>,
) -> AppResult<Value> {
    state
        .storage
        .patch("chats", chat_id, json!({ field: values }))
}

fn chat_note_values(chat: &Value) -> Vec<Value> {
    match chat.get("notes") {
        Some(Value::Array(values)) => values.clone(),
        Some(Value::String(raw)) => serde_json::from_str::<Value>(raw)
            .ok()
            .and_then(|parsed| parsed.as_array().cloned())
            .unwrap_or_default(),
        _ => Vec::new(),
    }
}

fn is_durable_conversation_note(note: &Value) -> bool {
    note.get("type").and_then(Value::as_str) == Some("note")
}

pub(crate) fn list_chat_notes(state: &AppState, chat_id: &str) -> AppResult<Value> {
    let chat = get_required(state, "chats", chat_id)?;
    Ok(Value::Array(
        chat_note_values(&chat)
            .into_iter()
            .filter(is_durable_conversation_note)
            .collect(),
    ))
}

pub(crate) fn delete_chat_note(state: &AppState, chat_id: &str, note_id: &str) -> AppResult<Value> {
    let chat = get_required(state, "chats", chat_id)?;
    let values = chat_note_values(&chat)
        .into_iter()
        .filter(|item| {
            !is_durable_conversation_note(item)
                || item.get("id").and_then(Value::as_str) != Some(note_id)
        })
        .collect::<Vec<_>>();
    set_chat_array_field(state, chat_id, "notes", values)
}

pub(crate) fn clear_chat_notes(state: &AppState, chat_id: &str) -> AppResult<Value> {
    let chat = get_required(state, "chats", chat_id)?;
    let values = chat_note_values(&chat)
        .into_iter()
        .filter(|item| !is_durable_conversation_note(item))
        .collect::<Vec<_>>();
    set_chat_array_field(state, chat_id, "notes", values)
}

fn string_field(value: &Value, field: &str) -> Option<String> {
    value
        .get(field)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
}

fn connected_note_belongs_to_pair(
    note: &Value,
    chat_id: &str,
    partner_ids: &HashSet<String>,
) -> bool {
    let note_type = note.get("type").and_then(Value::as_str).unwrap_or("");
    if note_type != "note" && note_type != "influence" {
        return false;
    }
    let Some(source_chat_id) = string_field(note, "sourceChatId") else {
        return false;
    };
    let Some(target_chat_id) = string_field(note, "targetChatId") else {
        return false;
    };
    (source_chat_id == chat_id && partner_ids.contains(&target_chat_id))
        || (target_chat_id == chat_id && partner_ids.contains(&source_chat_id))
}

pub(crate) fn disconnect_connected_chat(state: &AppState, chat_id: &str) -> AppResult<Value> {
    let chat_id = chat_id.trim();
    state
        .storage
        .update_collections_atomically(vec!["chats"], move |collections| {
            let chats = collections[0].rows();
            let requested_chat = chats
                .iter()
                .find(|chat| chat.get("id").and_then(Value::as_str) == Some(chat_id))
                .ok_or_else(|| AppError::not_found(format!("chats/{chat_id} was not found")))?;

            let mut note_partner_ids = HashSet::new();
            let mut link_partner_ids = HashSet::new();
            if let Some(connected_chat_id) = string_field(requested_chat, "connectedChatId") {
                note_partner_ids.insert(connected_chat_id);
            }

            for chat in chats.iter() {
                let Some(id) = string_field(chat, "id") else {
                    continue;
                };
                if string_field(chat, "connectedChatId").as_deref() == Some(chat_id) {
                    note_partner_ids.insert(id.clone());
                    link_partner_ids.insert(id);
                }
            }

            let mut link_clear_chat_ids = link_partner_ids.clone();
            if string_field(requested_chat, "connectedChatId").is_some() {
                link_clear_chat_ids.insert(chat_id.to_string());
            }
            let mut affected_chat_ids = link_partner_ids.iter().cloned().collect::<Vec<_>>();
            affected_chat_ids.push(chat_id.to_string());
            affected_chat_ids.sort();
            affected_chat_ids.dedup();
            let removes_connected_notes = chats.iter().any(|chat| {
                chat_note_values(chat)
                    .iter()
                    .any(|note| connected_note_belongs_to_pair(note, chat_id, &note_partner_ids))
            });
            if link_clear_chat_ids.is_empty() && !removes_connected_notes {
                return Ok(json!({
                    "disconnected": true,
                    "chatIds": affected_chat_ids,
                }));
            }

            let now = now_iso();
            let chats = collections[0].rows_mut();

            for chat in chats.iter_mut() {
                let Some(id) = string_field(chat, "id") else {
                    continue;
                };
                if link_clear_chat_ids.contains(&id) {
                    let Some(object) = chat.as_object_mut() else {
                        return Err(AppError::invalid_input(
                            "Stored chat record is not an object",
                        ));
                    };
                    object.insert("connectedChatId".to_string(), Value::Null);
                    object.insert("updatedAt".to_string(), Value::String(now.clone()));
                }
            }

            for chat in chats.iter_mut() {
                let Some(id) = string_field(chat, "id") else {
                    continue;
                };
                let notes = chat_note_values(chat);
                if notes.is_empty() {
                    continue;
                }
                let before_len = notes.len();
                let next_notes = notes
                    .into_iter()
                    .filter(|note| {
                        !connected_note_belongs_to_pair(note, chat_id, &note_partner_ids)
                    })
                    .collect::<Vec<_>>();
                if next_notes.len() != before_len {
                    let Some(object) = chat.as_object_mut() else {
                        return Err(AppError::invalid_input(
                            "Stored chat record is not an object",
                        ));
                    };
                    object.insert("notes".to_string(), Value::Array(next_notes));
                    object.insert("updatedAt".to_string(), Value::String(now.clone()));
                    if !affected_chat_ids
                        .iter()
                        .any(|affected_id| affected_id == &id)
                    {
                        affected_chat_ids.push(id);
                    }
                }
            }

            affected_chat_ids.sort();
            affected_chat_ids.dedup();
            Ok(json!({
                "disconnected": true,
                "chatIds": affected_chat_ids,
            }))
        })
}

pub(crate) fn connect_chats(
    state: &AppState,
    chat_id: &str,
    target_chat_id: &str,
) -> AppResult<Value> {
    let chat_id = chat_id.trim();
    let target_chat_id = target_chat_id.trim();
    if chat_id.is_empty() || target_chat_id.is_empty() {
        return Err(AppError::invalid_input(
            "chatId and targetChatId are required",
        ));
    }
    if chat_id == target_chat_id {
        return Err(AppError::invalid_input(
            "A chat cannot be connected to itself",
        ));
    }

    state
        .storage
        .update_collections_atomically(vec!["chats"], move |collections| {
            let chats = collections[0].rows_mut();
            let Some(chat_index) = chats
                .iter()
                .position(|chat| chat.get("id").and_then(Value::as_str) == Some(chat_id))
            else {
                return Err(AppError::not_found(format!(
                    "chats/{chat_id} was not found"
                )));
            };
            let Some(target_index) = chats
                .iter()
                .position(|chat| chat.get("id").and_then(Value::as_str) == Some(target_chat_id))
            else {
                return Err(AppError::not_found(format!(
                    "chats/{target_chat_id} was not found"
                )));
            };

            let now = now_iso();
            set_connected_chat(&mut chats[chat_index], target_chat_id, &now)?;
            set_connected_chat(&mut chats[target_index], chat_id, &now)?;
            Ok(())
        })?;

    Ok(json!({ "connected": true }))
}

fn set_connected_chat(chat: &mut Value, connected_chat_id: &str, now: &str) -> AppResult<()> {
    let Some(object) = chat.as_object_mut() else {
        return Err(AppError::invalid_input(
            "Stored chat record is not an object",
        ));
    };
    object.insert(
        "connectedChatId".to_string(),
        Value::String(connected_chat_id.to_string()),
    );
    object.insert("updatedAt".to_string(), Value::String(now.to_string()));
    Ok(())
}

pub(crate) fn delete_chat_group(state: &AppState, group_id: &str) -> AppResult<Value> {
    delete_chat_group_with_options(state, group_id, false)
}

pub(crate) fn cleanup_deleted_chat_memories(
    state: &AppState,
    deleted_chat_ids: &[String],
) -> Value {
    let deleted_chat_ids = deleted_chat_ids.iter().cloned().collect::<HashSet<_>>();
    match canonical_memory::delete_memories_learned_only_from_chats(state, &deleted_chat_ids) {
        Ok(result) => json!({
            "requested": true,
            "completed": true,
            "deleted": result.deleted,
            "retainedShared": result.retained_shared
        }),
        Err(error) => json!({
            "requested": true,
            "completed": false,
            "deleted": 0,
            "retainedShared": 0,
            "errorCode": error.code
        }),
    }
}

pub(crate) fn delete_chat_group_with_options(
    state: &AppState,
    group_id: &str,
    delete_memories: bool,
) -> AppResult<Value> {
    let chats = match list_collection(state, "chats", Some(("groupId", group_id)))? {
        Value::Array(rows) => rows,
        _ => Vec::new(),
    };
    let root_ids = chats
        .iter()
        .filter_map(|chat| chat.get("id").and_then(Value::as_str))
        .filter(|id| !is_protected_record("chats", id))
        .map(ToOwned::to_owned)
        .collect::<Vec<_>>();
    let mut deleted_chat_ids = delete_chats_with_messages(state, &root_ids)?;
    let deleted = root_ids
        .iter()
        .filter(|id| deleted_chat_ids.contains(id))
        .count();
    deleted_chat_ids.sort_unstable();
    deleted_chat_ids.dedup();
    let mut result = json!({ "deleted": deleted, "deletedChatIds": deleted_chat_ids });
    if delete_memories {
        result["memoryCleanup"] = cleanup_deleted_chat_memories(state, &deleted_chat_ids);
    }
    Ok(result)
}

pub(crate) fn branch_chat(state: &AppState, chat_id: &str, body: Value) -> AppResult<Value> {
    let mut chat = get_required(state, "chats", chat_id)?;
    let new_chat_id = new_id();
    let object = chat
        .as_object_mut()
        .ok_or_else(|| AppError::invalid_input("Chat is not an object"))?;
    let base_name = object
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("Chat")
        .to_string();
    let source_group_id = object
        .get("groupId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned);
    let group_id = source_group_id
        .clone()
        .unwrap_or_else(|| chat_id.to_string());
    object.insert("id".to_string(), Value::String(new_chat_id.clone()));
    object.insert("name".to_string(), Value::String(base_name));
    object.insert("groupId".to_string(), Value::String(group_id.clone()));
    object.insert("connectedChatId".to_string(), Value::Null);
    prune_branch_summary_metadata(&mut chat);
    initialize_branch_display_name(&mut chat);
    let source_has_tracker_snapshots =
        game_state_snapshots::latest_tracker_snapshot(state, chat_id)?.is_some();
    let mut new_chat = state.storage.create("chats", chat)?;
    // The first branch turns the source chat into a group root. Enroll the
    // source chat into the new group too, otherwise it keeps `groupId: null`
    // and Manage Chat Files / the branch selector (which key off the active
    // chat's groupId) cannot discover the branches when opened from the
    // original chat. This mirrors the intent of the ST-chat-into-group import
    // path (promote the root into the group); it does not copy that path's
    // patch-then-rollback ordering. The branch is created first on purpose: if
    // this enroll patch fails, the state is exactly the pre-fix one (branch
    // grouped, root ungrouped) which a later branch attempt re-converges,
    // rather than leaving a root enrolled in a group that has no branches.
    if source_group_id.is_none() {
        state
            .storage
            .patch("chats", chat_id, json!({ "groupId": group_id }))?;
    }
    let up_to = body.get("upToMessageId").and_then(Value::as_str);
    let mut visible_tracker_target: Option<(String, i64)> = None;
    for mut message in messages_for_chat(state, chat_id)? {
        let source_message_id = message
            .get("id")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|id| !id.is_empty())
            .map(ToOwned::to_owned);
        let source_role = message
            .get("role")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned);
        let stop = up_to.is_some_and(|id| message.get("id").and_then(Value::as_str) == Some(id));
        if let Some(obj) = message.as_object_mut() {
            obj.remove("id");
            obj.insert("chatId".to_string(), Value::String(new_chat_id.clone()));
        }
        let created = message_swipe_storage::create_message(state, message)?;
        let target_message_id = created
            .get("id")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|id| !id.is_empty())
            .map(ToOwned::to_owned);
        if let (Some(source_message_id), Some(target_message_id)) =
            (source_message_id, target_message_id)
        {
            game_state_snapshots::copy_tracker_snapshots_for_message(
                state,
                chat_id,
                &new_chat_id,
                &source_message_id,
                &target_message_id,
            )?;
            if source_role.as_deref() == Some("assistant") {
                let swipe_index = active_swipe_index(&created);
                if game_state_snapshots::tracker_snapshot_for_target(
                    state,
                    &new_chat_id,
                    &target_message_id,
                    swipe_index,
                )?
                .is_some()
                {
                    visible_tracker_target = Some((target_message_id, swipe_index));
                }
            }
        }
        if stop {
            break;
        }
    }
    if source_has_tracker_snapshots {
        if let Some((message_id, swipe_index)) = visible_tracker_target {
            let visible_game_state = game_state_snapshots::tracker_snapshot_for_target(
                state,
                &new_chat_id,
                &message_id,
                swipe_index,
            )?
            .unwrap_or(Value::Null);
            new_chat = state.storage.patch(
                "chats",
                &new_chat_id,
                json!({ "gameState": visible_game_state }),
            )?;
        } else if let Some(bootstrap_game_state) =
            game_state_snapshots::copy_bootstrap_tracker_snapshot(state, chat_id, &new_chat_id)?
        {
            new_chat = state.storage.patch(
                "chats",
                &new_chat_id,
                json!({ "gameState": bootstrap_game_state }),
            )?;
        } else if !chat_game_state_is_bootstrap(&new_chat) {
            new_chat =
                state
                    .storage
                    .patch("chats", &new_chat_id, json!({ "gameState": Value::Null }))?;
        }
    }
    Ok(new_chat)
}

pub(crate) fn delete_chat_with_messages(state: &AppState, chat_id: &str) -> AppResult<Vec<String>> {
    delete_chats_with_messages(state, &[chat_id.to_string()])
}

/// Deletes chats, their owned scene chats, the chats shown inside them (a fic's comment
/// threads, which name it as `ownerChatId`), and the records they own. Steps that rewrite
/// a whole collection (messages and swipes above all) run once for the batch, not once
/// per chat, which is what made deleting many chats slow on large data sets.
pub(crate) fn delete_chats_with_messages(
    state: &AppState,
    chat_ids: &[String],
) -> AppResult<Vec<String>> {
    if chat_ids
        .iter()
        .any(|chat_id| is_protected_record("chats", chat_id))
    {
        return Err(AppError::invalid_input(
            "Protected records cannot be deleted",
        ));
    }
    let mut delete_ids = std::collections::BTreeSet::new();
    for chat_id in chat_ids {
        let Some(root_chat) = state.storage.get("chats", chat_id)? else {
            continue;
        };
        let owned_scene_chat_ids = scene_delete_scope(state, chat_id, &root_chat)?;
        clear_character_scene_memories(state, &owned_scene_chat_ids)?;
        clear_deleted_scene_references(state, chat_id, &owned_scene_chat_ids)?;
        delete_ids.extend(owned_scene_chat_ids);
        delete_ids.extend(owned_chat_ids(state, chat_id)?);
        delete_ids.insert(chat_id.clone());
    }
    if delete_ids.is_empty() {
        return Ok(Vec::new());
    }
    let delete_ids = delete_ids.into_iter().collect::<Vec<_>>();
    let delete_id_set = delete_ids.iter().cloned().collect::<HashSet<_>>();

    for delete_id in &delete_ids {
        disconnect_connected_chat(state, delete_id)?;
    }
    game_state_snapshots::delete_tracker_snapshots_for_chats(state, &delete_ids)?;
    delete_gallery_for_chats(state, &delete_id_set)?;
    // NPC avatars live inline in chat metadata (gameNpcs / presentCharacters), not as
    // tracked records, so they have no managed-file cleanup hook. Best-effort prefix scan
    // of avatars/npc by deleted chat id (mirrors delete_gallery_for_chats) to avoid orphans.
    super::avatars::remove_npc_avatar_files_for_chats(state, &delete_id_set);
    state.with_message_mutations_lock(|| {
        message_swipe_storage::delete_message_rows_for_chats_with_swipes(state, &delete_id_set)
    })?;
    for delete_id in &delete_ids {
        agents::delete_agent_bookkeeping_for_chat(state, delete_id)?;
    }
    delete_memory_jobs_for_chats(&state.storage, &delete_id_set)?;

    state.storage.delete_where_matching("chats", |row| {
        row.get("id")
            .and_then(Value::as_str)
            .is_some_and(|id| delete_id_set.contains(id))
    })?;
    Ok(delete_ids)
}

/// Chats that live inside another chat and go when it goes: a fanfic chapter's comment threads.
fn owned_chat_ids(state: &AppState, owner_chat_id: &str) -> AppResult<Vec<String>> {
    let filters = Map::from_iter([(
        "ownerChatId".to_string(),
        Value::String(owner_chat_id.to_string()),
    )]);
    Ok(state
        .storage
        .list_where("chats", &filters)?
        .iter()
        .filter_map(|chat| string_field(chat, "id"))
        .collect())
}

/// Background work queued per chat (memory jobs, Director refreshes). Once the chat is gone these jobs can only fail against its
/// missing messages, and every worker pass re-reads the whole collection.
const CHAT_SCOPED_MEMORY_JOB_COLLECTIONS: [&str; 4] = [
    "memory-capture-jobs",
    "memory-maintenance-jobs",
    "background-jobs",
    "story-consolidation-jobs",
];

fn memory_job_chat_id(job: &Value) -> Option<&str> {
    job.get("chatId")
        .and_then(Value::as_str)
        .or_else(|| job.get("ownerChatId").and_then(Value::as_str))
        .or_else(|| {
            let scope = job.get("target")?.get("scope")?;
            (scope.get("kind").and_then(Value::as_str) == Some("chat"))
                .then(|| scope.get("id").and_then(Value::as_str))
                .flatten()
        })
}

fn delete_memory_jobs_for_chats(
    storage: &marinara_storage::FileStorage,
    chat_ids: &HashSet<String>,
) -> AppResult<usize> {
    if chat_ids.is_empty() {
        return Ok(0);
    }
    let mut deleted = 0;
    for collection in CHAT_SCOPED_MEMORY_JOB_COLLECTIONS {
        deleted += storage.delete_where_matching(collection, |job| {
            memory_job_chat_id(job).is_some_and(|chat_id| chat_ids.contains(chat_id))
        })?;
    }
    Ok(deleted)
}

/// One-time sweep for jobs left behind by chats deleted before deletion removed them.
pub(crate) fn prune_orphaned_memory_jobs(
    storage: &marinara_storage::FileStorage,
) -> AppResult<usize> {
    let chat_ids = storage
        .list("chats")?
        .iter()
        .filter_map(|chat| chat.get("id").and_then(Value::as_str).map(str::to_string))
        .collect::<HashSet<_>>();
    let mut deleted = 0;
    for collection in CHAT_SCOPED_MEMORY_JOB_COLLECTIONS {
        deleted += storage.delete_where_matching(collection, |job| {
            memory_job_chat_id(job).is_some_and(|chat_id| !chat_ids.contains(chat_id))
        })?;
    }
    Ok(deleted)
}

fn delete_gallery_for_chats(state: &AppState, chat_ids: &HashSet<String>) -> AppResult<usize> {
    if chat_ids.is_empty() {
        return Ok(0);
    }
    let rows = state.storage.list("gallery")?;
    for row in rows.iter().filter(|row| {
        row.get("chatId")
            .and_then(Value::as_str)
            .is_some_and(|chat_id| chat_ids.contains(chat_id))
    }) {
        if let Some(filename) = row.get("filename").and_then(Value::as_str) {
            super::managed_thumbnails::remove_managed_thumbnail_files(
                state,
                super::managed_thumbnails::ManagedThumbnailKind::Gallery,
                filename,
            );
        }
        remove_managed_record_file(state, "gallery", row, "filePath", "filename");
    }
    for chat_id in chat_ids {
        if let Some(dir) = super::integrations::voice_note_dir_for_chat(state, chat_id) {
            if dir.exists() {
                if let Err(error) = fs::remove_dir_all(&dir) {
                    log::warn!("could not delete voice notes in {}: {error}", dir.display());
                }
            }
        }
    }
    state.storage.delete_where_matching("gallery", |row| {
        row.get("chatId")
            .and_then(Value::as_str)
            .is_some_and(|chat_id| chat_ids.contains(chat_id))
    })
}

fn chat_game_state_is_bootstrap(chat: &Value) -> bool {
    chat.get("gameState")
        .and_then(Value::as_object)
        .and_then(|game_state| game_state.get("messageId"))
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or_default()
        .is_empty()
}

fn scene_delete_scope(
    state: &AppState,
    chat_id: &str,
    root_chat: &Value,
) -> AppResult<Vec<String>> {
    let mut delete_ids = std::collections::BTreeSet::new();

    let meta = metadata_map(root_chat);
    if meta
        .get("sceneOriginChatId")
        .and_then(Value::as_str)
        .map(str::trim)
        .is_some_and(|origin_id| !origin_id.is_empty())
    {
        delete_ids.insert(chat_id.to_string());
    }
    insert_owned_scene_chat_id(
        state,
        &mut delete_ids,
        chat_id,
        meta.get("activeSceneChatId"),
    )?;
    let mut has_declared_scene_children = meta
        .get("activeSceneChatId")
        .and_then(Value::as_str)
        .map(str::trim)
        .is_some_and(|id| !id.is_empty());
    if let Some(history) = meta.get("roleplaySceneHistory").and_then(Value::as_array) {
        has_declared_scene_children = has_declared_scene_children || !history.is_empty();
        for entry in history {
            let record = object_or_parse(Some(entry));
            insert_owned_scene_chat_id(state, &mut delete_ids, chat_id, record.get("sceneChatId"))?;
        }
    }
    if !has_declared_scene_children {
        return Ok(delete_ids.into_iter().collect());
    }

    for chat in state.storage.list("chats")? {
        let meta = metadata_map(&chat);
        if meta
            .get("sceneOriginChatId")
            .and_then(Value::as_str)
            .map(str::trim)
            == Some(chat_id)
        {
            if let Some(id) = chat.get("id").and_then(Value::as_str) {
                delete_ids.insert(id.to_string());
            }
        }
    }

    Ok(delete_ids.into_iter().collect())
}

fn insert_owned_scene_chat_id(
    state: &AppState,
    ids: &mut std::collections::BTreeSet<String>,
    origin_chat_id: &str,
    value: Option<&Value>,
) -> AppResult<()> {
    let Some(id) = value
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|id| !id.is_empty())
    else {
        return Ok(());
    };
    let Some(chat) = state.storage.get("chats", id)? else {
        return Ok(());
    };
    let meta = metadata_map(&chat);
    if meta
        .get("sceneOriginChatId")
        .and_then(Value::as_str)
        .map(str::trim)
        == Some(origin_chat_id)
    {
        ids.insert(id.to_string());
    }
    Ok(())
}

fn clear_character_scene_memories(state: &AppState, scene_chat_ids: &[String]) -> AppResult<()> {
    if scene_chat_ids.is_empty() {
        return Ok(());
    }
    let scene_ids = scene_chat_ids
        .iter()
        .map(String::as_str)
        .collect::<std::collections::BTreeSet<_>>();
    for character in state.storage.list("characters")? {
        let Some(character_id) = character.get("id").and_then(Value::as_str) else {
            continue;
        };
        let mut data = object_or_parse(character.get("data"));
        let mut extensions = object_or_parse(data.get("extensions"));
        let Some(memories) = extensions
            .get("characterMemories")
            .and_then(Value::as_array)
        else {
            continue;
        };
        let retained = memories
            .iter()
            .filter(|memory| {
                object_or_parse(Some(memory))
                    .get("sceneChatId")
                    .and_then(Value::as_str)
                    .is_none_or(|scene_chat_id| !scene_ids.contains(scene_chat_id))
            })
            .cloned()
            .collect::<Vec<_>>();
        if retained.len() == memories.len() {
            continue;
        }
        extensions.insert("characterMemories".to_string(), Value::Array(retained));
        data.insert("extensions".to_string(), Value::Object(extensions));
        state
            .storage
            .patch("characters", character_id, json!({ "data": data }))?;
    }
    Ok(())
}

fn clear_deleted_scene_references(
    state: &AppState,
    deleted_chat_id: &str,
    scene_chat_ids: &[String],
) -> AppResult<()> {
    if scene_chat_ids.is_empty() {
        return Ok(());
    }
    let scene_ids = scene_chat_ids
        .iter()
        .map(String::as_str)
        .collect::<std::collections::BTreeSet<_>>();
    for scene_id in scene_chat_ids {
        let Some(scene_chat) = state.storage.get("chats", scene_id)? else {
            continue;
        };
        let origin_id = metadata_map(&scene_chat)
            .get("sceneOriginChatId")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|id| !id.is_empty() && *id != deleted_chat_id)
            .map(str::to_string);
        let Some(origin_id) = origin_id else {
            continue;
        };
        let Some(origin_chat) = state.storage.get("chats", &origin_id)? else {
            continue;
        };
        let mut meta = metadata_map(&origin_chat);
        if meta
            .get("activeSceneChatId")
            .and_then(Value::as_str)
            .is_some_and(|id| scene_ids.contains(id))
        {
            meta.insert("activeSceneChatId".to_string(), Value::Null);
            meta.insert("sceneBusyCharIds".to_string(), Value::Null);
        }
        if let Some(history) = meta.get("roleplaySceneHistory").and_then(Value::as_array) {
            let retained = history
                .iter()
                .filter(|entry| {
                    object_or_parse(Some(entry))
                        .get("sceneChatId")
                        .and_then(Value::as_str)
                        .is_none_or(|scene_chat_id| !scene_ids.contains(scene_chat_id))
                })
                .cloned()
                .collect::<Vec<_>>();
            if retained.len() != history.len() {
                let next_summary = retained
                    .last()
                    .and_then(|entry| {
                        object_or_parse(Some(entry))
                            .get("summary")
                            .and_then(Value::as_str)
                            .map(str::to_string)
                    })
                    .filter(|summary| !summary.trim().is_empty());
                meta.insert("roleplaySceneHistory".to_string(), Value::Array(retained));
                meta.insert(
                    "lastRoleplaySceneSummary".to_string(),
                    next_summary.map(Value::String).unwrap_or(Value::Null),
                );
            }
        }
        let linked_to_deleted_scene = origin_chat
            .get("connectedChatId")
            .and_then(Value::as_str)
            .is_some_and(|id| scene_ids.contains(id));
        let mut given_back_link = Value::Null;
        if linked_to_deleted_scene {
            // A scene borrows its origin's link while it runs; give the earlier link back when it's still mutual.
            if let Some(previous_id) = remembered_scene_link(&meta, deleted_chat_id, &scene_ids) {
                if let Some(previous_chat) = state.storage.get("chats", &previous_id)? {
                    if previous_chat.get("connectedChatId").and_then(Value::as_str)
                        == Some(origin_id.as_str())
                    {
                        given_back_link = Value::String(previous_id);
                    }
                }
            }
            meta.insert(SCENE_PREVIOUS_LINK_KEY.to_string(), Value::Null);
        }
        let mut patch = Map::new();
        patch.insert("metadata".to_string(), Value::Object(meta));
        if linked_to_deleted_scene {
            patch.insert("connectedChatId".to_string(), given_back_link);
        }
        state
            .storage
            .patch("chats", &origin_id, Value::Object(patch))?;
    }
    Ok(())
}

/// Origin metadata: the chat the origin was linked to before a scene took its link over.
const SCENE_PREVIOUS_LINK_KEY: &str = "scenePreviousConnectedChatId";

fn remembered_scene_link(
    origin_meta: &Map<String, Value>,
    deleted_chat_id: &str,
    scene_ids: &std::collections::BTreeSet<&str>,
) -> Option<String> {
    origin_meta
        .get(SCENE_PREVIOUS_LINK_KEY)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|id| !id.is_empty() && *id != deleted_chat_id && !scene_ids.contains(id))
        .map(str::to_string)
}

fn object_or_parse(value: Option<&Value>) -> Map<String, Value> {
    match value {
        Some(Value::Object(object)) => object.clone(),
        Some(Value::String(raw)) => serde_json::from_str::<Value>(raw)
            .ok()
            .and_then(|value| value.as_object().cloned())
            .unwrap_or_default(),
        _ => Map::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::AppState;
    use std::sync::{Arc, Barrier};
    use std::thread;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn test_state(label: &str) -> AppState {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after unix epoch")
            .as_nanos();
        let path = std::env::temp_dir().join(format!("marinara-chat-delete-{label}-{nonce}"));
        if path.exists() {
            std::fs::remove_dir_all(&path).expect("stale temp chat delete dir should be removable");
        }
        AppState::from_data_dir(path, Vec::new()).expect("test app state should initialize")
    }

    fn memory_ids(value: &Value) -> Vec<String> {
        value
            .as_array()
            .expect("memory list should be an array")
            .iter()
            .filter_map(|memory| {
                memory
                    .get("id")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned)
            })
            .collect()
    }

    fn note_ids(value: &Value) -> Vec<String> {
        value
            .as_array()
            .expect("notes should be an array")
            .iter()
            .filter_map(|note| {
                note.get("id")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned)
            })
            .collect()
    }

    fn seed_memory_cleanup_failure_chat(
        state: &AppState,
        content: &str,
        active_swipe_index: usize,
        swipes: Value,
    ) {
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Memory failure chat",
                    "memories": [
                        {
                            "id": "keep-before",
                            "messageIds": ["message-before"],
                            "lastMessageAt": "2026-06-01T09:00:00.000Z"
                        },
                        {
                            "id": "__fail_after_message_mutation__",
                            "messageIds": ["message-before"],
                            "lastMessageAt": "2026-06-01T09:30:00.000Z"
                        },
                        {
                            "id": "drop-edited",
                            "messageIds": ["message-1"],
                            "lastMessageAt": "2026-06-01T10:00:00.000Z"
                        },
                        {
                            "id": "drop-newer",
                            "messageIds": ["message-newer"],
                            "lastMessageAt": "2026-06-01T10:01:00.000Z"
                        }
                    ]
                }),
            )
            .expect("chat should seed");
        message_swipe_storage::create_message(
            state,
            json!({
                "id": "message-1",
                "chatId": "chat-1",
                "role": "assistant",
                "content": content,
                "createdAt": "2026-06-01T10:00:00.000Z",
                "activeSwipeIndex": active_swipe_index,
                "swipes": swipes
            }),
        )
        .expect("message should seed");
    }

    fn stored_chat(state: &AppState) -> Value {
        state
            .storage
            .get("chats", "chat-1")
            .expect("chat should read")
            .expect("chat should exist")
    }

    fn stored_message(state: &AppState) -> Value {
        state
            .storage
            .get("messages", "message-1")
            .expect("message should read")
            .expect("message should exist")
    }

    fn memory_cleanup_failure_ids() -> Vec<String> {
        vec![
            "keep-before".to_string(),
            "__fail_after_message_mutation__".to_string(),
            "drop-edited".to_string(),
            "drop-newer".to_string(),
        ]
    }

    #[test]
    fn update_message_content_if_unchanged_prunes_stale_and_newer_memories() {
        let state = test_state("chat-memory-edit-prune");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Memory chat",
                    "memories": [
                        {
                            "id": "old",
                            "messageIds": ["message-old"],
                            "lastMessageAt": "2026-06-01T09:00:00.000Z"
                        },
                        {
                            "id": "edited",
                            "messageIds": ["message-2"],
                            "lastMessageAt": "2026-06-01T10:01:00.000Z"
                        },
                        {
                            "id": "newer",
                            "messageIds": ["message-newer"],
                            "lastMessageAt": "2026-06-01T10:02:00.000Z"
                        },
                        {
                            "id": "created-only-newer",
                            "createdAt": "2026-06-01T10:03:00.000Z"
                        }
                    ]
                }),
            )
            .expect("chat should seed");
        message_swipe_storage::create_message(
            &state,
            json!({
                "id": "message-2",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "old visible text",
                "createdAt": "2026-06-01T10:01:00.000Z",
                "swipes": [{ "content": "old visible text" }]
            }),
        )
        .expect("message should seed");

        update_message_content_if_unchanged(
            &state,
            "chat-1",
            "message-2",
            "old visible text",
            "new visible text",
        )
        .expect("matching edit should update");
        let chat = state
            .storage
            .get("chats", "chat-1")
            .expect("chat should read")
            .expect("chat should exist");

        assert_eq!(
            memory_ids(&chat["memories"]),
            vec!["old", "created-only-newer"]
        );
    }

    #[test]
    fn update_message_content_if_unchanged_noop_preserves_memories() {
        let state = test_state("chat-memory-edit-noop");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Memory chat",
                    "memories": [
                        {
                            "id": "existing",
                            "messageIds": ["message-1"],
                            "lastMessageAt": "2026-06-01T10:00:00.000Z"
                        }
                    ]
                }),
            )
            .expect("chat should seed");
        message_swipe_storage::create_message(
            &state,
            json!({
                "id": "message-1",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "same visible text",
                "createdAt": "2026-06-01T10:00:00.000Z",
                "swipes": [{ "content": "same visible text" }]
            }),
        )
        .expect("message should seed");

        let result = update_message_content_if_unchanged(
            &state,
            "chat-1",
            "message-1",
            "same visible text",
            "same visible text",
        )
        .expect("no-op edit should still return updated");
        let chat = state
            .storage
            .get("chats", "chat-1")
            .expect("chat should read")
            .expect("chat should exist");

        assert_eq!(result["updated"], json!(true));
        assert_eq!(memory_ids(&chat["memories"]), vec!["existing"]);
    }

    #[test]
    fn update_message_content_if_unchanged_failed_match_preserves_memories() {
        let state = test_state("chat-memory-edit-failed-match");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Memory chat",
                    "memories": "{not valid json"
                }),
            )
            .expect("chat should seed");
        message_swipe_storage::create_message(
            &state,
            json!({
                "id": "message-1",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "current text",
                "createdAt": "2026-06-01T10:00:00.000Z",
                "swipes": [{ "content": "current text" }]
            }),
        )
        .expect("message should seed");

        let result = update_message_content_if_unchanged(
            &state,
            "chat-1",
            "message-1",
            "stale text",
            "new text",
        )
        .expect("failed expected-content check should not touch malformed memories");
        let message = state
            .storage
            .get("messages", "message-1")
            .expect("message should read")
            .expect("message should exist");

        assert_eq!(result["updated"], json!(false));
        assert_eq!(message["content"], json!("current text"));
    }

    #[test]
    fn update_message_content_if_unchanged_missing_message_returns_false() {
        let state = test_state("chat-memory-edit-missing");

        let result = update_message_content_if_unchanged(
            &state,
            "chat-1",
            "missing-message",
            "old text",
            "new text",
        )
        .expect("missing conditional target should not fail transport");

        assert_eq!(result, json!({ "updated": false }));
    }

    #[test]
    fn conditional_message_write_rechecks_content_inside_atomic_update() {
        let state = test_state("chat-memory-edit-atomic-recheck");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Memory chat",
                    "memories": "{not valid json"
                }),
            )
            .expect("chat should seed");
        message_swipe_storage::create_message(
            &state,
            json!({
                "id": "message-1",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "first",
                "createdAt": "2026-06-01T10:00:00.000Z",
                "swipes": [{ "content": "first" }]
            }),
        )
        .expect("message should seed");
        state
            .storage
            .patch("messages", "message-1", json!({ "content": "third" }))
            .expect("message row should be patched");
        state
            .storage
            .patch(
                message_swipe_storage::COLLECTION,
                "message-1::swipe::0",
                json!({ "content": "third" }),
            )
            .expect("message sidecar should be patched");

        let result =
            update_message_content_if_unchanged(&state, "chat-1", "message-1", "first", "second")
                .expect("stale conditional write should return a false result");
        let mut current = stored_message(&state);
        message_swipe_storage::materialize_message(&state, &mut current, true)
            .expect("current message should materialize");
        let chat = stored_chat(&state);

        assert_eq!(result["updated"], json!(false));
        assert_eq!(current["content"], json!("third"));
        assert_eq!(current["swipes"][0]["content"], json!("third"));
        assert_eq!(chat["memories"], json!("{not valid json"));
    }

    #[test]
    fn conditional_message_write_does_not_resurrect_deleted_message() {
        let state = test_state("chat-memory-edit-no-resurrect");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Memory chat",
                    "memories": []
                }),
            )
            .expect("chat should seed");
        message_swipe_storage::create_message(
            &state,
            json!({
                "id": "message-1",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "first",
                "createdAt": "2026-06-01T10:00:00.000Z",
                "swipes": [{ "content": "first" }]
            }),
        )
        .expect("message should seed");
        message_swipe_storage::delete_message_rows_with_swipes(&state, &["message-1".to_string()])
            .expect("message delete should succeed");

        let result =
            update_message_content_if_unchanged(&state, "chat-1", "message-1", "first", "second")
                .expect("deleted conditional target should return a false result");
        let sidecars = state
            .storage
            .list(message_swipe_storage::COLLECTION)
            .expect("sidecars should read");

        assert_eq!(result["updated"], json!(false));
        assert!(state
            .storage
            .get("messages", "message-1")
            .expect("message lookup should not fail")
            .is_none());
        assert!(sidecars.is_empty());
    }

    #[test]
    fn update_message_content_if_unchanged_preserves_fresh_non_content_fields() {
        let state = test_state("chat-memory-edit-preserve-row-fields");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Memory chat",
                    "memories": []
                }),
            )
            .expect("chat should seed");
        message_swipe_storage::create_message(
            &state,
            json!({
                "id": "message-1",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "first",
                "createdAt": "2026-06-01T10:00:00.000Z",
                "activeSwipeIndex": 0,
                "swipes": [
                    { "content": "first" },
                    { "content": "first" }
                ]
            }),
        )
        .expect("message should seed");
        state
            .storage
            .patch(
                "messages",
                "message-1",
                json!({
                    "activeSwipeIndex": 1,
                    "characterId": "char-fresh",
                    "extra": { "fresh": true }
                }),
            )
            .expect("fresh parent fields should patch");

        let result =
            update_message_content_if_unchanged(&state, "chat-1", "message-1", "first", "second")
                .expect("matching conditional update should succeed");
        let message = &result["message"];

        assert_eq!(result["updated"], json!(true));
        assert_eq!(message["content"], json!("second"));
        assert_eq!(message["activeSwipeIndex"], json!(1));
        assert_eq!(message["characterId"], json!("char-fresh"));
        assert_eq!(message["extra"]["fresh"], json!(true));
        assert_eq!(message["swipes"][0]["content"], json!("first"));
        assert_eq!(message["swipes"][1]["content"], json!("second"));
    }

    #[test]
    fn update_message_content_if_unchanged_preserves_fresh_inactive_swipe_sidecar() {
        let state = test_state("chat-memory-edit-preserve-sidecar");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Memory chat",
                    "memories": []
                }),
            )
            .expect("chat should seed");
        message_swipe_storage::create_message(
            &state,
            json!({
                "id": "message-1",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "first",
                "createdAt": "2026-06-01T10:00:00.000Z",
                "activeSwipeIndex": 0,
                "swipes": [
                    { "content": "first" },
                    { "content": "old inactive" }
                ]
            }),
        )
        .expect("message should seed");
        state
            .storage
            .patch(
                message_swipe_storage::COLLECTION,
                "message-1::swipe::1",
                json!({
                    "content": "fresh inactive",
                    "extra": { "side": "fresh" },
                    "characterId": "char-side"
                }),
            )
            .expect("fresh inactive sidecar should patch");

        let result =
            update_message_content_if_unchanged(&state, "chat-1", "message-1", "first", "second")
                .expect("matching conditional update should succeed");
        let message = &result["message"];

        assert_eq!(result["updated"], json!(true));
        assert_eq!(message["content"], json!("second"));
        assert_eq!(message["swipes"][0]["content"], json!("second"));
        assert_eq!(message["swipes"][1]["content"], json!("fresh inactive"));
        assert_eq!(message["swipes"][1]["extra"]["side"], json!("fresh"));
        assert_eq!(message["swipes"][1]["characterId"], json!("char-side"));
    }

    #[test]
    fn update_message_content_if_unchanged_malformed_memories_fail_before_message_write() {
        let state = test_state("chat-memory-edit-malformed-preflight");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Memory chat",
                    "memories": "{not valid json"
                }),
            )
            .expect("chat should seed");
        message_swipe_storage::create_message(
            &state,
            json!({
                "id": "message-1",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "old visible text",
                "createdAt": "2026-06-01T10:00:00.000Z",
                "swipes": [{ "content": "old visible text" }]
            }),
        )
        .expect("message should seed");

        let error = update_message_content_if_unchanged(
            &state,
            "chat-1",
            "message-1",
            "old visible text",
            "new visible text",
        )
        .expect_err("malformed memories should fail before message write");
        let message = state
            .storage
            .get("messages", "message-1")
            .expect("message should read")
            .expect("message should exist");

        assert_eq!(error.code, "invalid_input");
        assert_eq!(message["content"], json!("old visible text"));
    }

    #[test]
    fn update_message_content_if_unchanged_rolls_back_when_memory_cleanup_fails() {
        let state = test_state("chat-memory-edit-atomic-failure");
        seed_memory_cleanup_failure_chat(
            &state,
            "old visible text",
            0,
            json!([
                { "content": "old visible text" }
            ]),
        );

        let error = update_message_content_if_unchanged(
            &state,
            "chat-1",
            "message-1",
            "old visible text",
            "new visible text",
        )
        .expect_err("cleanup failure should abort the conditional edit");
        let message = stored_message(&state);
        let chat = stored_chat(&state);

        assert_eq!(error.code, "invalid_input");
        assert_eq!(message["content"], json!("old visible text"));
        assert_eq!(memory_ids(&chat["memories"]), memory_cleanup_failure_ids());
    }

    #[test]
    fn mark_autonomous_unread_accumulates_count_and_character_ids() {
        let state = test_state("autonomous-unread-accumulates");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Autonomous chat",
                    "metadata": {
                        "autonomousUnreadCount": 2,
                        "autonomousUnreadCharacterIds": [" char-a ", "char-a", "   ", "", 7],
                        "autonomousUnreadAt": "2026-06-01T00:00:00.000Z"
                    }
                }),
            )
            .expect("chat should be created");

        let updated = mark_autonomous_unread(
            &state,
            "chat-1",
            json!({ "characterId": "char-b", "count": 3 }),
        )
        .expect("unread mark should succeed");

        let metadata = updated
            .get("metadata")
            .and_then(Value::as_object)
            .expect("metadata should remain an object");
        assert_eq!(metadata.get("autonomousUnreadCount"), Some(&json!(5)));
        assert_eq!(
            metadata.get("autonomousUnreadCharacterIds"),
            Some(&json!(["char-a", "char-b"]))
        );
        assert_ne!(
            metadata.get("autonomousUnreadAt").and_then(Value::as_str),
            Some("2026-06-01T00:00:00.000Z")
        );

        let updated = mark_autonomous_unread(&state, "chat-1", json!({ "characterId": "char-b" }))
            .expect("default unread mark should succeed");
        let metadata = updated
            .get("metadata")
            .and_then(Value::as_object)
            .expect("metadata should remain an object");
        assert_eq!(metadata.get("autonomousUnreadCount"), Some(&json!(6)));
        assert_eq!(
            metadata.get("autonomousUnreadCharacterIds"),
            Some(&json!(["char-a", "char-b"]))
        );
    }

    #[test]
    fn mark_autonomous_unread_preserves_concurrent_marks() {
        let state = test_state("autonomous-unread-concurrent");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Autonomous chat",
                    "metadata": {
                        "autonomousUnreadCount": 0,
                        "autonomousUnreadCharacterIds": []
                    }
                }),
            )
            .expect("chat should be created");

        const WORKERS: usize = 12;
        let barrier = Arc::new(Barrier::new(WORKERS));
        let mut handles = Vec::with_capacity(WORKERS);
        for index in 0..WORKERS {
            let state = state.clone();
            let barrier = Arc::clone(&barrier);
            handles.push(thread::spawn(move || {
                barrier.wait();
                mark_autonomous_unread(
                    &state,
                    "chat-1",
                    json!({ "characterId": format!("char-{index}") }),
                )
                .expect("concurrent unread mark should succeed");
            }));
        }
        for handle in handles {
            handle.join().expect("worker should not panic");
        }

        let chat = state
            .storage
            .get("chats", "chat-1")
            .expect("chat lookup should succeed")
            .expect("chat should still exist");
        let metadata = chat
            .get("metadata")
            .and_then(Value::as_object)
            .expect("metadata should remain an object");
        assert_eq!(
            metadata.get("autonomousUnreadCount"),
            Some(&json!(WORKERS as i64))
        );
        let ids = metadata
            .get("autonomousUnreadCharacterIds")
            .and_then(Value::as_array)
            .expect("character ids should remain an array")
            .iter()
            .filter_map(Value::as_str)
            .collect::<HashSet<_>>();
        assert_eq!(ids.len(), WORKERS);
        for index in 0..WORKERS {
            assert!(ids.contains(format!("char-{index}").as_str()));
        }
    }

    #[test]
    fn mark_autonomous_unread_trims_and_rejects_blank_character_ids() {
        let state = test_state("autonomous-unread-character-id-normalization");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Autonomous chat",
                    "metadata": {
                        "autonomousUnreadCount": 1,
                        "autonomousUnreadCharacterIds": ["char-a"]
                    }
                }),
            )
            .expect("chat should be created");

        let updated =
            mark_autonomous_unread(&state, "chat-1", json!({ "characterId": "  char-b  " }))
                .expect("trimmed character id should succeed");
        let metadata = updated
            .get("metadata")
            .and_then(Value::as_object)
            .expect("metadata should remain an object");
        assert_eq!(
            metadata.get("autonomousUnreadCharacterIds"),
            Some(&json!(["char-a", "char-b"]))
        );

        let result = mark_autonomous_unread(&state, "chat-1", json!({ "characterId": "   " }));

        assert!(result.is_err(), "blank character id should be rejected");
        let chat = state
            .storage
            .get("chats", "chat-1")
            .expect("chat lookup should succeed")
            .expect("chat should still exist");
        let metadata = chat
            .get("metadata")
            .and_then(Value::as_object)
            .expect("metadata should remain an object");
        assert_eq!(metadata.get("autonomousUnreadCount"), Some(&json!(2)));
        assert_eq!(
            metadata.get("autonomousUnreadCharacterIds"),
            Some(&json!(["char-a", "char-b"]))
        );
    }

    #[test]
    fn mark_autonomous_unread_rejects_invalid_count() {
        let state = test_state("autonomous-unread-invalid-count");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Autonomous chat",
                    "metadata": {
                        "autonomousUnreadCount": 2,
                        "autonomousUnreadCharacterIds": ["char-a"]
                    }
                }),
            )
            .expect("chat should be created");

        let result = mark_autonomous_unread(&state, "chat-1", json!({ "count": 101 }));

        assert!(result.is_err(), "oversized count should be rejected");
        let chat = state
            .storage
            .get("chats", "chat-1")
            .expect("chat lookup should succeed")
            .expect("chat should still exist");
        let metadata = chat
            .get("metadata")
            .and_then(Value::as_object)
            .expect("metadata should remain an object");
        assert_eq!(metadata.get("autonomousUnreadCount"), Some(&json!(2)));
        assert_eq!(
            metadata.get("autonomousUnreadCharacterIds"),
            Some(&json!(["char-a"]))
        );
    }

    #[test]
    fn chat_note_commands_only_target_durable_notes() {
        let state = test_state("chat-note-command-filter");
        let mixed_notes = json!([
            {
                "id": "durable-note",
                "type": "note",
                "content": "Keep this as a settings note",
                "sourceChatId": "conversation-1",
                "targetChatId": "roleplay-1"
            },
            {
                "id": "queued-influence",
                "type": "influence",
                "content": "Use once in prompt assembly",
                "sourceChatId": "conversation-1",
                "targetChatId": "roleplay-1",
                "consumed": false
            },
            {
                "id": "runtime-memory",
                "type": "memory",
                "content": "Non-note runtime entry"
            },
            {
                "id": "untyped-entry",
                "content": "Non-note entry without durable note semantics"
            }
        ]);
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "roleplay-1",
                    "name": "Roleplay",
                    "notes": mixed_notes
                }),
            )
            .unwrap();

        let listed = list_chat_notes(&state, "roleplay-1").unwrap();
        assert_eq!(note_ids(&listed), vec!["durable-note"]);

        delete_chat_note(&state, "roleplay-1", "queued-influence").unwrap();
        let chat = state.storage.get("chats", "roleplay-1").unwrap().unwrap();
        assert_eq!(
            note_ids(chat.get("notes").unwrap()),
            vec![
                "durable-note",
                "queued-influence",
                "runtime-memory",
                "untyped-entry"
            ],
            "delete by note id should not remove influence or other non-note entries"
        );

        delete_chat_note(&state, "roleplay-1", "durable-note").unwrap();
        let chat = state.storage.get("chats", "roleplay-1").unwrap().unwrap();
        assert_eq!(
            note_ids(chat.get("notes").unwrap()),
            vec!["queued-influence", "runtime-memory", "untyped-entry"]
        );

        state
            .storage
            .patch(
                "chats",
                "roleplay-1",
                json!({
                    "notes": [
                        { "id": "note-a", "type": "note", "content": "Clear me" },
                        { "id": "note-b", "type": "note", "content": "Clear me too" },
                        { "id": "influence-a", "type": "influence", "content": "Keep me" },
                        { "id": "memory-a", "type": "memory", "content": "Keep me too" }
                    ]
                }),
            )
            .unwrap();
        clear_chat_notes(&state, "roleplay-1").unwrap();
        let chat = state.storage.get("chats", "roleplay-1").unwrap().unwrap();
        assert_eq!(
            note_ids(chat.get("notes").unwrap()),
            vec!["influence-a", "memory-a"],
            "clear should remove durable notes without clearing influences"
        );
    }

    #[test]
    fn delete_chat_removes_its_voice_notes_only() {
        let state = test_state("voice-note-delete");
        for id in ["chat-1", "chat-2"] {
            state
                .storage
                .create("chats", json!({ "id": id, "name": id }))
                .expect("chat should be created");
            let dir = state.data_dir.join("voice-notes").join(id);
            std::fs::create_dir_all(&dir).expect("voice note dir should be created");
            std::fs::write(dir.join("voice-a.mp3"), b"audio")
                .expect("voice note should be written");
        }

        delete_chat_with_messages(&state, "chat-1").expect("chat delete should succeed");

        assert!(!state.data_dir.join("voice-notes").join("chat-1").exists());
        assert!(state
            .data_dir
            .join("voice-notes")
            .join("chat-2")
            .join("voice-a.mp3")
            .exists());
    }

    #[test]
    fn delete_chat_removes_gallery_records_and_managed_files() {
        let state = test_state("gallery-delete");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Gallery chat"
                }),
            )
            .expect("chat should be created");
        let gallery_dir = state.data_dir.join("gallery");
        std::fs::create_dir_all(&gallery_dir).expect("gallery dir should be created");
        let image_path = gallery_dir.join("managed.png");
        std::fs::write(&image_path, b"managed").expect("managed image should be written");
        state
            .storage
            .create(
                "gallery",
                json!({
                    "id": "image-1",
                    "chatId": "chat-1",
                    "filePath": "managed.png",
                    "filename": "managed.png",
                    "url": "data:image/png;base64,bWFuYWdlZA=="
                }),
            )
            .expect("gallery row should be created");

        delete_chat_with_messages(&state, "chat-1").expect("chat delete should succeed");

        let mut filters = Map::new();
        filters.insert("chatId".to_string(), Value::String("chat-1".to_string()));
        assert!(
            state
                .storage
                .list_where("gallery", &filters)
                .expect("gallery should be readable")
                .is_empty(),
            "chat gallery rows should be removed"
        );
        assert!(
            !image_path.exists(),
            "managed gallery file should be removed"
        );
    }

    #[test]
    fn delete_connected_chat_clears_partner_link_and_pair_notes() {
        let state = test_state("delete-connected-chat-notes");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "conversation-1",
                    "name": "Conversation",
                    "connectedChatId": "roleplay-1"
                }),
            )
            .unwrap();
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "roleplay-1",
                    "name": "Roleplay",
                    "connectedChatId": "conversation-1",
                    "notes": [
                        {
                            "id": "connected-note",
                            "type": "note",
                            "content": "Remove durable note from deleted chat",
                            "sourceChatId": "conversation-1",
                            "targetChatId": "roleplay-1"
                        },
                        {
                            "id": "connected-influence",
                            "type": "influence",
                            "content": "Remove queued influence from deleted chat",
                            "sourceChatId": "conversation-1",
                            "targetChatId": "roleplay-1",
                            "consumed": false
                        },
                        {
                            "id": "unrelated-note",
                            "type": "note",
                            "content": "Keep unrelated note",
                            "sourceChatId": "other-chat",
                            "targetChatId": "roleplay-1"
                        },
                        {
                            "id": "runtime-memory",
                            "type": "memory",
                            "content": "Keep runtime memory"
                        }
                    ]
                }),
            )
            .unwrap();

        let deleted = delete_chat_with_messages(&state, "conversation-1").unwrap();

        assert_eq!(deleted, vec!["conversation-1"]);
        assert!(state
            .storage
            .get("chats", "conversation-1")
            .unwrap()
            .is_none());
        let roleplay = state.storage.get("chats", "roleplay-1").unwrap().unwrap();
        assert!(roleplay.get("connectedChatId").is_some_and(Value::is_null));
        assert_eq!(
            note_ids(roleplay.get("notes").unwrap()),
            vec!["unrelated-note", "runtime-memory"]
        );
    }

    fn seed_memory_jobs(state: &AppState) {
        for (collection, job) in [
            (
                "memory-capture-jobs",
                json!({ "id": "capture-gone", "chatId": "chat-gone", "status": "pending" }),
            ),
            (
                "memory-capture-jobs",
                json!({ "id": "capture-keep", "chatId": "chat-keep", "status": "completed" }),
            ),
            (
                "memory-maintenance-jobs",
                json!({ "id": "maintenance-gone", "target": { "scope": { "kind": "chat", "id": "chat-gone" } } }),
            ),
            (
                "memory-maintenance-jobs",
                json!({ "id": "maintenance-keep", "target": { "scope": { "kind": "chat", "id": "chat-keep" } } }),
            ),
            (
                "memory-maintenance-jobs",
                json!({ "id": "maintenance-character", "target": { "scope": { "kind": "character", "id": "char-1" } } }),
            ),
            (
                "background-jobs",
                json!({ "id": "continuity-director:chat-gone", "chatId": "chat-gone", "status": "queued" }),
            ),
            (
                "background-jobs",
                json!({ "id": "continuity-director:chat-keep", "chatId": "chat-keep", "status": "queued" }),
            ),
        ] {
            state
                .storage
                .create(collection, job)
                .expect("job should seed");
        }
    }

    fn job_ids(state: &AppState, collection: &str) -> Vec<String> {
        let mut ids = state
            .storage
            .list(collection)
            .expect("jobs should list")
            .iter()
            .filter_map(|row| row.get("id").and_then(Value::as_str).map(str::to_string))
            .collect::<Vec<_>>();
        ids.sort();
        ids
    }

    #[test]
    fn deleting_a_chat_removes_its_queued_memory_jobs() {
        let state = test_state("chat-delete-memory-jobs");
        for chat_id in ["chat-gone", "chat-keep"] {
            state
                .storage
                .create("chats", json!({ "id": chat_id, "name": chat_id }))
                .expect("chat should be created");
        }
        seed_memory_jobs(&state);

        delete_chats_with_messages(&state, &["chat-gone".to_string()]).expect("chat should delete");

        assert_eq!(job_ids(&state, "memory-capture-jobs"), vec!["capture-keep"]);
        assert_eq!(
            job_ids(&state, "memory-maintenance-jobs"),
            vec!["maintenance-character", "maintenance-keep"]
        );
        assert_eq!(
            job_ids(&state, "background-jobs"),
            vec!["continuity-director:chat-keep"]
        );
    }

    #[test]
    fn orphaned_memory_job_sweep_keeps_live_and_unscoped_jobs() {
        let state = test_state("orphaned-memory-jobs");
        state
            .storage
            .create("chats", json!({ "id": "chat-keep", "name": "Kept" }))
            .expect("chat should be created");
        seed_memory_jobs(&state);

        let pruned = prune_orphaned_memory_jobs(&state.storage).expect("sweep should succeed");

        assert_eq!(pruned, 3);
        assert_eq!(job_ids(&state, "memory-capture-jobs"), vec!["capture-keep"]);
        assert_eq!(
            job_ids(&state, "memory-maintenance-jobs"),
            vec!["maintenance-character", "maintenance-keep"]
        );
        assert_eq!(
            job_ids(&state, "background-jobs"),
            vec!["continuity-director:chat-keep"]
        );
    }

    #[test]
    fn delete_chats_with_messages_removes_each_chat_and_its_messages_in_one_call() {
        let state = test_state("batch-chat-delete");
        for chat_id in ["chat-a", "chat-b", "chat-keep"] {
            state
                .storage
                .create("chats", json!({ "id": chat_id, "name": chat_id }))
                .expect("chat should be created");
            state
                .storage
                .create(
                    "messages",
                    json!({ "id": format!("{chat_id}-m1"), "chatId": chat_id, "role": "user", "content": "hi" }),
                )
                .expect("message should be created");
            state
                .storage
                .create(
                    message_swipe_storage::COLLECTION,
                    json!({
                        "id": format!("{chat_id}-s1"),
                        "chatId": chat_id,
                        "messageId": format!("{chat_id}-m1"),
                        "index": 1,
                        "content": "alt"
                    }),
                )
                .expect("swipe should be created");
        }

        let deleted = delete_chats_with_messages(
            &state,
            &[
                "chat-a".to_string(),
                "chat-b".to_string(),
                "missing".to_string(),
            ],
        )
        .expect("batch delete should succeed");

        assert_eq!(deleted, vec!["chat-a".to_string(), "chat-b".to_string()]);
        let ids = |collection: &str| {
            state
                .storage
                .list(collection)
                .expect("collection should list")
                .iter()
                .filter_map(|row| row.get("id").and_then(Value::as_str).map(ToOwned::to_owned))
                .collect::<Vec<_>>()
        };
        assert_eq!(ids("chats"), vec!["chat-keep".to_string()]);
        assert_eq!(ids("messages"), vec!["chat-keep-m1".to_string()]);
        assert_eq!(
            ids(message_swipe_storage::COLLECTION),
            vec!["chat-keep-s1".to_string()]
        );
    }

    #[test]
    fn deleting_a_chat_deletes_the_chats_it_owns_and_their_messages() {
        let state = test_state("owned-chat-delete");
        for chat in [
            json!({ "id": "fic", "name": "Fic", "mode": "fanfic" }),
            json!({ "id": "thread", "name": "Comments", "mode": "fanfic", "ownerChatId": "fic" }),
            json!({ "id": "other-thread", "name": "Comments", "mode": "fanfic", "ownerChatId": "other-fic" }),
        ] {
            let id = chat["id"].as_str().unwrap().to_string();
            state
                .storage
                .create("chats", chat)
                .expect("chat should be created");
            state
                .storage
                .create(
                    "messages",
                    json!({ "id": format!("{id}-m1"), "chatId": id, "role": "user", "content": "hi" }),
                )
                .expect("message should be created");
        }

        let deleted = delete_chat_with_messages(&state, "fic").expect("delete should succeed");

        assert_eq!(deleted, vec!["fic".to_string(), "thread".to_string()]);
        let ids = |collection: &str| {
            state
                .storage
                .list(collection)
                .expect("collection should list")
                .iter()
                .filter_map(|row| row.get("id").and_then(Value::as_str).map(ToOwned::to_owned))
                .collect::<Vec<_>>()
        };
        assert_eq!(ids("chats"), vec!["other-thread".to_string()]);
        assert_eq!(ids("messages"), vec!["other-thread-m1".to_string()]);
    }

    #[test]
    fn delete_chat_removes_agent_bookkeeping_for_deleted_chat_scope() {
        let state = test_state("agent-bookkeeping-delete");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "origin-chat",
                    "name": "Origin",
                    "metadata": { "activeSceneChatId": "scene-chat" }
                }),
            )
            .expect("origin chat should be created");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "scene-chat",
                    "name": "Scene",
                    "metadata": { "sceneOriginChatId": "origin-chat" }
                }),
            )
            .expect("scene chat should be created");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "other-chat",
                    "name": "Other"
                }),
            )
            .expect("other chat should be created");
        state
            .storage
            .upsert_with_id(
                "agents",
                "secret-plot-agent",
                json!({
                    "id": "secret-plot-agent",
                    "type": "secret-plot-driver",
                    "name": "Secret Plot Driver",
                    "settings": {}
                }),
            )
            .expect("secret plot agent should write");
        for (id, chat_id) in [
            ("run-origin", "origin-chat"),
            ("run-scene", "scene-chat"),
            ("run-other", "other-chat"),
        ] {
            state
                .storage
                .upsert_with_id(
                    "agent-runs",
                    id,
                    json!({
                        "id": id,
                        "agentConfigId": "agent-director",
                        "chatId": chat_id,
                        "success": true
                    }),
                )
                .expect("agent run should write");
        }
        for (id, chat_id) in [
            ("memory-origin", "origin-chat"),
            ("memory-scene", "scene-chat"),
            ("memory-other", "other-chat"),
        ] {
            state
                .storage
                .upsert_with_id(
                    "agent-memory",
                    id,
                    json!({
                        "id": id,
                        "agentConfigId": "agent-director",
                        "chatId": chat_id,
                        "key": "note",
                        "value": "kept"
                    }),
                )
                .expect("agent memory should write");
        }
        state
            .storage
            .upsert_with_id(
                "agent-memory",
                "memory-origin-arc",
                json!({
                    "id": "memory-origin-arc",
                    "agentConfigId": "secret-plot-agent",
                    "chatId": "origin-chat",
                    "key": "overarchingArc",
                    "value": "delete me too"
                }),
            )
            .expect("secret plot memory should write");
        state
            .storage
            .upsert_with_id(
                "agent-memory",
                "memory-scene-legacy",
                json!({
                    "id": "memory-scene-legacy",
                    "agent_config_id": "agent-director",
                    "chat_id": "scene-chat",
                    "key": "legacy-note",
                    "value": "delete legacy row too"
                }),
            )
            .expect("legacy agent memory should write");

        delete_chat_with_messages(&state, "origin-chat").expect("chat delete should succeed");

        let mut remaining_run_ids = state
            .storage
            .list("agent-runs")
            .expect("agent runs should be readable")
            .iter()
            .filter_map(|run| run.get("id").and_then(Value::as_str).map(ToOwned::to_owned))
            .collect::<Vec<_>>();
        remaining_run_ids.sort();
        assert_eq!(
            remaining_run_ids,
            vec!["run-other"],
            "agent runs should only remain for chats outside the delete scope"
        );

        let mut remaining_memory_ids = state
            .storage
            .list("agent-memory")
            .expect("agent memory should be readable")
            .iter()
            .filter_map(|memory| {
                memory
                    .get("id")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned)
            })
            .collect::<Vec<_>>();
        remaining_memory_ids.sort();
        assert_eq!(
            remaining_memory_ids,
            vec!["memory-other"],
            "agent memory should only remain for chats outside the delete scope"
        );
    }

    #[test]
    fn delete_chat_group_reports_exact_deleted_chat_ids_including_scene_children() {
        let state = test_state("group-delete-ids");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "origin-chat",
                    "name": "Origin",
                    "groupId": "group-1",
                    "metadata": { "activeSceneChatId": "scene-chat" }
                }),
            )
            .expect("origin chat should be created");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "scene-chat",
                    "name": "Scene",
                    "metadata": { "sceneOriginChatId": "origin-chat" }
                }),
            )
            .expect("scene chat should be created");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "sibling-chat",
                    "name": "Sibling",
                    "groupId": "group-1",
                    "metadata": {}
                }),
            )
            .expect("sibling chat should be created");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "other-chat",
                    "name": "Other",
                    "groupId": "group-other",
                    "metadata": {}
                }),
            )
            .expect("other chat should be created");

        let result = delete_chat_group(&state, "group-1").expect("group delete should succeed");
        let deleted_chat_ids: Vec<&str> = result["deletedChatIds"]
            .as_array()
            .expect("deleted chat ids should be returned")
            .iter()
            .map(|id| id.as_str().expect("deleted chat id should be a string"))
            .collect();

        assert_eq!(result.get("deleted").and_then(Value::as_i64), Some(2));
        assert_eq!(
            deleted_chat_ids,
            vec!["origin-chat", "scene-chat", "sibling-chat"]
        );
        assert!(state.storage.get("chats", "origin-chat").unwrap().is_none());
        assert!(state.storage.get("chats", "scene-chat").unwrap().is_none());
        assert!(state
            .storage
            .get("chats", "sibling-chat")
            .unwrap()
            .is_none());
        assert!(state.storage.get("chats", "other-chat").unwrap().is_some());
    }

    #[test]
    fn delete_chat_group_memory_policy_cleans_the_complete_group_scope_once() {
        let state = test_state("group-delete-memory-policy");
        for chat_id in ["chat-a", "chat-b"] {
            state
                .storage
                .create(
                    "chats",
                    json!({
                        "id": chat_id,
                        "name": chat_id,
                        "groupId": "group-1",
                        "metadata": {}
                    }),
                )
                .unwrap();
        }
        canonical_memory::create_memory(
            &state,
            json!({
                "id": "memory-shared-by-group",
                "kind": "fact",
                "status": "active",
                "scope": { "kind": "character", "id": "character-1" },
                "content": "A fact supported by both group chats.",
                "confidence": 0.9,
                "provenance": { "sourceChatId": "chat-a", "messageIds": ["message-a"] },
                "payload": { "sourceChatIds": ["chat-a", "chat-b"] }
            }),
        )
        .unwrap();

        let result = delete_chat_group_with_options(&state, "group-1", true).unwrap();

        assert_eq!(result["memoryCleanup"]["completed"], true);
        assert_eq!(result["memoryCleanup"]["deleted"], 1);
        assert_eq!(result["memoryCleanup"]["retainedShared"], 0);
        assert!(canonical_memory::get_memory(&state, "memory-shared-by-group").is_err());
    }

    #[test]
    fn branch_chat_enrolls_ungrouped_source_chat_into_the_new_group() {
        let state = test_state("branch-enroll-root");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "root-1",
                    "name": "New Roleplay",
                    "mode": "roleplay",
                    "characterIds": [],
                    "metadata": {}
                }),
            )
            .expect("source chat should be created");

        let branch = branch_chat(&state, "root-1", json!({})).expect("branch should be created");

        // The new branch joins a group keyed on the source chat id...
        assert_eq!(branch["groupId"], "root-1");

        // ...and the source/root chat is enrolled into that same group instead
        // of keeping groupId: null, so Manage Chat Files finds the branches
        // when opened from the original chat.
        let source = state
            .storage
            .get("chats", "root-1")
            .expect("source lookup should not fail")
            .expect("source chat should still exist");
        assert_eq!(source["groupId"], "root-1");

        let mut filters = Map::new();
        filters.insert("groupId".to_string(), Value::String("root-1".to_string()));
        let group_members = state
            .storage
            .list_where("chats", &filters)
            .expect("group listing should not fail");
        assert_eq!(group_members.len(), 2);
    }

    #[test]
    fn branch_chat_preserves_stable_name_and_sets_branch_display_name() {
        let state = test_state("branch-display-name");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "root-1",
                    "name": "Stable Chat Name",
                    "mode": "conversation",
                    "characterIds": [],
                    "folderId": "folder-1",
                    "metadata": {
                        "tags": ["ongoing"]
                    }
                }),
            )
            .expect("source chat should be created");

        let branch = branch_chat(&state, "root-1", json!({})).expect("branch should be created");

        assert_eq!(branch["name"], "Stable Chat Name");
        assert_eq!(branch["metadata"]["branchName"], "New Branch");
        assert_eq!(branch["metadata"]["tags"], json!(["ongoing"]));
        assert_eq!(branch["folderId"], "folder-1");

        let source = state
            .storage
            .get("chats", "root-1")
            .expect("source lookup should not fail")
            .expect("source chat should still exist");
        assert_eq!(source["name"], "Stable Chat Name");
        assert_eq!(source["metadata"].get("branchName"), None);

        let mut filters = Map::new();
        filters.insert("groupId".to_string(), Value::String("root-1".to_string()));
        let group_members = state
            .storage
            .list_where("chats", &filters)
            .expect("group listing should not fail");
        let grouped_branch = group_members
            .iter()
            .find(|chat| {
                chat.get("id").and_then(Value::as_str) == branch.get("id").and_then(Value::as_str)
            })
            .expect("new branch should be visible in group list");
        assert_eq!(grouped_branch["name"], "Stable Chat Name");
        assert_eq!(grouped_branch["metadata"]["branchName"], "New Branch");
    }

    #[test]
    fn branch_chat_preserves_existing_group_without_repatching_source() {
        let state = test_state("branch-existing-group");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "root-1",
                    "name": "Grouped Roleplay",
                    "mode": "roleplay",
                    "groupId": "existing-group",
                    "characterIds": [],
                    "metadata": {}
                }),
            )
            .expect("source chat should be created");

        let branch = branch_chat(&state, "root-1", json!({})).expect("branch should be created");

        assert_eq!(branch["groupId"], "existing-group");
        let source = state
            .storage
            .get("chats", "root-1")
            .expect("source lookup should not fail")
            .expect("source chat should still exist");
        assert_eq!(source["groupId"], "existing-group");
    }

    #[test]
    fn branch_chat_prunes_future_summary_metadata_from_new_branch() {
        let state = test_state("branch-summary-prune");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "root-1",
                    "name": "Summarized Chat",
                    "mode": "conversation",
                    "characterIds": [],
                    "metadata": {
                        "summary": "Future rolling summary",
                        "summaryEntries": [{ "id": "summary-1", "content": "Future entry" }],
                        "summaryContextSize": 42,
                        "summaryPromptTemplates": [{ "id": "template-1", "name": "Short", "prompt": "Summarize." }],
                        "activeSummaryPromptTemplateId": "template-1",
                        "daySummaries": { "01.06.2026": { "summary": "Future day", "keyDetails": [] } },
                        "weekSummaries": { "25.05.2026": { "summary": "Future week", "keyDetails": [] } }
                    }
                }),
            )
            .expect("source chat should be created");
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "message-1",
                    "chatId": "root-1",
                    "role": "user",
                    "content": "hello"
                }),
            )
            .expect("message should be created");

        let branch = branch_chat(&state, "root-1", json!({ "upToMessageId": "message-1" }))
            .expect("branch should be created");
        let metadata = branch
            .get("metadata")
            .and_then(Value::as_object)
            .expect("branch metadata should remain an object");

        for key in ["summary", "summaryEntries", "daySummaries", "weekSummaries"] {
            assert!(
                !metadata.contains_key(key),
                "branch should not inherit {key}"
            );
        }
        assert_eq!(metadata.get("summaryContextSize"), Some(&json!(42)));
        assert_eq!(
            metadata.get("activeSummaryPromptTemplateId"),
            Some(&json!("template-1"))
        );

        let source = state
            .storage
            .get("chats", "root-1")
            .expect("source lookup should not fail")
            .expect("source chat should still exist");
        assert_eq!(source["metadata"]["summary"], "Future rolling summary");
    }

    #[test]
    fn branch_chat_sets_game_state_to_selected_tracker_snapshot() {
        let state = test_state("branch-game-tracker-state");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "game-root",
                    "name": "Game Run",
                    "mode": "game",
                    "characterIds": [],
                    "gameState": { "location": "future", "recentEvents": ["future turn"] },
                    "metadata": {}
                }),
            )
            .expect("source game chat should be created");
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "user-1",
                    "chatId": "game-root",
                    "role": "user",
                    "content": "go north",
                    "createdAt": "2026-06-01T10:00:00.000Z"
                }),
            )
            .expect("first user message should be created");
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "assistant-1",
                    "chatId": "game-root",
                    "role": "assistant",
                    "content": "You reach the fork.",
                    "createdAt": "2026-06-01T10:01:00.000Z"
                }),
            )
            .expect("selected assistant message should be created");
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "assistant-2",
                    "chatId": "game-root",
                    "role": "assistant",
                    "content": "You enter the future.",
                    "createdAt": "2026-06-01T10:02:00.000Z"
                }),
            )
            .expect("future assistant message should be created");
        game_state_snapshots::save_tracker_snapshot(
            &state,
            "game-root",
            json!({
                "messageId": "assistant-1",
                "swipeIndex": 0,
                "location": "Fork point",
                "recentEvents": ["fork reached"],
                "committed": true
            }),
        )
        .expect("selected tracker snapshot should be saved");
        game_state_snapshots::save_tracker_snapshot(
            &state,
            "game-root",
            json!({
                "messageId": "assistant-2",
                "swipeIndex": 0,
                "location": "Future path",
                "recentEvents": ["future reached"],
                "committed": true
            }),
        )
        .expect("future tracker snapshot should be saved");

        let branch = branch_chat(
            &state,
            "game-root",
            json!({ "upToMessageId": "assistant-1" }),
        )
        .expect("branch should be created");

        assert_eq!(branch["gameState"]["location"], "Fork point");
        assert_eq!(branch["gameState"]["recentEvents"], json!(["fork reached"]));

        let branch_id = branch["id"].as_str().expect("branch id should be a string");
        let mut filters = Map::new();
        filters.insert("chatId".to_string(), Value::String(branch_id.to_string()));
        let branch_messages = state
            .storage
            .list_where("messages", &filters)
            .expect("branch messages should be readable");
        assert_eq!(branch_messages.len(), 2);
        assert!(
            branch_messages
                .iter()
                .all(|message| message.get("content").and_then(Value::as_str)
                    != Some("You enter the future.")),
            "branch should not copy messages after the selected turn"
        );
    }

    #[test]
    fn branch_chat_preserves_bootstrap_game_state_when_no_message_snapshot_is_copied() {
        let state = test_state("branch-game-bootstrap-tracker-state");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "game-root",
                    "name": "Game Run",
                    "mode": "game",
                    "characterIds": [],
                    "gameState": {
                        "messageId": "assistant-2",
                        "swipeIndex": 0,
                        "location": "Future path",
                        "recentEvents": ["future reached"]
                    },
                    "metadata": {}
                }),
            )
            .expect("source game chat should be created");
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "greeting-1",
                    "chatId": "game-root",
                    "role": "assistant",
                    "content": "You wake at camp.",
                    "createdAt": "2026-06-01T09:00:00.000Z"
                }),
            )
            .expect("greeting message should be created");
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "assistant-2",
                    "chatId": "game-root",
                    "role": "assistant",
                    "content": "You reach the pass.",
                    "createdAt": "2026-06-01T10:00:00.000Z"
                }),
            )
            .expect("future assistant message should be created");
        game_state_snapshots::save_tracker_snapshot(
            &state,
            "game-root",
            json!({
                "messageId": "",
                "swipeIndex": 0,
                "location": "Camp",
                "recentEvents": ["camp established"],
                "committed": true
            }),
        )
        .expect("bootstrap tracker snapshot should be saved");
        game_state_snapshots::save_tracker_snapshot(
            &state,
            "game-root",
            json!({
                "messageId": "assistant-2",
                "swipeIndex": 0,
                "location": "Future path",
                "recentEvents": ["future reached"],
                "committed": true
            }),
        )
        .expect("future tracker snapshot should be saved");

        let branch = branch_chat(
            &state,
            "game-root",
            json!({ "upToMessageId": "greeting-1" }),
        )
        .expect("branch should be created");

        assert_eq!(branch["gameState"]["location"], "Camp");
        assert_eq!(
            branch["gameState"]["recentEvents"],
            json!(["camp established"])
        );
        let branch_id = branch["id"].as_str().expect("branch id should be a string");
        assert!(
            game_state_snapshots::bootstrap_tracker_snapshot(&state, branch_id)
                .expect("branch bootstrap snapshot lookup should not fail")
                .is_some(),
            "branch should copy the bootstrap tracker snapshot"
        );
    }

    #[test]
    fn update_message_content_if_unchanged_updates_only_matching_content() {
        let state = test_state("conditional-content");
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "message-1",
                    "chatId": "chat-1",
                    "role": "assistant",
                    "content": "first",
                    "activeSwipeIndex": 0,
                    "swipes": [{ "content": "first" }]
                }),
            )
            .expect("message should be created");

        let stale =
            update_message_content_if_unchanged(&state, "chat-1", "message-1", "stale", "second")
                .expect("stale conditional update should not fail");
        assert_eq!(stale["updated"], false);
        let unchanged = state
            .storage
            .get("messages", "message-1")
            .expect("message lookup should not fail")
            .expect("message should still exist");
        assert_eq!(unchanged["content"], "first");
        assert_eq!(unchanged["swipes"][0]["content"], "first");

        let updated =
            update_message_content_if_unchanged(&state, "chat-1", "message-1", "first", "second")
                .expect("matching conditional update should not fail");
        assert_eq!(updated["updated"], true);
        let message = updated["message"].clone();
        assert_eq!(message["content"], "second");
        assert_eq!(message["swipes"][0]["content"], "second");
    }

    #[test]
    fn message_swipes_store_per_swipe_extra_and_preserve_previous_active_extra() {
        let state = test_state("swipe-extra");
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "message-1",
                    "chatId": "chat-1",
                    "role": "assistant",
                    "content": "first",
                    "activeSwipeIndex": 0,
                    "extra": {
                        "hiddenFromAI": true,
                        "reasoning_content": "first reasoning",
                        "cachedPrompt": [{ "role": "system", "content": "first prompt" }],
                        "generationInfo": { "model": "first-model" }
                    },
                    "swipes": [{ "content": "first" }]
                }),
            )
            .expect("message should be created");

        let updated = message_swipes(
            &state,
            "POST",
            "chat-1",
            "message-1",
            json!({
                "content": "second",
                "extra": {
                    "cachedPrompt": [{ "role": "system", "content": "second prompt" }],
                    "reasoning_content": "second reasoning",
                    "generationInfo": { "model": "second-model" }
                }
            }),
        )
        .expect("swipe should be added");

        assert_eq!(updated["activeSwipeIndex"], json!(1));
        assert_eq!(updated["extra"]["hiddenFromAI"], json!(true));
        assert_eq!(
            updated["extra"]["generationInfo"]["model"],
            json!("second-model")
        );
        assert_eq!(
            updated["extra"]["reasoning_content"],
            json!("second reasoning")
        );
        assert_eq!(
            updated["swipes"][0]["extra"]["generationInfo"]["model"],
            json!("first-model")
        );
        assert_eq!(
            updated["swipes"][0]["extra"]["reasoning_content"],
            json!("first reasoning")
        );
        assert_eq!(
            updated["swipes"][1]["extra"]["generationInfo"]["model"],
            json!("second-model")
        );

        let switched = set_active_swipe(&state, "chat-1", "message-1", json!({ "index": 0 }))
            .expect("swipe should switch");

        assert_eq!(switched["content"], json!("first"));
        let persisted = state
            .storage
            .get("messages", "message-1")
            .expect("message lookup should succeed")
            .expect("message should exist");
        assert_eq!(persisted["extra"]["hiddenFromAI"], json!(true));
        assert!(persisted["extra"].get("generationInfo").is_none());
        assert!(persisted["extra"].get("reasoning_content").is_none());
        assert!(persisted.get("swipes").is_none());
        let persisted_swipes = message_swipe_storage::swipes_for_message(&state, "message-1")
            .expect("message sidecar swipes should read");
        assert_eq!(
            persisted_swipes[0]["extra"]["generationInfo"]["model"],
            json!("first-model")
        );
        assert_eq!(
            persisted_swipes[0]["extra"]["reasoning_content"],
            json!("first reasoning")
        );

        let mut materialized = persisted.clone();
        message_swipe_storage::materialize_message(&state, &mut materialized, true)
            .expect("message should materialize from sidecar swipes");
        assert_eq!(
            materialized["extra"]["generationInfo"]["model"],
            json!("first-model")
        );
        assert_eq!(
            materialized["extra"]["reasoning_content"],
            json!("first reasoning")
        );
    }

    #[test]
    fn message_swipes_preserves_blank_lines_in_new_swipe_content() {
        let state = test_state("swipe-blank-lines");
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "message-1",
                    "chatId": "chat-1",
                    "role": "assistant",
                    "content": "first",
                    "activeSwipeIndex": 0,
                    "swipes": [{ "content": "first" }]
                }),
            )
            .expect("message should be created");
        let content = "Alt 1\n\n\nAlt 2";

        let updated = message_swipes(
            &state,
            "POST",
            "chat-1",
            "message-1",
            json!({ "content": content }),
        )
        .expect("swipe should be added");

        assert_eq!(updated["content"], json!(content));
        assert_eq!(updated["swipes"][1]["content"], json!(content));
    }

    #[test]
    fn message_swipes_invalidates_knowledge_edges_sourced_from_the_message() {
        let state = test_state("swipe-knowledge-edge");
        state
            .storage
            .create("chats", json!({ "id": "chat-1", "name": "Knowledge" }))
            .expect("chat should seed");
        message_swipe_storage::create_message(
            &state,
            json!({
                "id": "message-1",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "first",
                "createdAt": "2026-06-01T10:00:00.000Z",
                "activeSwipeIndex": 0,
                "swipes": [{ "content": "first" }]
            }),
        )
        .expect("message should seed in append-only swipe storage");
        crate::storage_commands::canonical_memory::create_memory(
            &state,
            json!({
                "id": "memory-1",
                "kind": "fact",
                "scope": { "kind": "chat", "id": "chat-1" },
                "content": "A claim",
                "confidence": 0.8,
                "provenance": { "sourceChatId": "chat-1", "messageIds": ["message-1"] }
            }),
        )
        .expect("memory should be created");
        crate::storage_commands::knowledge_edges::upsert_edge(
            &state,
            json!({
                "memoryId": "memory-1",
                "holder": { "kind": "character", "id": "alice" },
                "stance": "believes",
                "status": "active",
                "provenance": [{
                    "kind": "targeted_disclosure",
                    "author": "system",
                    "sourceChatId": "chat-1",
                    "messageIds": ["message-1"],
                    "createdAt": "2026-08-30T12:00:00.000Z"
                }]
            }),
        )
        .expect("knowledge edge should be created");

        let updated = message_swipes(
            &state,
            "POST",
            "chat-1",
            "message-1",
            json!({ "content": "second" }),
        )
        .expect("a new swipe on a knowledge-edge source should save");

        assert_eq!(updated["content"], json!("second"));
        let edges = crate::storage_commands::knowledge_edges::query_edges(
            &state,
            json!({ "memoryIds": ["memory-1"] }),
        )
        .expect("edges should be readable");
        assert_eq!(edges[0]["status"], json!("invalidated"));
    }

    #[test]
    fn message_swipes_legacy_embedded_rows_keep_full_cleanup_path() {
        let state = test_state("swipe-legacy-cleanup");
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "message-1",
                    "chatId": "chat-1",
                    "role": "assistant",
                    "content": "first",
                    "activeSwipeIndex": 0,
                    "swipes": [{ "content": "first" }]
                }),
            )
            .expect("legacy embedded message should seed");
        state
            .storage
            .create(
                "message-swipes",
                json!({
                    "id": "message-1::swipe::9",
                    "messageId": "message-1",
                    "index": 9,
                    "content": "stale"
                }),
            )
            .expect("stale sidecar should seed");

        let updated = message_swipes(
            &state,
            "POST",
            "chat-1",
            "message-1",
            json!({ "content": "second" }),
        )
        .expect("legacy swipe should append through cleanup path");
        let persisted_swipes = message_swipe_storage::swipes_for_message(&state, "message-1")
            .expect("sidecars should read");

        assert_eq!(updated["swipeCount"], json!(2));
        assert_eq!(updated["content"], json!("second"));
        assert_eq!(persisted_swipes.len(), 2);
        assert!(persisted_swipes
            .iter()
            .all(|swipe| swipe["content"] != json!("stale")));
    }

    #[test]
    fn message_swipes_append_uses_record_local_journals_and_survives_restart() {
        let state = test_state("swipe-journal-fast-path");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Large history",
                    "memories": [
                        {
                            "id": "drop-active",
                            "messageIds": ["message-1"],
                            "lastMessageAt": "2026-06-01T10:00:00.000Z"
                        }
                    ]
                }),
            )
            .expect("chat should seed");
        message_swipe_storage::create_message(
            &state,
            json!({
                "id": "message-1",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "first",
                "createdAt": "2026-06-01T10:00:00.000Z",
                "activeSwipeIndex": 0,
                "swipes": [{ "content": "first", "extra": { "model": "one" } }]
            }),
        )
        .expect("target message should seed");
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "message-unrelated",
                    "chatId": "chat-1",
                    "role": "user",
                    "content": "x".repeat(256 * 1024)
                }),
            )
            .expect("unrelated message should seed");
        canonical_memory::create_memory(
            &state,
            json!({
                "id": "episode-journal-source",
                "kind": "episode",
                "status": "active",
                "scope": { "kind": "chat", "id": "chat-1" },
                "content": "first",
                "confidence": 0.9,
                "provenance": { "sourceChatId": "chat-1", "messageIds": ["message-1"] },
                "tags": ["story-continuity", "episode"],
                "payload": {
                    "storyProjectionVersion": 1,
                    "level": "episode",
                    "ownerChatId": "chat-1",
                    "coverageId": "coverage-journal-source",
                    "sourceFingerprint": "fingerprint-journal-source",
                    "messageIds": ["message-1"],
                    "firstMessageId": "message-1",
                    "lastMessageId": "message-1",
                    "sourceEpisodeIds": []
                }
            }),
        )
        .expect("story episode should seed");
        state
            .storage
            .create(
                canonical_memory::STORY_JOBS_COLLECTION,
                json!({
                    "id": "story-job-journal-source",
                    "status": "pending",
                    "sourceMessageIds": ["message-1"],
                    "sourceEpisodeIds": []
                }),
            )
            .expect("story job should seed");

        let data_root = state.storage.root().to_path_buf();
        // Memory creation journals its rows. Fold them into the primaries so
        // the snapshot below covers those files as well.
        for collection in [
            canonical_memory::MEMORY_COLLECTION,
            canonical_memory::INDEX_COLLECTION,
        ] {
            let rows = state
                .storage
                .list(collection)
                .expect("seeded memory rows should list");
            state
                .storage
                .replace_all(collection, rows)
                .expect("seeded memory rows should materialize");
        }
        state.storage.flush().expect("seed data should flush");
        let collections = data_root.join("collections");
        let primary_before = [
            "messages",
            "message-swipes",
            "chats",
            canonical_memory::MEMORY_COLLECTION,
            canonical_memory::INDEX_COLLECTION,
            canonical_memory::STORY_JOBS_COLLECTION,
        ]
        .map(|collection| {
            (
                collection,
                std::fs::read(collections.join(format!("{collection}.json"))).unwrap(),
            )
        });

        let updated = message_swipes(
            &state,
            "POST",
            "chat-1",
            "message-1",
            json!({ "content": "second", "extra": { "model": "two" } }),
        )
        .expect("swipe should append");

        assert_eq!(updated["swipeCount"], json!(2));
        assert_eq!(updated["content"], json!("second"));
        assert_eq!(updated["swipes"][0]["extra"]["model"], json!("one"));
        assert_eq!(updated["swipes"][1]["extra"]["model"], json!("two"));
        assert_eq!(
            memory_ids(&stored_chat(&state)["memories"]),
            Vec::<String>::new()
        );
        assert_eq!(stored_chat(&state)["name"], json!("Large history"));
        assert_eq!(
            state
                .storage
                .get(
                    canonical_memory::MEMORY_COLLECTION,
                    "episode-journal-source"
                )
                .unwrap()
                .unwrap()["status"],
            json!("stale")
        );
        assert_eq!(
            state
                .storage
                .get(
                    canonical_memory::STORY_JOBS_COLLECTION,
                    "story-job-journal-source"
                )
                .unwrap()
                .unwrap()["status"],
            json!("stale")
        );
        assert_eq!(
            canonical_memory::query_memory_index(&state, json!({})).unwrap(),
            json!([])
        );
        for (collection, before) in &primary_before {
            assert_eq!(
                std::fs::read(collections.join(format!("{collection}.json"))).unwrap(),
                *before,
                "{collection} primary should not be rewritten while adding a swipe"
            );
        }

        let app_data_dir = state.data_dir.clone();
        drop(state);
        let reopened = AppState::from_data_dir(app_data_dir, Vec::new())
            .expect("state should recover the committed journal transaction");
        let mut persisted = reopened
            .storage
            .get("messages", "message-1")
            .expect("message lookup should succeed")
            .expect("message should exist");
        message_swipe_storage::materialize_message(&reopened, &mut persisted, true)
            .expect("message should materialize after restart");
        assert_eq!(persisted["swipeCount"], json!(2));
        assert_eq!(persisted["content"], json!("second"));
        assert_eq!(persisted["swipes"][1]["extra"]["model"], json!("two"));
        assert_eq!(
            reopened
                .storage
                .get(
                    canonical_memory::MEMORY_COLLECTION,
                    "episode-journal-source"
                )
                .unwrap()
                .unwrap()["status"],
            json!("stale")
        );
        assert_eq!(
            reopened
                .storage
                .get("messages", "message-unrelated")
                .expect("unrelated lookup should succeed")
                .expect("unrelated message should remain")["content"]
                .as_str()
                .map(str::len),
            Some(256 * 1024)
        );
        assert_eq!(
            memory_ids(&stored_chat(&reopened)["memories"]),
            Vec::<String>::new()
        );
        assert_eq!(stored_chat(&reopened)["name"], json!("Large history"));
    }
    #[test]
    fn message_swipes_projects_dialogue_attributions_from_active_swipe() {
        let state = test_state("swipe-dialogue-attributions");
        let dialogue_attributions = json!({
            "version": 1,
            "textHash": "dk1:9:examplehash",
            "segments": [
                {
                    "start": 0,
                    "end": 9,
                    "speakerName": "Mira",
                    "speakerId": "char-mira",
                    "source": "speaker-tag",
                    "confidence": "explicit"
                }
            ]
        });
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "message-1",
                    "chatId": "chat-1",
                    "role": "assistant",
                    "content": "first",
                    "activeSwipeIndex": 0,
                    "extra": {
                        "hiddenFromAI": true
                    },
                    "swipes": [{ "content": "first" }]
                }),
            )
            .expect("message should be created");

        let updated = message_swipes(
            &state,
            "POST",
            "chat-1",
            "message-1",
            json!({
                "content": "\"Second.\"",
                "extra": {
                    "dialogueAttributions": dialogue_attributions.clone()
                }
            }),
        )
        .expect("swipe should be added");

        assert_eq!(updated["activeSwipeIndex"], json!(1));
        assert_eq!(
            updated["extra"]["dialogueAttributions"],
            dialogue_attributions
        );
        assert_eq!(
            updated["swipes"][1]["extra"]["dialogueAttributions"],
            dialogue_attributions
        );

        let persisted = state
            .storage
            .get("messages", "message-1")
            .expect("message lookup should succeed")
            .expect("message should exist");
        assert!(persisted.get("swipes").is_none());

        let persisted_swipes = message_swipe_storage::swipes_for_message(&state, "message-1")
            .expect("message sidecar swipes should read");
        assert_eq!(
            persisted_swipes[1]["extra"]["dialogueAttributions"],
            dialogue_attributions
        );

        let mut materialized = persisted.clone();
        message_swipe_storage::materialize_message(&state, &mut materialized, true)
            .expect("message should materialize from sidecar swipes");
        assert_eq!(
            materialized["extra"]["dialogueAttributions"],
            dialogue_attributions
        );
    }
    #[test]
    fn message_swipes_read_rejects_message_from_another_chat() {
        let state = test_state("swipe-read-cross-chat-owner");
        message_swipe_storage::create_message(
            &state,
            json!({
                "id": "message-1",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "first",
                "activeSwipeIndex": 0,
                "swipes": [
                    { "content": "first" },
                    { "content": "second" }
                ]
            }),
        )
        .expect("message should seed");

        let error = message_swipes(&state, "GET", "chat-2", "message-1", Value::Null)
            .expect_err("cross-chat swipe read should reject");

        assert_eq!(error.code, "invalid_input");
        assert!(error
            .message
            .contains("Message does not belong to the requested chat"));
    }

    #[test]
    fn message_swipes_merge_late_active_attachments_into_existing_swipe_extra() {
        let state = test_state("swipe-late-attachments");
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "message-1",
                    "chatId": "chat-1",
                    "role": "assistant",
                    "content": "first",
                    "activeSwipeIndex": 0,
                    "extra": {
                        "hiddenFromAI": true,
                        "generationInfo": { "model": "first-model" },
                        "attachments": [{ "type": "image", "galleryId": "gallery-1" }]
                    },
                    "swipes": [
                        {
                            "content": "first",
                            "extra": {
                                "generationInfo": { "model": "first-model" }
                            }
                        },
                        {
                            "content": "second",
                            "extra": {
                                "generationInfo": { "model": "second-model" }
                            }
                        }
                    ]
                }),
            )
            .expect("message should be created");

        set_active_swipe(&state, "chat-1", "message-1", json!({ "index": 1 }))
            .expect("swipe should switch away");
        let persisted = state
            .storage
            .get("messages", "message-1")
            .expect("message lookup should succeed")
            .expect("message should exist");
        assert!(persisted.get("swipes").is_none());
        let persisted_swipes = message_swipe_storage::swipes_for_message(&state, "message-1")
            .expect("message sidecar swipes should read");
        assert_eq!(
            persisted_swipes[0]["extra"]["attachments"][0]["galleryId"],
            json!("gallery-1")
        );
        assert_eq!(
            persisted_swipes[0]["extra"]["generationInfo"]["model"],
            json!("first-model")
        );

        let restored = set_active_swipe(&state, "chat-1", "message-1", json!({ "index": 0 }))
            .expect("swipe should switch back");

        assert_eq!(restored["content"], json!("first"));
        assert_eq!(
            restored["extra"]["attachments"][0]["galleryId"],
            json!("gallery-1")
        );
    }

    #[test]
    fn message_swipes_store_prompt_snapshots_on_swipes_while_switching_active_snapshot() {
        let state = test_state("swipe-prompt-snapshots");
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "message-1",
                    "chatId": "chat-1",
                    "role": "assistant",
                    "content": "second",
                    "activeSwipeIndex": 1,
                    "swipeCount": 2,
                    "extra": {
                        "hiddenFromAI": true,
                        "generationPromptSnapshot": { "promptPresetId": "preset-second" },
                        "generationPromptSnapshotsBySwipe": {
                            "0": { "promptPresetId": "preset-first" },
                            "1": { "promptPresetId": "preset-second" }
                        }
                    },
                    "swipes": [
                        {
                            "content": "first",
                            "extra": {
                                "generationPromptSnapshot": { "promptPresetId": "preset-first" }
                            }
                        },
                        {
                            "content": "second",
                            "extra": {
                                "generationPromptSnapshot": { "promptPresetId": "preset-second" }
                            }
                        }
                    ]
                }),
            )
            .expect("message should be created");

        set_active_swipe(&state, "chat-1", "message-1", json!({ "index": 0 }))
            .expect("swipe should switch");

        let persisted = state
            .storage
            .get("messages", "message-1")
            .expect("message lookup should succeed")
            .expect("message should exist");

        assert_eq!(persisted["content"], json!("first"));
        assert_eq!(persisted["extra"]["hiddenFromAI"], json!(true));
        assert!(persisted["extra"].get("generationPromptSnapshot").is_none());
        assert!(persisted["extra"]
            .get("generationPromptSnapshotsBySwipe")
            .is_none());
        assert!(persisted.get("swipes").is_none());
        let persisted_swipes = message_swipe_storage::swipes_for_message(&state, "message-1")
            .expect("message sidecar swipes should read");
        assert_eq!(
            persisted_swipes[0]["extra"]["generationPromptSnapshot"]["promptPresetId"],
            json!("preset-first")
        );
        assert_eq!(
            persisted_swipes[1]["extra"]["generationPromptSnapshot"]["promptPresetId"],
            json!("preset-second")
        );

        let mut materialized = persisted.clone();
        message_swipe_storage::materialize_message(&state, &mut materialized, true)
            .expect("message should materialize from sidecar swipes");
        assert_eq!(
            materialized["extra"]["generationPromptSnapshot"]["promptPresetId"],
            json!("preset-first")
        );
    }

    #[test]
    fn evict_prompt_snapshots_keeps_last_two_assistant_messages_and_spares_legacy_and_user_data() {
        let state = test_state("evict-prompt-snapshots");
        let snap = || json!({ "messages": [{ "role": "user", "content": "hi" }] });
        for (id, role, created_at, extra) in [
            (
                "assistant-old",
                "assistant",
                "2024-01-01T00:00:00.000Z",
                json!({
                    "generationPromptSnapshot": snap(),
                    "generationPromptSnapshotsBySwipe": { "0": snap() },
                }),
            ),
            (
                "assistant-sidecar-old",
                "assistant",
                "2024-01-01T00:00:01.000Z",
                json!({ "generationPromptSnapshot": snap() }),
            ),
            (
                "user-1",
                "user",
                "2024-01-01T00:00:02.000Z",
                json!({ "cachedPrompt": [{ "role": "user", "content": "hi" }] }),
            ),
            (
                "assistant-mid",
                "assistant",
                "2024-01-01T00:00:03.000Z",
                json!({ "generationPromptSnapshot": snap() }),
            ),
            (
                "assistant-new",
                "assistant",
                "2024-01-01T00:00:04.000Z",
                json!({ "generationPromptSnapshot": snap() }),
            ),
        ] {
            state
                .storage
                .create(
                    "messages",
                    json!({
                        "id": id,
                        "chatId": "chat-1",
                        "role": role,
                        "content": "x",
                        "createdAt": created_at,
                        "extra": extra,
                    }),
                )
                .expect("message should be created");
        }
        // Oldest assistant message also carries a swipe with its own snapshot.
        state
            .storage
            .patch(
                "messages",
                "assistant-old",
                json!({
                    "swipes": [
                        { "content": "x", "extra": { "generationPromptSnapshot": snap() } }
                    ]
                }),
            )
            .expect("swipe should be added");
        state
            .storage
            .create(
                message_swipe_storage::COLLECTION,
                json!({
                    "id": "assistant-sidecar-old::swipe::0",
                    "messageId": "assistant-sidecar-old",
                    "chatId": "chat-1",
                    "index": 0,
                    "content": "x",
                    "extra": {
                        "generationPromptSnapshot": snap(),
                        "sentinel": true,
                    },
                }),
            )
            .expect("message sidecar should be created");
        state
            .storage
            .create(
                message_swipe_storage::COLLECTION,
                json!({
                    "id": "unrelated-sidecar",
                    "messageId": "missing-message",
                    "chatId": "chat-2",
                    "index": 0,
                    "content": "unrelated",
                    "extra": { "sentinel": true },
                }),
            )
            .expect("unrelated sidecar should be created");

        let result = evict_prompt_snapshots(&state, "chat-1", 2).expect("eviction should succeed");
        assert_eq!(result["evicted"], json!(2));

        let get = |id: &str| {
            state
                .storage
                .get("messages", id)
                .expect("lookup should succeed")
                .expect("message should exist")
        };

        // Oldest assistant message: snapshot, by-swipe map, and swipe snapshot cleared.
        let old = get("assistant-old");
        assert!(old["extra"].get("generationPromptSnapshot").is_none());
        assert!(old["extra"]
            .get("generationPromptSnapshotsBySwipe")
            .is_none());
        assert!(old["swipes"][0]["extra"]
            .get("generationPromptSnapshot")
            .is_none());
        let sidecar_swipes =
            message_swipe_storage::swipes_for_message(&state, "assistant-sidecar-old")
                .expect("message sidecar swipes should read");
        assert!(get("assistant-sidecar-old")["extra"]
            .get("sentinel")
            .is_none());
        assert!(sidecar_swipes[0]["extra"]
            .get("generationPromptSnapshot")
            .is_none());
        assert_eq!(sidecar_swipes[0]["extra"]["sentinel"], json!(true));

        // The two most recent assistant messages keep their snapshots.
        assert!(get("assistant-mid")["extra"]
            .get("generationPromptSnapshot")
            .is_some());
        assert!(get("assistant-new")["extra"]
            .get("generationPromptSnapshot")
            .is_some());

        // User message and its legacy cached prompt are untouched (negative control).
        assert_eq!(
            get("user-1")["extra"]["cachedPrompt"][0]["content"],
            json!("hi")
        );

        // Evicting snapshots in one chat must not run a global swipe migration
        // that rewrites or removes unrelated sidecar rows.
        let unrelated_sidecar = state
            .storage
            .get(message_swipe_storage::COLLECTION, "unrelated-sidecar")
            .expect("unrelated sidecar lookup should succeed")
            .expect("unrelated sidecar should remain");
        assert_eq!(unrelated_sidecar["extra"]["sentinel"], json!(true));
    }

    #[test]
    fn message_swipes_parse_stringified_parent_extra_before_preserving_active_extra() {
        let state = test_state("swipe-string-extra");
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "message-1",
                    "chatId": "chat-1",
                    "role": "assistant",
                    "content": "first",
                    "activeSwipeIndex": 0,
                    "extra": r#"{"hiddenFromAI":true,"generationInfo":{"model":"first-model"},"reasoning_content":"first reasoning"}"#,
                    "swipes": [{ "content": "first" }]
                }),
            )
            .expect("message should be created");

        let updated = message_swipes(
            &state,
            "POST",
            "chat-1",
            "message-1",
            json!({
                "content": "second",
                "extra": { "generationInfo": { "model": "second-model" } }
            }),
        )
        .expect("swipe should be added");

        assert_eq!(updated["extra"]["hiddenFromAI"], json!(true));
        assert_eq!(
            updated["extra"]["generationInfo"]["model"],
            json!("second-model")
        );
        assert_eq!(
            updated["swipes"][0]["extra"]["generationInfo"]["model"],
            json!("first-model")
        );
        assert_eq!(
            updated["swipes"][0]["extra"]["reasoning_content"],
            json!("first reasoning")
        );
    }

    #[test]
    fn message_swipes_can_append_inactive_swipe_with_activate_false() {
        let state = test_state("swipe-inactive-activate-false");
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "message-1",
                    "chatId": "chat-1",
                    "role": "assistant",
                    "content": "first",
                    "activeSwipeIndex": 0,
                    "extra": {
                        "hiddenFromAI": true,
                        "generationInfo": { "model": "first-model" }
                    },
                    "swipes": [{ "content": "first" }]
                }),
            )
            .expect("message should be created");

        let updated = message_swipes(
            &state,
            "POST",
            "chat-1",
            "message-1",
            json!({
                "content": "second",
                "activate": false,
                "extra": { "generationInfo": { "model": "second-model" } }
            }),
        )
        .expect("swipe should be added");

        assert_eq!(updated["activeSwipeIndex"], json!(0));
        assert_eq!(updated["swipeCount"], json!(2));
        assert_eq!(updated["content"], json!("first"));
        assert_eq!(
            updated["extra"]["generationInfo"]["model"],
            json!("first-model")
        );
        assert_eq!(
            updated["swipes"][0]["extra"]["generationInfo"]["model"],
            json!("first-model")
        );
        assert_eq!(
            updated["swipes"][1]["extra"]["generationInfo"]["model"],
            json!("second-model")
        );
    }

    #[test]
    fn message_swipes_inactive_append_clamps_stale_active_index_to_previous_swipes() {
        let state = test_state("swipe-inactive-stale-active");
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "message-1",
                    "chatId": "chat-1",
                    "role": "assistant",
                    "content": "second",
                    "activeSwipeIndex": 99,
                    "extra": {
                        "hiddenFromAI": true,
                        "generationInfo": { "model": "second-model" }
                    },
                    "swipes": [
                        { "content": "first" },
                        { "content": "second" }
                    ]
                }),
            )
            .expect("message should be created");

        let updated = message_swipes(
            &state,
            "POST",
            "chat-1",
            "message-1",
            json!({
                "content": "third",
                "activate": false,
                "extra": { "generationInfo": { "model": "third-model" } }
            }),
        )
        .expect("swipe should be added");

        assert_eq!(updated["activeSwipeIndex"], json!(1));
        assert_eq!(updated["swipeCount"], json!(3));
        assert_eq!(updated["content"], json!("second"));
        assert_eq!(
            updated["extra"]["generationInfo"]["model"],
            json!("second-model")
        );
        assert_eq!(
            updated["swipes"][1]["extra"]["generationInfo"]["model"],
            json!("second-model")
        );
        assert_eq!(
            updated["swipes"][2]["extra"]["generationInfo"]["model"],
            json!("third-model")
        );
    }

    #[test]
    fn message_swipes_inactive_append_seeds_missing_swipes_from_current_message() {
        let state = test_state("swipe-inactive-missing-swipes");
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "message-1",
                    "chatId": "chat-1",
                    "role": "assistant",
                    "content": "first",
                    "activeSwipeIndex": 0,
                    "extra": {
                        "hiddenFromAI": true,
                        "generationInfo": { "model": "first-model" }
                    }
                }),
            )
            .expect("message should be created");

        let updated = message_swipes(
            &state,
            "POST",
            "chat-1",
            "message-1",
            json!({
                "content": "second",
                "activate": false,
                "extra": { "generationInfo": { "model": "second-model" } }
            }),
        )
        .expect("swipe should be added");

        assert_eq!(updated["activeSwipeIndex"], json!(0));
        assert_eq!(updated["swipeCount"], json!(2));
        assert_eq!(updated["content"], json!("first"));
        assert_eq!(updated["extra"]["hiddenFromAI"], json!(true));
        assert_eq!(
            updated["extra"]["generationInfo"]["model"],
            json!("first-model")
        );
        assert_eq!(updated["swipes"][0]["content"], json!("first"));
        assert_eq!(
            updated["swipes"][0]["extra"]["generationInfo"]["model"],
            json!("first-model")
        );
        assert_eq!(updated["swipes"][1]["content"], json!("second"));
        assert_eq!(
            updated["swipes"][1]["extra"]["generationInfo"]["model"],
            json!("second-model")
        );
    }

    #[test]
    fn message_swipes_respects_legacy_silent_flag_for_inactive_swipes() {
        let state = test_state("swipe-inactive-silent");
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "message-1",
                    "chatId": "chat-1",
                    "role": "assistant",
                    "content": "first",
                    "activeSwipeIndex": 0,
                    "swipes": [{ "content": "first" }]
                }),
            )
            .expect("message should be created");

        let updated = message_swipes(
            &state,
            "POST",
            "chat-1",
            "message-1",
            json!({
                "content": "second",
                "silent": true
            }),
        )
        .expect("swipe should be added");

        assert_eq!(updated["activeSwipeIndex"], json!(0));
        assert_eq!(updated["swipeCount"], json!(2));
        assert_eq!(updated["content"], json!("first"));
        assert_eq!(updated["swipes"][1]["content"], json!("second"));
    }

    #[test]
    fn bulk_delete_messages_rejects_empty_or_invalid_id_payloads() {
        let state = test_state("bulk-delete-empty-invalid");
        state
            .storage
            .create("chats", json!({ "id": "chat-1", "name": "Chat" }))
            .expect("chat should seed");

        for body in [
            json!({ "messageIds": [] }),
            json!({ "messageIds": [" ", ""] }),
            json!({ "messageIds": ["message-1", 3] }),
            json!({}),
        ] {
            let error = bulk_delete_messages(&state, "chat-1", body)
                .expect_err("invalid bulk delete payload should reject");
            assert_eq!(error.code, "invalid_input");
        }
    }

    #[test]
    fn bulk_delete_messages_ignores_ids_from_another_chat() {
        let state = test_state("bulk-delete-foreign-ids");
        for chat_id in ["chat-1", "chat-2"] {
            state
                .storage
                .create("chats", json!({ "id": chat_id, "name": chat_id }))
                .expect("chat should seed");
        }
        message_swipe_storage::create_message(
            &state,
            json!({
                "id": "own-message",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "mine",
                "activeSwipeIndex": 0,
                "swipes": [{ "content": "mine" }]
            }),
        )
        .expect("own message should seed");
        message_swipe_storage::create_message(
            &state,
            json!({
                "id": "foreign-message",
                "chatId": "chat-2",
                "role": "assistant",
                "content": "theirs",
                "activeSwipeIndex": 0,
                "swipes": [{ "content": "theirs" }]
            }),
        )
        .expect("foreign message should seed");

        let result = bulk_delete_messages(
            &state,
            "chat-1",
            json!({ "messageIds": ["own-message", "foreign-message"] }),
        )
        .expect("bulk delete should succeed");

        assert_eq!(
            result["deleted"],
            json!(1),
            "only the target chat's own message should be deleted"
        );
        assert!(
            state
                .storage
                .get("messages", "own-message")
                .expect("storage should read")
                .is_none(),
            "the chat's own message should be deleted"
        );
        assert!(
            state
                .storage
                .get("messages", "foreign-message")
                .expect("storage should read")
                .is_some(),
            "a message belonging to another chat must not be deleted by this chat's bulk delete"
        );
    }

    #[test]
    fn bulk_delete_messages_prunes_overlapping_chat_memories() {
        let state = test_state("bulk-delete-memory-prune");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Memory prune chat",
                    "memories": [
                        {
                            "id": "keep-older",
                            "messageIds": ["message-old"],
                            "lastMessageAt": "2026-01-01T00:00:00.000Z"
                        },
                        {
                            "id": "drop-by-id",
                            "messageIds": ["message-delete"],
                            "lastMessageAt": "2026-01-02T00:00:00.000Z"
                        },
                        {
                            "id": "drop-later-window",
                            "messageIds": ["message-later"],
                            "lastMessageAt": "2026-01-03T00:00:00.000Z"
                        }
                    ]
                }),
            )
            .expect("chat should seed");
        for (id, created_at) in [
            ("message-old", "2026-01-01T00:00:00.000Z"),
            ("message-delete", "2026-01-02T00:00:00.000Z"),
            ("message-later", "2026-01-03T00:00:00.000Z"),
        ] {
            message_swipe_storage::create_message(
                &state,
                json!({
                    "id": id,
                    "chatId": "chat-1",
                    "role": "assistant",
                    "content": id,
                    "createdAt": created_at,
                    "activeSwipeIndex": 0,
                    "swipes": [{ "content": id }]
                }),
            )
            .expect("message should seed");
        }

        bulk_delete_messages(
            &state,
            "chat-1",
            json!({ "messageIds": ["message-delete"] }),
        )
        .expect("bulk delete should prune memory recall");

        let chat = state
            .storage
            .get("chats", "chat-1")
            .expect("chat should read")
            .expect("chat should exist");
        assert_eq!(memory_ids(&chat["memories"]), vec!["keep-older"]);
    }

    #[test]
    fn bulk_delete_messages_prunes_created_at_only_memory_window() {
        let state = test_state("bulk-delete-created-at-memory-prune");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Created-at memory prune chat",
                    "memories": [
                        { "id": "keep-created-at-old", "messageIds": ["message-before"], "createdAt": "2026-01-01T00:00:00.000Z" },
                        { "id": "drop-created-at-new", "messageIds": ["message-after"], "createdAt": "2026-01-03T00:00:00.000Z" }
                    ]
                }),
            )
            .expect("chat should seed");
        message_swipe_storage::create_message(
            &state,
            json!({
                "id": "message-delete",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "delete me",
                "createdAt": "2026-01-02T00:00:00.000Z",
                "activeSwipeIndex": 0,
                "swipes": [{ "content": "delete me" }]
            }),
        )
        .expect("message should seed");

        bulk_delete_messages(
            &state,
            "chat-1",
            json!({ "messageIds": ["message-delete"] }),
        )
        .expect("bulk delete should prune created-at memory recall");

        let chat = state
            .storage
            .get("chats", "chat-1")
            .expect("chat should read")
            .expect("chat should exist");
        assert_eq!(memory_ids(&chat["memories"]), vec!["keep-created-at-old"]);
    }

    #[test]
    fn bulk_delete_messages_prunes_mixed_timestamp_memory_by_shared_precedence() {
        let state = test_state("bulk-delete-mixed-timestamp-memory-prune");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Mixed timestamp memory prune chat",
                    "memories": [
                        {
                            "id": "drop-created-inside-window",
                            "messageIds": ["message-after"],
                            "createdAt": "2026-01-03T00:00:00.000Z",
                            "firstMessageAt": "2026-01-01T00:00:00.000Z"
                        },
                        {
                            "id": "keep-created-before-window",
                            "messageIds": ["message-before"],
                            "createdAt": "2026-01-01T00:00:00.000Z",
                            "firstMessageAt": "2026-01-04T00:00:00.000Z"
                        },
                        {
                            "id": "keep-last-message-before-window",
                            "messageIds": ["message-before-2"],
                            "lastMessageAt": "2026-01-01T00:00:00.000Z",
                            "createdAt": "2026-01-04T00:00:00.000Z"
                        }
                    ]
                }),
            )
            .expect("chat should seed");
        message_swipe_storage::create_message(
            &state,
            json!({
                "id": "message-delete",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "delete me",
                "createdAt": "2026-01-02T00:00:00.000Z",
                "activeSwipeIndex": 0,
                "swipes": [{ "content": "delete me" }]
            }),
        )
        .expect("message should seed");

        bulk_delete_messages(
            &state,
            "chat-1",
            json!({ "messageIds": ["message-delete"] }),
        )
        .expect("bulk delete should use shared memory timestamp precedence");

        let chat = state
            .storage
            .get("chats", "chat-1")
            .expect("chat should read")
            .expect("chat should exist");
        assert_eq!(
            memory_ids(&chat["memories"]),
            vec![
                "keep-created-before-window",
                "keep-last-message-before-window"
            ]
        );
    }

    #[test]
    fn bulk_delete_messages_prunes_only_confirmed_deleted_rows() {
        let state = test_state("bulk-delete-confirmed-memory-prune");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Confirmed memory prune chat",
                    "memories": [
                        {
                            "id": "drop-own",
                            "messageIds": ["own-message"],
                            "lastMessageAt": "2026-01-02T00:00:00.000Z"
                        },
                        {
                            "id": "keep-foreign",
                            "messageIds": ["foreign-message"],
                            "lastMessageAt": "2026-01-01T00:00:00.000Z"
                        }
                    ]
                }),
            )
            .expect("chat should seed");
        for (chat_id, message_id) in [("chat-1", "own-message"), ("chat-2", "foreign-message")] {
            state
                .storage
                .create("chats", json!({ "id": chat_id, "name": chat_id }))
                .ok();
            message_swipe_storage::create_message(
                &state,
                json!({
                    "id": message_id,
                    "chatId": chat_id,
                    "role": "assistant",
                    "content": message_id,
                    "createdAt": "2026-01-02T00:00:00.000Z",
                    "activeSwipeIndex": 0,
                    "swipes": [{ "content": message_id }]
                }),
            )
            .expect("message should seed");
        }

        bulk_delete_messages(
            &state,
            "chat-1",
            json!({ "messageIds": ["own-message", "foreign-message"] }),
        )
        .expect("bulk delete should only prune confirmed rows");

        let chat = state
            .storage
            .get("chats", "chat-1")
            .expect("chat should read")
            .expect("chat should exist");
        assert_eq!(memory_ids(&chat["memories"]), vec!["keep-foreign"]);
    }

    #[test]
    fn bulk_delete_messages_keeps_rows_and_memories_when_memory_prune_fails() {
        let state = test_state("bulk-delete-prune-fails");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Prune failure chat",
                    "memories": "{not valid json"
                }),
            )
            .expect("chat should seed");
        message_swipe_storage::create_message(
            &state,
            json!({
                "id": "message-delete",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "delete me",
                "createdAt": "2026-01-02T00:00:00.000Z",
                "activeSwipeIndex": 0,
                "swipes": [{ "content": "delete me" }]
            }),
        )
        .expect("message should seed");

        let error = bulk_delete_messages(
            &state,
            "chat-1",
            json!({ "messageIds": ["message-delete"] }),
        )
        .expect_err("malformed memories should abort atomic delete");
        assert_eq!(error.code, "invalid_input");
        assert!(state
            .storage
            .get("messages", "message-delete")
            .expect("message should read")
            .is_some());
        let chat = state
            .storage
            .get("chats", "chat-1")
            .expect("chat should read")
            .expect("chat should exist");
        assert_eq!(chat["memories"], json!("{not valid json"));
    }

    #[test]
    fn bulk_delete_messages_rolls_back_rows_memories_and_trackers_when_cleanup_fails() {
        let state = test_state("bulk-delete-tracker-cleanup-fails");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Tracker rollback chat",
                    "gameState": { "location": "before" },
                    "memories": [
                        {
                            "id": "drop-memory",
                            "messageIds": ["message-delete"],
                            "lastMessageAt": "2026-01-02T00:00:00.000Z"
                        },
                        {
                            "id": "__fail_after_delete_mutation__",
                            "lastMessageAt": "2026-01-01T00:00:00.000Z"
                        }
                    ]
                }),
            )
            .expect("chat should seed");
        message_swipe_storage::create_message(
            &state,
            json!({
                "id": "message-delete",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "delete me",
                "createdAt": "2026-01-02T00:00:00.000Z",
                "activeSwipeIndex": 0,
                "swipes": [{ "content": "delete me" }]
            }),
        )
        .expect("message should seed");
        game_state_snapshots::save_tracker_snapshot(
            &state,
            "chat-1",
            json!({
                "messageId": "message-delete",
                "location": "delete target"
            }),
        )
        .expect("tracker snapshot should seed");

        let error = bulk_delete_messages(
            &state,
            "chat-1",
            json!({ "messageIds": ["message-delete"] }),
        )
        .expect_err("injected cleanup failure should abort atomic delete");
        assert_eq!(error.code, "invalid_input");
        assert!(state
            .storage
            .get("messages", "message-delete")
            .expect("message should read")
            .is_some());
        assert_eq!(
            message_swipe_storage::swipes_for_message(&state, "message-delete")
                .expect("swipes should read")
                .len(),
            1
        );
        let snapshots = state
            .storage
            .list("game-state-snapshots")
            .expect("snapshots should read");
        assert_eq!(snapshots.len(), 1);
        let chat = state
            .storage
            .get("chats", "chat-1")
            .expect("chat should read")
            .expect("chat should exist");
        assert_eq!(
            memory_ids(&chat["memories"]),
            vec!["drop-memory", "__fail_after_delete_mutation__"]
        );
        assert_eq!(chat["gameState"]["location"], "before");
    }

    #[test]
    fn set_active_swipe_clamps_invalid_index() {
        let state = test_state("set-active-invalid-index");
        message_swipe_storage::create_message(
            &state,
            json!({
                "id": "message-1",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "first",
                "activeSwipeIndex": 0,
                "swipes": [
                    { "content": "first" },
                    { "content": "second" }
                ]
            }),
        )
        .expect("message should seed");

        let missing = set_active_swipe(&state, "chat-1", "message-1", json!({ "index": 4 }))
            .expect("missing swipe target should not fail transport");
        let negative = set_active_swipe(&state, "chat-1", "message-1", json!({ "index": -1 }))
            .expect("negative swipe target should not fail transport");

        assert_eq!(missing["activeSwipeIndex"], json!(1));
        assert_eq!(missing["content"], json!("second"));
        assert_eq!(negative["activeSwipeIndex"], json!(0));
        assert_eq!(negative["content"], json!("first"));
        let persisted = state
            .storage
            .get("messages", "message-1")
            .expect("message should read")
            .expect("message should exist");
        assert_eq!(persisted["activeSwipeIndex"], json!(0));
        assert_eq!(persisted["content"], json!("first"));
    }

    #[test]
    fn set_active_swipe_keeps_the_fanfic_extra_marker_on_every_version() {
        let state = test_state("set-active-fanfic-extra");
        let marker = json!({ "parentChapter": 3, "canon": true });
        message_swipe_storage::create_message(
            &state,
            json!({
                "id": "extra-1",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "second",
                "activeSwipeIndex": 1,
                "extra": {
                    "fanficExtra": marker,
                    "fanficVersion": { "models": [], "origin": { "kind": "regenerate", "notes": "" } }
                },
                "swipes": [
                    {
                        "content": "first",
                        "extra": { "fanficVersion": { "models": [], "origin": { "kind": "extra", "notes": "" } } }
                    },
                    {
                        "content": "second",
                        "extra": { "fanficVersion": { "models": [], "origin": { "kind": "regenerate", "notes": "" } } }
                    }
                ]
            }),
        )
        .expect("message should seed");

        let switched = project_timeline_message(
            set_active_swipe(&state, "chat-1", "extra-1", json!({ "index": 0 }))
                .expect("swipe switch should succeed"),
        );

        assert_eq!(switched["content"], json!("first"));
        assert_eq!(switched["extra"]["fanficExtra"], marker);
        assert_eq!(
            switched["extra"]["fanficVersion"]["origin"]["kind"],
            json!("extra")
        );
        assert!(swipe_scoped_extra(Some(&json!({ "fanficExtra": marker }))).is_none());
    }

    #[test]
    fn delete_swipe_rejects_last_and_missing_swipes() {
        let state = test_state("delete-swipe-guards");
        message_swipe_storage::create_message(
            &state,
            json!({
                "id": "single-message",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "only",
                "swipes": [{ "content": "only" }]
            }),
        )
        .expect("single-swipe message should seed");
        message_swipe_storage::create_message(
            &state,
            json!({
                "id": "multi-message",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "first",
                "swipes": [
                    { "content": "first" },
                    { "content": "second" }
                ]
            }),
        )
        .expect("multi-swipe message should seed");

        let last_error = delete_swipe(&state, "chat-1", "single-message", "0")
            .expect_err("last swipe delete should fail");
        let missing_error = delete_swipe(&state, "chat-1", "multi-message", "9")
            .expect_err("missing swipe delete should fail");

        assert_eq!(last_error.code, "invalid_input");
        assert!(last_error
            .message
            .contains("Cannot delete the last remaining swipe"));
        assert_eq!(missing_error.code, "not_found");
        assert!(missing_error.message.contains("Swipe not found"));
        assert_eq!(
            message_swipe_storage::swipes_for_message(&state, "single-message")
                .expect("single-message swipes should read")
                .len(),
            1
        );
        assert_eq!(
            message_swipe_storage::swipes_for_message(&state, "multi-message")
                .expect("multi-message swipes should read")
                .len(),
            2
        );
    }

    #[test]
    fn delete_swipe_preserves_shifted_active_swipe() {
        let state = test_state("delete-before-active-swipe");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Chat",
                    "gameState": {}
                }),
            )
            .expect("chat should be created");
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "message-1",
                    "chatId": "chat-1",
                    "role": "assistant",
                    "content": "second",
                    "activeSwipeIndex": 1,
                    "extra": {
                        "hiddenFromAI": true,
                        "generationInfo": { "model": "second-model" }
                    },
                    "swipes": [
                        {
                            "content": "first",
                            "extra": { "generationInfo": { "model": "first-model" } }
                        },
                        {
                            "content": "second",
                            "extra": { "generationInfo": { "model": "second-model" } }
                        },
                        {
                            "content": "third",
                            "extra": { "generationInfo": { "model": "third-model" } }
                        }
                    ]
                }),
            )
            .expect("message should be created");

        let updated =
            delete_swipe(&state, "chat-1", "message-1", "0").expect("swipe should delete");

        assert_eq!(updated["activeSwipeIndex"], json!(0));
        assert_eq!(updated["content"], json!("second"));
        assert_eq!(updated["extra"]["hiddenFromAI"], json!(true));
        assert_eq!(
            updated["extra"]["generationInfo"]["model"],
            json!("second-model")
        );
    }

    #[test]
    fn active_swipe_content_change_prunes_affected_chat_memories() {
        let state = test_state("chat-memory-swipe-prune");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Memory chat",
                    "memories": [
                        {
                            "id": "keep-before",
                            "messageIds": ["message-before"],
                            "lastMessageAt": "2026-06-01T09:00:00.000Z"
                        },
                        {
                            "id": "drop-active",
                            "messageIds": ["message-1"],
                            "lastMessageAt": "2026-06-01T10:00:00.000Z"
                        },
                        {
                            "id": "drop-newer",
                            "messageIds": ["message-newer"],
                            "lastMessageAt": "2026-06-01T10:01:00.000Z"
                        }
                    ]
                }),
            )
            .expect("chat should seed");
        message_swipe_storage::create_message(
            &state,
            json!({
                "id": "message-1",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "first",
                "createdAt": "2026-06-01T10:00:00.000Z",
                "activeSwipeIndex": 0,
                "swipes": [
                    { "content": "first" },
                    { "content": "second" }
                ]
            }),
        )
        .expect("message should seed");

        set_active_swipe(&state, "chat-1", "message-1", json!({ "index": 1 }))
            .expect("swipe switch should update visible content");
        let chat = state
            .storage
            .get("chats", "chat-1")
            .expect("chat should read")
            .expect("chat should exist");

        assert_eq!(memory_ids(&chat["memories"]), vec!["keep-before"]);
    }

    #[test]
    fn message_swipes_rolls_back_when_memory_cleanup_fails() {
        let state = test_state("chat-memory-append-swipe-atomic-failure");
        seed_memory_cleanup_failure_chat(
            &state,
            "first",
            0,
            json!([
                { "content": "first" }
            ]),
        );

        let error = message_swipes(
            &state,
            "POST",
            "chat-1",
            "message-1",
            json!({ "content": "second" }),
        )
        .expect_err("cleanup failure should abort swipe append");
        let message = stored_message(&state);
        let swipes = message_swipe_storage::swipes_for_message(&state, "message-1")
            .expect("swipes should read");
        let chat = stored_chat(&state);

        assert_eq!(error.code, "invalid_input");
        assert_eq!(message["content"], json!("first"));
        assert_eq!(swipes.len(), 1);
        assert_eq!(memory_ids(&chat["memories"]), memory_cleanup_failure_ids());
    }

    #[test]
    fn set_active_swipe_rolls_back_when_memory_cleanup_fails() {
        let state = test_state("chat-memory-set-active-atomic-failure");
        seed_memory_cleanup_failure_chat(
            &state,
            "first",
            0,
            json!([
                { "content": "first" },
                { "content": "second" }
            ]),
        );

        let error = set_active_swipe(&state, "chat-1", "message-1", json!({ "index": 1 }))
            .expect_err("cleanup failure should abort active swipe switch");
        let message = stored_message(&state);
        let swipes = message_swipe_storage::swipes_for_message(&state, "message-1")
            .expect("swipes should read");
        let chat = stored_chat(&state);

        assert_eq!(error.code, "invalid_input");
        assert_eq!(message["content"], json!("first"));
        assert_eq!(message["activeSwipeIndex"], json!(0));
        assert_eq!(swipes.len(), 2);
        assert_eq!(memory_ids(&chat["memories"]), memory_cleanup_failure_ids());
    }

    #[test]
    fn delete_swipe_rolls_back_when_memory_cleanup_fails() {
        let state = test_state("chat-memory-delete-swipe-atomic-failure");
        seed_memory_cleanup_failure_chat(
            &state,
            "first",
            0,
            json!([
                { "content": "first" },
                { "content": "second" }
            ]),
        );

        let error = delete_swipe(&state, "chat-1", "message-1", "0")
            .expect_err("cleanup failure should abort active swipe delete");
        let message = stored_message(&state);
        let swipes = message_swipe_storage::swipes_for_message(&state, "message-1")
            .expect("swipes should read");
        let chat = stored_chat(&state);

        assert_eq!(error.code, "invalid_input");
        assert_eq!(message["content"], json!("first"));
        assert_eq!(message["activeSwipeIndex"], json!(0));
        assert_eq!(swipes.len(), 2);
        assert_eq!(memory_ids(&chat["memories"]), memory_cleanup_failure_ids());
    }

    #[test]
    fn delete_swipe_rolls_back_when_tracker_cleanup_fails() {
        let state = test_state("chat-memory-delete-swipe-tracker-failure");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Tracker failure chat",
                    "gameState": { "id": "visible-before" },
                    "memories": [
                        {
                            "id": "drop-active",
                            "messageIds": ["message-1"],
                            "lastMessageAt": "2026-06-01T10:00:00.000Z"
                        }
                    ]
                }),
            )
            .expect("chat should seed");
        message_swipe_storage::create_message(
            &state,
            json!({
                "id": "message-1",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "first",
                "createdAt": "2026-06-01T10:00:00.000Z",
                "activeSwipeIndex": 0,
                "swipes": [
                    { "content": "first" },
                    { "content": "second" }
                ]
            }),
        )
        .expect("message should seed");
        state
            .storage
            .create(
                "game-state-snapshots",
                json!({
                    "id": "__fail_after_swipe_tracker_mutation__",
                    "kind": "tracker",
                    "chatId": "chat-1",
                    "messageId": "message-1",
                    "swipeIndex": 1,
                    "createdAt": "2026-06-01T10:01:00.000Z"
                }),
            )
            .expect("tracker snapshot should seed");

        let error = delete_swipe(&state, "chat-1", "message-1", "0")
            .expect_err("tracker cleanup failure should abort active swipe delete");
        let message = stored_message(&state);
        let swipes = message_swipe_storage::swipes_for_message(&state, "message-1")
            .expect("swipes should read");
        let chat = stored_chat(&state);
        let snapshots = state
            .storage
            .list("game-state-snapshots")
            .expect("snapshots should read");

        assert_eq!(error.code, "invalid_input");
        assert_eq!(message["content"], json!("first"));
        assert_eq!(message["activeSwipeIndex"], json!(0));
        assert_eq!(swipes.len(), 2);
        assert_eq!(memory_ids(&chat["memories"]), vec!["drop-active"]);
        assert_eq!(chat["gameState"], json!({ "id": "visible-before" }));
        assert_eq!(snapshots.len(), 1);
        assert_eq!(snapshots[0]["swipeIndex"], json!(1));
    }

    #[test]
    fn swipe_mutations_reject_cross_chat_route_before_pruning_memories() {
        let state = test_state("chat-memory-swipe-cross-chat");
        for chat_id in ["chat-1", "chat-2"] {
            state
                .storage
                .create(
                    "chats",
                    json!({
                        "id": chat_id,
                        "name": chat_id,
                        "memories": [
                            {
                                "id": format!("{chat_id}-memory"),
                                "messageIds": ["message-1"],
                                "lastMessageAt": "2026-06-01T10:00:00.000Z"
                            }
                        ]
                    }),
                )
                .expect("chat should seed");
        }
        message_swipe_storage::create_message(
            &state,
            json!({
                "id": "message-1",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "first",
                "createdAt": "2026-06-01T10:00:00.000Z",
                "activeSwipeIndex": 0,
                "swipes": [
                    { "content": "first" },
                    { "content": "second" }
                ]
            }),
        )
        .expect("message should seed");

        for error in [
            message_swipes(
                &state,
                "POST",
                "chat-2",
                "message-1",
                json!({ "content": "third" }),
            )
            .expect_err("add swipe should reject mismatched chat"),
            set_active_swipe(&state, "chat-2", "message-1", json!({ "index": 1 }))
                .expect_err("active swipe should reject mismatched chat"),
            delete_swipe(&state, "chat-2", "message-1", "1")
                .expect_err("delete swipe should reject mismatched chat"),
        ] {
            assert_eq!(error.code, "invalid_input");
        }

        let chat_1 = state
            .storage
            .get("chats", "chat-1")
            .expect("chat should read")
            .expect("chat should exist");
        let chat_2 = state
            .storage
            .get("chats", "chat-2")
            .expect("chat should read")
            .expect("chat should exist");
        let message = state
            .storage
            .get("messages", "message-1")
            .expect("message should read")
            .expect("message should exist");

        assert_eq!(memory_ids(&chat_1["memories"]), vec!["chat-1-memory"]);
        assert_eq!(memory_ids(&chat_2["memories"]), vec!["chat-2-memory"]);
        assert_eq!(message["content"], json!("first"));
    }

    #[test]
    fn active_swipe_malformed_memories_fail_before_message_write() {
        let state = test_state("chat-memory-swipe-malformed-preflight");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Memory chat",
                    "memories": "{not valid json"
                }),
            )
            .expect("chat should seed");
        message_swipe_storage::create_message(
            &state,
            json!({
                "id": "message-1",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "first",
                "createdAt": "2026-06-01T10:00:00.000Z",
                "activeSwipeIndex": 0,
                "swipes": [
                    { "content": "first" },
                    { "content": "second" }
                ]
            }),
        )
        .expect("message should seed");

        let error = set_active_swipe(&state, "chat-1", "message-1", json!({ "index": 1 }))
            .expect_err("malformed memories should fail before swipe write");
        let message = state
            .storage
            .get("messages", "message-1")
            .expect("message should read")
            .expect("message should exist");

        assert_eq!(error.code, "invalid_input");
        assert_eq!(message["content"], json!("first"));
        assert_eq!(message["activeSwipeIndex"], json!(0));
    }

    #[test]
    fn disconnect_connected_chat_clears_both_sides_and_pair_notes() {
        let state = test_state("disconnect-connected-notes");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "conversation-1",
                    "name": "Conversation",
                    "connectedChatId": "roleplay-1"
                }),
            )
            .unwrap();
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "roleplay-1",
                    "name": "Roleplay",
                    "connectedChatId": "conversation-1",
                    "notes": [
                        {
                            "id": "connected-note",
                            "type": "note",
                            "content": "Stale durable note",
                            "sourceChatId": "conversation-1",
                            "targetChatId": "roleplay-1"
                        },
                        {
                            "id": "connected-influence",
                            "type": "influence",
                            "content": "Stale influence",
                            "sourceChatId": "conversation-1",
                            "targetChatId": "roleplay-1",
                            "consumed": false
                        },
                        {
                            "id": "ordinary-memory",
                            "type": "memory",
                            "content": "Keep memory from this chat",
                            "sourceChatId": "roleplay-1",
                            "targetChatId": null
                        },
                        {
                            "id": "unrelated-note",
                            "type": "note",
                            "content": "Keep unrelated note",
                            "sourceChatId": "other-chat",
                            "targetChatId": "other-target"
                        },
                        {
                            "id": "adjacent-source-note",
                            "type": "note",
                            "content": "Keep note from disconnected source to another target",
                            "sourceChatId": "conversation-1",
                            "targetChatId": "other-target"
                        },
                        {
                            "id": "adjacent-target-note",
                            "type": "influence",
                            "content": "Keep note from another source to disconnected target",
                            "sourceChatId": "other-chat",
                            "targetChatId": "roleplay-1",
                            "consumed": false
                        }
                    ]
                }),
            )
            .unwrap();

        let result = disconnect_connected_chat(&state, "conversation-1").unwrap();

        assert_eq!(result["disconnected"], true);
        assert_eq!(result["chatIds"], json!(["conversation-1", "roleplay-1"]));
        let conversation = state
            .storage
            .get("chats", "conversation-1")
            .unwrap()
            .unwrap();
        let roleplay = state.storage.get("chats", "roleplay-1").unwrap().unwrap();
        assert!(conversation
            .get("connectedChatId")
            .is_some_and(Value::is_null));
        assert!(roleplay.get("connectedChatId").is_some_and(Value::is_null));
        let notes = roleplay["notes"].as_array().unwrap();
        assert_eq!(notes.len(), 4);
        assert!(notes.iter().all(|note| {
            let id = note.get("id").and_then(Value::as_str);
            id != Some("connected-note") && id != Some("connected-influence")
        }));
        assert!(notes
            .iter()
            .any(|note| note.get("id").and_then(Value::as_str) == Some("ordinary-memory")));
        assert!(notes
            .iter()
            .any(|note| note.get("id").and_then(Value::as_str) == Some("unrelated-note")));
        assert!(notes
            .iter()
            .any(|note| note.get("id").and_then(Value::as_str) == Some("adjacent-source-note")));
        assert!(notes
            .iter()
            .any(|note| note.get("id").and_then(Value::as_str) == Some("adjacent-target-note")));
    }

    #[test]
    fn disconnect_connected_chat_finds_partner_with_reverse_only_link() {
        let state = test_state("disconnect-reverse-only-link");
        state
            .storage
            .create(
                "chats",
                json!({ "id": "conversation-1", "name": "Conversation" }),
            )
            .unwrap();
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "game-1",
                    "name": "Game",
                    "connectedChatId": "conversation-1",
                    "notes": [
                        {
                            "id": "stale-note",
                            "type": "note",
                            "content": "Remove stale note",
                            "sourceChatId": "conversation-1",
                            "targetChatId": "game-1"
                        }
                    ]
                }),
            )
            .unwrap();

        let result = disconnect_connected_chat(&state, "conversation-1").unwrap();

        assert_eq!(result["chatIds"], json!(["conversation-1", "game-1"]));
        let game = state.storage.get("chats", "game-1").unwrap().unwrap();
        assert!(game.get("connectedChatId").is_some_and(Value::is_null));
        assert!(game["notes"].as_array().unwrap().is_empty());
    }

    #[test]
    fn disconnect_connected_chat_skips_unconnected_collection_rewrite() {
        let state = test_state("disconnect-unconnected-no-rewrite");
        state
            .storage
            .create(
                "chats",
                json!({ "id": "conversation-1", "name": "Conversation" }),
            )
            .unwrap();
        state.storage.flush().unwrap();
        let chats_path = state.storage.root().join("collections").join("chats.json");
        let before = std::fs::read(&chats_path).unwrap();

        let result = disconnect_connected_chat(&state, "conversation-1").unwrap();

        assert_eq!(result["disconnected"], true);
        assert_eq!(result["chatIds"], json!(["conversation-1"]));
        assert_eq!(std::fs::read(chats_path).unwrap(), before);
    }

    #[test]
    fn sibling_conversation_context_is_bounded_and_excludes_unrelated_modes() {
        let state = test_state("sibling-conversation-context");
        for (id, mode, character_ids, updated_at) in [
            (
                "chat-current",
                "conversation",
                json!(["mira"]),
                "2026-07-21T09:00:00Z",
            ),
            (
                "chat-recent",
                "conversation",
                json!(["mira"]),
                "2026-07-21T12:00:00Z",
            ),
            (
                "chat-old",
                "conversation",
                json!(["mira"]),
                "2026-07-21T10:00:00Z",
            ),
            (
                "chat-empty",
                "conversation",
                json!(["mira"]),
                "2026-07-21T15:00:00Z",
            ),
            (
                "chat-roleplay",
                "roleplay",
                json!(["mira"]),
                "2026-07-21T13:00:00Z",
            ),
            (
                "chat-other",
                "conversation",
                json!(["other"]),
                "2026-07-21T14:00:00Z",
            ),
        ] {
            state
                .storage
                .create(
                    "chats",
                    json!({ "id": id, "mode": mode, "characterIds": character_ids, "updatedAt": updated_at }),
                )
                .expect("chat should seed");
        }
        for (id, chat_id, content, created_at) in [
            (
                "recent-old",
                "chat-recent",
                "old context",
                "2026-07-21T10:00:00Z",
            ),
            (
                "recent-new",
                "chat-recent",
                "new context",
                "2026-07-21T11:00:00Z",
            ),
            (
                "old-only",
                "chat-old",
                "old sibling context",
                "2026-07-21T09:00:00Z",
            ),
        ] {
            state
                .storage
                .create(
                    "messages",
                    json!({ "id": id, "chatId": chat_id, "role": "assistant", "content": content, "createdAt": created_at }),
                )
                .expect("message should seed");
        }

        let result = sibling_conversation_context(
            &state,
            json!({
                "chatId": "chat-current",
                "characterIds": ["mira"],
                "candidateLimit": 24,
                "maxChats": 1,
                "messagesPerChat": 1
            }),
        )
        .expect("bounded sibling context should succeed");

        assert_eq!(result.as_array().expect("context rows").len(), 1);
        assert_eq!(result[0]["chat"]["id"], json!("chat-recent"));
        let message = &result[0]["messages"][0];
        assert_eq!(message["id"], json!("recent-new"));
        assert_eq!(message["chatId"], json!("chat-recent"));
        assert_eq!(message["role"], json!("assistant"));
        assert_eq!(message["content"], json!("new context"));
        assert_eq!(message["createdAt"], json!("2026-07-21T11:00:00Z"));
    }

    #[test]
    fn sibling_conversation_context_treats_legacy_mode_less_chats_as_conversations() {
        let state = test_state("sibling-conversation-legacy-mode");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-current", "mode": "conversation", "characterIds": ["mira"]
                }),
            )
            .unwrap();
        state.storage.create("chats", json!({
            "id": "chat-legacy", "characterIds": ["mira"], "updatedAt": "2026-07-21T12:00:00Z"
        })).unwrap();
        state.storage.create("messages", json!({
            "id": "legacy-message", "chatId": "chat-legacy", "role": "assistant", "content": "legacy continuity", "createdAt": "2026-07-21T12:00:00Z"
        })).unwrap();

        let result = sibling_conversation_context(&state, json!({
            "chatId": "chat-current", "characterIds": ["mira"], "candidateLimit": 24, "maxChats": 6, "messagesPerChat": 8
        })).unwrap();

        assert_eq!(result[0]["chat"]["id"], json!("chat-legacy"));
    }

    #[test]
    fn sibling_conversation_context_streams_with_bounded_retention() {
        let state = test_state("sibling-conversation-streamed-bounds");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-current", "mode": "conversation", "characterIds": ["mira"]
                }),
            )
            .unwrap();
        for index in 0..12 {
            state.storage.create("chats", json!({
                "id": format!("chat-match-{index}"), "mode": "conversation", "characterIds": ["mira"], "updatedAt": format!("2026-07-21T12:{index:02}:00Z")
            })).unwrap();
        }
        for index in 0..40 {
            state.storage.create("chats", json!({
                "id": format!("chat-unrelated-{index}"), "mode": "conversation", "characterIds": ["other"]
            })).unwrap();
        }
        for chat_index in 0..12 {
            for message_index in 0..12 {
                state.storage.create("messages", json!({
                    "id": format!("message-{chat_index}-{message_index}"), "chatId": format!("chat-match-{chat_index}"), "role": "assistant", "content": "bounded continuity", "createdAt": format!("2026-07-21T13:{message_index:02}:00Z")
                })).unwrap();
            }
        }
        for index in 0..80 {
            state.storage.create("messages", json!({
                "id": format!("unrelated-message-{index}"), "chatId": "chat-unrelated-0", "role": "assistant", "content": "not selected"
            })).unwrap();
        }

        let (result, scan) = sibling_conversation_context_with_stats(&state, json!({
            "chatId": "chat-current", "characterIds": ["mira"], "candidateLimit": 2, "maxChats": 2, "messagesPerChat": 2
        })).unwrap();

        assert_eq!(scan.chat_rows_examined, 53);
        assert_eq!(scan.message_rows_examined, 224);
        assert!(scan.retained_candidate_peak <= 2);
        assert!(scan.retained_message_peak <= 4);
        assert_eq!(result.as_array().unwrap().len(), 2);
        assert!(result.as_array().unwrap().iter().all(|row| {
            row["messages"]
                .as_array()
                .is_some_and(|messages| messages.len() <= 2)
        }));
    }

    #[test]
    fn disconnect_connected_chat_preserves_forward_partner_live_link() {
        let state = test_state("disconnect-stale-forward-live-link");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "conversation-1",
                    "name": "Conversation",
                    "connectedChatId": "game-1"
                }),
            )
            .unwrap();
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "game-1",
                    "name": "Game",
                    "connectedChatId": "scene-2",
                    "notes": [
                        {
                            "id": "stale-forward-note",
                            "type": "note",
                            "content": "Remove stale requested-chat note",
                            "sourceChatId": "conversation-1",
                            "targetChatId": "game-1"
                        },
                        {
                            "id": "live-scene-note",
                            "type": "note",
                            "content": "Keep live scene note",
                            "sourceChatId": "scene-2",
                            "targetChatId": "game-1"
                        }
                    ]
                }),
            )
            .unwrap();
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "scene-2",
                    "name": "Scene",
                    "connectedChatId": "game-1"
                }),
            )
            .unwrap();

        let result = disconnect_connected_chat(&state, "conversation-1").unwrap();

        assert_eq!(result["chatIds"], json!(["conversation-1", "game-1"]));
        let conversation = state
            .storage
            .get("chats", "conversation-1")
            .unwrap()
            .unwrap();
        let game = state.storage.get("chats", "game-1").unwrap().unwrap();
        let scene = state.storage.get("chats", "scene-2").unwrap().unwrap();
        assert!(conversation
            .get("connectedChatId")
            .is_some_and(Value::is_null));
        assert_eq!(
            game.get("connectedChatId").and_then(Value::as_str),
            Some("scene-2")
        );
        assert_eq!(
            scene.get("connectedChatId").and_then(Value::as_str),
            Some("game-1")
        );
        let notes = game["notes"].as_array().unwrap();
        assert_eq!(notes.len(), 1);
        assert_eq!(
            notes[0].get("id").and_then(Value::as_str),
            Some("live-scene-note")
        );
    }

    #[test]
    fn delete_origin_chat_removes_scene_chats_and_character_scene_memories() {
        let state = test_state("origin-scene-memory");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "origin-chat",
                    "name": "Origin",
                    "metadata": {
                        "roleplaySceneHistory": [
                            { "sceneChatId": "scene-chat", "summary": "The moonlit duel happened." },
                            { "sceneChatId": "linked-non-scene-chat", "summary": "Corrupted non-scene reference." }
                        ],
                        "lastRoleplaySceneSummary": "The moonlit duel happened."
                    },
                    "connectedChatId": "linked-non-scene-chat"
                }),
            )
            .unwrap();
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "scene-chat",
                    "name": "Scene: Moonlit duel",
                    "metadata": { "sceneOriginChatId": "origin-chat", "sceneStatus": "concluded" },
                    "characterIds": ["char-a"]
                }),
            )
            .unwrap();
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "linked-non-scene-chat",
                    "name": "Linked non-scene chat",
                    "metadata": {}
                }),
            )
            .unwrap();
        state
            .storage
            .create(
                "messages",
                json!({ "id": "origin-message", "chatId": "origin-chat", "content": "start" }),
            )
            .unwrap();
        state
            .storage
            .create(
                "messages",
                json!({ "id": "scene-message", "chatId": "scene-chat", "content": "duel" }),
            )
            .unwrap();
        state
            .storage
            .create(
                "characters",
                json!({
                    "id": "char-a",
                    "data": {
                        "extensions": {
                            "characterMemories": [
                                "{\"sceneChatId\":\"scene-chat\",\"summary\":\"The moonlit duel happened.\"}",
                                { "sceneChatId": "other-scene", "summary": "Keep this unrelated memory." },
                                { "summary": "Keep this older unscoped memory." }
                            ]
                        }
                    }
                }),
            )
            .unwrap();

        delete_chat_with_messages(&state, "origin-chat").unwrap();

        assert!(state.storage.get("chats", "origin-chat").unwrap().is_none());
        assert!(state.storage.get("chats", "scene-chat").unwrap().is_none());
        assert!(state
            .storage
            .get("chats", "linked-non-scene-chat")
            .unwrap()
            .is_some());
        assert!(state
            .storage
            .get("messages", "origin-message")
            .unwrap()
            .is_none());
        assert!(state
            .storage
            .get("messages", "scene-message")
            .unwrap()
            .is_none());
        let character = state.storage.get("characters", "char-a").unwrap().unwrap();
        let memories = character["data"]["extensions"]["characterMemories"]
            .as_array()
            .expect("character memories should remain an array");
        assert_eq!(memories.len(), 2);
        assert!(memories.iter().all(|memory| object_or_parse(Some(memory))
            .get("sceneChatId")
            .and_then(Value::as_str)
            != Some("scene-chat")));
        assert!(memories.iter().any(|memory| object_or_parse(Some(memory))
            .get("sceneChatId")
            .and_then(Value::as_str)
            == Some("other-scene")));
        assert!(memories
            .iter()
            .any(|memory| memory.get("summary").and_then(Value::as_str)
                == Some("Keep this older unscoped memory.")));
    }

    #[test]
    fn delete_active_scene_chat_gives_origin_its_earlier_link_back() {
        let state = test_state("scene-origin-link-back");
        for chat in [
            json!({
                "id": "origin-chat",
                "name": "Origin",
                "metadata": {
                    "activeSceneChatId": "scene-chat",
                    "sceneBusyCharIds": ["char-a"],
                    "scenePreviousConnectedChatId": "linked-roleplay"
                },
                "connectedChatId": "scene-chat"
            }),
            json!({
                "id": "scene-chat",
                "name": "Scene: Rooftop",
                "metadata": { "sceneOriginChatId": "origin-chat", "sceneStatus": "active" },
                "connectedChatId": "origin-chat"
            }),
            json!({
                "id": "linked-roleplay",
                "name": "Linked roleplay",
                "metadata": {},
                "connectedChatId": "origin-chat"
            }),
        ] {
            state.storage.create("chats", chat).unwrap();
        }

        delete_chat_with_messages(&state, "scene-chat").unwrap();

        let origin = state.storage.get("chats", "origin-chat").unwrap().unwrap();
        assert_eq!(
            origin.get("connectedChatId").and_then(Value::as_str),
            Some("linked-roleplay")
        );
        let meta = metadata_map(&origin);
        assert!(meta.get("activeSceneChatId").is_some_and(Value::is_null));
        assert!(meta
            .get("scenePreviousConnectedChatId")
            .is_some_and(Value::is_null));
    }

    #[test]
    fn delete_scene_chat_prunes_origin_scene_state_without_breaking_unrelated_link() {
        let state = test_state("scene-origin-reference");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "origin-chat",
                    "name": "Origin",
                    "metadata": {
                        "activeSceneChatId": "scene-chat",
                        "sceneBusyCharIds": ["char-a"],
                        "roleplaySceneHistory": [
                            { "sceneChatId": "other-scene", "summary": "Keep this other scene." },
                            "{\"sceneChatId\":\"scene-chat\",\"summary\":\"Remove this deleted scene.\"}"
                        ],
                        "lastRoleplaySceneSummary": "Remove this deleted scene."
                    },
                    "connectedChatId": "linked-non-scene-chat"
                }),
            )
            .unwrap();
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "scene-chat",
                    "name": "Scene: Moonlit duel",
                    "metadata": { "sceneOriginChatId": "origin-chat", "sceneStatus": "concluded" },
                    "characterIds": ["char-a"]
                }),
            )
            .unwrap();
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "linked-non-scene-chat",
                    "name": "Linked non-scene chat",
                    "metadata": {}
                }),
            )
            .unwrap();
        state
            .storage
            .create(
                "characters",
                json!({
                    "id": "char-a",
                    "data": {
                        "extensions": {
                            "characterMemories": [
                                "{\"sceneChatId\":\"scene-chat\",\"summary\":\"Remove this deleted scene.\"}",
                                { "sceneChatId": "other-scene", "summary": "Keep this other scene." }
                            ]
                        }
                    }
                }),
            )
            .unwrap();

        delete_chat_with_messages(&state, "scene-chat").unwrap();

        assert!(state.storage.get("chats", "scene-chat").unwrap().is_none());
        let origin = state.storage.get("chats", "origin-chat").unwrap().unwrap();
        assert_eq!(
            origin.get("connectedChatId").and_then(Value::as_str),
            Some("linked-non-scene-chat")
        );
        let meta = metadata_map(&origin);
        assert!(meta.get("activeSceneChatId").is_some_and(Value::is_null));
        assert!(meta.get("sceneBusyCharIds").is_some_and(Value::is_null));
        assert_eq!(
            meta.get("lastRoleplaySceneSummary").and_then(Value::as_str),
            Some("Keep this other scene.")
        );
        let history = meta
            .get("roleplaySceneHistory")
            .and_then(Value::as_array)
            .expect("origin scene history should remain an array");
        assert_eq!(history.len(), 1);
        assert_eq!(
            object_or_parse(history.first())
                .get("sceneChatId")
                .and_then(Value::as_str),
            Some("other-scene")
        );

        let character = state.storage.get("characters", "char-a").unwrap().unwrap();
        let memories = character["data"]["extensions"]["characterMemories"]
            .as_array()
            .expect("character memories should remain an array");
        assert_eq!(memories.len(), 1);
        assert_eq!(
            object_or_parse(memories.first())
                .get("sceneChatId")
                .and_then(Value::as_str),
            Some("other-scene")
        );
    }

    #[test]
    fn hiding_a_story_source_stales_its_projection_without_changing_content() {
        let state = test_state("story-source-visibility");
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "message-1",
                    "chatId": "chat-1",
                    "role": "assistant",
                    "content": "Visible story beat",
                    "createdAt": "2026-08-27T00:00:00Z",
                    "extra": {}
                }),
            )
            .expect("message should seed");
        canonical_memory::create_memory(
            &state,
            json!({
                "id": "episode-1",
                "kind": "episode",
                "status": "active",
                "scope": { "kind": "chat", "id": "chat-1" },
                "content": "Visible story beat",
                "confidence": 0.9,
                "provenance": { "sourceChatId": "chat-1", "messageIds": ["message-1"] },
                "tags": ["story-continuity", "episode"],
                "payload": {
                    "storyProjectionVersion": 1,
                    "level": "episode",
                    "ownerChatId": "chat-1",
                    "coverageId": "coverage-1",
                    "sourceFingerprint": "fingerprint-1",
                    "messageIds": ["message-1"],
                    "firstMessageId": "message-1",
                    "lastMessageId": "message-1",
                    "sourceEpisodeIds": []
                }
            }),
        )
        .expect("episode should seed");
        let edge = knowledge_edges::upsert_edge(
            &state,
            json!({
                "memoryId": "episode-1",
                "holder": { "kind": "character", "id": "alice" },
                "stance": "knows",
                "status": "active",
                "provenance": [{
                    "kind": "scene_witness",
                    "author": "system",
                    "sourceChatId": "chat-1",
                    "messageIds": ["message-1"],
                    "createdAt": "2026-08-27T00:00:00Z"
                }]
            }),
        )
        .expect("edge should seed");

        let updated = patch_message_update_with_memory_prune(
            &state,
            "message-1",
            json!({ "extra": { "hiddenFromAI": true } }),
        )
        .expect("visibility update should succeed");

        assert_eq!(updated["content"], json!("Visible story beat"));
        assert_eq!(
            state
                .storage
                .get("canonical-memories", "episode-1")
                .unwrap()
                .unwrap()["status"],
            json!("stale")
        );
        assert_eq!(
            state
                .storage
                .get(knowledge_edges::COLLECTION, edge["id"].as_str().unwrap())
                .unwrap()
                .unwrap()["invalidatedReason"],
            json!("source_message_edited")
        );
    }

    #[test]
    fn story_invalidation_failure_rolls_back_the_source_message_patch() {
        let state = test_state("story-source-atomic-rollback");
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "message-1",
                    "chatId": "chat-1",
                    "role": "assistant",
                    "content": "Visible story beat",
                    "createdAt": "2026-08-27T00:00:00Z",
                    "extra": {}
                }),
            )
            .expect("message should seed");
        canonical_memory::create_memory(
            &state,
            json!({
                "id": "__fail_story_invalidation__",
                "kind": "episode",
                "status": "active",
                "scope": { "kind": "chat", "id": "chat-1" },
                "content": "Visible story beat",
                "confidence": 0.9,
                "provenance": { "sourceChatId": "chat-1", "messageIds": ["message-1"] },
                "tags": ["story-continuity", "episode"],
                "payload": {
                    "storyProjectionVersion": 1,
                    "level": "episode",
                    "ownerChatId": "chat-1",
                    "coverageId": "coverage-1",
                    "sourceFingerprint": "fingerprint-1",
                    "messageIds": ["message-1"],
                    "firstMessageId": "message-1",
                    "lastMessageId": "message-1",
                    "sourceEpisodeIds": []
                }
            }),
        )
        .expect("episode should seed");

        let error = patch_message_update_with_memory_prune(
            &state,
            "message-1",
            json!({ "extra": { "hiddenFromAI": true } }),
        )
        .expect_err("invalidation failure must abort the source patch");

        assert_eq!(
            error.message,
            "injected story projection invalidation failure"
        );
        let message = state.storage.get("messages", "message-1").unwrap().unwrap();
        assert_ne!(message["extra"]["hiddenFromAI"], json!(true));
        assert_eq!(
            state
                .storage
                .get("canonical-memories", "__fail_story_invalidation__")
                .unwrap()
                .unwrap()["status"],
            json!("active")
        );
    }

    #[test]
    fn story_invalidation_failure_rolls_back_a_journaled_active_swipe() {
        let state = test_state("story-swipe-journal-atomic-rollback");
        state
            .storage
            .create("chats", json!({ "id": "chat-1", "memories": [] }))
            .unwrap();
        message_swipe_storage::create_message(
            &state,
            json!({
                "id": "message-1",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "first",
                "createdAt": "2026-08-27T00:00:00Z",
                "activeSwipeIndex": 0,
                "swipes": [{ "content": "first" }]
            }),
        )
        .unwrap();
        canonical_memory::create_memory(
            &state,
            json!({
                "id": "__fail_story_invalidation__",
                "kind": "episode",
                "status": "active",
                "scope": { "kind": "chat", "id": "chat-1" },
                "content": "first",
                "confidence": 0.9,
                "provenance": { "sourceChatId": "chat-1", "messageIds": ["message-1"] },
                "tags": ["story-continuity", "episode"],
                "payload": {
                    "storyProjectionVersion": 1,
                    "level": "episode",
                    "ownerChatId": "chat-1",
                    "coverageId": "coverage-swipe-rollback",
                    "sourceFingerprint": "fingerprint-swipe-rollback",
                    "messageIds": ["message-1"],
                    "firstMessageId": "message-1",
                    "lastMessageId": "message-1",
                    "sourceEpisodeIds": []
                }
            }),
        )
        .unwrap();

        message_swipes(
            &state,
            "POST",
            "chat-1",
            "message-1",
            json!({ "content": "second" }),
        )
        .expect_err("invalidation failure must abort the grouped journal transaction");

        let mut stored = state.storage.get("messages", "message-1").unwrap().unwrap();
        message_swipe_storage::materialize_message(&state, &mut stored, true).unwrap();
        assert_eq!(stored["content"], json!("first"));
        assert_eq!(stored["swipeCount"], json!(1));
        assert_eq!(
            state
                .storage
                .get("canonical-memories", "__fail_story_invalidation__")
                .unwrap()
                .unwrap()["status"],
            json!("active")
        );
    }

    #[test]
    fn story_invalidation_failure_rolls_back_source_message_deletion() {
        let state = test_state("story-delete-atomic-rollback");
        let message = json!({
            "id": "message-1",
            "chatId": "chat-1",
            "role": "assistant",
            "content": "Keep this story beat",
            "createdAt": "2026-08-27T00:00:00Z",
            "extra": {}
        });
        state.storage.create("messages", message.clone()).unwrap();
        canonical_memory::create_memory(
            &state,
            json!({
                "id": "__fail_story_invalidation__",
                "kind": "episode",
                "status": "active",
                "scope": { "kind": "chat", "id": "chat-1" },
                "content": "Keep this story beat",
                "confidence": 0.9,
                "provenance": { "sourceChatId": "chat-1", "messageIds": ["message-1"] },
                "tags": ["story-continuity", "episode"],
                "payload": {
                    "storyProjectionVersion": 1,
                    "level": "episode",
                    "ownerChatId": "chat-1",
                    "coverageId": "coverage-delete",
                    "sourceFingerprint": "fingerprint-delete",
                    "messageIds": ["message-1"],
                    "firstMessageId": "message-1",
                    "lastMessageId": "message-1",
                    "sourceEpisodeIds": []
                }
            }),
        )
        .unwrap();

        delete_message_rows_with_memory_prune(&state, "chat-1", &[message])
            .expect_err("invalidation failure must abort deletion");

        assert!(state
            .storage
            .get("messages", "message-1")
            .unwrap()
            .is_some());
        assert_eq!(
            state
                .storage
                .get("canonical-memories", "__fail_story_invalidation__")
                .unwrap()
                .unwrap()["status"],
            json!("active")
        );
    }

    #[test]
    fn editing_a_message_stales_the_automatic_memories_captured_from_its_old_text() {
        let state = test_state("edit-message-captured-memories");
        for (id, role, content) in [
            ("user-1", "user", "the vault code is 4165"),
            ("reply-1", "assistant", "the clown pockets the key"),
            ("reply-2", "assistant", "untouched reply"),
        ] {
            state
                .storage
                .create(
                    "messages",
                    json!({ "id": id, "chatId": "chat-1", "role": role, "content": content, "createdAt": "2026-11-23T00:00:00Z", "extra": {} }),
                )
                .unwrap();
        }
        let seed = |id: &str, status: &str, payload: Value, message_ids: Value| {
            canonical_memory::create_memory(
                &state,
                json!({
                    "id": id,
                    "kind": "scene_event",
                    "status": status,
                    "scope": { "kind": "character", "id": "character-1" },
                    "content": format!("memory {id}"),
                    "confidence": 0.9,
                    "provenance": { "sourceChatId": "chat-1", "messageIds": message_ids },
                    "tags": [],
                    "payload": payload
                }),
            )
            .unwrap();
        };
        let automatic = |sources: Value| json!({ "automatic": true, "sourceMessageIds": sources, "referenceMessageIds": [] });
        seed(
            "from-reply-1",
            "active",
            automatic(json!(["reply-1"])),
            json!(["reply-1"]),
        );
        seed(
            "from-user-1",
            "active",
            automatic(json!(["user-1"])),
            json!(["user-1"]),
        );
        seed(
            "from-reply-2",
            "active",
            automatic(json!(["reply-2"])),
            json!(["reply-2"]),
        );
        seed(
            "pinned",
            "pinned",
            automatic(json!(["reply-1"])),
            json!(["reply-1"]),
        );
        seed("manual", "active", json!({}), json!(["reply-1"]));
        state
            .storage
            .create(
                "memory-index-rows",
                json!({ "id": "index-reply-1", "memoryId": "from-reply-1" }),
            )
            .unwrap();
        let status = |id: &str| {
            state
                .storage
                .get("canonical-memories", id)
                .unwrap()
                .unwrap()["status"]
                .clone()
        };

        // An extra-only patch leaves the text alone: nothing is forgotten.
        patch_message_update_with_memory_prune(
            &state,
            "reply-1",
            json!({ "extra": { "note": "x" } }),
        )
        .unwrap();
        assert_eq!(status("from-reply-1"), json!("active"));

        // The user cuts the plot point out of the narrator's reply.
        patch_message_update_with_memory_prune(
            &state,
            "reply-1",
            json!({ "content": "the clown waves" }),
        )
        .unwrap();
        assert_eq!(status("from-reply-1"), json!("stale"));
        assert_eq!(
            state
                .storage
                .get("canonical-memories", "from-reply-1")
                .unwrap()
                .unwrap()["payload"]["staleReason"],
            json!("source_message_edited")
        );
        assert!(state
            .storage
            .get("memory-index-rows", "index-reply-1")
            .unwrap()
            .is_none());
        assert_eq!(status("from-user-1"), json!("active"));
        assert_eq!(status("from-reply-2"), json!("active"));
        assert_eq!(status("pinned"), json!("pinned"));
        assert_eq!(status("manual"), json!("active"));

        // The compare-and-set edit path forgets too.
        update_message_content_if_unchanged(
            &state,
            "chat-1",
            "user-1",
            "the vault code is 4165",
            "the vault is open",
        )
        .unwrap();
        assert_eq!(status("from-user-1"), json!("stale"));
        assert_eq!(status("from-reply-2"), json!("active"));
    }

    #[test]
    fn deleting_a_message_deletes_the_automatic_memories_captured_from_it() {
        let state = test_state("delete-message-captured-memories");
        let user = json!({
            "id": "user-1",
            "chatId": "chat-1",
            "role": "user",
            "content": "my locker code is 4165",
            "createdAt": "2026-11-02T00:00:00Z",
            "extra": {}
        });
        let reply = json!({
            "id": "reply-1",
            "chatId": "chat-1",
            "role": "assistant",
            "content": "noted",
            "createdAt": "2026-11-02T00:00:01Z",
            "extra": {}
        });
        state.storage.create("messages", user.clone()).unwrap();
        state.storage.create("messages", reply).unwrap();
        let seed = |id: &str, status: &str, payload: Value, message_ids: Value| {
            canonical_memory::create_memory(
                &state,
                json!({
                    "id": id,
                    "kind": "fact",
                    "status": status,
                    "scope": { "kind": "character", "id": "character-1" },
                    "content": format!("memory {id}"),
                    "confidence": 0.9,
                    "provenance": { "sourceChatId": "chat-1", "messageIds": message_ids },
                    "tags": [],
                    "payload": payload
                }),
            )
            .unwrap();
        };
        let automatic = |sources: Value, references: Value| json!({ "automatic": true, "sourceMessageIds": sources, "referenceMessageIds": references });
        seed(
            "cited-deleted",
            "active",
            automatic(json!(["user-1", "reply-1"]), json!([])),
            json!(["user-1", "reply-1"]),
        );
        seed(
            "stale-cited-deleted",
            "stale",
            automatic(json!(["user-1"]), json!([])),
            json!(["user-1"]),
        );
        seed(
            "legacy-provenance",
            "active",
            json!({ "automatic": true }),
            json!(["user-1"]),
        );
        seed(
            "cites-reply-only",
            "active",
            automatic(json!(["reply-1"]), json!([])),
            json!(["reply-1"]),
        );
        seed(
            "reference-only",
            "active",
            automatic(json!(["reply-1"]), json!(["user-1"])),
            json!(["reply-1", "user-1"]),
        );
        seed(
            "pinned",
            "pinned",
            automatic(json!(["user-1"]), json!([])),
            json!(["user-1"]),
        );
        seed("manual", "active", json!({}), json!(["user-1"]));
        state
            .storage
            .create(
                "memory-index-rows",
                json!({ "id": "index-cited", "memoryId": "cited-deleted" }),
            )
            .unwrap();
        state
            .storage
            .create(
                knowledge_edges::COLLECTION,
                json!({
                    "id": "edge-cited",
                    "memoryId": "cited-deleted",
                    "holder": { "kind": "character", "id": "character-1" },
                    "stance": "believes",
                    "status": "active",
                    "provenance": [{ "kind": "targeted_disclosure", "author": "system", "messageIds": ["reply-1"] }]
                }),
            )
            .unwrap();

        let (deleted, _) =
            delete_message_rows_with_memory_prune(&state, "chat-1", &[user]).unwrap();
        assert_eq!(deleted, 1);

        let status = |id: &str| {
            state
                .storage
                .get("canonical-memories", id)
                .unwrap()
                .unwrap()["status"]
                .clone()
        };
        assert_eq!(status("cited-deleted"), json!("deleted"));
        assert_eq!(status("stale-cited-deleted"), json!("deleted"));
        assert_eq!(status("legacy-provenance"), json!("deleted"));
        assert_eq!(status("cites-reply-only"), json!("active"));
        assert_eq!(status("reference-only"), json!("active"));
        assert_eq!(status("pinned"), json!("pinned"));
        assert_eq!(status("manual"), json!("active"));
        assert!(state
            .storage
            .get("memory-index-rows", "index-cited")
            .unwrap()
            .is_none());
        assert_eq!(
            state
                .storage
                .get(knowledge_edges::COLLECTION, "edge-cited")
                .unwrap()
                .unwrap()["status"],
            json!("invalidated")
        );
    }

    #[test]
    fn message_swipes_active_append_preserves_original_content_as_swipe_zero() {
        let state = test_state("swipe-active-missing-swipes");
        state
            .storage
            .create("chats", json!({ "id": "chat-1", "name": "Test chat" }))
            .expect("chat should seed");
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "message-1",
                    "chatId": "chat-1",
                    "role": "assistant",
                    "content": "Original reply",
                    "characterId": "char-1",
                    "createdAt": "2026-06-01T10:00:00.000Z",
                    "extra": {
                        "hiddenFromAI": true,
                        "generationInfo": { "model": "first-model" }
                    }
                }),
            )
            .expect("swipe-less message should seed");

        let updated = message_swipes(
            &state,
            "POST",
            "chat-1",
            "message-1",
            json!({
                "content": "Second reply",
                "extra": { "generationInfo": { "model": "second-model" } }
            }),
        )
        .expect("active swipe append should succeed");

        assert_eq!(updated["activeSwipeIndex"], json!(1));
        assert_eq!(updated["swipeCount"], json!(2));
        assert_eq!(updated["content"], json!("Second reply"));
        assert_eq!(updated["swipes"][0]["content"], json!("Original reply"));
        assert_eq!(updated["swipes"][0]["characterId"], json!("char-1"));
        assert_eq!(
            updated["swipes"][0]["extra"]["generationInfo"]["model"],
            json!("first-model")
        );
        assert_eq!(updated["swipes"][1]["content"], json!("Second reply"));
        assert_eq!(
            updated["swipes"][1]["extra"]["generationInfo"]["model"],
            json!("second-model")
        );
    }

    #[test]
    fn concurrent_message_swipes_and_extra_patches_do_not_lose_updates() {
        let state = test_state("concurrent-swipes-and-extra");
        state
            .storage
            .create(
                "chats",
                json!({ "id": "chat-1", "name": "Concurrent chat" }),
            )
            .expect("chat should seed");
        message_swipe_storage::create_message(
            &state,
            json!({
                "id": "message-1",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "initial",
                "createdAt": "2026-06-01T10:00:00.000Z",
                "activeSwipeIndex": 0,
                "extra": {},
                "swipes": [{ "content": "initial" }]
            }),
        )
        .expect("message should seed");
        let lease = crate::storage_commands::memory_capture::acquire_worker(
            &state,
            json!({ "workerId": "worker-concurrent" }),
        )
        .expect("lease should acquire");
        let lease_id = lease["leaseId"]
            .as_str()
            .expect("lease id should exist")
            .to_string();

        std::thread::scope(|scope| {
            for index in 0..6 {
                let state = state.clone();
                scope.spawn(move || {
                    message_swipes(
                        &state,
                        "POST",
                        "chat-1",
                        "message-1",
                        json!({
                            "content": format!("swipe-{index}"),
                            "activate": false
                        }),
                    )
                    .expect("concurrent swipe append should succeed");
                });
            }
            for index in 0..6 {
                let state = state.clone();
                let lease_id = lease_id.clone();
                scope.spawn(move || {
                    crate::storage_commands::memory_capture::patch_message_extra(
                        &state,
                        json!({
                            "leaseId": lease_id,
                            "messageId": "message-1",
                            "patch": {
                                "memoryCapture": {
                                    format!("k{index}"): index
                                }
                            }
                        }),
                    )
                    .expect("concurrent extra patch should succeed");
                });
            }
        });

        let mut stored = state
            .storage
            .get("messages", "message-1")
            .expect("message should read")
            .expect("message should exist");
        message_swipe_storage::materialize_message(&state, &mut stored, true)
            .expect("message should materialize");
        assert_eq!(stored["swipeCount"], json!(7));
        let swipe_contents = stored["swipes"]
            .as_array()
            .expect("swipes should be array")
            .iter()
            .filter_map(|swipe| swipe.get("content").and_then(Value::as_str))
            .collect::<HashSet<_>>();
        for index in 0..6 {
            assert!(
                swipe_contents.contains(format!("swipe-{index}").as_str()),
                "missing swipe-{index} in {swipe_contents:?}"
            );
            assert_eq!(
                stored["extra"]["memoryCapture"][format!("k{index}")],
                json!(index),
                "lost concurrent memoryCapture extra patch k{index}"
            );
        }
    }
}
