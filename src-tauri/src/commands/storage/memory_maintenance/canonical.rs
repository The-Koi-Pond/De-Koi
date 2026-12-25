use super::contracts::{
    ApplyCleanupRequest, CleanupProposal, CleanupScope, ExpectedState, ProposalType,
    UndoCleanupRequest,
};
use crate::state::AppState;
use crate::storage_commands::{canonical_memory, knowledge_edges};
use marinara_core::{new_id, now_iso, AppError, AppResult};
use serde_json::{json, Map, Value};
use std::collections::HashSet;

fn value_string(value: &Value, key: &str) -> Option<String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
}

fn payload(memory: &Value) -> Option<&Map<String, Value>> {
    memory.get("payload").and_then(Value::as_object)
}

fn cleanup_metadata(memory: &Value) -> Option<&Map<String, Value>> {
    payload(memory)?
        .get("memoryCleanup")
        .and_then(Value::as_object)
}

fn is_cleanup_replacement(memory: &Value) -> bool {
    cleanup_metadata(memory)
        .and_then(|metadata| metadata.get("role"))
        .and_then(Value::as_str)
        == Some("replacement")
}

fn is_automatic(memory: &Value) -> bool {
    payload(memory)
        .and_then(|payload| payload.get("automatic"))
        .and_then(Value::as_bool)
        .unwrap_or(false)
}

fn has_automatic_lineage(memory: &Value) -> bool {
    if is_cleanup_replacement(memory) {
        return cleanup_metadata(memory)
            .and_then(|metadata| metadata.get("automaticLineage"))
            .and_then(Value::as_bool)
            .unwrap_or(false);
    }
    let tags = memory
        .get("tags")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect::<HashSet<_>>();
    let source_payload = payload(memory);
    if tags
        .iter()
        .any(|tag| matches!(*tag, "manual" | "imported" | "correction" | "command"))
        || source_payload
            .and_then(|payload| payload.get("userEdited"))
            .and_then(Value::as_bool)
            .unwrap_or(false)
        || source_payload.is_some_and(|payload| {
            [
                "importedFromMemoryId",
                "correctionOfMemoryId",
                "correctedByMemoryId",
                "commandMemoryKey",
                "commandId",
            ]
            .iter()
            .any(|field| payload.contains_key(*field))
        })
    {
        return false;
    }
    is_automatic(memory)
}

fn canonical_memory_belongs_to_scope(memory: &Value, scope: &CleanupScope) -> bool {
    memory
        .get("scope")
        .and_then(Value::as_object)
        .is_some_and(|memory_scope| {
            memory_scope.get("kind").and_then(Value::as_str) == Some(scope.kind.as_str())
                && memory_scope.get("id").and_then(Value::as_str) == Some(scope.id.as_str())
        })
}

fn canonical_memory_is_cleanup_eligible(memory: &Value, scope: &CleanupScope) -> bool {
    canonical_memory_belongs_to_scope(memory, scope)
        && matches!(
            memory.get("status").and_then(Value::as_str),
            Some("active" | "pinned")
        )
}

fn canonical_memory_is_pinned(memory: &Value) -> bool {
    memory.get("status").and_then(Value::as_str) == Some("pinned")
}

fn canonical_user_edited(memory: &Value) -> bool {
    payload(memory)
        .and_then(|payload| payload.get("userEdited"))
        .and_then(Value::as_bool)
        .unwrap_or(false)
        || (!is_automatic(memory) && !is_cleanup_replacement(memory))
}

fn expected_state_matches(memory: &Value, expected: &ExpectedState) -> bool {
    value_string(memory, "content").as_deref() == Some(expected.content.trim())
        && value_string(memory, "status").as_deref() == Some(expected.status.trim())
        && value_string(memory, "updatedAt") == expected.updated_at
        && (memory.get("status").and_then(Value::as_str) == Some("pinned")) == expected.pinned
        && canonical_user_edited(memory) == expected.user_edited
}

fn memory_by_id<'a>(memories: &'a [Value], id: &str) -> AppResult<&'a Value> {
    memories
        .iter()
        .find(|memory| memory.get("id").and_then(Value::as_str) == Some(id))
        .ok_or_else(|| AppError::not_found(format!("Canonical memory {id} was not found")))
}

fn memory_by_id_mut<'a>(memories: &'a mut [Value], id: &str) -> AppResult<&'a mut Value> {
    memories
        .iter_mut()
        .find(|memory| memory.get("id").and_then(Value::as_str) == Some(id))
        .ok_or_else(|| AppError::not_found(format!("Canonical memory {id} was not found")))
}

fn validate_referenced_memories(
    memories: &[Value],
    scope: &CleanupScope,
    proposal: &CleanupProposal,
) -> AppResult<()> {
    for source_id in &proposal.source_ids {
        let source = memory_by_id(memories, source_id)?;
        if !canonical_memory_is_cleanup_eligible(source, scope) {
            return Err(AppError::invalid_input(format!(
                "Canonical memory {source_id} is inactive or outside this cleanup scope"
            )));
        }
        if !proposal
            .expected
            .get(source_id)
            .is_some_and(|expected| expected_state_matches(source, expected))
        {
            return Err(AppError::invalid_input(
                "Some memories changed after this cleanup preview was created",
            ));
        }
    }
    if proposal.proposal_type == ProposalType::Clarify {
        let source = memory_by_id(memories, &proposal.source_ids[0])?;
        let source_kind = value_string(source, "kind").unwrap_or_default();
        let replacement_kind = proposal
            .replacement
            .as_ref()
            .map(|replacement| replacement.kind.trim())
            .unwrap_or("");
        if source_kind != replacement_kind {
            return Err(AppError::invalid_input(
                "Clarify cleanup must preserve the source memory kind",
            ));
        }
    }
    if let Some(winner_id) = proposal.winner_id.as_deref() {
        let winner = memory_by_id(memories, winner_id)?;
        if !canonical_memory_is_cleanup_eligible(winner, scope)
            || !proposal
                .expected
                .get(winner_id)
                .is_some_and(|expected| expected_state_matches(winner, expected))
        {
            return Err(AppError::invalid_input(
                "Cleanup winner changed or is outside this character",
            ));
        }
        if proposal.proposal_type == ProposalType::KeepOne
            && proposal
                .source_ids
                .iter()
                .map(|source_id| memory_by_id(memories, source_id))
                .collect::<AppResult<Vec<_>>>()?
                .into_iter()
                .any(canonical_memory_is_pinned)
            && !canonical_memory_is_pinned(winner)
        {
            return Err(AppError::invalid_input(
                "Keep-one cleanup must retain a pinned winner",
            ));
        }
    }
    Ok(())
}

fn string_array(value: Option<&Value>) -> Vec<String> {
    value
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::trim)
                .filter(|item| !item.is_empty())
                .map(ToOwned::to_owned)
                .collect()
        })
        .unwrap_or_default()
}

fn build_replacement(
    memories: &[Value],
    scope: &CleanupScope,
    proposal: &CleanupProposal,
    batch_id: &str,
    applied_at: &str,
) -> AppResult<Option<Value>> {
    if !matches!(
        proposal.proposal_type,
        ProposalType::Combine | ProposalType::Clarify
    ) {
        return Ok(None);
    }
    let replacement = proposal
        .replacement
        .as_ref()
        .ok_or_else(|| AppError::invalid_input("Cleanup replacement is required"))?;
    let sources = proposal
        .source_ids
        .iter()
        .map(|id| memory_by_id(memories, id))
        .collect::<AppResult<Vec<_>>>()?;
    let clarify = proposal.proposal_type == ProposalType::Clarify;
    let automatic_lineage = sources.iter().copied().all(has_automatic_lineage);
    let kinds = sources
        .iter()
        .filter_map(|memory| memory.get("kind").and_then(Value::as_str))
        .collect::<HashSet<_>>();
    let kind = if clarify {
        value_string(sources[0], "kind").unwrap_or_else(|| "summary".to_string())
    } else if kinds.len() == 1 {
        kinds.into_iter().next().unwrap_or("summary").to_string()
    } else {
        "summary".to_string()
    };
    let confidence = if clarify {
        sources[0]
            .get("confidence")
            .and_then(Value::as_f64)
            .unwrap_or(0.0)
    } else {
        sources
            .iter()
            .filter_map(|memory| memory.get("confidence").and_then(Value::as_f64))
            .fold(0.0_f64, f64::max)
    };
    let pinned = sources.iter().copied().any(canonical_memory_is_pinned);
    let mut message_ids = HashSet::new();
    let mut source_chat_ids = HashSet::new();
    for source in &sources {
        let provenance = source.get("provenance").and_then(Value::as_object);
        message_ids.extend(string_array(
            provenance.and_then(|value| value.get("messageIds")),
        ));
        if let Some(source_chat_id) = provenance
            .and_then(|value| value.get("sourceChatId"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            source_chat_ids.insert(source_chat_id.to_string());
        }
        source_chat_ids.extend(string_array(
            payload(source).and_then(|value| value.get("sourceChatIds")),
        ));
    }
    let mut message_ids = message_ids.into_iter().collect::<Vec<_>>();
    message_ids.sort();
    let mut source_chat_ids = source_chat_ids.into_iter().collect::<Vec<_>>();
    source_chat_ids.sort();
    let source_chat_id = source_chat_ids.first().cloned();
    let character_id = (scope.kind == "character").then(|| scope.id.clone());
    let status = if clarify {
        value_string(sources[0], "status").unwrap_or_else(|| "active".to_string())
    } else if pinned {
        "pinned".to_string()
    } else {
        "active".to_string()
    };
    let memory_scope = if clarify {
        sources[0]
            .get("scope")
            .cloned()
            .unwrap_or_else(|| json!({ "kind": scope.kind, "id": scope.id }))
    } else {
        json!({ "kind": scope.kind, "id": scope.id })
    };
    let provenance = if clarify {
        sources[0].get("provenance").cloned().unwrap_or_else(|| {
            json!({
                "sourceChatId": source_chat_id,
                "messageIds": message_ids,
                "characterId": character_id,
                "timestamp": applied_at
            })
        })
    } else {
        json!({
            "sourceChatId": source_chat_id,
            "messageIds": message_ids,
            "characterId": character_id,
            "timestamp": applied_at
        })
    };
    let tags = if clarify {
        sources[0]
            .get("tags")
            .cloned()
            .unwrap_or_else(|| json!(["automatic", "memory_cleanup"]))
    } else {
        json!(["automatic", "memory_cleanup"])
    };
    let title = if clarify {
        sources[0].get("title").cloned().unwrap_or(Value::Null)
    } else {
        Value::Null
    };
    let mut replacement_payload = if clarify {
        payload(sources[0]).cloned().unwrap_or_default()
    } else {
        Map::new()
    };
    replacement_payload.insert("automatic".to_string(), json!(automatic_lineage));
    replacement_payload.insert("sourceChatIds".to_string(), json!(source_chat_ids));
    replacement_payload.insert(
        "memoryCleanup".to_string(),
        json!({
            "batchId": batch_id,
            "role": "replacement",
            "operation": if clarify { "clarify" } else { "combine" },
            "sourceIds": proposal.source_ids,
            "automaticLineage": automatic_lineage,
            "appliedAt": applied_at
        }),
    );
    // Cleanup creates a new canonical record at apply time. The source chat
    // provenance remains separate so its historical timestamps are not forged
    // into the replacement's lifecycle timestamps.
    Ok(Some(json!({
        "id": new_id(),
        "kind": kind,
        "status": status,
        "scope": memory_scope,
        "content": replacement.content.trim(),
        "confidence": confidence,
        "provenance": provenance,
        "title": title,
        "tags": tags,
        "supersedesMemoryId": null,
        "supersededByMemoryId": null,
        "payload": replacement_payload,
        "createdAt": applied_at,
        "updatedAt": applied_at
    })))
}

struct SourceCleanupMetadataInput<'a> {
    batch_id: &'a str,
    applied_at: &'a str,
    operation: &'a str,
    previous_status: &'a str,
    previous_updated_at: Option<String>,
    previous_superseded_by: Option<String>,
    previous_memory_cleanup: Option<Value>,
    previous_knowledge_edges: Vec<Value>,
}

fn source_cleanup_metadata(input: SourceCleanupMetadataInput<'_>) -> Value {
    let previous_memory_cleanup_present = input.previous_memory_cleanup.is_some();
    let mut metadata = json!({
        "batchId": input.batch_id,
        "role": "source",
        "operation": input.operation,
        "appliedAt": input.applied_at,
        "previousStatus": input.previous_status,
        "previousUpdatedAt": input.previous_updated_at,
        "previousSupersededByMemoryId": input.previous_superseded_by,
        "previousMemoryCleanupPresent": previous_memory_cleanup_present,
        "previousMemoryCleanup": input.previous_memory_cleanup.unwrap_or(Value::Null)
    });
    if !input.previous_knowledge_edges.is_empty() {
        if let Some(object) = metadata.as_object_mut() {
            object.insert(
                "previousKnowledgeEdges".to_string(),
                Value::Array(input.previous_knowledge_edges),
            );
        }
    }
    metadata
}

#[cfg(test)]
pub(crate) fn apply_canonical_cleanup(
    state: &AppState,
    request: ApplyCleanupRequest,
) -> AppResult<Value> {
    apply_canonical_cleanup_with_lease(state, request, None)
}

pub(crate) fn apply_canonical_cleanup_with_lease(
    state: &AppState,
    request: ApplyCleanupRequest,
    lease_id: Option<&str>,
) -> AppResult<Value> {
    if !matches!(request.scope.kind.as_str(), "chat" | "scene" | "character") {
        return Err(AppError::invalid_input(
            "Canonical cleanup requires a chat, scene, or character scope",
        ));
    }
    let batch_id = new_id();
    let applied_at = now_iso();
    let batch_id_for_write = batch_id.clone();
    let applied_at_for_write = applied_at.clone();
    let operation = || {
        state.storage.update_collections_atomically(
            vec![
                "canonical-memories",
                "memory-index-rows",
                knowledge_edges::COLLECTION,
            ],
            move |collections| {
                let (memory_collections, rest) = collections.split_at_mut(1);
                let (index_collections, edge_collections) = rest.split_at_mut(1);
                let memories = memory_collections[0].rows_mut();
                let index_rows = index_collections[0].rows_mut();
                let edges = edge_collections[0].rows_mut();
                let selected = request
                    .proposals
                    .iter()
                    .filter(|proposal| {
                        proposal.selected && proposal.proposal_type != ProposalType::Conflict
                    })
                    .collect::<Vec<_>>();
                for proposal in &selected {
                    validate_referenced_memories(memories, &request.scope, proposal)?;
                }
                let replacements = selected
                    .iter()
                    .map(|proposal| {
                        build_replacement(
                            memories,
                            &request.scope,
                            proposal,
                            &batch_id_for_write,
                            &applied_at_for_write,
                        )
                        .map(|replacement| (proposal.id.as_str(), replacement))
                    })
                    .collect::<AppResult<Vec<_>>>()?;
                let mut combined = 0usize;
                let mut clarified = 0usize;
                let mut superseded = 0usize;
                let mut discarded = 0usize;
                let mut created = 0usize;
                for proposal in selected {
                    let discard = proposal.proposal_type == ProposalType::Discard;
                    let replacement = replacements
                        .iter()
                        .find(|(proposal_id, _)| *proposal_id == proposal.id)
                        .and_then(|(_, replacement)| replacement.clone());
                    let superseded_by = if discard {
                        None
                    } else {
                        Some(
                            replacement
                                .as_ref()
                                .and_then(|memory| memory.get("id"))
                                .and_then(Value::as_str)
                                .or(proposal.winner_id.as_deref())
                                .ok_or_else(|| {
                                    AppError::invalid_input(
                                        "Cleanup proposal has no retained result",
                                    )
                                })?
                                .to_string(),
                        )
                    };
                    let replacement_source_edges: Vec<Value> = if replacement.is_some() {
                        let mut seen_holders = std::collections::HashSet::new();
                        let mut collected = Vec::new();
                        for source_id in &proposal.source_ids {
                            for edge in edges.iter().filter(|edge| {
                                value_string(edge, "memoryId").as_deref()
                                    == Some(source_id.as_str())
                                    && matches!(
                                        value_string(edge, "status").as_deref(),
                                        Some("active" | "invalidated")
                                    )
                            }) {
                                let holder_kind = edge
                                    .get("holder")
                                    .and_then(|h| h.get("kind"))
                                    .and_then(Value::as_str)
                                    .unwrap_or_default()
                                    .to_string();
                                let holder_id = edge
                                    .get("holder")
                                    .and_then(|h| h.get("id"))
                                    .and_then(Value::as_str)
                                    .unwrap_or_default()
                                    .to_string();
                                if seen_holders.insert((holder_kind, holder_id)) {
                                    collected.push(edge.clone());
                                }
                            }
                        }
                        collected
                    } else {
                        Vec::new()
                    };
                    for source_id in &proposal.source_ids {
                        let source = memory_by_id_mut(memories, source_id)?;
                        let previous_status =
                            value_string(source, "status").unwrap_or_else(|| "active".to_string());
                        let previous_updated_at = value_string(source, "updatedAt");
                        let previous_superseded_by = value_string(source, "supersededByMemoryId");
                        let previous_memory_cleanup = source
                            .get("payload")
                            .and_then(Value::as_object)
                            .and_then(|payload| payload.get("memoryCleanup"))
                            .cloned();
                        let next_status = if discard { "deleted" } else { "superseded" };
                        let pre_edges: Vec<Value> = edges
                            .iter()
                            .filter(|edge| {
                                value_string(edge, "memoryId").as_deref()
                                    == Some(source_id.as_str())
                            })
                            .cloned()
                            .collect();
                        knowledge_edges::apply_memory_lifecycle(
                            edges,
                            source_id,
                            false,
                            &previous_status,
                            next_status,
                            &applied_at_for_write,
                        )?;
                        let changed_previous_edges: Vec<Value> = pre_edges
                            .into_iter()
                            .filter(|before| {
                                let before_id = value_string(before, "id");
                                edges
                                    .iter()
                                    .find(|after| value_string(after, "id") == before_id)
                                    .is_some_and(|after| after != before)
                            })
                            .collect();
                        let source_object = source.as_object_mut().ok_or_else(|| {
                            AppError::invalid_input("Stored canonical memory is not an object")
                        })?;
                        let source_payload = source_object
                            .entry("payload".to_string())
                            .or_insert_with(|| json!({}))
                            .as_object_mut()
                            .ok_or_else(|| {
                                AppError::invalid_input("Canonical memory payload is not an object")
                            })?;
                        source_payload.insert(
                            "memoryCleanup".to_string(),
                            source_cleanup_metadata(SourceCleanupMetadataInput {
                                batch_id: &batch_id_for_write,
                                applied_at: &applied_at_for_write,
                                operation: if discard {
                                    "discard"
                                } else if proposal.proposal_type == ProposalType::Clarify {
                                    "clarify"
                                } else {
                                    "consolidate"
                                },
                                previous_status: &previous_status,
                                previous_updated_at,
                                previous_superseded_by,
                                previous_memory_cleanup,
                                previous_knowledge_edges: changed_previous_edges,
                            }),
                        );
                        if discard {
                            source_object.insert("status".to_string(), json!("deleted"));
                            source_object.insert("supersededByMemoryId".to_string(), Value::Null);
                            discarded += 1;
                        } else {
                            source_object.insert("status".to_string(), json!("superseded"));
                            source_object.insert(
                                "supersededByMemoryId".to_string(),
                                json!(superseded_by.as_deref()),
                            );
                            superseded += 1;
                        }
                        source_object.insert("updatedAt".to_string(), json!(applied_at_for_write));
                        let changed = Value::Object(source_object.clone());
                        canonical_memory::replace_memory_lexical_index(index_rows, &changed)?;
                    }
                    if let Some(replacement) = replacement {
                        if let Some(replacement_id) = value_string(&replacement, "id") {
                            for mut edge in replacement_source_edges {
                                if let Some(edge_obj) = edge.as_object_mut() {
                                    edge_obj.insert("id".to_string(), Value::String(new_id()));
                                    edge_obj.insert(
                                        "memoryId".to_string(),
                                        Value::String(replacement_id.clone()),
                                    );
                                    edge_obj.insert(
                                        "createdAt".to_string(),
                                        json!(applied_at_for_write),
                                    );
                                    edge_obj.insert(
                                        "updatedAt".to_string(),
                                        json!(applied_at_for_write),
                                    );
                                }
                                edges.push(edge);
                            }
                        }
                        canonical_memory::replace_memory_lexical_index(index_rows, &replacement)?;
                        memories.push(replacement);
                        created += 1;
                    }
                    match proposal.proposal_type {
                        ProposalType::Combine => combined += 1,
                        ProposalType::Clarify => clarified += 1,
                        ProposalType::KeepOne | ProposalType::Discard | ProposalType::Conflict => {}
                    }
                }
                Ok(json!({
                    "batchId": batch_id_for_write,
                    "combined": combined,
                    "clarified": clarified,
                    "superseded": superseded,
                    "discarded": discarded,
                    "created": created
                }))
            },
        )
    };
    match lease_id {
        Some(lease_id) => state.with_memory_maintenance_lease(lease_id, operation),
        None => operation(),
    }
}

pub(crate) fn undo_canonical_cleanup(
    state: &AppState,
    request: UndoCleanupRequest,
) -> AppResult<Value> {
    if !matches!(request.scope.kind.as_str(), "chat" | "scene" | "character") {
        return Err(AppError::invalid_input(
            "Canonical cleanup undo requires a chat, scene, or character scope",
        ));
    }
    let batch_id = request.batch_id.clone();
    let scope = request.scope.clone();
    state.storage.update_collections_atomically(
        vec![
            "canonical-memories",
            "memory-index-rows",
            knowledge_edges::COLLECTION,
        ],
        move |collections| {
            let (memory_collections, rest) = collections.split_at_mut(1);
            let (index_collections, edge_collections) = rest.split_at_mut(1);
            let memories = memory_collections[0].rows_mut();
            let index_rows = index_collections[0].rows_mut();
            let edges = edge_collections[0].rows_mut();
            let source_ids = memories
                .iter()
                .filter(|memory| {
                    canonical_memory_belongs_to_scope(memory, &scope)
                        && cleanup_metadata(memory)
                            .and_then(|metadata| metadata.get("batchId"))
                            .and_then(Value::as_str)
                            == Some(batch_id.as_str())
                        && cleanup_metadata(memory)
                            .and_then(|metadata| metadata.get("role"))
                            .and_then(Value::as_str)
                            == Some("source")
                })
                .filter_map(|memory| value_string(memory, "id"))
                .collect::<Vec<_>>();
            let replacement_ids = memories
                .iter()
                .filter(|memory| {
                    canonical_memory_belongs_to_scope(memory, &scope)
                        && cleanup_metadata(memory)
                            .and_then(|metadata| metadata.get("batchId"))
                            .and_then(Value::as_str)
                            == Some(batch_id.as_str())
                        && cleanup_metadata(memory)
                            .and_then(|metadata| metadata.get("role"))
                            .and_then(Value::as_str)
                            == Some("replacement")
                })
                .filter_map(|memory| value_string(memory, "id"))
                .collect::<Vec<_>>();
            if source_ids.is_empty() && replacement_ids.is_empty() {
                return Err(AppError::not_found("Memory cleanup batch was not found"));
            }
            for id in source_ids.iter().chain(replacement_ids.iter()) {
                let memory = memory_by_id(memories, id)?;
                let applied_at = cleanup_metadata(memory)
                    .and_then(|metadata| metadata.get("appliedAt"))
                    .and_then(Value::as_str)
                    .unwrap_or("");
                if applied_at.is_empty()
                    || memory.get("updatedAt").and_then(Value::as_str) != Some(applied_at)
                {
                    return Err(AppError::invalid_input(
                        "Memory cleanup cannot be undone because a changed memory is involved",
                    ));
                }
            }
            if source_ids.iter().any(|id| {
                memory_by_id(memories, id).ok().is_none_or(|memory| {
                    let expected_status = if cleanup_metadata(memory)
                        .and_then(|metadata| metadata.get("operation"))
                        .and_then(Value::as_str)
                        == Some("discard")
                    {
                        "deleted"
                    } else {
                        "superseded"
                    };
                    memory.get("status").and_then(Value::as_str) != Some(expected_status)
                })
            }) || replacement_ids.iter().any(|id| {
                !matches!(
                    memory_by_id(memories, id)
                        .ok()
                        .and_then(|memory| memory.get("status"))
                        .and_then(Value::as_str),
                    Some("active" | "pinned")
                )
            }) {
                return Err(AppError::invalid_input(
                    "Memory cleanup cannot be undone because its records changed",
                ));
            }

            let undo_at = now_iso();
            for id in &source_ids {
                let memory = memory_by_id_mut(memories, id)?;
                let metadata = cleanup_metadata(memory).cloned().ok_or_else(|| {
                    AppError::invalid_input("Canonical cleanup metadata is missing")
                })?;
                let previous_status = metadata
                    .get("previousStatus")
                    .and_then(Value::as_str)
                    .unwrap_or("active")
                    .to_string();
                let previous_updated_at = metadata.get("previousUpdatedAt").cloned();
                let previous_superseded_by = metadata.get("previousSupersededByMemoryId").cloned();
                let previous_memory_cleanup = metadata
                    .get("previousMemoryCleanup")
                    .cloned()
                    .unwrap_or(Value::Null);
                let previous_memory_cleanup_present = metadata
                    .get("previousMemoryCleanupPresent")
                    .and_then(Value::as_bool)
                    .unwrap_or(false)
                    || !previous_memory_cleanup.is_null();
                let applied_at = metadata
                    .get("appliedAt")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let previous_knowledge_edges = metadata
                    .get("previousKnowledgeEdges")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                // Canonical rows require updatedAt. Legacy rows without a saved
                // value fall back through durable row/batch time before undo time.
                let fallback_updated_at = value_string(memory, "createdAt")
                    .or_else(|| {
                        metadata
                            .get("appliedAt")
                            .and_then(Value::as_str)
                            .map(ToOwned::to_owned)
                    })
                    .unwrap_or_else(|| undo_at.clone());
                let object = memory.as_object_mut().ok_or_else(|| {
                    AppError::invalid_input("Stored canonical memory is not an object")
                })?;
                object.insert("status".to_string(), json!(previous_status));
                match previous_updated_at {
                    Some(Value::String(value)) => {
                        object.insert("updatedAt".to_string(), Value::String(value));
                    }
                    _ => {
                        object.insert("updatedAt".to_string(), json!(fallback_updated_at));
                    }
                }
                match previous_superseded_by {
                    Some(Value::String(value)) => {
                        // Restore an existing chain link verbatim; null means the
                        // pre-cleanup row had no valid string link to restore.
                        object.insert("supersededByMemoryId".to_string(), Value::String(value));
                    }
                    _ => {
                        object.insert("supersededByMemoryId".to_string(), Value::Null);
                    }
                }
                if let Some(payload) = object.get_mut("payload").and_then(Value::as_object_mut) {
                    if previous_memory_cleanup_present {
                        payload.insert("memoryCleanup".to_string(), previous_memory_cleanup);
                    } else {
                        payload.remove("memoryCleanup");
                    }
                }
                let changed = Value::Object(object.clone());
                canonical_memory::replace_memory_lexical_index(index_rows, &changed)?;
                for previous_edge in previous_knowledge_edges {
                    let Some(edge_id) = value_string(&previous_edge, "id") else {
                        continue;
                    };
                    if let Some(current_edge) = edges
                        .iter_mut()
                        .find(|edge| value_string(edge, "id").as_deref() == Some(edge_id.as_str()))
                    {
                        if current_edge.get("updatedAt").and_then(Value::as_str)
                            == Some(applied_at.as_str())
                        {
                            *current_edge = previous_edge;
                        }
                    }
                }
            }
            for id in &replacement_ids {
                let memory = memory_by_id_mut(memories, id)?;
                let previous_status =
                    value_string(memory, "status").unwrap_or_else(|| "active".to_string());
                let object = memory.as_object_mut().ok_or_else(|| {
                    AppError::invalid_input("Stored canonical memory is not an object")
                })?;
                object.insert("status".to_string(), json!("superseded"));
                object.insert("updatedAt".to_string(), json!(undo_at));
                object.insert("supersededByMemoryId".to_string(), Value::Null);
                if let Some(metadata) = object
                    .get_mut("payload")
                    .and_then(Value::as_object_mut)
                    .and_then(|payload| payload.get_mut("memoryCleanup"))
                    .and_then(Value::as_object_mut)
                {
                    metadata.insert("undoneAt".to_string(), json!(undo_at));
                }
                let changed = Value::Object(object.clone());
                canonical_memory::replace_memory_lexical_index(index_rows, &changed)?;
                knowledge_edges::apply_memory_lifecycle(
                    edges,
                    id,
                    false,
                    &previous_status,
                    "superseded",
                    &undo_at,
                )?;
            }
            Ok(json!({
                "batchId": batch_id,
                "restored": source_ids.len(),
                "inactivated": replacement_ids.len()
            }))
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::AppState;
    use crate::storage_commands::canonical_memory;
    use crate::storage_commands::memory_maintenance::contracts::{
        ApplyCleanupRequest, CleanupProposal, CleanupReplacement, CleanupScope, ExpectedState,
        ProposalType, UndoCleanupRequest,
    };
    use serde_json::{json, Value};
    use std::collections::HashMap;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn test_state(label: &str) -> AppState {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after unix epoch")
            .as_nanos();
        let path = std::env::temp_dir().join(format!("de-koi-canonical-cleanup-{label}-{nonce}"));
        AppState::from_data_dir(path, Vec::new()).expect("test app state should initialize")
    }

    #[test]
    fn cleanup_eligibility_accepts_all_active_origins_and_rejects_inactive_or_foreign_rows() {
        let scope = CleanupScope {
            kind: "character".to_string(),
            id: "mira".to_string(),
        };
        let imported = json!({
            "id": "memory-imported",
            "kind": "fact",
            "status": "active",
            "scope": { "kind": "character", "id": "mira" },
            "content": "Mira keeps the brass key.",
            "tags": ["automatic"],
            "payload": {
                "automatic": true,
                "importedFromMemoryId": "source-memory",
                "importedAt": "2026-07-27T00:00:00.000Z"
            }
        });

        assert!(canonical_memory_is_cleanup_eligible(&imported, &scope));
        assert!(!has_automatic_lineage(&imported));

        let mut edited = imported.clone();
        edited["payload"] = json!({ "automatic": true, "userEdited": true });
        assert!(canonical_memory_is_cleanup_eligible(&edited, &scope));
        assert!(!has_automatic_lineage(&edited));
        let mut manual = imported.clone();
        manual["tags"] = json!(["manual"]);
        manual["payload"] = json!({ "automatic": false });
        assert!(canonical_memory_is_cleanup_eligible(&manual, &scope));
        assert!(!has_automatic_lineage(&manual));
        let mut automatic = imported.clone();
        automatic["payload"] = json!({ "automatic": true });
        assert!(has_automatic_lineage(&automatic));
        let mut pinned = imported.clone();
        pinned["status"] = json!("pinned");
        assert!(canonical_memory_is_cleanup_eligible(&pinned, &scope));
        let mut wrong = imported.clone();
        wrong["status"] = json!("wrong");
        assert!(!canonical_memory_is_cleanup_eligible(&wrong, &scope));
        let mut foreign = imported;
        foreign["scope"] = json!({ "kind": "character", "id": "someone-else" });
        assert!(!canonical_memory_is_cleanup_eligible(&foreign, &scope));
    }

    fn automatic_character_memory(state: &AppState, id: &str, content: &str) -> Value {
        canonical_memory::create_memory(
            state,
            json!({
                "id": id,
                "kind": "fact",
                "status": "active",
                "scope": { "kind": "character", "id": "mira" },
                "content": content,
                "confidence": 0.9,
                "provenance": {
                    "sourceChatId": "chat-1",
                    "messageIds": [format!("{id}-message")],
                    "characterId": "mira",
                    "timestamp": "2026-07-01T00:00:00.000Z"
                },
                "tags": ["automatic", "consequence"],
                "payload": { "automatic": true }
            }),
        )
        .expect("canonical memory should seed")
    }

    fn expected(memory: &Value) -> ExpectedState {
        ExpectedState {
            content: memory["content"].as_str().unwrap().to_string(),
            status: memory["status"].as_str().unwrap().to_string(),
            updated_at: memory["updatedAt"].as_str().map(ToOwned::to_owned),
            pinned: memory["status"] == json!("pinned"),
            user_edited: canonical_user_edited(memory),
        }
    }

    fn discard_proposal(memory: &Value) -> CleanupProposal {
        let id = memory["id"]
            .as_str()
            .expect("canonical memory id should be a string");
        CleanupProposal {
            id: format!("discard-{id}"),
            proposal_type: ProposalType::Discard,
            source_ids: vec![id.to_string()],
            expected: HashMap::from([(id.to_string(), expected(memory))]),
            winner_id: None,
            replacement: None,
            _reason: Some("Low-value memory".to_string()),
            selected: true,
            _estimated_tokens_before: Some(8),
            _estimated_tokens_after: Some(0),
        }
    }

    fn discard_request(proposals: Vec<CleanupProposal>) -> ApplyCleanupRequest {
        ApplyCleanupRequest {
            store: super::super::contracts::CleanupStore::Canonical,
            scope: CleanupScope {
                kind: "character".to_string(),
                id: "mira".to_string(),
            },
            proposals,
        }
    }

    fn combine_proposal(
        id: &str,
        sources: &[&Value],
        replacement_content: &str,
    ) -> CleanupProposal {
        CleanupProposal {
            id: id.to_string(),
            proposal_type: ProposalType::Combine,
            source_ids: sources
                .iter()
                .map(|memory| {
                    memory["id"]
                        .as_str()
                        .expect("canonical memory id should be a string")
                        .to_string()
                })
                .collect(),
            expected: sources
                .iter()
                .map(|memory| {
                    (
                        memory["id"]
                            .as_str()
                            .expect("canonical memory id should be a string")
                            .to_string(),
                        expected(memory),
                    )
                })
                .collect(),
            winner_id: None,
            replacement: Some(CleanupReplacement {
                content: replacement_content.to_string(),
                kind: "fact".to_string(),
            }),
            _reason: Some("Overlapping memories".to_string()),
            selected: true,
            _estimated_tokens_before: None,
            _estimated_tokens_after: None,
        }
    }

    fn active_character_ids(state: &AppState) -> Vec<String> {
        let mut ids = state
            .storage
            .list("canonical-memories")
            .expect("canonical memories should list")
            .into_iter()
            .filter(|memory| {
                memory["scope"] == json!({ "kind": "character", "id": "mira" })
                    && matches!(memory["status"].as_str(), Some("active" | "pinned"))
            })
            .filter_map(|memory| memory["id"].as_str().map(ToOwned::to_owned))
            .collect::<Vec<_>>();
        ids.sort();
        ids
    }

    #[test]
    fn keep_one_cleanup_rejects_unpinned_winner_for_pinned_source() {
        let scope = CleanupScope {
            kind: "character".to_string(),
            id: "mira".to_string(),
        };
        let pinned = json!({
            "id": "pinned",
            "kind": "fact",
            "status": "pinned",
            "scope": { "kind": "character", "id": "mira" },
            "content": "Mira keeps the brass key.",
            "updatedAt": "2026-07-01T00:00:00.000Z",
            "tags": ["automatic"],
            "payload": { "automatic": true }
        });
        let winner = json!({
            "id": "winner",
            "kind": "fact",
            "status": "active",
            "scope": { "kind": "character", "id": "mira" },
            "content": "Mira keeps the brass key.",
            "updatedAt": "2026-07-01T00:00:00.000Z",
            "tags": ["automatic"],
            "payload": { "automatic": true }
        });
        let proposal = CleanupProposal {
            id: "proposal-keep-one".to_string(),
            proposal_type: ProposalType::KeepOne,
            source_ids: vec!["pinned".to_string()],
            expected: HashMap::from([
                ("pinned".to_string(), expected(&pinned)),
                ("winner".to_string(), expected(&winner)),
            ]),
            winner_id: Some("winner".to_string()),
            replacement: None,
            _reason: Some("Repeated fact".to_string()),
            selected: true,
            _estimated_tokens_before: None,
            _estimated_tokens_after: None,
        };

        let error = validate_referenced_memories(&[pinned, winner], &scope, &proposal)
            .expect_err("an unpinned winner must not consume pinned memory");
        assert!(error.message.contains("pinned winner"));
    }

    #[test]
    fn character_cleanup_updates_canonical_rows_and_indexes_and_can_undo() {
        let state = test_state("apply-undo");
        automatic_character_memory(&state, "memory-a", "Mira has the brass key.");
        automatic_character_memory(&state, "memory-b", "Mira keeps the brass key.");
        state
            .storage
            .update_collections_atomically(vec!["canonical-memories"], |collections| {
                let memories = collections[0].rows_mut();
                memory_by_id_mut(memories, "memory-a")?["status"] = json!("pinned");
                memory_by_id_mut(memories, "memory-a")?["supersededByMemoryId"] =
                    json!("prior-replacement");
                memory_by_id_mut(memories, "memory-b")?
                    .as_object_mut()
                    .expect("canonical memory should be an object")
                    .remove("updatedAt");
                Ok(())
            })
            .expect("legacy state should seed");
        let memory_a = state
            .storage
            .get("canonical-memories", "memory-a")
            .expect("memory-a should read")
            .expect("memory-a should exist");
        let memory_b = state
            .storage
            .get("canonical-memories", "memory-b")
            .expect("memory-b should read")
            .expect("memory-b should exist");
        let request = ApplyCleanupRequest {
            store: super::super::contracts::CleanupStore::Canonical,
            scope: CleanupScope {
                kind: "character".to_string(),
                id: "mira".to_string(),
            },
            proposals: vec![CleanupProposal {
                id: "proposal-1".to_string(),
                proposal_type: ProposalType::Combine,
                source_ids: vec!["memory-a".to_string(), "memory-b".to_string()],
                expected: HashMap::from([
                    ("memory-a".to_string(), expected(&memory_a)),
                    ("memory-b".to_string(), expected(&memory_b)),
                ]),
                winner_id: None,
                replacement: Some(CleanupReplacement {
                    content: "Mira keeps the brass key.".to_string(),
                    kind: "fact".to_string(),
                }),
                _reason: Some("Overlapping memories".to_string()),
                selected: true,
                _estimated_tokens_before: Some(12),
                _estimated_tokens_after: Some(7),
            }],
        };

        let applied =
            apply_canonical_cleanup(&state, request).expect("canonical cleanup should apply");
        assert_eq!(applied["created"], json!(1));
        assert_eq!(active_character_ids(&state).len(), 1);
        let replacement = state
            .storage
            .list("canonical-memories")
            .expect("canonical memories should list")
            .into_iter()
            .find(|memory| {
                cleanup_metadata(memory)
                    .and_then(|metadata| metadata.get("role"))
                    .and_then(Value::as_str)
                    == Some("replacement")
            })
            .expect("cleanup replacement should exist");
        assert_eq!(replacement["status"], json!("pinned"));
        assert_eq!(
            state
                .storage
                .list("memory-index-rows")
                .expect("index rows should list")
                .len(),
            1
        );

        undo_canonical_cleanup(
            &state,
            UndoCleanupRequest {
                store: super::super::contracts::CleanupStore::Canonical,
                scope: CleanupScope {
                    kind: "character".to_string(),
                    id: "mira".to_string(),
                },
                batch_id: applied["batchId"].as_str().unwrap().to_string(),
            },
        )
        .expect("canonical cleanup should undo");

        assert_eq!(
            active_character_ids(&state),
            vec!["memory-a".to_string(), "memory-b".to_string()]
        );
        assert_eq!(
            state
                .storage
                .list("memory-index-rows")
                .expect("index rows should list")
                .len(),
            2
        );
        let restored_a = state
            .storage
            .get("canonical-memories", "memory-a")
            .expect("memory-a should read")
            .expect("memory-a should exist");
        let restored_b = state
            .storage
            .get("canonical-memories", "memory-b")
            .expect("memory-b should read")
            .expect("memory-b should exist");
        assert_eq!(
            restored_a["supersededByMemoryId"],
            json!("prior-replacement")
        );
        assert_eq!(restored_a["status"], json!("pinned"));
        assert_eq!(restored_b["updatedAt"], memory_b["createdAt"]);
    }

    #[test]
    fn canonical_cleanup_clarifies_and_undoes_automatic_memory() {
        let state = test_state("clarify-undo");
        automatic_character_memory(
            &state,
            "memory-vague",
            "Pierrot said he does not want to talk about it.",
        );
        state
            .storage
            .update_collections_atomically(vec!["canonical-memories"], |collections| {
                memory_by_id_mut(collections[0].rows_mut(), "memory-vague")?["status"] =
                    json!("pinned");
                Ok(())
            })
            .expect("pinned source should seed");
        let original = state
            .storage
            .get("canonical-memories", "memory-vague")
            .expect("source should read")
            .expect("source should exist");
        let request = ApplyCleanupRequest {
            store: super::super::contracts::CleanupStore::Canonical,
            scope: CleanupScope {
                kind: "character".to_string(),
                id: "mira".to_string(),
            },
            proposals: vec![CleanupProposal {
                id: "clarify-memory-vague".to_string(),
                proposal_type: ProposalType::Clarify,
                source_ids: vec!["memory-vague".to_string()],
                expected: HashMap::from([("memory-vague".to_string(), expected(&original))]),
                winner_id: None,
                replacement: Some(CleanupReplacement {
                    content: "Pierrot does not want to discuss the circus accident.".to_string(),
                    kind: "fact".to_string(),
                }),
                _reason: Some("Context clarification".to_string()),
                selected: true,
                _estimated_tokens_before: Some(10),
                _estimated_tokens_after: Some(10),
            }],
        };

        let applied = apply_canonical_cleanup(&state, request).expect("clarify should apply");
        assert_eq!(applied["clarified"], json!(1));
        assert_eq!(applied["created"], json!(1));
        assert_eq!(applied["superseded"], json!(1));
        let source = state
            .storage
            .get("canonical-memories", "memory-vague")
            .expect("source should read")
            .expect("source should exist");
        assert_eq!(source["status"], json!("superseded"));
        let replacement = state
            .storage
            .list("canonical-memories")
            .expect("canonical memories should list")
            .into_iter()
            .find(|memory| memory["id"] != json!("memory-vague"))
            .expect("clarification replacement should exist");
        assert_eq!(
            replacement["content"],
            json!("Pierrot does not want to discuss the circus accident.")
        );
        assert_eq!(replacement["kind"], original["kind"]);
        assert_eq!(replacement["scope"], original["scope"]);
        assert_eq!(replacement["confidence"], original["confidence"]);
        assert_eq!(replacement["status"], original["status"]);
        assert_eq!(replacement["provenance"], original["provenance"]);
        assert_eq!(
            replacement["payload"]["memoryCleanup"]["operation"],
            json!("clarify")
        );
        assert_eq!(
            replacement["payload"]["memoryCleanup"]["automaticLineage"],
            json!(true)
        );

        let undone = undo_canonical_cleanup(
            &state,
            UndoCleanupRequest {
                store: super::super::contracts::CleanupStore::Canonical,
                scope: CleanupScope {
                    kind: "character".to_string(),
                    id: "mira".to_string(),
                },
                batch_id: applied["batchId"].as_str().unwrap().to_string(),
            },
        )
        .expect("clarify should undo");

        assert_eq!(undone["restored"], json!(1));
        assert_eq!(undone["inactivated"], json!(1));
        assert_eq!(
            state
                .storage
                .get("canonical-memories", "memory-vague")
                .expect("source should read")
                .expect("source should exist")["status"],
            json!("pinned")
        );
        assert_eq!(
            state
                .storage
                .get("canonical-memories", replacement["id"].as_str().unwrap())
                .expect("replacement should read")
                .expect("replacement should exist")["status"],
            json!("superseded")
        );
    }

    #[test]
    fn character_cleanup_discards_a_protected_memory_and_undo_restores_it_and_its_index() {
        let state = test_state("discard-undo");
        automatic_character_memory(&state, "junk", "Chai says heat stroke is serious.");
        state
            .storage
            .update_collections_atomically(vec!["canonical-memories"], |collections| {
                let memory = memory_by_id_mut(collections[0].rows_mut(), "junk")?;
                memory["status"] = json!("pinned");
                memory["tags"] = json!(["manual"]);
                memory["payload"] = json!({
                    "automatic": false,
                    "userEdited": true
                });
                memory["supersededByMemoryId"] = json!("prior-replacement");
                Ok(())
            })
            .expect("protected memory state should seed");
        let original = state
            .storage
            .get("canonical-memories", "junk")
            .expect("memory should read")
            .expect("memory should exist");

        let applied =
            apply_canonical_cleanup(&state, discard_request(vec![discard_proposal(&original)]))
                .expect("discard should apply");

        assert_eq!(applied["combined"], json!(0));
        assert_eq!(applied["superseded"], json!(0));
        assert_eq!(applied["discarded"], json!(1));
        assert_eq!(applied["created"], json!(0));
        assert!(active_character_ids(&state).is_empty());
        assert_eq!(
            state
                .storage
                .list("memory-index-rows")
                .expect("index rows should list")
                .len(),
            0
        );
        let discarded = state
            .storage
            .get("canonical-memories", "junk")
            .expect("memory should read")
            .expect("memory should exist");
        assert_eq!(discarded["status"], json!("deleted"));
        assert_eq!(discarded["supersededByMemoryId"], Value::Null);
        assert_eq!(
            cleanup_metadata(&discarded)
                .and_then(|metadata| metadata.get("operation"))
                .and_then(Value::as_str),
            Some("discard")
        );
        assert_eq!(
            state
                .storage
                .list("canonical-memories")
                .expect("canonical memories should list")
                .len(),
            1,
            "discard must not create a replacement row"
        );

        undo_canonical_cleanup(
            &state,
            UndoCleanupRequest {
                store: super::super::contracts::CleanupStore::Canonical,
                scope: CleanupScope {
                    kind: "character".to_string(),
                    id: "mira".to_string(),
                },
                batch_id: applied["batchId"].as_str().unwrap().to_string(),
            },
        )
        .expect("discard should undo");

        let restored = state
            .storage
            .get("canonical-memories", "junk")
            .expect("memory should read")
            .expect("memory should exist");
        assert_eq!(restored, original);
        assert_eq!(
            state
                .storage
                .list("memory-index-rows")
                .expect("index rows should list")
                .len(),
            1
        );
    }

    #[test]
    fn character_cleanup_discard_is_atomic_when_any_selected_source_is_stale() {
        let state = test_state("discard-stale");
        let first = automatic_character_memory(&state, "memory-a", "Low-value first memory.");
        let second = automatic_character_memory(&state, "memory-b", "Low-value second memory.");
        let originals = state
            .storage
            .list("canonical-memories")
            .expect("canonical memories should list");
        let mut stale_second = discard_proposal(&second);
        stale_second
            .expected
            .get_mut("memory-b")
            .expect("expected state should exist")
            .content = "Stale preview content.".to_string();

        let error = apply_canonical_cleanup(
            &state,
            discard_request(vec![discard_proposal(&first), stale_second]),
        )
        .expect_err("a stale source must reject the whole batch");
        assert!(error.message.contains("changed after"));

        assert_eq!(
            state
                .storage
                .list("canonical-memories")
                .expect("canonical memories should list"),
            originals
        );
        assert_eq!(
            state
                .storage
                .list("memory-index-rows")
                .expect("index rows should list")
                .len(),
            2
        );
    }

    #[test]
    fn canonical_scene_cleanup_applies_and_undoes_in_canonical_storage() {
        let state = test_state("scene-apply-undo");
        let memory = canonical_memory::create_memory(
            &state,
            json!({
                "id": "scene-junk",
                "kind": "scene_event",
                "status": "active",
                "scope": { "kind": "scene", "id": "scene-1" },
                "content": "A contextless reaction.",
                "confidence": 0.8,
                "provenance": {
                    "sourceChatId": "chat-1",
                    "messageIds": ["message-1"],
                    "timestamp": "2026-07-01T00:00:00.000Z"
                },
                "tags": ["automatic"],
                "payload": { "automatic": true }
            }),
        )
        .expect("scene memory should seed");
        let scope = CleanupScope {
            kind: "scene".to_string(),
            id: "scene-1".to_string(),
        };
        let applied = apply_canonical_cleanup(
            &state,
            ApplyCleanupRequest {
                store: super::super::contracts::CleanupStore::Canonical,
                scope: scope.clone(),
                proposals: vec![discard_proposal(&memory)],
            },
        )
        .expect("scene cleanup should apply");

        assert_eq!(
            state
                .storage
                .get("canonical-memories", "scene-junk")
                .expect("scene memory should read")
                .expect("scene memory should exist")["status"],
            json!("deleted")
        );

        undo_canonical_cleanup(
            &state,
            UndoCleanupRequest {
                store: super::super::contracts::CleanupStore::Canonical,
                scope,
                batch_id: applied["batchId"].as_str().unwrap().to_string(),
            },
        )
        .expect("scene cleanup should undo");

        assert_eq!(
            state
                .storage
                .get("canonical-memories", "scene-junk")
                .expect("scene memory should read")
                .expect("scene memory should exist")["status"],
            json!("active")
        );
    }

    #[test]
    fn canonical_cleanup_undoes_consecutive_combine_batches_newest_first() {
        let state = test_state("canonical-consecutive-batch-undo");
        let memory_a = automatic_character_memory(&state, "memory-a", "Mira has the brass key.");
        let memory_b = automatic_character_memory(&state, "memory-b", "Mira keeps the brass key.");
        let _memory_c =
            automatic_character_memory(&state, "memory-c", "The brass key opens the north door.");

        let first = apply_canonical_cleanup(
            &state,
            discard_request(vec![combine_proposal(
                "combine-first",
                &[&memory_a, &memory_b],
                "Mira keeps the brass key.",
            )]),
        )
        .expect("first cleanup should apply");
        let first_batch_id = first["batchId"]
            .as_str()
            .expect("first batch id should be returned")
            .to_string();
        let first_replacement = state
            .storage
            .list("canonical-memories")
            .expect("canonical memories should list")
            .into_iter()
            .find(|memory| {
                cleanup_metadata(memory)
                    .and_then(|metadata| metadata.get("batchId"))
                    .and_then(Value::as_str)
                    == Some(first_batch_id.as_str())
                    && cleanup_metadata(memory)
                        .and_then(|metadata| metadata.get("role"))
                        .and_then(Value::as_str)
                        == Some("replacement")
            })
            .expect("first replacement should exist");
        let current_c = state
            .storage
            .get("canonical-memories", "memory-c")
            .expect("third memory should read")
            .expect("third memory should exist");

        let second = apply_canonical_cleanup(
            &state,
            discard_request(vec![combine_proposal(
                "combine-second",
                &[&first_replacement, &current_c],
                "Mira keeps the brass key that opens the north door.",
            )]),
        )
        .expect("second cleanup should apply");
        undo_canonical_cleanup(
            &state,
            UndoCleanupRequest {
                store: super::super::contracts::CleanupStore::Canonical,
                scope: CleanupScope {
                    kind: "character".to_string(),
                    id: "mira".to_string(),
                },
                batch_id: second["batchId"]
                    .as_str()
                    .expect("second batch id should be returned")
                    .to_string(),
            },
        )
        .expect("newest cleanup should undo");

        let restored_first_replacement = state
            .storage
            .get(
                "canonical-memories",
                first_replacement["id"]
                    .as_str()
                    .expect("first replacement id should be a string"),
            )
            .expect("first replacement should read")
            .expect("first replacement should remain");
        assert_eq!(
            cleanup_metadata(&restored_first_replacement)
                .and_then(|metadata| metadata.get("batchId"))
                .and_then(Value::as_str),
            Some(first_batch_id.as_str())
        );
        assert_eq!(
            cleanup_metadata(&restored_first_replacement)
                .and_then(|metadata| metadata.get("appliedAt")),
            restored_first_replacement.get("updatedAt")
        );

        undo_canonical_cleanup(
            &state,
            UndoCleanupRequest {
                store: super::super::contracts::CleanupStore::Canonical,
                scope: CleanupScope {
                    kind: "character".to_string(),
                    id: "mira".to_string(),
                },
                batch_id: first_batch_id,
            },
        )
        .expect("oldest cleanup should undo after newest");

        assert_eq!(
            active_character_ids(&state),
            vec![
                "memory-a".to_string(),
                "memory-b".to_string(),
                "memory-c".to_string(),
            ]
        );
    }

    #[test]
    fn canonical_cleanup_apply_and_undo_update_and_restore_knowledge_edges() {
        let state = test_state("canonical-cleanup-knowledge-edges");
        let memory_a = automatic_character_memory(&state, "memory-a", "Mira has the brass key.");
        let memory_b = automatic_character_memory(&state, "memory-b", "Mira keeps the brass key.");
        let memory_discard =
            automatic_character_memory(&state, "memory-discard", "Temporary throwaway note.");

        knowledge_edges::upsert_edge(
            &state,
            json!({
                "memoryId": "memory-a",
                "holder": { "kind": "character", "id": "mira" },
                "stance": "knows",
                "status": "active",
                "provenance": [{
                    "kind": "scene_witness",
                    "author": "system",
                    "messageIds": ["msg-1"],
                    "createdAt": "2026-08-30T12:00:00.000Z"
                }]
            }),
        )
        .expect("character edge should seed");
        knowledge_edges::upsert_edge(
            &state,
            json!({
                "memoryId": "memory-a",
                "holder": { "kind": "world", "id": "world" },
                "stance": "knows",
                "status": "active",
                "provenance": [{
                    "kind": "scene_witness",
                    "author": "system",
                    "messageIds": ["msg-1"],
                    "createdAt": "2026-08-30T12:00:00.000Z"
                }]
            }),
        )
        .expect("world edge should seed");
        knowledge_edges::upsert_edge(
            &state,
            json!({
                "memoryId": "memory-discard",
                "holder": { "kind": "character", "id": "mira" },
                "stance": "knows",
                "status": "active",
                "provenance": [{
                    "kind": "scene_witness",
                    "author": "system",
                    "messageIds": ["msg-2"],
                    "createdAt": "2026-08-30T12:00:00.000Z"
                }]
            }),
        )
        .expect("discard edge should seed");

        let applied = apply_canonical_cleanup(
            &state,
            discard_request(vec![
                combine_proposal(
                    "combine-1",
                    &[&memory_a, &memory_b],
                    "Mira keeps the brass key.",
                ),
                discard_proposal(&memory_discard),
            ]),
        )
        .expect("cleanup should apply");
        let batch_id = applied["batchId"].as_str().unwrap().to_string();

        let source_edges = knowledge_edges::query_edges(
            &state,
            json!({ "memoryIds": ["memory-a", "memory-discard"] }),
        )
        .expect("edges should query");
        let source_edges = source_edges.as_array().unwrap();
        let mira_a = source_edges
            .iter()
            .find(|e| {
                e["memoryId"] == json!("memory-a") && e["holder"]["kind"] == json!("character")
            })
            .unwrap();
        let world_a = source_edges
            .iter()
            .find(|e| e["memoryId"] == json!("memory-a") && e["holder"]["kind"] == json!("world"))
            .unwrap();
        let mira_discard = source_edges
            .iter()
            .find(|e| e["memoryId"] == json!("memory-discard"))
            .unwrap();
        assert_eq!(mira_a["stance"], json!("believes"));
        assert_eq!(mira_a["status"], json!("active"));
        assert_eq!(world_a["status"], json!("invalidated"));
        assert_eq!(world_a["invalidatedReason"], json!("memory_superseded"));
        assert_eq!(mira_discard["status"], json!("invalidated"));
        assert_eq!(mira_discard["invalidatedReason"], json!("memory_deleted"));

        // Attach a world edge to the replacement memory to verify undo invalidates it too.
        let replacement_id = state
            .storage
            .list("canonical-memories")
            .unwrap()
            .into_iter()
            .find(is_cleanup_replacement)
            .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_string();
        knowledge_edges::upsert_edge(
            &state,
            json!({
                "memoryId": replacement_id,
                "holder": { "kind": "world", "id": "world" },
                "stance": "knows",
                "status": "active",
                "provenance": [{
                    "kind": "scene_witness",
                    "author": "system",
                    "messageIds": ["msg-1"],
                    "createdAt": "2026-08-30T12:00:00.000Z"
                }]
            }),
        )
        .expect("replacement edge should seed");

        undo_canonical_cleanup(
            &state,
            UndoCleanupRequest {
                store: super::super::contracts::CleanupStore::Canonical,
                scope: CleanupScope {
                    kind: "character".to_string(),
                    id: "mira".to_string(),
                },
                batch_id,
            },
        )
        .expect("cleanup undo should succeed");

        let restored_edges = knowledge_edges::query_edges(
            &state,
            json!({ "memoryIds": ["memory-a", "memory-discard", replacement_id] }),
        )
        .expect("restored edges should query");
        let restored_edges = restored_edges.as_array().unwrap();
        let mira_a = restored_edges
            .iter()
            .find(|e| {
                e["memoryId"] == json!("memory-a") && e["holder"]["kind"] == json!("character")
            })
            .unwrap();
        let world_a = restored_edges
            .iter()
            .find(|e| e["memoryId"] == json!("memory-a") && e["holder"]["kind"] == json!("world"))
            .unwrap();
        let mira_discard = restored_edges
            .iter()
            .find(|e| e["memoryId"] == json!("memory-discard"))
            .unwrap();
        let replacement_world_edge = restored_edges
            .iter()
            .find(|e| {
                e["memoryId"] == json!(replacement_id) && e["holder"]["kind"] == json!("world")
            })
            .unwrap();
        let replacement_mira_edge = restored_edges
            .iter()
            .find(|e| {
                e["memoryId"] == json!(replacement_id) && e["holder"]["kind"] == json!("character")
            })
            .unwrap();
        assert_eq!(mira_a["stance"], json!("knows"));
        assert_eq!(mira_a["status"], json!("active"));
        assert_eq!(world_a["status"], json!("active"));
        assert_eq!(mira_discard["status"], json!("active"));
        assert_eq!(replacement_world_edge["status"], json!("invalidated"));
        assert_eq!(
            replacement_world_edge["invalidatedReason"],
            json!("memory_superseded")
        );
        assert_eq!(replacement_mira_edge["stance"], json!("believes"));
    }
}
