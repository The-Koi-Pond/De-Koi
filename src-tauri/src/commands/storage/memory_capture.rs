use super::canonical_memory;
use crate::state::AppState;
use marinara_core::{now_iso, AppError, AppResult};
use serde_json::{json, Map, Value};

const JOBS_COLLECTION: &str = "memory-capture-jobs";
const STORY_JOBS_COLLECTION: &str = "story-consolidation-jobs";

fn merge_object_patch(target: &mut Map<String, Value>, patch: Map<String, Value>) {
    for (key, value) in patch {
        match (target.get_mut(&key), value) {
            (Some(Value::Object(current)), Value::Object(patch)) => {
                merge_object_patch(current, patch);
            }
            (_, value) => {
                target.insert(key, value);
            }
        }
    }
}

fn worker_id(body: &Value) -> AppResult<&str> {
    body.get("workerId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty() && value.len() <= 128)
        .ok_or_else(|| AppError::invalid_input("Memory capture worker id is required"))
}

fn lease_id(body: &Value) -> AppResult<&str> {
    body.get("leaseId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty() && value.len() <= 128)
        .ok_or_else(|| AppError::invalid_input("Memory capture lease id is required"))
}

fn knowledge_edges(body: &Value) -> AppResult<Vec<Value>> {
    match body.get("knowledgeEdges") {
        None => Ok(Vec::new()),
        Some(Value::Array(edges)) => Ok(edges.clone()),
        Some(_) => Err(AppError::invalid_input(
            "Memory capture knowledgeEdges must be an array",
        )),
    }
}

pub(crate) fn acquire_worker(state: &AppState, body: Value) -> AppResult<Value> {
    let worker_id = worker_id(&body)?;
    let requested_lease = body.get("leaseId").and_then(Value::as_str);
    let acquired = state.acquire_memory_capture_worker(worker_id, requested_lease)?;
    Ok(json!({ "acquired": acquired.is_some(), "leaseId": acquired }))
}

pub(crate) fn release_worker(state: &AppState, body: Value) -> AppResult<Value> {
    let worker_id = worker_id(&body)?;
    let lease_id = lease_id(&body)?;
    let released = state.release_memory_capture_worker(worker_id, lease_id)?;
    Ok(json!({ "released": released }))
}

pub(crate) fn update_job(state: &AppState, body: Value) -> AppResult<Value> {
    let lease_id = lease_id(&body)?;
    let job_id = body
        .get("jobId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| AppError::invalid_input("Memory capture job id is required"))?;
    let patch = body
        .get("patch")
        .and_then(Value::as_object)
        .cloned()
        .ok_or_else(|| AppError::invalid_input("Memory capture job patch is required"))?;
    state.with_memory_capture_lease(lease_id, || {
        state
            .storage
            .patch(JOBS_COLLECTION, job_id, Value::Object(patch))
    })
}

pub(crate) fn update_story_job(state: &AppState, body: Value) -> AppResult<Value> {
    let lease_id = lease_id(&body)?;
    let job_id = body
        .get("jobId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| AppError::invalid_input("Story consolidation job id is required"))?;
    let patch = body
        .get("patch")
        .and_then(Value::as_object)
        .cloned()
        .ok_or_else(|| AppError::invalid_input("Story consolidation job patch is required"))?;
    state.with_memory_capture_lease(lease_id, || {
        state
            .storage
            .patch(STORY_JOBS_COLLECTION, job_id, Value::Object(patch))
    })
}

pub(crate) fn commit_story_projection(state: &AppState, body: Value) -> AppResult<Value> {
    let lease_id = lease_id(&body)?;
    let job_id = body
        .get("jobId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| AppError::invalid_input("Story consolidation job id is required"))?;
    let memory = body
        .get("memory")
        .cloned()
        .ok_or_else(|| AppError::invalid_input("Story projection memory body is required"))?;
    state.with_memory_capture_lease(lease_id, || {
        canonical_memory::commit_story_projection_job(state, job_id, memory)
    })
}

fn cited_source_message_ids(memory_or_patch: &Value) -> Vec<String> {
    memory_or_patch
        .get("payload")
        .and_then(|payload| payload.get("sourceMessageIds"))
        .and_then(Value::as_array)
        .map(|ids| {
            ids.iter()
                .filter_map(Value::as_str)
                .map(str::trim)
                .filter(|id| !id.is_empty())
                .map(ToOwned::to_owned)
                .collect()
        })
        .unwrap_or_default()
}

fn require_source_messages(state: &AppState, source_ids: &[String]) -> AppResult<()> {
    for id in source_ids {
        if state.storage.get("messages", id)?.is_none() {
            return Err(AppError::invalid_input(
                "Automatic memory capture is no longer eligible: a source message was deleted",
            ));
        }
    }
    Ok(())
}

/// Capture's model calls take seconds, so a cited message can be deleted before the memory is written. Check
/// before writing, and again after: a delete that commits in between has already run its memory cleanup without
/// this row, so the row is soft-deleted here instead.
fn write_captured_memory(
    state: &AppState,
    source_ids: &[String],
    write: impl FnOnce() -> AppResult<Value>,
) -> AppResult<Value> {
    require_source_messages(state, source_ids)?;
    let written = write()?;
    if let Err(error) = require_source_messages(state, source_ids) {
        let memory_id = written
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or_default();
        if !memory_id.is_empty() {
            canonical_memory::delete_memory(state, memory_id)?;
        }
        return Err(error);
    }
    Ok(written)
}

pub(crate) fn create_memory(state: &AppState, body: Value) -> AppResult<Value> {
    let lease_id = lease_id(&body)?;
    let memory = body
        .get("memory")
        .cloned()
        .ok_or_else(|| AppError::invalid_input("Canonical memory body is required"))?;
    let knowledge_edges = knowledge_edges(&body)?;
    let source_ids = cited_source_message_ids(&memory);
    state.with_memory_capture_lease(lease_id, || {
        write_captured_memory(state, &source_ids, || {
            canonical_memory::create_memory_with_edges(state, memory, knowledge_edges)
        })
    })
}

pub(crate) fn update_memory(state: &AppState, body: Value) -> AppResult<Value> {
    let lease_id = lease_id(&body)?;
    let memory_id = body
        .get("memoryId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| AppError::invalid_input("Canonical memory id is required"))?;
    let patch = body
        .get("patch")
        .cloned()
        .ok_or_else(|| AppError::invalid_input("Canonical memory patch is required"))?;
    let knowledge_edges = knowledge_edges(&body)?;
    let source_ids = cited_source_message_ids(&patch);
    state.with_memory_capture_lease(lease_id, || {
        write_captured_memory(state, &source_ids, || {
            canonical_memory::update_memory_with_edges(state, memory_id, patch, knowledge_edges)
        })
    })
}

pub(crate) fn patch_message_extra(state: &AppState, body: Value) -> AppResult<Value> {
    let lease_id = lease_id(&body)?;
    let message_id = body
        .get("messageId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| AppError::invalid_input("Memory capture message id is required"))?;
    let patch = body
        .get("patch")
        .and_then(Value::as_object)
        .cloned()
        .ok_or_else(|| AppError::invalid_input("Memory capture message patch is required"))?;
    state.with_memory_capture_lease(lease_id, || {
        state.with_message_mutations_lock(|| {
            state
                .storage
                .update_record_journaled("messages", message_id, move |message| {
                    let object = message.as_object_mut().ok_or_else(|| {
                        AppError::invalid_input("Stored message is not an object")
                    })?;
                    let extra = object
                        .entry("extra".to_string())
                        .or_insert_with(|| json!({}))
                        .as_object_mut()
                        .ok_or_else(|| {
                            AppError::invalid_input("Stored message extra is not an object")
                        })?;
                    merge_object_patch(extra, patch);
                    object.insert("updatedAt".to_string(), Value::String(now_iso()));
                    Ok(message.clone())
                })
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn test_state(label: &str) -> AppState {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock should be valid")
            .as_nanos();
        AppState::from_data_dir(
            std::env::temp_dir().join(format!("de-koi-memory-capture-{label}-{nonce}")),
            Vec::new(),
        )
        .expect("test state should initialize")
    }

    #[test]
    fn memory_capture_worker_fences_job_updates() {
        let state = test_state("lease-fence");
        state
            .storage
            .create(
                JOBS_COLLECTION,
                json!({ "id": "job-1", "status": "pending" }),
            )
            .expect("job should seed");
        state
            .storage
            .create(
                STORY_JOBS_COLLECTION,
                json!({ "id": "story-job-1", "status": "pending" }),
            )
            .expect("story job should seed");
        state
            .storage
            .create(
                "messages",
                json!({ "id": "message-1", "chatId": "chat-1", "content": "hello", "extra": {} }),
            )
            .expect("message should seed");
        let first = acquire_worker(&state, json!({ "workerId": "browser-a" })).unwrap();
        assert!(
            acquire_worker(&state, json!({ "workerId": "browser-b" })).unwrap()["leaseId"]
                .is_null()
        );
        let lease_id = first["leaseId"].as_str().expect("lease should exist");
        update_job(
            &state,
            json!({ "leaseId": lease_id, "jobId": "job-1", "patch": { "status": "processing" } }),
        )
        .expect("lease owner should update");
        patch_message_extra(
            &state,
            json!({
                "leaseId": lease_id,
                "messageId": "message-1",
                "patch": { "memoryCapture": { "status": "processing" } }
            }),
        )
        .expect("lease owner should patch message status");
        release_worker(
            &state,
            json!({ "workerId": "browser-a", "leaseId": lease_id }),
        )
        .expect("lease should release");
        let stale = update_job(
            &state,
            json!({ "leaseId": lease_id, "jobId": "job-1", "patch": { "status": "completed" } }),
        )
        .expect_err("released lease must not update");
        assert_eq!(stale.code, "memory_capture_lease_lost");
        let stale_story_job = update_story_job(
            &state,
            json!({ "leaseId": lease_id, "jobId": "story-job-1", "patch": { "status": "processing" } }),
        )
        .expect_err("released lease must not update a story job");
        assert_eq!(stale_story_job.code, "memory_capture_lease_lost");
        let stale_story_commit = commit_story_projection(
            &state,
            json!({ "leaseId": lease_id, "jobId": "story-job-1", "memory": {} }),
        )
        .expect_err("released lease must not commit a story projection");
        assert_eq!(stale_story_commit.code, "memory_capture_lease_lost");
        let stale_memory = create_memory(&state, json!({ "leaseId": lease_id, "memory": {} }))
            .expect_err("released lease must not create canonical memory");
        assert_eq!(stale_memory.code, "memory_capture_lease_lost");
        let stale_message = patch_message_extra(
            &state,
            json!({ "leaseId": lease_id, "messageId": "message-1", "patch": { "memoryCapture": {} } }),
        )
        .expect_err("released lease must not patch message status");
        assert_eq!(stale_message.code, "memory_capture_lease_lost");
    }

    #[test]
    fn memory_capture_message_patch_atomically_preserves_newer_extra_fields() {
        let state = test_state("message-extra-merge");
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "message-1",
                    "chatId": "chat-1",
                    "content": "hello",
                    "extra": {
                        "foregroundWriter": { "revision": 2 },
                        "memoryCapture": { "jobId": "job-1", "attempts": 2 }
                    }
                }),
            )
            .expect("message should seed");
        let lease = acquire_worker(&state, json!({ "workerId": "browser-a" })).unwrap();
        let lease_id = lease["leaseId"].as_str().expect("lease should exist");

        patch_message_extra(
            &state,
            json!({
                "leaseId": lease_id,
                "messageId": "message-1",
                "patch": { "memoryCapture": { "status": "completed" } }
            }),
        )
        .expect("capture patch should persist");

        let message = state
            .storage
            .get("messages", "message-1")
            .expect("message read should succeed")
            .expect("message should exist");
        assert_eq!(message["extra"]["foregroundWriter"]["revision"], json!(2));
        assert_eq!(message["extra"]["memoryCapture"]["jobId"], json!("job-1"));
        assert_eq!(message["extra"]["memoryCapture"]["attempts"], json!(2));
        assert_eq!(
            message["extra"]["memoryCapture"]["status"],
            json!("completed")
        );
    }

    #[test]
    fn memory_capture_creation_commits_deterministic_edges_with_the_memory() {
        let state = test_state("memory-with-edges");
        let lease = acquire_worker(&state, json!({ "workerId": "browser-a" })).unwrap();
        let lease_id = lease["leaseId"].as_str().unwrap();
        create_memory(&state, json!({
            "leaseId": lease_id,
            "memory": {
                "id": "memory-1",
                "kind": "scene_event",
                "scope": { "kind": "scene", "id": "scene-1" },
                "content": "Alice saw the brass key.",
                "confidence": 0.9,
                "provenance": { "sourceChatId": "chat-1", "messageIds": ["message-1"], "sceneId": "scene-1" }
            },
            "knowledgeEdges": [{
                "memoryId": "memory-1",
                "holder": { "kind": "character", "id": "alice" },
                "stance": "knows",
                "status": "active",
                "provenance": [{ "kind": "scene_witness", "author": "system", "messageIds": ["message-1"], "sceneId": "scene-1", "createdAt": "2026-08-30T12:00:00Z" }]
            }]
        })).expect("capture should commit");

        let edges = state
            .storage
            .list(crate::storage_commands::knowledge_edges::COLLECTION)
            .unwrap();
        assert_eq!(edges.len(), 1);
        assert_eq!(edges[0]["memoryId"], json!("memory-1"));
    }

    #[test]
    fn memory_capture_rejects_malformed_present_knowledge_edges() {
        let state = test_state("malformed-edges");
        let lease = acquire_worker(&state, json!({ "workerId": "browser-a" })).unwrap();
        let lease_id = lease["leaseId"].as_str().unwrap();

        let create_error = create_memory(
            &state,
            json!({
                "leaseId": lease_id,
                "memory": {},
                "knowledgeEdges": { "not": "an array" }
            }),
        )
        .unwrap_err();
        assert_eq!(create_error.code, "invalid_input");

        let update_error = update_memory(
            &state,
            json!({
                "leaseId": lease_id,
                "memoryId": "memory-1",
                "patch": {},
                "knowledgeEdges": "not an array"
            }),
        )
        .unwrap_err();
        assert_eq!(update_error.code, "invalid_input");
    }

    fn story_episode(id: &str, fingerprint: &str, supersedes: Option<&str>) -> Value {
        json!({
            "id": id,
            "kind": "episode",
            "status": "active",
            "scope": { "kind": "chat", "id": "chat-1" },
            "title": "Episode",
            "content": "A durable episode summary.",
            "confidence": 0.9,
            "provenance": { "sourceChatId": "chat-1", "messageIds": ["message-1", "message-2"] },
            "tags": ["story-continuity", "episode"],
            "supersedesMemoryId": supersedes,
            "payload": {
                "storyProjectionVersion": 1,
                "level": "episode",
                "ownerChatId": "chat-1",
                "coverageId": "coverage-1",
                "sourceFingerprint": fingerprint,
                "messageIds": ["message-1", "message-2"],
                "firstMessageId": "message-1",
                "lastMessageId": "message-2",
                "sourceEpisodeIds": [],
                "sections": {},
                "summarizer": { "version": "story-projection-v1", "completedAt": "2026-08-27T00:00:00Z" }
            }
        })
    }

    #[test]
    fn story_projection_commit_atomically_replaces_and_completes() {
        let state = test_state("story-atomic-commit");
        canonical_memory::create_memory(&state, story_episode("episode-old", "old", None))
            .expect("old projection should seed");
        crate::storage_commands::knowledge_edges::upsert_edge(&state, json!({
            "memoryId": "episode-old",
            "holder": { "kind": "character", "id": "alice" },
            "stance": "knows",
            "status": "active",
            "provenance": [{ "kind": "scene_witness", "author": "system", "messageIds": ["message-1"], "createdAt": "2026-08-30T12:00:00Z" }]
        })).unwrap();
        crate::storage_commands::knowledge_edges::upsert_edge(&state, json!({
            "memoryId": "episode-old",
            "holder": { "kind": "world", "id": "world" },
            "stance": "knows",
            "status": "active",
            "provenance": [{ "kind": "scene_witness", "author": "system", "messageIds": ["message-1"], "createdAt": "2026-08-30T12:00:00Z" }]
        })).unwrap();
        state
            .storage
            .create(
                STORY_JOBS_COLLECTION,
                json!({
                    "id": "story-job-1",
                    "status": "processing",
                    "level": "episode",
                    "ownerChatId": "chat-1",
                    "coverageId": "coverage-1",
                    "sourceFingerprint": "new",
                    "supersedesMemoryId": "episode-old"
                }),
            )
            .expect("story job should seed");
        let lease = acquire_worker(&state, json!({ "workerId": "story:browser-a" }))
            .expect("lease should be acquired");
        let lease_id = lease["leaseId"].as_str().expect("lease should exist");

        let result = commit_story_projection(
            &state,
            json!({
                "leaseId": lease_id,
                "jobId": "story-job-1",
                "memory": story_episode("episode-new", "new", Some("episode-old"))
            }),
        )
        .expect("story projection should commit");

        assert_eq!(result["memory"]["id"], json!("episode-new"));
        assert_eq!(result["job"]["status"], json!("completed"));
        let old = state
            .storage
            .get("canonical-memories", "episode-old")
            .unwrap()
            .unwrap();
        assert_eq!(old["status"], json!("superseded"));
        assert_eq!(old["supersededByMemoryId"], json!("episode-new"));
        let edges = crate::storage_commands::knowledge_edges::query_edges(
            &state,
            json!({ "memoryIds": ["episode-old"] }),
        )
        .unwrap();
        let rows = edges.as_array().unwrap();
        assert_eq!(
            rows.iter()
                .find(|row| row["holder"]["kind"] == json!("character"))
                .unwrap()["stance"],
            json!("believes")
        );
        assert_eq!(
            rows.iter()
                .find(|row| row["holder"]["kind"] == json!("world"))
                .unwrap()["status"],
            json!("invalidated")
        );
    }

    #[test]
    fn failed_story_replacement_keeps_the_last_projection_and_job() {
        let state = test_state("story-atomic-rollback");
        state
            .storage
            .create(
                STORY_JOBS_COLLECTION,
                json!({
                    "id": "story-job-1",
                    "status": "processing",
                    "level": "episode",
                    "ownerChatId": "chat-1",
                    "coverageId": "coverage-1",
                    "sourceFingerprint": "new",
                    "supersedesMemoryId": "missing-episode"
                }),
            )
            .expect("story job should seed");
        let lease = acquire_worker(&state, json!({ "workerId": "story:browser-a" })).unwrap();
        let lease_id = lease["leaseId"].as_str().unwrap();

        commit_story_projection(
            &state,
            json!({
                "leaseId": lease_id,
                "jobId": "story-job-1",
                "memory": story_episode("episode-new", "new", Some("missing-episode"))
            }),
        )
        .expect_err("missing replacement source must abort the transaction");

        assert!(state
            .storage
            .get("canonical-memories", "episode-new")
            .unwrap()
            .is_none());
        assert_eq!(
            state
                .storage
                .get(STORY_JOBS_COLLECTION, "story-job-1")
                .unwrap()
                .unwrap()["status"],
            json!("processing")
        );
    }

    fn captured_memory(id: &str, source: &str) -> Value {
        json!({
            "id": id,
            "kind": "fact",
            "status": "active",
            "scope": { "kind": "character", "id": "character-1" },
            "content": "Sam's locker code is 4165.",
            "confidence": 0.9,
            "provenance": { "sourceChatId": "chat-1", "messageIds": [source] },
            "tags": ["automatic"],
            "payload": { "automatic": true, "sourceMessageIds": [source], "referenceMessageIds": [] }
        })
    }

    #[test]
    fn capture_does_not_save_a_memory_whose_source_message_was_deleted() {
        let state = test_state("capture-deleted-source");
        state
            .storage
            .create(
                "messages",
                json!({ "id": "kept", "chatId": "chat-1", "content": "hello", "extra": {} }),
            )
            .unwrap();
        state
            .storage
            .create(
                "messages",
                json!({ "id": "deleted-mid-write", "chatId": "chat-1", "content": "code 4165", "extra": {} }),
            )
            .unwrap();
        state
            .storage
            .create(
                JOBS_COLLECTION,
                json!({ "id": "job-1", "status": "pending" }),
            )
            .unwrap();
        let lease = acquire_worker(&state, json!({ "workerId": "browser-a" })).unwrap();
        let lease_id = lease["leaseId"].as_str().unwrap();

        create_memory(
            &state,
            json!({ "leaseId": lease_id, "memory": captured_memory("memory-kept", "kept") }),
        )
        .expect("a memory whose source still exists is saved");

        let refused = create_memory(
            &state,
            json!({ "leaseId": lease_id, "memory": captured_memory("memory-gone", "never-existed") }),
        )
        .expect_err("a memory citing a missing message is refused");
        assert!(refused.message.contains("no longer eligible"));
        assert!(state
            .storage
            .get("canonical-memories", "memory-gone")
            .unwrap()
            .is_none());

        // The message is deleted after the pre-check passes but before the write lands.
        let source = vec!["deleted-mid-write".to_string()];
        let raced = write_captured_memory(&state, &source, || {
            state.storage.delete("messages", "deleted-mid-write")?;
            canonical_memory::create_memory_with_edges(
                &state,
                captured_memory("memory-raced", "deleted-mid-write"),
                Vec::new(),
            )
        })
        .expect_err("a delete that lands during the write is caught afterwards");
        assert!(raced.message.contains("no longer eligible"));
        assert_eq!(
            state
                .storage
                .get("canonical-memories", "memory-raced")
                .unwrap()
                .unwrap()["status"],
            json!("deleted")
        );
        assert_eq!(
            state
                .storage
                .get("canonical-memories", "memory-kept")
                .unwrap()
                .unwrap()["status"],
            json!("active")
        );
    }

    fn lexical_rows(state: &AppState) -> Vec<Value> {
        let mut rows = state
            .storage
            .list(canonical_memory::INDEX_COLLECTION)
            .unwrap()
            .into_iter()
            .filter(|row| row["provider"] == json!("lexical"))
            .collect::<Vec<_>>();
        rows.sort_by_key(|row| row["id"].as_str().unwrap_or_default().to_string());
        rows
    }

    #[test]
    fn capture_writes_leave_nothing_for_a_scope_index_rebuild_to_change() {
        let state = test_state("capture-index-current");
        for id in ["message-1", "message-2"] {
            state
                .storage
                .create(
                    "messages",
                    json!({ "id": id, "chatId": "chat-1", "content": "hello", "extra": {} }),
                )
                .unwrap();
        }
        let lease = acquire_worker(&state, json!({ "workerId": "browser-a" })).unwrap();
        let lease_id = lease["leaseId"].as_str().unwrap();
        create_memory(
            &state,
            json!({ "leaseId": lease_id, "memory": captured_memory("memory-1", "message-1") }),
        )
        .unwrap();
        let mut second = captured_memory("memory-2", "message-2");
        second["content"] = json!("Sam keeps a spare key under the blue flowerpot.");
        create_memory(&state, json!({ "leaseId": lease_id, "memory": second })).unwrap();
        update_memory(
            &state,
            json!({
                "leaseId": lease_id,
                "memoryId": "memory-1",
                "patch": { "content": "Sam changed the locker code to 9021." }
            }),
        )
        .unwrap();

        let after_capture = lexical_rows(&state);
        assert_eq!(after_capture.len(), 2);
        assert!(after_capture
            .iter()
            .any(|row| row["memoryId"] == json!("memory-1")
                && row["lexicalTokens"]
                    .as_array()
                    .unwrap()
                    .contains(&json!("9021"))));

        canonical_memory::rebuild_memory_lexical_index(
            &state,
            json!({ "scope": { "kind": "character", "id": "character-1" } }),
        )
        .unwrap();
        assert_eq!(lexical_rows(&state), after_capture);
    }
}
