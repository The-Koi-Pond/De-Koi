use crate::state::AppState;
use base64::{engine::general_purpose, Engine as _};
use marinara_core::{ensure_object, new_id, now_iso, now_millis, AppError, AppResult};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::time::Duration;

#[path = "storage/admin.rs"]
pub(crate) mod admin;
#[path = "storage/agents.rs"]
pub(crate) mod agents;
#[path = "storage/avatars.rs"]
pub(crate) mod avatars;
#[path = "storage/background_jobs.rs"]
pub(crate) mod background_jobs;
#[path = "storage/backgrounds.rs"]
pub(crate) mod backgrounds;
#[path = "storage/backup.rs"]
pub(crate) mod backup;
#[path = "storage/bot_browser/mod.rs"]
pub(crate) mod bot_browser;
#[path = "storage/canonical_memory.rs"]
pub(crate) mod canonical_memory;
#[path = "storage/character_version_media.rs"]
pub(crate) mod character_version_media;
#[path = "storage/character_version_retention.rs"]
pub(crate) mod character_version_retention;
#[path = "storage/characters.rs"]
pub(crate) mod characters;
#[path = "storage/chat_memory.rs"]
pub(crate) mod chat_memory;
#[path = "storage/chats.rs"]
pub(crate) mod chats;
#[path = "storage/connection_secrets.rs"]
pub(crate) mod connection_secrets;
#[path = "storage/contracts.rs"]
pub(crate) mod contracts;
#[path = "storage/custom_tools.rs"]
pub(crate) mod custom_tools;
#[path = "storage/customization.rs"]
pub(crate) mod customization;
#[path = "storage/deki.rs"]
pub(crate) mod deki;
#[path = "storage/entity_images.rs"]
pub(crate) mod entity_images;
#[path = "storage/exports.rs"]
pub(crate) mod exports;
#[path = "storage/fanfic_research.rs"]
pub(crate) mod fanfic_research;
#[path = "storage/fonts.rs"]
pub(crate) mod fonts;
#[path = "storage/game_mode_removal.rs"]
pub(crate) mod game_mode_removal;
#[path = "storage/game_state_snapshots.rs"]
pub(crate) mod game_state_snapshots;
#[path = "storage/generation.rs"]
pub(crate) mod generation;
#[path = "storage/google_ai_plan_login.rs"]
pub(crate) mod google_ai_plan_login;
#[path = "storage/http.rs"]
pub(crate) mod http;
#[path = "storage/images.rs"]
pub(crate) mod images;
#[path = "storage/imports.rs"]
pub(crate) mod imports;
#[path = "storage/integrations.rs"]
pub(crate) mod integrations;
#[path = "storage/knowledge.rs"]
pub(crate) mod knowledge;
#[path = "storage/knowledge_edges.rs"]
pub(crate) mod knowledge_edges;
#[path = "storage/llm.rs"]
pub(crate) mod llm;
#[path = "storage/lorebook_images.rs"]
pub(crate) mod lorebook_images;
#[path = "storage/managed_thumbnails.rs"]
pub(crate) mod managed_thumbnails;
#[path = "storage/media_uploads.rs"]
pub(crate) mod media_uploads;
#[path = "storage/memory_capture.rs"]
pub(crate) mod memory_capture;
#[path = "storage/memory_maintenance.rs"]
pub(crate) mod memory_maintenance;
#[path = "storage/message_search.rs"]
pub(crate) mod message_search;
#[path = "storage/message_swipes.rs"]
pub(crate) mod message_swipes;
#[path = "storage/openrouter_login.rs"]
pub(crate) mod openrouter_login;
#[path = "storage/personas.rs"]
pub(crate) mod personas;
#[path = "storage/profile.rs"]
pub(crate) mod profile;
#[path = "storage/prompt_overrides.rs"]
pub(crate) mod prompt_overrides;
#[path = "storage/prompts.rs"]
pub(crate) mod prompts;
#[path = "storage/shared.rs"]
pub(crate) mod shared;
#[path = "storage/sidecar.rs"]
pub(crate) mod sidecar;
#[path = "storage/sprites.rs"]
pub(crate) mod sprites;
#[path = "storage/startup_migrations.rs"]
pub(crate) mod startup_migrations;
#[path = "storage/stored_copy_trim.rs"]
pub(crate) mod stored_copy_trim;
#[path = "storage/stored_vector.rs"]
pub(crate) mod stored_vector;
#[path = "storage/translation.rs"]
pub(crate) mod translation;
#[path = "storage/updates.rs"]
pub(crate) mod updates;
#[path = "storage/web_research.rs"]
pub(crate) mod web_research;
#[path = "storage/web_search.rs"]
pub(crate) mod web_search;

#[cfg(feature = "desktop")]
#[path = "storage/commands/agents.rs"]
pub mod agent_commands;
#[cfg(feature = "desktop")]
#[path = "storage/commands/assets.rs"]
pub mod asset_commands;
#[cfg(feature = "desktop")]
#[path = "storage/commands/background_jobs.rs"]
pub mod background_job_commands;
#[cfg(feature = "desktop")]
#[path = "storage/commands/backup.rs"]
pub mod backup_commands;
#[cfg(feature = "desktop")]
#[path = "storage/commands/bot_browser.rs"]
pub mod bot_browser_commands;
#[cfg(feature = "desktop")]
#[path = "storage/commands/chats.rs"]
pub mod chat_commands;
#[cfg(feature = "desktop")]
#[path = "storage/commands/customization.rs"]
pub mod customization_commands;
#[cfg(feature = "desktop")]
#[path = "storage/commands/deki.rs"]
pub mod deki_commands;
#[cfg(feature = "desktop")]
#[path = "storage/commands/entities.rs"]
pub mod entity_commands;
#[cfg(feature = "desktop")]
#[path = "storage/commands/fanfic_research.rs"]
pub mod fanfic_research_commands;
#[cfg(feature = "desktop")]
#[path = "storage/commands/game_state_snapshots.rs"]
pub mod game_state_snapshot_commands;
#[cfg(feature = "desktop")]
#[path = "storage/commands/imports.rs"]
pub mod import_commands;
#[cfg(feature = "desktop")]
#[path = "storage/commands/integrations.rs"]
pub mod integration_commands;
#[cfg(feature = "desktop")]
#[path = "storage/commands/local_files.rs"]
pub mod local_file_commands;
#[cfg(feature = "desktop")]
#[path = "storage/commands/media.rs"]
pub mod media_commands;
#[cfg(feature = "desktop")]
#[path = "storage/commands/memory.rs"]
pub mod memory_commands;
#[cfg(feature = "desktop")]
#[path = "storage/commands/profile.rs"]
pub mod profile_commands;
#[cfg(feature = "desktop")]
#[path = "storage/commands/updates.rs"]
pub mod update_commands;
#[cfg(feature = "desktop")]
#[path = "storage/commands/web_research.rs"]
pub mod web_research_commands;

pub(crate) fn write_managed_file_atomically(path: &Path, bytes: &[u8]) -> AppResult<()> {
    let parent = path
        .parent()
        .filter(|dir| !dir.as_os_str().is_empty())
        .ok_or_else(|| {
            AppError::invalid_input("Managed file path is missing a parent directory")
        })?;
    let filename = path
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or_else(|| AppError::invalid_input("Managed file path is missing a file name"))?;
    fs::create_dir_all(parent)?;
    let tmp = parent.join(format!(".{filename}.tmp-{}-{}", now_millis(), new_id()));
    let result = (|| -> std::io::Result<()> {
        fs::write(&tmp, bytes)?;
        fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(&tmp)?
            .sync_all()?;
        fs::rename(&tmp, path)?;
        Ok(())
    })();
    if let Err(error) = result {
        let _ = fs::remove_file(&tmp);
        return Err(error.into());
    }
    Ok(())
}
