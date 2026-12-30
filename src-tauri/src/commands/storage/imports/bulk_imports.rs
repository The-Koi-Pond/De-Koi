use super::*;
use serde_json::Value;
use std::path::Path;

#[path = "bulk_backgrounds.rs"]
mod backgrounds;
#[path = "bulk_chat.rs"]
mod chat;
#[path = "bulk_personas.rs"]
mod personas;
#[path = "bulk_progress.rs"]
mod progress;
#[path = "bulk_runner.rs"]
mod runner;
#[path = "bulk_scan.rs"]
mod scan;

pub(crate) use chat::imported_jsonl_message_role;
pub(super) use chat::{import_st_chat, import_st_chat_into_group};
pub(super) use runner::{run_st_bulk_import, run_st_bulk_import_channel};
pub(super) use scan::scan_st_folder;

fn bool_option(value: Option<&Value>) -> Option<bool> {
    match value {
        Some(Value::Bool(flag)) => Some(*flag),
        Some(Value::String(raw)) => match raw.trim().to_ascii_lowercase().as_str() {
            "true" | "1" | "yes" | "on" => Some(true),
            "false" | "0" | "no" | "off" => Some(false),
            _ => None,
        },
        Some(Value::Number(number)) => number.as_i64().map(|value| value != 0),
        _ => None,
    }
}

fn non_empty_string(values: Vec<Option<&Value>>) -> Option<String> {
    values.into_iter().flatten().find_map(|value| {
        value
            .as_str()
            .map(str::trim)
            .filter(|text| !text.is_empty())
            .map(ToOwned::to_owned)
    })
}

fn normalized_st_lookup_key(value: &str) -> String {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let stem = Path::new(trimmed)
        .file_stem()
        .and_then(|stem| stem.to_str())
        .filter(|stem| !stem.trim().is_empty())
        .unwrap_or(trimmed);
    stem.chars()
        .filter(|ch| ch.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

fn push_unique_string(values: &mut Vec<String>, value: impl Into<String>) {
    let value = value.into();
    if !value.is_empty() && !values.iter().any(|existing| existing == &value) {
        values.push(value);
    }
}

#[cfg(test)]
mod tests {
    use super::backgrounds::copy_background_file_with_attempts;
    use super::chat::{import_st_chat_text, StChatImportContext};
    use super::personas::import_persona_avatar_file;
    use super::*;
    use crate::state::AppState;
    use base64::engine::general_purpose;
    use serde_json::json;
    use std::collections::HashMap;
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::time::{SystemTime, UNIX_EPOCH};

    const TINY_PNG: &str =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

    fn temp_dir(label: &str) -> PathBuf {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after epoch")
            .as_nanos();
        let path = std::env::temp_dir().join(format!(
            "marinara-bulk-import-{label}-{}-{nonce}",
            std::process::id()
        ));
        fs::create_dir_all(&path).expect("temp dir should be created");
        path
    }

    fn test_state(label: &str) -> (AppState, PathBuf) {
        let root = temp_dir(label);
        let state =
            AppState::from_data_dir(&root, Vec::new()).expect("test app state should initialize");
        (state, root)
    }

    fn tiny_png_bytes() -> Vec<u8> {
        general_purpose::STANDARD
            .decode(TINY_PNG)
            .expect("fixture PNG should decode")
    }

    fn folder_token_for(path: &Path) -> String {
        let listing = directory_listing(path.to_path_buf(), true)
            .expect("picker directory listing should succeed");
        assert_eq!(listing["success"], true);
        listing["folderToken"]
            .as_str()
            .expect("listing should issue folderToken")
            .to_string()
    }

    fn uploaded_jsonl(name: &str, text: &str, last_modified: Option<i64>) -> Value {
        let mut file = json!({
            "name": name,
            "type": "application/x-ndjson",
            "base64": general_purpose::STANDARD.encode(text.as_bytes()),
        });
        if let Some(ms) = last_modified {
            file["lastModified"] = json!(ms);
        }
        file
    }

    fn block_collection_writes(state: &AppState, collection: &str) {
        let collection_path = state
            .storage
            .root()
            .join("collections")
            .join(format!("{collection}.json"));
        if let Some(parent) = collection_path.parent() {
            fs::create_dir_all(parent).expect("collection parent should be created");
        }
        if collection_path.is_file() {
            fs::remove_file(&collection_path).expect("collection file should be removable");
        } else if collection_path.exists() {
            fs::remove_dir_all(&collection_path).expect("collection dir should be reset");
        }
        fs::create_dir(collection_path).expect("collection path should block file writes");
    }

    fn seed_character(state: &AppState, id: &str, name: &str) {
        state
            .storage
            .create(
                "characters",
                json!({
                    "id": id,
                    "data": { "name": name }
                }),
            )
            .expect("character fixture should seed");
    }

    #[cfg(unix)]
    fn symlink_file_fixture(original: &Path, link: &Path) -> std::io::Result<()> {
        std::os::unix::fs::symlink(original, link)
    }

    #[cfg(windows)]
    fn symlink_file_fixture(original: &Path, link: &Path) -> std::io::Result<()> {
        std::os::windows::fs::symlink_file(original, link)
    }

    #[test]
    fn scans_legacy_preset_folders_group_metadata_and_validates_candidates() {
        let st_root = temp_dir("scan-legacy");
        let data_dir = st_root.join("data").join("default-user");
        fs::create_dir_all(data_dir.join("characters")).unwrap();
        fs::create_dir_all(data_dir.join("TextGen Settings")).unwrap();
        fs::create_dir_all(data_dir.join("OpenAI Settings")).unwrap();
        fs::create_dir_all(data_dir.join("groups")).unwrap();
        fs::create_dir_all(data_dir.join("group chats")).unwrap();
        fs::create_dir_all(data_dir.join("worlds")).unwrap();

        fs::write(
            data_dir.join("characters").join("valid.json"),
            serde_json::to_vec(&json!({
                "spec": "chara_card_v2",
                "data": { "name": "Valid Hero" }
            }))
            .unwrap(),
        )
        .unwrap();
        fs::write(
            data_dir.join("characters").join("corrupt.json"),
            b"{ not valid json",
        )
        .unwrap();
        fs::write(
            data_dir.join("TextGen Settings").join("LegacyTG.json"),
            serde_json::to_vec(&json!({ "name": "Legacy TextGen" })).unwrap(),
        )
        .unwrap();
        fs::write(
            data_dir.join("OpenAI Settings").join("Default.json"),
            serde_json::to_vec(&json!({ "prompts": [] })).unwrap(),
        )
        .unwrap();
        fs::write(
            data_dir.join("groups").join("tavern.json"),
            serde_json::to_vec(&json!({
                "id": "grp-1",
                "chat_id": "tavern-chat",
                "name": "Tavern Party",
                "members": ["Alice.png", "Bob.png"]
            }))
            .unwrap(),
        )
        .unwrap();
        fs::write(
            data_dir.join("group chats").join("tavern-chat.jsonl"),
            "{\"mes\":\"Welcome\"}\n",
        )
        .unwrap();
        fs::write(data_dir.join("worlds").join("bad-world.json"), b"not json").unwrap();

        let token = folder_token_for(&st_root);
        let scanned = scan_st_folder(json!({
            "folderPath": st_root.to_string_lossy(),
            "folderToken": token
        }))
        .expect("scan should succeed");

        assert_eq!(scanned["success"], true);
        let characters = scanned["characters"].as_array().unwrap();
        assert_eq!(characters.len(), 1);
        assert_eq!(characters[0]["name"], "Valid Hero");

        let presets = scanned["presets"].as_array().unwrap();
        assert_eq!(presets.len(), 2);
        assert!(presets
            .iter()
            .any(|preset| preset["name"] == "Legacy TextGen"
                && preset["sourceFolder"] == "TextGen Settings"));
        assert!(presets.iter().any(
            |preset| preset["isBuiltin"] == true && preset["sourceFolder"] == "OpenAI Settings"
        ));

        let group_chats = scanned["groupChats"].as_array().unwrap();
        assert_eq!(group_chats.len(), 1);
        assert_eq!(group_chats[0]["groupName"], "Tavern Party");
        assert_eq!(group_chats[0]["members"], json!(["Alice.png", "Bob.png"]));
        assert!(scanned["lorebooks"].as_array().unwrap().is_empty());

        let _ = fs::remove_dir_all(st_root);
    }

    #[test]
    fn rejects_ambiguous_multi_user_data_directory_on_scan_and_run() {
        let (state, app_root) = test_state("multi-user");
        let st_root = temp_dir("multi-user-st");
        fs::create_dir_all(st_root.join("data").join("alice").join("characters")).unwrap();
        fs::create_dir_all(st_root.join("data").join("bob").join("characters")).unwrap();
        let token = folder_token_for(&st_root);

        let scanned = scan_st_folder(json!({
            "folderPath": st_root.to_string_lossy(),
            "folderToken": token
        }))
        .expect("scan should return structured failure");
        assert_eq!(scanned["success"], false);
        assert!(scanned["error"]
            .as_str()
            .unwrap()
            .contains("Multiple SillyTavern user data directories"));

        let run_err = run_st_bulk_import(
            &state,
            json!({
                "folderPath": st_root.to_string_lossy(),
                "folderToken": token,
                "options": { "characters": true }
            }),
        )
        .expect_err("bulk run should reject ambiguous user data dirs");
        assert_eq!(run_err.code, "invalid_input");
        assert!(run_err
            .message
            .contains("Multiple SillyTavern user data directories"));

        let _ = fs::remove_dir_all(st_root);
        let _ = fs::remove_dir_all(app_root);
    }

    #[test]
    fn discovers_persona_avatars_in_lowercase_dir_and_deduplicates_aliases() {
        let st_root = temp_dir("persona-avatars");
        let data_dir = st_root.join("data").join("default-user");
        fs::create_dir_all(data_dir.join("characters")).unwrap();
        fs::create_dir_all(data_dir.join("user avatars")).unwrap();
        fs::write(
            data_dir.join("user avatars").join("hero.png"),
            tiny_png_bytes(),
        )
        .unwrap();
        fs::write(
            data_dir.join("settings.json"),
            serde_json::to_vec(&json!({
                "power_user": {
                    "personas": { "hero.png": "Hero Persona" },
                    "persona_descriptions": { "hero.png": { "description": "Brave traveler" } }
                }
            }))
            .unwrap(),
        )
        .unwrap();

        let token = folder_token_for(&st_root);
        let scanned = scan_st_folder(json!({
            "folderPath": st_root.to_string_lossy(),
            "folderToken": token
        }))
        .expect("scan should succeed");

        let personas = scanned["personas"].as_array().unwrap();
        assert_eq!(personas.len(), 1);
        assert_eq!(personas[0]["name"], "Hero Persona");
        assert_eq!(personas[0]["description"], "Brave traveler");
        assert_eq!(personas[0]["media"], true);

        let _ = fs::remove_dir_all(st_root);
    }

    #[test]
    fn skips_symlink_escape_on_scan_and_rejects_on_run() {
        let (state, app_root) = test_state("symlink-escape");
        let st_root = temp_dir("symlink-st");
        let outside_dir = temp_dir("symlink-outside");
        let data_dir = st_root.join("data").join("default-user");
        fs::create_dir_all(data_dir.join("characters")).unwrap();

        let outside_card = outside_dir.join("secret.json");
        fs::write(
            &outside_card,
            serde_json::to_vec(&json!({
                "spec": "chara_card_v2",
                "data": { "name": "Escaped Card" }
            }))
            .unwrap(),
        )
        .unwrap();

        let link_path = data_dir.join("characters").join("escaped.json");
        if let Err(error) = symlink_file_fixture(&outside_card, &link_path) {
            if error.kind() == std::io::ErrorKind::PermissionDenied
                || error.raw_os_error() == Some(1314)
            {
                let _ = fs::remove_dir_all(st_root);
                let _ = fs::remove_dir_all(outside_dir);
                let _ = fs::remove_dir_all(app_root);
                return;
            }
            panic!("unexpected symlink error: {error}");
        }

        let token = folder_token_for(&st_root);
        let scanned = scan_st_folder(json!({
            "folderPath": st_root.to_string_lossy(),
            "folderToken": token
        }))
        .expect("scan should succeed");
        assert!(
            scanned["characters"].as_array().unwrap().is_empty(),
            "escaped symlink should be skipped during scan"
        );

        let result = run_st_bulk_import(
            &state,
            json!({
                "folderPath": st_root.to_string_lossy(),
                "folderToken": token,
                "options": { "characters": ["characters:characters/escaped.json"] }
            }),
        )
        .expect("run should report symlink rejection in errors");
        assert_eq!(result["imported"]["characters"], 0);
        assert!(result["errors"]
            .as_array()
            .unwrap()
            .iter()
            .any(|err| err.as_str().unwrap_or("").contains("outside")));

        let _ = fs::remove_dir_all(st_root);
        let _ = fs::remove_dir_all(outside_dir);
        let _ = fs::remove_dir_all(app_root);
    }

    #[test]
    fn bulk_run_supports_legacy_boolean_selections_and_rejects_invalid_tag_mode() {
        let (state, app_root) = test_state("legacy-bool-and-tag-mode");
        let st_root = temp_dir("legacy-bool-st");
        let data_dir = st_root.join("data").join("default-user");
        fs::create_dir_all(data_dir.join("characters")).unwrap();
        fs::write(
            data_dir.join("characters").join("alice.json"),
            serde_json::to_vec(&json!({
                "spec": "chara_card_v2",
                "data": { "name": "Alice", "tags": ["fantasy"] }
            }))
            .unwrap(),
        )
        .unwrap();

        let token = folder_token_for(&st_root);
        let invalid = run_st_bulk_import(
            &state,
            json!({
                "folderPath": st_root.to_string_lossy(),
                "folderToken": token,
                "options": {
                    "characters": true,
                    "characterTagImportMode": "bogus"
                }
            }),
        )
        .expect_err("invalid tag import mode should reject");
        assert_eq!(invalid.code, "invalid_input");
        assert!(invalid.message.contains("Invalid characterTagImportMode"));

        let imported = run_st_bulk_import(
            &state,
            json!({
                "folderPath": st_root.to_string_lossy(),
                "folderToken": token,
                "options": {
                    "characters": true,
                    "characterTagImportMode": "none"
                }
            }),
        )
        .expect("legacy boolean selection should import");
        assert_eq!(imported["success"], true);
        assert_eq!(imported["imported"]["characters"], 1);
        let characters = state.storage.list("characters").unwrap();
        assert_eq!(characters.len(), 1);
        assert_eq!(characters[0]["data"]["tags"], json!([]));

        let _ = fs::remove_dir_all(st_root);
        let _ = fs::remove_dir_all(app_root);
    }

    #[test]
    fn bulk_run_fails_cleanly_when_character_lookup_read_fails() {
        let (state, app_root) = test_state("lookup-read-failure");
        let st_root = temp_dir("lookup-read-st");
        let data_dir = st_root.join("data").join("default-user");
        fs::create_dir_all(data_dir.join("characters")).unwrap();
        state
            .storage
            .clear_all()
            .expect("storage collections and cache should clear");
        block_collection_writes(&state, "characters");

        let token = folder_token_for(&st_root);
        let err = run_st_bulk_import(
            &state,
            json!({
                "folderPath": st_root.to_string_lossy(),
                "folderToken": token,
                "options": {}
            }),
        )
        .expect_err("unreadable characters collection should fail bulk run");
        assert_eq!(err.code, "io_error");

        let _ = fs::remove_dir_all(st_root);
        let _ = fs::remove_dir_all(app_root);
    }

    #[test]
    fn bulk_run_groups_chat_branches_and_links_group_chat_speakers() {
        let (state, app_root) = test_state("branches-and-group-speakers");
        let st_root = temp_dir("branches-st");
        let data_dir = st_root.join("data").join("default-user");
        fs::create_dir_all(data_dir.join("characters")).unwrap();
        fs::create_dir_all(data_dir.join("chats").join("Alice")).unwrap();
        fs::create_dir_all(data_dir.join("groups")).unwrap();
        fs::create_dir_all(data_dir.join("group chats")).unwrap();

        fs::write(
            data_dir.join("characters").join("Alice.json"),
            serde_json::to_vec(&json!({
                "spec": "chara_card_v2",
                "data": { "name": "Alice" }
            }))
            .unwrap(),
        )
        .unwrap();
        fs::write(
            data_dir.join("characters").join("Bob.json"),
            serde_json::to_vec(&json!({
                "spec": "chara_card_v2",
                "data": { "name": "Bob" }
            }))
            .unwrap(),
        )
        .unwrap();
        fs::write(
            data_dir.join("chats").join("Alice").join("branch_one.jsonl"),
            "{\"user_name\":\"You\",\"character_name\":\"Alice\"}\n{\"name\":\"Alice\",\"is_user\":false,\"mes\":\"Branch 1\"}\n",
        )
        .unwrap();
        fs::write(
            data_dir.join("chats").join("Alice").join("branch_two.jsonl"),
            "{\"user_name\":\"You\",\"character_name\":\"Alice\"}\n{\"name\":\"Alice\",\"is_user\":false,\"mes\":\"Branch 2\"}\n",
        )
        .unwrap();
        fs::write(
            data_dir.join("groups").join("party.json"),
            serde_json::to_vec(&json!({
                "id": "st-group-1",
                "chat_id": "party-chat",
                "name": "Party",
                "members": ["Alice.json", "Bob.json"]
            }))
            .unwrap(),
        )
        .unwrap();
        fs::write(
            data_dir.join("group chats").join("party-chat.jsonl"),
            "{\"name\":\"Alice\",\"is_user\":false,\"mes\":\"Hi from Alice\"}\n{\"name\":\"Bob\",\"is_user\":false,\"mes\":\"Hi from Bob\"}\n",
        )
        .unwrap();

        let token = folder_token_for(&st_root);
        let result = run_st_bulk_import(
            &state,
            json!({
                "folderPath": st_root.to_string_lossy(),
                "folderToken": token,
                "options": {
                    "characters": true,
                    "chats": true,
                    "groupChats": true
                }
            }),
        )
        .expect("bulk import should succeed");

        assert_eq!(result["imported"]["characters"], 2);
        assert_eq!(result["imported"]["chats"], 2);
        assert_eq!(result["imported"]["groupChats"], 1);

        let characters = state.storage.list("characters").unwrap();
        let alice_id = characters
            .iter()
            .find(|c| c["data"]["name"] == "Alice")
            .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_string();
        let bob_id = characters
            .iter()
            .find(|c| c["data"]["name"] == "Bob")
            .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_string();

        let chats = state.storage.list("chats").unwrap();
        let alice_branches: Vec<_> = chats
            .iter()
            .filter(|chat| chat["name"] == "Alice")
            .collect();
        assert_eq!(alice_branches.len(), 2);
        assert_eq!(alice_branches[0]["groupId"], alice_branches[1]["groupId"]);
        assert!(alice_branches[0]["groupId"].is_string());

        let party_chat = chats.iter().find(|chat| chat["name"] == "Party").unwrap();
        let party_id = party_chat["id"].as_str().unwrap();
        let messages = state.storage.list("messages").unwrap();
        let alice_msg = messages
            .iter()
            .find(|m| m["chatId"] == party_id && m["content"] == "Hi from Alice")
            .unwrap();
        let bob_msg = messages
            .iter()
            .find(|m| m["chatId"] == party_id && m["content"] == "Hi from Bob")
            .unwrap();
        assert_eq!(alice_msg["characterId"], alice_id);
        assert_eq!(bob_msg["characterId"], bob_id);

        let _ = fs::remove_dir_all(st_root);
        let _ = fs::remove_dir_all(app_root);
    }

    #[test]
    fn chat_import_defaults_mode_inherits_mode_and_retires_game_mode() {
        let (state, app_root) = test_state("chat-modes");
        let text = "{\"name\":\"Mira\",\"is_user\":false,\"mes\":\"Hello\"}\n";

        let default_res = import_st_chat_text(
            &state,
            text,
            "Default".to_string(),
            None,
            StChatImportContext {
                character_lookup: HashMap::new(),
                default_character_id: None,
                timestamp_overrides: None,
            },
        )
        .unwrap();
        assert_eq!(default_res["chat"]["mode"], "roleplay");

        let inherited_res = import_st_chat_text(
            &state,
            text,
            "Inherited".to_string(),
            Some(json!({ "mode": "conversation" })),
            StChatImportContext {
                character_lookup: HashMap::new(),
                default_character_id: None,
                timestamp_overrides: None,
            },
        )
        .unwrap();
        assert_eq!(inherited_res["chat"]["mode"], "conversation");

        let game_res = import_st_chat_text(
            &state,
            text,
            "Retired Game".to_string(),
            Some(json!({ "mode": "game" })),
            StChatImportContext {
                character_lookup: HashMap::new(),
                default_character_id: None,
                timestamp_overrides: None,
            },
        )
        .unwrap();
        assert_eq!(game_res["chat"]["mode"], "roleplay");

        let _ = fs::remove_dir_all(app_root);
    }

    #[test]
    fn chat_import_enforces_monotonic_timestamps_and_file_last_modified_override() {
        let (state, app_root) = test_state("monotonic-and-last-modified");
        let text = [
            "{\"user_name\":\"You\",\"character_name\":\"Mira\"}",
            "{\"name\":\"You\",\"is_user\":true,\"send_date\":\"2026-05-01T10:00:00Z\",\"mes\":\"First\"}",
            "{\"name\":\"Mira\",\"is_user\":false,\"send_date\":\"2026-05-01T09:59:00Z\",\"mes\":\"Second\"}",
            "{\"name\":\"You\",\"is_user\":true,\"send_date\":\"2026-05-01T10:00:00Z\",\"mes\":\"Third\"}",
        ]
        .join("\n");

        let last_modified_ms = 1_718_282_096_000_i64; // 2024-06-13T12:34:56Z
        let imported = import_st_chat(
            &state,
            json!({ "file": uploaded_jsonl("chat.jsonl", &text, Some(last_modified_ms)) }),
        )
        .expect("chat import should succeed");

        assert_eq!(imported["chat"]["createdAt"], "2024-06-13T12:34:56+00:00");
        assert_eq!(imported["chat"]["updatedAt"], "2024-06-13T12:34:56+00:00");

        let chat_id = imported["chatId"].as_str().unwrap();
        let mut messages: Vec<_> = state
            .storage
            .list("messages")
            .unwrap()
            .into_iter()
            .filter(|m| m["chatId"] == chat_id)
            .collect();
        messages.sort_by(|a, b| {
            a["createdAt"]
                .as_str()
                .unwrap()
                .cmp(b["createdAt"].as_str().unwrap())
        });
        assert_eq!(messages.len(), 3);
        assert_eq!(messages[0]["content"], "First");
        assert_eq!(messages[1]["content"], "Second");
        assert_eq!(messages[2]["content"], "Third");
        assert!(
            messages[0]["createdAt"].as_str().unwrap() < messages[1]["createdAt"].as_str().unwrap()
        );
        assert!(
            messages[1]["createdAt"].as_str().unwrap() < messages[2]["createdAt"].as_str().unwrap()
        );

        let _ = fs::remove_dir_all(app_root);
    }

    #[test]
    fn chat_import_rolls_back_chat_when_message_write_fails() {
        let (state, app_root) = test_state("chat-msg-rollback");
        block_collection_writes(&state, "messages");

        let err = import_st_chat(
            &state,
            json!({
                "file": uploaded_jsonl(
                    "rollback.jsonl",
                    "{\"name\":\"Mira\",\"is_user\":false,\"mes\":\"Line\"}\n",
                    None
                )
            }),
        )
        .expect_err("message write failure should fail chat import");
        assert_eq!(err.code, "io_error");
        assert!(
            state.storage.list("chats").unwrap().is_empty(),
            "failed chat import must roll back the created chat"
        );

        let _ = fs::remove_dir_all(app_root);
    }

    #[test]
    fn import_st_chat_into_group_scopes_roster_rolls_back_and_rejects_malformed_jsonl() {
        let (state, app_root) = test_state("chat-into-group");
        seed_character(&state, "char-in", "Alice");
        seed_character(&state, "char-out", "Outsider");
        let target = state
            .storage
            .create(
                "chats",
                json!({
                    "id": "target-chat",
                    "name": "Target",
                    "mode": "roleplay",
                    "characterIds": ["char-in"]
                }),
            )
            .unwrap();
        assert!(target.get("groupId").is_none_or(Value::is_null));

        let malformed_err = import_st_chat_into_group(
            &state,
            json!({
                "chatId": "target-chat",
                "file": uploaded_jsonl("bad.jsonl", "{ bad json\n", None)
            }),
        )
        .expect_err("malformed JSONL should be rejected");
        assert_eq!(malformed_err.code, "invalid_input");
        let target_after_malformed = state.storage.get("chats", "target-chat").unwrap().unwrap();
        assert!(target_after_malformed
            .get("groupId")
            .is_none_or(Value::is_null));

        let valid_text = [
            "{\"name\":\"Alice\",\"is_user\":false,\"mes\":\"Roster speaker\"}",
            "{\"name\":\"Outsider\",\"is_user\":false,\"mes\":\"Non-roster speaker\"}",
        ]
        .join("\n");
        let imported = import_st_chat_into_group(
            &state,
            json!({
                "chatId": "target-chat",
                "file": uploaded_jsonl("branch.jsonl", &valid_text, None)
            }),
        )
        .expect("group branch import should succeed");

        let group_id = imported["groupId"].as_str().unwrap();
        let target_updated = state.storage.get("chats", "target-chat").unwrap().unwrap();
        assert_eq!(target_updated["groupId"], group_id);
        assert_eq!(imported["chat"]["groupId"], group_id);

        let new_chat_id = imported["chatId"].as_str().unwrap();
        let messages = state.storage.list("messages").unwrap();
        let roster_msg = messages
            .iter()
            .find(|m| m["chatId"] == new_chat_id && m["content"] == "Roster speaker")
            .unwrap();
        let outsider_msg = messages
            .iter()
            .find(|m| m["chatId"] == new_chat_id && m["content"] == "Non-roster speaker")
            .unwrap();
        assert_eq!(roster_msg["characterId"], "char-in");
        assert!(outsider_msg["characterId"].is_null());

        // Now verify target groupId rollback on message write failure for an ungrouped target.
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "rollback-target",
                    "name": "Rollback Target",
                    "mode": "roleplay",
                    "characterIds": ["char-in"]
                }),
            )
            .unwrap();
        block_collection_writes(&state, "messages");
        let rollback_err = import_st_chat_into_group(
            &state,
            json!({
                "chatId": "rollback-target",
                "file": uploaded_jsonl("fail.jsonl", "{\"name\":\"Alice\",\"is_user\":false,\"mes\":\"Boom\"}\n", None)
            }),
        )
        .expect_err("message failure should roll back target groupId");
        assert_eq!(rollback_err.code, "io_error");
        let restored = state
            .storage
            .get("chats", "rollback-target")
            .unwrap()
            .unwrap();
        assert!(restored.get("groupId").is_none_or(Value::is_null));

        let _ = fs::remove_dir_all(app_root);
    }

    #[test]
    fn marinara_jsonl_preserves_roles_character_ids_and_ignores_blank_rows() {
        let (state, app_root) = test_state("marinara-jsonl");
        let text = [
            "{\"user_name\":\"You\",\"character_name\":\"Mira\"}",
            "{\"role\":\"narrator\",\"mes\":\"A storm gathers.\"}",
            "{\"role\":\"system\",\"mes\":\"Scene note.\"}",
            "{\"role\":\"assistant\",\"characterId\":\"explicit-char\",\"mes\":\"Spoken line.\"}",
            "{\"mes\":\"   \"}",
            "{}",
        ]
        .join("\n");

        let imported = import_st_chat(
            &state,
            json!({ "file": uploaded_jsonl("marinara.jsonl", &text, None) }),
        )
        .expect("marinara JSONL should import");
        assert_eq!(imported["messagesImported"], 3);

        let chat_id = imported["chatId"].as_str().unwrap();
        let messages: Vec<_> = state
            .storage
            .list("messages")
            .unwrap()
            .into_iter()
            .filter(|m| m["chatId"] == chat_id)
            .collect();
        assert_eq!(messages.len(), 3);
        assert!(messages.iter().any(|m| m["role"] == "narrator"));
        assert!(messages.iter().any(|m| m["role"] == "system"));
        assert!(messages
            .iter()
            .any(|m| m["role"] == "assistant" && m["characterId"] == "explicit-char"));

        let _ = fs::remove_dir_all(app_root);
    }

    #[test]
    fn de_koi_v2_header_restores_mode_and_explicit_hidden_flags() {
        let (state, app_root) = test_state("dekoi-v2-header");
        let text = [
            serde_json::to_string(&json!({
                "user_name": "You",
                "character_name": "Mira",
                "chat_metadata": {
                    "deKoi": {
                        "format": "de-koi-chat-transcript-jsonl",
                        "version": 2,
                        "mode": "fanfic"
                    }
                }
            }))
            .unwrap(),
            serde_json::to_string(&json!({
                "role": "system",
                "is_user": false,
                "is_system": true,
                "mes": "Visible system note",
                "extra": { "type": "comment", "hiddenFromAI": false }
            }))
            .unwrap(),
            serde_json::to_string(&json!({
                "role": "system",
                "is_user": false,
                "is_system": true,
                "mes": "Hidden system note",
                "extra": { "type": "comment", "hiddenFromAI": true }
            }))
            .unwrap(),
        ]
        .join("\n");

        let imported = import_st_chat(
            &state,
            json!({ "file": uploaded_jsonl("dekoi.jsonl", &text, None) }),
        )
        .expect("De-Koi v2 transcript should import");

        assert_eq!(imported["chat"]["mode"], "fanfic");
        let chat_id = imported["chatId"].as_str().unwrap();
        let messages = state.storage.list("messages").unwrap();
        let visible = messages
            .iter()
            .find(|m| m["chatId"] == chat_id && m["content"] == "Visible system note")
            .unwrap();
        let hidden = messages
            .iter()
            .find(|m| m["chatId"] == chat_id && m["content"] == "Hidden system note")
            .unwrap();
        assert_ne!(visible["extra"].get("hiddenFromAI"), Some(&json!(true)));
        assert_eq!(hidden["extra"]["hiddenFromAI"], json!(true));

        let _ = fs::remove_dir_all(app_root);
    }

    #[test]
    fn imports_hidden_st_messages_multi_swipes_reasoning_dates_and_authors_note() {
        let (state, app_root) = test_state("st-hidden-swipes-an");
        let text = [
            serde_json::to_string(&json!({
                "user_name": "You",
                "character_name": "Mira",
                "chat_metadata": {
                    "note_prompt": "Keep the tone gothic.",
                    "note_depth": 6,
                    "note_interval": 2,
                    "note_role": 1
                }
            }))
            .unwrap(),
            serde_json::to_string(&json!({
                "name": "Mira",
                "is_user": false,
                "is_system": true,
                "mes": "Hidden whisper"
            }))
            .unwrap(),
            serde_json::to_string(&json!({
                "name": "Mira",
                "is_user": false,
                "is_system": false,
                "send_date": "2026-05-02T12:00:00Z",
                "mes": "Active edited text",
                "swipe_id": 2,
                "swipes": ["First draft", "   ", "Original active"],
                "swipe_info": [
                    { "extra": { "reasoning": "Draft thought" } },
                    {},
                    { "send_date": "2026-05-02T12:05:00Z", "extra": { "reasoning": "Active thought" } }
                ]
            }))
            .unwrap(),
        ]
        .join("\n");

        let imported = import_st_chat(
            &state,
            json!({ "file": uploaded_jsonl("st.jsonl", &text, None) }),
        )
        .expect("ST chat should import");

        let metadata = &imported["chat"]["metadata"];
        assert_eq!(metadata["authorNotes"], "Keep the tone gothic.");
        assert_eq!(metadata["authorNotesDepth"], 6);
        assert_eq!(metadata["authorNotesInterval"], 2);
        assert_eq!(metadata["authorNotesRole"], "user");

        let chat_id = imported["chatId"].as_str().unwrap();
        let mut messages: Vec<_> = state
            .storage
            .list("messages")
            .unwrap()
            .into_iter()
            .filter(|m| m["chatId"] == chat_id)
            .collect();
        crate::storage_commands::message_swipes::materialize_messages(&state, &mut messages, true)
            .unwrap();

        let hidden = messages
            .iter()
            .find(|m| m["content"] == "Hidden whisper")
            .unwrap();
        assert_eq!(hidden["role"], "assistant");
        assert_eq!(hidden["extra"]["hiddenFromAI"], true);

        let swiped = messages
            .iter()
            .find(|m| m["content"] == "Active edited text")
            .unwrap();
        assert_eq!(swiped["activeSwipeIndex"], 1);
        let swipes = swiped["swipes"].as_array().unwrap();
        assert_eq!(swipes.len(), 2);
        assert_eq!(swipes[0]["content"], "First draft");
        assert_eq!(swipes[0]["extra"]["thinking"], "Draft thought");
        assert!(
            swipes[0]["createdAt"].is_null(),
            "message date must not leak onto inactive swipe without send_date"
        );
        assert_eq!(swipes[1]["content"], "Active edited text");
        assert_eq!(swipes[1]["extra"]["thinking"], "Active thought");
        assert_eq!(swipes[1]["createdAt"], "2026-05-02T12:05:00+00:00");

        let _ = fs::remove_dir_all(app_root);
    }

    #[test]
    fn ambiguous_speaker_stays_unlinked() {
        let (state, app_root) = test_state("ambiguous-speaker");
        seed_character(&state, "char-1", "Mira");
        seed_character(&state, "char-2", "Mira");

        let imported = import_st_chat(
            &state,
            json!({
                "file": uploaded_jsonl(
                    "ambig.jsonl",
                    "{\"name\":\"Mira\",\"is_user\":false,\"mes\":\"Which Mira?\"}\n",
                    None
                )
            }),
        )
        .expect("import with ambiguous speaker should still succeed");

        let chat_id = imported["chatId"].as_str().unwrap();
        let msg = state
            .storage
            .list("messages")
            .unwrap()
            .into_iter()
            .find(|m| m["chatId"] == chat_id)
            .unwrap();
        assert!(msg["characterId"].is_null());

        let _ = fs::remove_dir_all(app_root);
    }

    #[test]
    fn persona_avatar_import_rolls_back_managed_file_on_storage_error() {
        let (state, app_root) = test_state("persona-avatar-rollback");
        let source_dir = temp_dir("persona-avatar-src");
        let avatar_path = source_dir.join("hero.png");
        fs::write(&avatar_path, tiny_png_bytes()).unwrap();
        block_collection_writes(&state, "personas");

        let err = import_persona_avatar_file(
            &state,
            &avatar_path,
            "Hero".to_string(),
            "Desc".to_string(),
        )
        .expect_err("persona write failure should fail avatar import");
        assert_eq!(err.code, "io_error");
        assert!(
            !app_root.join("avatars").join("personas").exists(),
            "failed persona import must remove copied avatar file"
        );

        let _ = fs::remove_dir_all(source_dir);
        let _ = fs::remove_dir_all(app_root);
    }

    #[test]
    fn bulk_run_channel_continues_past_stale_items_and_emits_progress() {
        let (state, app_root) = test_state("stale-progress");
        let st_root = temp_dir("stale-progress-st");
        let data_dir = st_root.join("data").join("default-user");
        fs::create_dir_all(data_dir.join("characters")).unwrap();
        fs::write(
            data_dir.join("characters").join("valid.json"),
            serde_json::to_vec(&json!({
                "spec": "chara_card_v2",
                "data": { "name": "Still Here" }
            }))
            .unwrap(),
        )
        .unwrap();

        let token = folder_token_for(&st_root);
        let mut events = Vec::new();
        run_st_bulk_import_channel(
            &state,
            json!({
                "folderPath": st_root.to_string_lossy(),
                "folderToken": token,
                "options": {
                    "characters": [
                        "characters:characters/missing.json",
                        "characters:characters/valid.json"
                    ]
                }
            }),
            |event| {
                events.push(event);
                Ok(())
            },
        )
        .expect("bulk stream should complete");

        let progress_events: Vec<_> = events
            .iter()
            .filter(|event| event["type"] == "progress")
            .collect();
        assert_eq!(progress_events.len(), 2);
        let done = events
            .iter()
            .find(|event| event["type"] == "done")
            .expect("done event should be emitted");
        assert_eq!(done["data"]["success"], true);
        assert_eq!(done["data"]["imported"]["characters"], 1);
        assert_eq!(done["data"]["errors"].as_array().unwrap().len(), 1);

        let _ = fs::remove_dir_all(st_root);
        let _ = fs::remove_dir_all(app_root);
    }

    #[test]
    fn background_import_rejects_non_image_and_handles_collisions_and_exhaustion() {
        let (state, app_root) = test_state("backgrounds-collisions");
        let source_dir = temp_dir("backgrounds-src");

        let text_file = source_dir.join("notes.txt");
        fs::write(&text_file, b"not an image").unwrap();
        let non_image_err = copy_background_file_with_attempts(&state, &text_file, 10)
            .expect_err("non-image background must be rejected");
        assert_eq!(non_image_err.code, "invalid_input");

        let img_file = source_dir.join("forest.png");
        fs::write(&img_file, tiny_png_bytes()).unwrap();

        let first = copy_background_file_with_attempts(&state, &img_file, 3).unwrap();
        let second = copy_background_file_with_attempts(&state, &img_file, 3).unwrap();
        let third = copy_background_file_with_attempts(&state, &img_file, 3).unwrap();
        assert!(first["path"].as_str().unwrap().ends_with("forest.png"));
        assert!(second["path"].as_str().unwrap().ends_with("forest-1.png"));
        assert!(third["path"].as_str().unwrap().ends_with("forest-2.png"));

        let exhausted = copy_background_file_with_attempts(&state, &img_file, 3)
            .expect_err("exhausted filename attempts should error");
        assert_eq!(exhausted.code, "invalid_input");
        assert!(exhausted
            .message
            .contains("Could not find an unused background filename"));

        let _ = fs::remove_dir_all(source_dir);
        let _ = fs::remove_dir_all(app_root);
    }
}
