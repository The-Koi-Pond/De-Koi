#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum TypedJsonKind {
    JsonArray,
    NullableJsonArray,
    JsonObject,
    NullableJsonObject,
    Boolish,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) struct TypedJsonField {
    pub(crate) name: &'static str,
    pub(crate) kind: TypedJsonKind,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum DeleteCleanup {
    ActivateDefaultChatPreset,
    ClearChatFolder,
    ClearConnectionFolder,
    ClearGalleryFolder,
    ClearLorebookLibraryFolder,
    ClearLorebookReferences,
    ClearPresetFolder,
    DeleteCharacterGallery,
    DeleteCharacterVersions,
    DeleteLorebookChildren,
    DeleteMessageTrackerSnapshots,
    DeletePersonaGallery,
    DeletePromptChildren,
    RemoveOwnedMedia,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) struct StorageCollectionContract {
    pub(crate) name: &'static str,
    pub(crate) profile: bool,
    pub(crate) startup_json_repair: bool,
    pub(crate) create_default_fields: &'static [&'static str],
    pub(crate) typed_json_fields: &'static [TypedJsonField],
    pub(crate) delete_cleanup: &'static [DeleteCleanup],
}

const fn contract(
    name: &'static str,
    profile: bool,
    startup_json_repair: bool,
    create_default_fields: &'static [&'static str],
    typed_json_fields: &'static [TypedJsonField],
    delete_cleanup: &'static [DeleteCleanup],
) -> StorageCollectionContract {
    StorageCollectionContract {
        name,
        profile,
        startup_json_repair,
        create_default_fields,
        typed_json_fields,
        delete_cleanup,
    }
}

const fn array(name: &'static str) -> TypedJsonField {
    TypedJsonField {
        name,
        kind: TypedJsonKind::JsonArray,
    }
}

const fn nullable_array(name: &'static str) -> TypedJsonField {
    TypedJsonField {
        name,
        kind: TypedJsonKind::NullableJsonArray,
    }
}

const fn object(name: &'static str) -> TypedJsonField {
    TypedJsonField {
        name,
        kind: TypedJsonKind::JsonObject,
    }
}

const fn nullable_object(name: &'static str) -> TypedJsonField {
    TypedJsonField {
        name,
        kind: TypedJsonKind::NullableJsonObject,
    }
}

const fn boolish(name: &'static str) -> TypedJsonField {
    TypedJsonField {
        name,
        kind: TypedJsonKind::Boolish,
    }
}

const NO_CREATE_DEFAULT_FIELDS: &[&str] = &[];
const NO_TYPED_JSON_FIELDS: &[TypedJsonField] = &[];
const NO_DELETE_CLEANUP_ACTIONS: &[DeleteCleanup] = &[];

const REMOVE_OWNED_MEDIA_CLEANUP_ACTIONS: &[DeleteCleanup] = &[DeleteCleanup::RemoveOwnedMedia];

const CHARACTER_CREATE_DEFAULT_FIELDS: &[&str] = &["data", "comment", "avatarPath"];
const CHARACTER_DELETE_CLEANUP_ACTIONS: &[DeleteCleanup] = &[
    DeleteCleanup::DeleteCharacterVersions,
    DeleteCleanup::RemoveOwnedMedia,
    DeleteCleanup::DeleteCharacterGallery,
];

const CHARACTER_GROUP_TYPED_JSON_FIELDS: &[TypedJsonField] = &[array("characterIds")];

const PERSONA_CREATE_DEFAULT_FIELDS: &[&str] = &[
    "description",
    "comment",
    "personality",
    "scenario",
    "backstory",
    "appearance",
    "avatarPath",
    "isActive",
    "tags",
    "altDescriptions",
    "avatarCrop",
];
const PERSONA_TYPED_JSON_FIELDS: &[TypedJsonField] = &[
    array("tags"),
    array("altDescriptions"),
    boolish("isActive"),
    boolish("active"),
    nullable_object("avatarCrop"),
    nullable_object("personaStats"),
];
const PERSONA_DELETE_CLEANUP_ACTIONS: &[DeleteCleanup] = &[
    DeleteCleanup::RemoveOwnedMedia,
    DeleteCleanup::DeletePersonaGallery,
];

const PERSONA_GROUP_TYPED_JSON_FIELDS: &[TypedJsonField] = &[array("personaIds")];

const LOREBOOK_CREATE_DEFAULT_FIELDS: &[&str] = &[
    "description",
    "category",
    "imagePath",
    "scanDepth",
    "tokenBudget",
    "recursiveScanning",
    "maxRecursionDepth",
    "characterId",
    "characterIds",
    "personaId",
    "personaIds",
    "chatId",
    "scope",
    "isGlobal",
    "enabled",
    "excludeFromVectorization",
    "tags",
    "folderId",
    "generatedBy",
    "sourceAgentId",
];
const LOREBOOK_TYPED_JSON_FIELDS: &[TypedJsonField] = &[
    array("tags"),
    array("characterIds"),
    array("personaIds"),
    object("scope"),
];
const LOREBOOK_DELETE_CLEANUP_ACTIONS: &[DeleteCleanup] = &[
    DeleteCleanup::DeleteLorebookChildren,
    DeleteCleanup::ClearLorebookReferences,
    DeleteCleanup::RemoveOwnedMedia,
];

const LIBRARY_FOLDER_CREATE_DEFAULT_FIELDS: &[&str] = &["collapsed", "sortOrder", "order"];
const COLLAPSED_TYPED_JSON_FIELDS: &[TypedJsonField] = &[boolish("collapsed")];
const LOREBOOK_LIBRARY_FOLDER_CLEANUP_ACTIONS: &[DeleteCleanup] =
    &[DeleteCleanup::ClearLorebookLibraryFolder];

const LOREBOOK_ENTRY_TYPED_JSON_FIELDS: &[TypedJsonField] = &[
    array("keys"),
    array("secondaryKeys"),
    array("characterFilterIds"),
    array("characterTagFilters"),
    array("generationTriggerFilters"),
    array("additionalMatchingSources"),
    array("activationConditions"),
    boolish("enabled"),
    boolish("constant"),
    boolish("selective"),
    boolish("matchWholeWords"),
    boolish("caseSensitive"),
    boolish("useRegex"),
    boolish("preventRecursion"),
    boolish("excludeRecursion"),
    boolish("delayUntilRecursion"),
    boolish("groupOverride"),
    boolish("useGroupScoring"),
    boolish("locked"),
    boolish("excludeFromVectorization"),
    nullable_object("relationships"),
    nullable_object("dynamicState"),
    nullable_object("schedule"),
];

const PROMPT_CREATE_DEFAULT_FIELDS: &[&str] = &[
    "description",
    "sectionOrder",
    "groupOrder",
    "variableGroups",
    "variableValues",
    "parameters",
    "defaultChoices",
    "isDefault",
    "folderId",
];
const PROMPT_TYPED_JSON_FIELDS: &[TypedJsonField] = &[
    array("sectionOrder"),
    array("groupOrder"),
    array("variableOrder"),
    object("variableValues"),
    object("parameters"),
    object("defaultChoices"),
    array("variableGroups"),
    boolish("isDefault"),
    boolish("default"),
];
const PROMPT_DELETE_CLEANUP_ACTIONS: &[DeleteCleanup] = &[DeleteCleanup::DeletePromptChildren];

const PRESET_FOLDER_DELETE_CLEANUP_ACTIONS: &[DeleteCleanup] = &[DeleteCleanup::ClearPresetFolder];

const PROMPT_SECTION_TYPED_JSON_FIELDS: &[TypedJsonField] = &[nullable_object("markerConfig")];
const PROMPT_VARIABLE_TYPED_JSON_FIELDS: &[TypedJsonField] = &[array("options")];

const CHAT_PRESET_CREATE_DEFAULT_FIELDS: &[&str] =
    &["settings", "isDefault", "default", "isActive", "active"];
const CHAT_PRESET_TYPED_JSON_FIELDS: &[TypedJsonField] = &[
    object("parameters"),
    object("settings"),
    boolish("isDefault"),
    boolish("default"),
    boolish("isActive"),
    boolish("active"),
];
const CHAT_PRESET_DELETE_CLEANUP_ACTIONS: &[DeleteCleanup] =
    &[DeleteCleanup::ActivateDefaultChatPreset];

const AGENT_CREATE_DEFAULT_FIELDS: &[&str] = &["enabled", "credit", "imagePath"];
const AGENT_TYPED_JSON_FIELDS: &[TypedJsonField] = &[object("settings")];

const MEMORY_CAPTURE_JOB_TYPED_JSON_FIELDS: &[TypedJsonField] =
    &[array("sourceMessageIds"), array("sourceMessages")];

const STORY_CONSOLIDATION_JOB_TYPED_JSON_FIELDS: &[TypedJsonField] = &[
    array("sourceMessageIds"),
    array("sourceEpisodeIds"),
    array("sourceMessages"),
    array("sourceEpisodes"),
];

const MEMORY_MAINTENANCE_JOB_TYPED_JSON_FIELDS: &[TypedJsonField] = &[
    object("target"),
    array("recentFingerprints"),
    nullable_object("lastResult"),
];

const CANONICAL_MEMORY_TYPED_JSON_FIELDS: &[TypedJsonField] = &[
    object("scope"),
    object("provenance"),
    array("tags"),
    object("payload"),
];

const MEMORY_KNOWLEDGE_EDGE_TYPED_JSON_FIELDS: &[TypedJsonField] =
    &[object("holder"), array("provenance")];

// `vector` is intentionally excluded because it is stored as an encoded string.
const MEMORY_INDEX_ROW_TYPED_JSON_FIELDS: &[TypedJsonField] = &[array("lexicalTokens")];

const CONNECTION_CREATE_DEFAULT_FIELDS: &[&str] = &["enabled", "imagePath"];
const CONNECTION_TYPED_JSON_FIELDS: &[TypedJsonField] = &[
    nullable_object("defaultParameters"),
    nullable_object("capabilities"),
    nullable_object("providerMetadata"),
    boolish("isDefault"),
    boolish("default"),
    boolish("useForRandom"),
    boolish("defaultForAgents"),
    boolish("useOwnSamplingSettings"),
];

const COLORED_FOLDER_CREATE_DEFAULT_FIELDS: &[&str] = &["color", "collapsed", "sortOrder", "order"];
const CONNECTION_FOLDER_DELETE_CLEANUP_ACTIONS: &[DeleteCleanup] =
    &[DeleteCleanup::ClearConnectionFolder];

const CHAT_CREATE_DEFAULT_FIELDS: &[&str] = &["metadata", "gameState", "characterIds"];
const CHAT_TYPED_JSON_FIELDS: &[TypedJsonField] = &[
    array("characterIds"),
    array("activeLorebookIds"),
    array("activeAgentIds"),
    array("activeToolIds"),
    array("memories"),
    array("notes"),
    nullable_object("metadata"),
    nullable_object("gameState"),
];

const CHAT_FOLDER_DELETE_CLEANUP_ACTIONS: &[DeleteCleanup] = &[DeleteCleanup::ClearChatFolder];

const MESSAGE_CREATE_DEFAULT_FIELDS: &[&str] = &["extra"];
const MESSAGE_TYPED_JSON_FIELDS: &[TypedJsonField] = &[
    array("swipes"),
    array("images"),
    array("attachments"),
    nullable_object("extra"),
];
const MESSAGE_DELETE_CLEANUP_ACTIONS: &[DeleteCleanup] =
    &[DeleteCleanup::DeleteMessageTrackerSnapshots];

const DEKI_SESSION_TYPED_JSON_FIELDS: &[TypedJsonField] = &[nullable_object("compaction")];
const DEKI_MESSAGE_TYPED_JSON_FIELDS: &[TypedJsonField] = &[
    nullable_object("action"),
    nullable_object("actionApplication"),
    array("workspaceTrace"),
    array("workspaceHistory"),
];

const MESSAGE_SWIPE_TYPED_JSON_FIELDS: &[TypedJsonField] = &[nullable_object("extra")];

const CUSTOM_TOOL_TYPED_JSON_FIELDS: &[TypedJsonField] = &[object("parametersSchema")];

const REGEX_SCRIPT_TYPED_JSON_FIELDS: &[TypedJsonField] = &[
    array("placement"),
    array("trimStrings"),
    array("targetCharacterIds"),
];

const GALLERY_FOLDER_DELETE_CLEANUP_ACTIONS: &[DeleteCleanup] =
    &[DeleteCleanup::ClearGalleryFolder];

const GAME_STATE_SNAPSHOT_TYPED_JSON_FIELDS: &[TypedJsonField] = &[
    array("presentCharacters"),
    array("recentEvents"),
    nullable_object("playerStats"),
    nullable_object("metadata"),
    nullable_array("personaStats"),
];

pub(crate) const COLLECTIONS: &[StorageCollectionContract] = &[
    contract(
        "characters",
        true,
        true,
        CHARACTER_CREATE_DEFAULT_FIELDS,
        NO_TYPED_JSON_FIELDS,
        CHARACTER_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "character-groups",
        true,
        true,
        NO_CREATE_DEFAULT_FIELDS,
        CHARACTER_GROUP_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "character-versions",
        true,
        false,
        NO_CREATE_DEFAULT_FIELDS,
        NO_TYPED_JSON_FIELDS,
        REMOVE_OWNED_MEDIA_CLEANUP_ACTIONS,
    ),
    contract(
        "personas",
        true,
        true,
        PERSONA_CREATE_DEFAULT_FIELDS,
        PERSONA_TYPED_JSON_FIELDS,
        PERSONA_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "persona-groups",
        true,
        true,
        NO_CREATE_DEFAULT_FIELDS,
        PERSONA_GROUP_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "lorebooks",
        true,
        true,
        LOREBOOK_CREATE_DEFAULT_FIELDS,
        LOREBOOK_TYPED_JSON_FIELDS,
        LOREBOOK_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "lorebook-library-folders",
        true,
        false,
        LIBRARY_FOLDER_CREATE_DEFAULT_FIELDS,
        COLLAPSED_TYPED_JSON_FIELDS,
        LOREBOOK_LIBRARY_FOLDER_CLEANUP_ACTIONS,
    ),
    contract(
        "lorebook-entries",
        true,
        true,
        NO_CREATE_DEFAULT_FIELDS,
        LOREBOOK_ENTRY_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "lorebook-folders",
        true,
        false,
        NO_CREATE_DEFAULT_FIELDS,
        NO_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "prompts",
        true,
        true,
        PROMPT_CREATE_DEFAULT_FIELDS,
        PROMPT_TYPED_JSON_FIELDS,
        PROMPT_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "preset-folders",
        true,
        false,
        LIBRARY_FOLDER_CREATE_DEFAULT_FIELDS,
        COLLAPSED_TYPED_JSON_FIELDS,
        PRESET_FOLDER_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "prompt-groups",
        true,
        false,
        NO_CREATE_DEFAULT_FIELDS,
        NO_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "prompt-sections",
        true,
        true,
        NO_CREATE_DEFAULT_FIELDS,
        PROMPT_SECTION_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "prompt-variables",
        true,
        true,
        NO_CREATE_DEFAULT_FIELDS,
        PROMPT_VARIABLE_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "prompt-overrides",
        true,
        false,
        NO_CREATE_DEFAULT_FIELDS,
        NO_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "chat-presets",
        true,
        true,
        CHAT_PRESET_CREATE_DEFAULT_FIELDS,
        CHAT_PRESET_TYPED_JSON_FIELDS,
        CHAT_PRESET_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "agents",
        true,
        true,
        AGENT_CREATE_DEFAULT_FIELDS,
        AGENT_TYPED_JSON_FIELDS,
        REMOVE_OWNED_MEDIA_CLEANUP_ACTIONS,
    ),
    contract(
        "agent-runs",
        true,
        false,
        NO_CREATE_DEFAULT_FIELDS,
        NO_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "agent-memory",
        true,
        false,
        NO_CREATE_DEFAULT_FIELDS,
        NO_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "themes",
        true,
        false,
        NO_CREATE_DEFAULT_FIELDS,
        NO_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "extensions",
        true,
        false,
        NO_CREATE_DEFAULT_FIELDS,
        NO_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "plugin-memory",
        true,
        false,
        NO_CREATE_DEFAULT_FIELDS,
        NO_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "extension-data-retention",
        true,
        false,
        NO_CREATE_DEFAULT_FIELDS,
        NO_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "background-jobs",
        false,
        false,
        NO_CREATE_DEFAULT_FIELDS,
        NO_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "memory-capture-jobs",
        true,
        false,
        NO_CREATE_DEFAULT_FIELDS,
        MEMORY_CAPTURE_JOB_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "story-consolidation-jobs",
        true,
        false,
        NO_CREATE_DEFAULT_FIELDS,
        STORY_CONSOLIDATION_JOB_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "memory-maintenance-jobs",
        true,
        false,
        NO_CREATE_DEFAULT_FIELDS,
        MEMORY_MAINTENANCE_JOB_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "canonical-memories",
        true,
        false,
        NO_CREATE_DEFAULT_FIELDS,
        CANONICAL_MEMORY_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "memory-knowledge-edges",
        true,
        false,
        NO_CREATE_DEFAULT_FIELDS,
        MEMORY_KNOWLEDGE_EDGE_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "memory-index-rows",
        true,
        false,
        NO_CREATE_DEFAULT_FIELDS,
        MEMORY_INDEX_ROW_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "music-dj-playlists",
        true,
        false,
        NO_CREATE_DEFAULT_FIELDS,
        NO_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "connections",
        true,
        true,
        CONNECTION_CREATE_DEFAULT_FIELDS,
        CONNECTION_TYPED_JSON_FIELDS,
        REMOVE_OWNED_MEDIA_CLEANUP_ACTIONS,
    ),
    contract(
        "connection-folders",
        true,
        false,
        COLORED_FOLDER_CREATE_DEFAULT_FIELDS,
        NO_TYPED_JSON_FIELDS,
        CONNECTION_FOLDER_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "chats",
        true,
        true,
        CHAT_CREATE_DEFAULT_FIELDS,
        CHAT_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "chat-folders",
        true,
        false,
        COLORED_FOLDER_CREATE_DEFAULT_FIELDS,
        COLLAPSED_TYPED_JSON_FIELDS,
        CHAT_FOLDER_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "messages",
        true,
        false,
        MESSAGE_CREATE_DEFAULT_FIELDS,
        MESSAGE_TYPED_JSON_FIELDS,
        MESSAGE_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "deki-sessions",
        true,
        true,
        NO_CREATE_DEFAULT_FIELDS,
        DEKI_SESSION_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "deki-messages",
        true,
        true,
        NO_CREATE_DEFAULT_FIELDS,
        DEKI_MESSAGE_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "message-swipes",
        true,
        true,
        NO_CREATE_DEFAULT_FIELDS,
        MESSAGE_SWIPE_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "custom-tools",
        true,
        true,
        NO_CREATE_DEFAULT_FIELDS,
        CUSTOM_TOOL_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "regex-scripts",
        true,
        true,
        NO_CREATE_DEFAULT_FIELDS,
        REGEX_SCRIPT_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "app-settings",
        true,
        false,
        NO_CREATE_DEFAULT_FIELDS,
        NO_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "gallery",
        true,
        false,
        NO_CREATE_DEFAULT_FIELDS,
        NO_TYPED_JSON_FIELDS,
        REMOVE_OWNED_MEDIA_CLEANUP_ACTIONS,
    ),
    contract(
        "character-gallery",
        true,
        false,
        NO_CREATE_DEFAULT_FIELDS,
        NO_TYPED_JSON_FIELDS,
        REMOVE_OWNED_MEDIA_CLEANUP_ACTIONS,
    ),
    contract(
        "persona-gallery",
        true,
        false,
        NO_CREATE_DEFAULT_FIELDS,
        NO_TYPED_JSON_FIELDS,
        REMOVE_OWNED_MEDIA_CLEANUP_ACTIONS,
    ),
    contract(
        "global-gallery",
        true,
        false,
        NO_CREATE_DEFAULT_FIELDS,
        NO_TYPED_JSON_FIELDS,
        REMOVE_OWNED_MEDIA_CLEANUP_ACTIONS,
    ),
    contract(
        "gallery-folders",
        true,
        false,
        NO_CREATE_DEFAULT_FIELDS,
        NO_TYPED_JSON_FIELDS,
        GALLERY_FOLDER_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "background-metadata",
        true,
        false,
        NO_CREATE_DEFAULT_FIELDS,
        NO_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "sprites",
        true,
        false,
        NO_CREATE_DEFAULT_FIELDS,
        NO_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "knowledge-sources",
        true,
        false,
        NO_CREATE_DEFAULT_FIELDS,
        NO_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
    contract(
        "game-state-snapshots",
        true,
        true,
        NO_CREATE_DEFAULT_FIELDS,
        GAME_STATE_SNAPSHOT_TYPED_JSON_FIELDS,
        NO_DELETE_CLEANUP_ACTIONS,
    ),
];

pub(crate) fn collection_contract(collection: &str) -> Option<&'static StorageCollectionContract> {
    COLLECTIONS
        .iter()
        .find(|contract| contract.name == collection)
}

pub(crate) fn profile_collections() -> impl Iterator<Item = &'static str> {
    COLLECTIONS
        .iter()
        .filter(|contract| contract.profile)
        .map(|contract| contract.name)
}

pub(crate) fn startup_json_repair_collections() -> impl Iterator<Item = &'static str> {
    COLLECTIONS
        .iter()
        .filter(|contract| contract.startup_json_repair)
        .map(|contract| contract.name)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn collection_names_are_unique() {
        let mut seen = HashSet::new();
        for contract in COLLECTIONS {
            assert!(
                seen.insert(contract.name),
                "duplicate collection contract registered: {}",
                contract.name
            );
        }
    }

    #[test]
    fn core_collection_contracts_report_expected_metadata() {
        let connections =
            collection_contract("connections").expect("connections contract should exist");
        assert!(connections.profile);
        assert!(connections.startup_json_repair);
        assert_eq!(connections.create_default_fields, &["enabled", "imagePath"]);
        assert!(connections
            .typed_json_fields
            .contains(&nullable_object("defaultParameters")));
        assert!(connections
            .typed_json_fields
            .contains(&boolish("useOwnSamplingSettings")));
        assert_eq!(
            connections.delete_cleanup,
            &[DeleteCleanup::RemoveOwnedMedia]
        );

        let lorebooks = collection_contract("lorebooks").expect("lorebooks contract should exist");
        assert!(lorebooks.profile);
        assert!(lorebooks.startup_json_repair);
        assert!(lorebooks.create_default_fields.contains(&"scope"));
        assert!(lorebooks
            .create_default_fields
            .contains(&"excludeFromVectorization"));
        assert_eq!(
            lorebooks.typed_json_fields,
            &[
                array("tags"),
                array("characterIds"),
                array("personaIds"),
                object("scope"),
            ]
        );
        assert_eq!(
            lorebooks.delete_cleanup,
            &[
                DeleteCleanup::DeleteLorebookChildren,
                DeleteCleanup::ClearLorebookReferences,
                DeleteCleanup::RemoveOwnedMedia,
            ]
        );

        let personas = collection_contract("personas").expect("personas contract should exist");
        assert!(personas.profile);
        assert!(personas.startup_json_repair);
        assert!(personas.create_default_fields.contains(&"avatarCrop"));
        assert!(personas.create_default_fields.contains(&"altDescriptions"));
        assert!(personas.typed_json_fields.contains(&boolish("isActive")));
        assert!(personas
            .typed_json_fields
            .contains(&nullable_object("personaStats")));
        assert_eq!(
            personas.delete_cleanup,
            &[
                DeleteCleanup::RemoveOwnedMedia,
                DeleteCleanup::DeletePersonaGallery,
            ]
        );

        let edges = collection_contract("memory-knowledge-edges")
            .expect("memory-knowledge-edges contract should exist");
        assert!(edges.profile);
        assert!(!edges.startup_json_repair);
        assert!(edges.create_default_fields.is_empty());
        assert_eq!(
            edges.typed_json_fields,
            &[object("holder"), array("provenance")]
        );
        assert!(edges.delete_cleanup.is_empty());
    }
}
