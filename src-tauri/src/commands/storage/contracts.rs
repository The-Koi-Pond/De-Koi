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

pub(crate) const COLLECTIONS: &[StorageCollectionContract] = &[
    contract(
        "characters",
        true,
        true,
        &["data", "comment", "avatarPath"],
        &[],
        &[
            DeleteCleanup::DeleteCharacterVersions,
            DeleteCleanup::RemoveOwnedMedia,
            DeleteCleanup::DeleteCharacterGallery,
        ],
    ),
    contract(
        "character-groups",
        true,
        true,
        &[],
        &[array("characterIds")],
        &[],
    ),
    contract(
        "character-versions",
        true,
        false,
        &[],
        &[],
        &[DeleteCleanup::RemoveOwnedMedia],
    ),
    contract(
        "personas",
        true,
        true,
        &[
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
        ],
        &[
            array("tags"),
            array("altDescriptions"),
            boolish("isActive"),
            boolish("active"),
            nullable_object("avatarCrop"),
            nullable_object("personaStats"),
        ],
        &[
            DeleteCleanup::RemoveOwnedMedia,
            DeleteCleanup::DeletePersonaGallery,
        ],
    ),
    contract(
        "persona-groups",
        true,
        true,
        &[],
        &[array("personaIds")],
        &[],
    ),
    contract(
        "lorebooks",
        true,
        true,
        &[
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
        ],
        &[
            array("tags"),
            array("characterIds"),
            array("personaIds"),
            object("scope"),
        ],
        &[
            DeleteCleanup::DeleteLorebookChildren,
            DeleteCleanup::ClearLorebookReferences,
            DeleteCleanup::RemoveOwnedMedia,
        ],
    ),
    contract(
        "lorebook-library-folders",
        true,
        false,
        &["collapsed", "sortOrder", "order"],
        &[boolish("collapsed")],
        &[DeleteCleanup::ClearLorebookLibraryFolder],
    ),
    contract(
        "lorebook-entries",
        true,
        true,
        &[],
        &[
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
        ],
        &[],
    ),
    contract("lorebook-folders", true, false, &[], &[], &[]),
    contract(
        "prompts",
        true,
        true,
        &[
            "description",
            "sectionOrder",
            "groupOrder",
            "variableGroups",
            "variableValues",
            "parameters",
            "defaultChoices",
            "isDefault",
            "folderId",
        ],
        &[
            array("sectionOrder"),
            array("groupOrder"),
            array("variableOrder"),
            object("variableValues"),
            object("parameters"),
            object("defaultChoices"),
            array("variableGroups"),
            boolish("isDefault"),
            boolish("default"),
        ],
        &[DeleteCleanup::DeletePromptChildren],
    ),
    contract(
        "preset-folders",
        true,
        false,
        &["collapsed", "sortOrder", "order"],
        &[boolish("collapsed")],
        &[DeleteCleanup::ClearPresetFolder],
    ),
    contract("prompt-groups", true, false, &[], &[], &[]),
    contract(
        "prompt-sections",
        true,
        true,
        &[],
        &[nullable_object("markerConfig")],
        &[],
    ),
    contract(
        "prompt-variables",
        true,
        true,
        &[],
        &[array("options")],
        &[],
    ),
    contract("prompt-overrides", true, false, &[], &[], &[]),
    contract(
        "chat-presets",
        true,
        true,
        &["settings", "isDefault", "default", "isActive", "active"],
        &[
            object("parameters"),
            object("settings"),
            boolish("isDefault"),
            boolish("default"),
            boolish("isActive"),
            boolish("active"),
        ],
        &[DeleteCleanup::ActivateDefaultChatPreset],
    ),
    contract(
        "agents",
        true,
        true,
        &["enabled", "credit", "imagePath"],
        &[object("settings")],
        &[DeleteCleanup::RemoveOwnedMedia],
    ),
    contract("agent-runs", true, false, &[], &[], &[]),
    contract("agent-memory", true, false, &[], &[], &[]),
    contract("themes", true, false, &[], &[], &[]),
    contract("extensions", true, false, &[], &[], &[]),
    contract("plugin-memory", true, false, &[], &[], &[]),
    contract("extension-data-retention", true, false, &[], &[], &[]),
    contract("background-jobs", false, false, &[], &[], &[]),
    contract(
        "memory-capture-jobs",
        true,
        false,
        &[],
        &[array("sourceMessageIds"), array("sourceMessages")],
        &[],
    ),
    contract(
        "story-consolidation-jobs",
        true,
        false,
        &[],
        &[
            array("sourceMessageIds"),
            array("sourceEpisodeIds"),
            array("sourceMessages"),
            array("sourceEpisodes"),
        ],
        &[],
    ),
    contract(
        "memory-maintenance-jobs",
        true,
        false,
        &[],
        &[
            object("target"),
            array("recentFingerprints"),
            nullable_object("lastResult"),
        ],
        &[],
    ),
    contract(
        "canonical-memories",
        true,
        false,
        &[],
        &[
            object("scope"),
            object("provenance"),
            array("tags"),
            object("payload"),
        ],
        &[],
    ),
    contract(
        "memory-knowledge-edges",
        true,
        false,
        &[],
        &[object("holder"), array("provenance")],
        &[],
    ),
    // `vector` is intentionally excluded because it is stored as an encoded string.
    contract(
        "memory-index-rows",
        true,
        false,
        &[],
        &[array("lexicalTokens")],
        &[],
    ),
    contract("music-dj-playlists", true, false, &[], &[], &[]),
    contract(
        "connections",
        true,
        true,
        &["enabled", "imagePath"],
        &[
            nullable_object("defaultParameters"),
            nullable_object("capabilities"),
            nullable_object("providerMetadata"),
            boolish("isDefault"),
            boolish("default"),
            boolish("useForRandom"),
            boolish("defaultForAgents"),
            boolish("useOwnSamplingSettings"),
        ],
        &[DeleteCleanup::RemoveOwnedMedia],
    ),
    contract(
        "connection-folders",
        true,
        false,
        &["color", "collapsed", "sortOrder", "order"],
        &[],
        &[DeleteCleanup::ClearConnectionFolder],
    ),
    contract(
        "chats",
        true,
        true,
        &["metadata", "gameState", "characterIds"],
        &[
            array("characterIds"),
            array("activeLorebookIds"),
            array("activeAgentIds"),
            array("activeToolIds"),
            array("memories"),
            array("notes"),
            nullable_object("metadata"),
            nullable_object("gameState"),
        ],
        &[],
    ),
    contract(
        "chat-folders",
        true,
        false,
        &["color", "collapsed", "sortOrder", "order"],
        &[boolish("collapsed")],
        &[DeleteCleanup::ClearChatFolder],
    ),
    contract(
        "messages",
        true,
        false,
        &["extra"],
        &[
            array("swipes"),
            array("images"),
            array("attachments"),
            nullable_object("extra"),
        ],
        &[DeleteCleanup::DeleteMessageTrackerSnapshots],
    ),
    contract(
        "deki-sessions",
        true,
        true,
        &[],
        &[nullable_object("compaction")],
        &[],
    ),
    contract(
        "deki-messages",
        true,
        true,
        &[],
        &[
            nullable_object("action"),
            nullable_object("actionApplication"),
            array("workspaceTrace"),
            array("workspaceHistory"),
        ],
        &[],
    ),
    contract(
        "message-swipes",
        true,
        true,
        &[],
        &[nullable_object("extra")],
        &[],
    ),
    contract(
        "custom-tools",
        true,
        true,
        &[],
        &[object("parametersSchema")],
        &[],
    ),
    contract(
        "regex-scripts",
        true,
        true,
        &[],
        &[
            array("placement"),
            array("trimStrings"),
            array("targetCharacterIds"),
        ],
        &[],
    ),
    contract("app-settings", true, false, &[], &[], &[]),
    contract(
        "gallery",
        true,
        false,
        &[],
        &[],
        &[DeleteCleanup::RemoveOwnedMedia],
    ),
    contract(
        "character-gallery",
        true,
        false,
        &[],
        &[],
        &[DeleteCleanup::RemoveOwnedMedia],
    ),
    contract(
        "persona-gallery",
        true,
        false,
        &[],
        &[],
        &[DeleteCleanup::RemoveOwnedMedia],
    ),
    contract(
        "global-gallery",
        true,
        false,
        &[],
        &[],
        &[DeleteCleanup::RemoveOwnedMedia],
    ),
    contract(
        "gallery-folders",
        true,
        false,
        &[],
        &[],
        &[DeleteCleanup::ClearGalleryFolder],
    ),
    contract("background-metadata", true, false, &[], &[], &[]),
    contract("sprites", true, false, &[], &[], &[]),
    contract("knowledge-sources", true, false, &[], &[], &[]),
    contract(
        "game-state-snapshots",
        true,
        true,
        &[],
        &[
            array("presentCharacters"),
            array("recentEvents"),
            nullable_object("playerStats"),
            nullable_object("metadata"),
            nullable_array("personaStats"),
        ],
        &[],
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
