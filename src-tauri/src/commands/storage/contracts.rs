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
    StorageCollectionContract {
        name: "characters",
        profile: true,
        startup_json_repair: true,
        create_default_fields: &["data", "comment", "avatarPath"],
        typed_json_fields: &[],
        delete_cleanup: &[
            DeleteCleanup::DeleteCharacterVersions,
            DeleteCleanup::RemoveOwnedMedia,
            DeleteCleanup::DeleteCharacterGallery,
        ],
    },
    StorageCollectionContract {
        name: "character-groups",
        profile: true,
        startup_json_repair: true,
        create_default_fields: &[],
        typed_json_fields: &[array("characterIds")],
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "character-versions",
        profile: true,
        startup_json_repair: false,
        create_default_fields: &[],
        typed_json_fields: &[],
        delete_cleanup: &[DeleteCleanup::RemoveOwnedMedia],
    },
    StorageCollectionContract {
        name: "personas",
        profile: true,
        startup_json_repair: true,
        create_default_fields: &[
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
        typed_json_fields: &[
            array("tags"),
            array("altDescriptions"),
            boolish("isActive"),
            boolish("active"),
            nullable_object("avatarCrop"),
            nullable_object("personaStats"),
        ],
        delete_cleanup: &[
            DeleteCleanup::RemoveOwnedMedia,
            DeleteCleanup::DeletePersonaGallery,
        ],
    },
    StorageCollectionContract {
        name: "persona-groups",
        profile: true,
        startup_json_repair: true,
        create_default_fields: &[],
        typed_json_fields: &[array("personaIds")],
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "lorebooks",
        profile: true,
        startup_json_repair: true,
        create_default_fields: &[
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
        typed_json_fields: &[
            array("tags"),
            array("characterIds"),
            array("personaIds"),
            object("scope"),
        ],
        delete_cleanup: &[
            DeleteCleanup::DeleteLorebookChildren,
            DeleteCleanup::ClearLorebookReferences,
            DeleteCleanup::RemoveOwnedMedia,
        ],
    },
    StorageCollectionContract {
        name: "lorebook-library-folders",
        profile: true,
        startup_json_repair: false,
        create_default_fields: &["collapsed", "sortOrder", "order"],
        typed_json_fields: &[boolish("collapsed")],
        delete_cleanup: &[DeleteCleanup::ClearLorebookLibraryFolder],
    },
    StorageCollectionContract {
        name: "lorebook-entries",
        profile: true,
        startup_json_repair: true,
        create_default_fields: &[],
        typed_json_fields: &[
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
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "lorebook-folders",
        profile: true,
        startup_json_repair: false,
        create_default_fields: &[],
        typed_json_fields: &[],
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "prompts",
        profile: true,
        startup_json_repair: true,
        create_default_fields: &[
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
        typed_json_fields: &[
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
        delete_cleanup: &[DeleteCleanup::DeletePromptChildren],
    },
    StorageCollectionContract {
        name: "preset-folders",
        profile: true,
        startup_json_repair: false,
        create_default_fields: &["collapsed", "sortOrder", "order"],
        typed_json_fields: &[boolish("collapsed")],
        delete_cleanup: &[DeleteCleanup::ClearPresetFolder],
    },
    StorageCollectionContract {
        name: "prompt-groups",
        profile: true,
        startup_json_repair: false,
        create_default_fields: &[],
        typed_json_fields: &[],
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "prompt-sections",
        profile: true,
        startup_json_repair: true,
        create_default_fields: &[],
        typed_json_fields: &[nullable_object("markerConfig")],
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "prompt-variables",
        profile: true,
        startup_json_repair: true,
        create_default_fields: &[],
        typed_json_fields: &[array("options")],
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "prompt-overrides",
        profile: true,
        startup_json_repair: false,
        create_default_fields: &[],
        typed_json_fields: &[],
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "chat-presets",
        profile: true,
        startup_json_repair: true,
        create_default_fields: &["settings", "isDefault", "default", "isActive", "active"],
        typed_json_fields: &[
            object("parameters"),
            object("settings"),
            boolish("isDefault"),
            boolish("default"),
            boolish("isActive"),
            boolish("active"),
        ],
        delete_cleanup: &[DeleteCleanup::ActivateDefaultChatPreset],
    },
    StorageCollectionContract {
        name: "agents",
        profile: true,
        startup_json_repair: true,
        create_default_fields: &["enabled", "credit", "imagePath"],
        typed_json_fields: &[object("settings")],
        delete_cleanup: &[DeleteCleanup::RemoveOwnedMedia],
    },
    StorageCollectionContract {
        name: "agent-runs",
        profile: true,
        startup_json_repair: false,
        create_default_fields: &[],
        typed_json_fields: &[],
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "agent-memory",
        profile: true,
        startup_json_repair: false,
        create_default_fields: &[],
        typed_json_fields: &[],
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "themes",
        profile: true,
        startup_json_repair: false,
        create_default_fields: &[],
        typed_json_fields: &[],
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "extensions",
        profile: true,
        startup_json_repair: false,
        create_default_fields: &[],
        typed_json_fields: &[],
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "plugin-memory",
        profile: true,
        startup_json_repair: false,
        create_default_fields: &[],
        typed_json_fields: &[],
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "extension-data-retention",
        profile: true,
        startup_json_repair: false,
        create_default_fields: &[],
        typed_json_fields: &[],
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "background-jobs",
        profile: false,
        startup_json_repair: false,
        create_default_fields: &[],
        typed_json_fields: &[],
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "memory-capture-jobs",
        profile: true,
        startup_json_repair: false,
        create_default_fields: &[],
        typed_json_fields: &[array("sourceMessageIds"), array("sourceMessages")],
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "story-consolidation-jobs",
        profile: true,
        startup_json_repair: false,
        create_default_fields: &[],
        typed_json_fields: &[
            array("sourceMessageIds"),
            array("sourceEpisodeIds"),
            array("sourceMessages"),
            array("sourceEpisodes"),
        ],
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "memory-maintenance-jobs",
        profile: true,
        startup_json_repair: false,
        create_default_fields: &[],
        typed_json_fields: &[
            object("target"),
            array("recentFingerprints"),
            nullable_object("lastResult"),
        ],
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "canonical-memories",
        profile: true,
        startup_json_repair: false,
        create_default_fields: &[],
        typed_json_fields: &[
            object("scope"),
            object("provenance"),
            array("tags"),
            object("payload"),
        ],
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "memory-knowledge-edges",
        profile: true,
        startup_json_repair: false,
        create_default_fields: &[],
        typed_json_fields: &[object("holder"), array("provenance")],
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "memory-index-rows",
        profile: true,
        startup_json_repair: false,
        create_default_fields: &[],
        // `vector` is intentionally excluded because it is stored as an encoded string.
        typed_json_fields: &[array("lexicalTokens")],
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "music-dj-playlists",
        profile: true,
        startup_json_repair: false,
        create_default_fields: &[],
        typed_json_fields: &[],
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "connections",
        profile: true,
        startup_json_repair: true,
        create_default_fields: &["enabled", "imagePath"],
        typed_json_fields: &[
            nullable_object("defaultParameters"),
            nullable_object("capabilities"),
            nullable_object("providerMetadata"),
            boolish("isDefault"),
            boolish("default"),
            boolish("useForRandom"),
            boolish("defaultForAgents"),
            boolish("useOwnSamplingSettings"),
        ],
        delete_cleanup: &[DeleteCleanup::RemoveOwnedMedia],
    },
    StorageCollectionContract {
        name: "connection-folders",
        profile: true,
        startup_json_repair: false,
        create_default_fields: &["color", "collapsed", "sortOrder", "order"],
        typed_json_fields: &[],
        delete_cleanup: &[DeleteCleanup::ClearConnectionFolder],
    },
    StorageCollectionContract {
        name: "chats",
        profile: true,
        startup_json_repair: true,
        create_default_fields: &["metadata", "gameState", "characterIds"],
        typed_json_fields: &[
            array("characterIds"),
            array("activeLorebookIds"),
            array("activeAgentIds"),
            array("activeToolIds"),
            array("memories"),
            array("notes"),
            nullable_object("metadata"),
            nullable_object("gameState"),
        ],
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "chat-folders",
        profile: true,
        startup_json_repair: false,
        create_default_fields: &["color", "collapsed", "sortOrder", "order"],
        typed_json_fields: &[boolish("collapsed")],
        delete_cleanup: &[DeleteCleanup::ClearChatFolder],
    },
    StorageCollectionContract {
        name: "messages",
        profile: true,
        startup_json_repair: false,
        create_default_fields: &["extra"],
        typed_json_fields: &[
            array("swipes"),
            array("images"),
            array("attachments"),
            nullable_object("extra"),
        ],
        delete_cleanup: &[DeleteCleanup::DeleteMessageTrackerSnapshots],
    },
    StorageCollectionContract {
        name: "deki-sessions",
        profile: true,
        startup_json_repair: true,
        create_default_fields: &[],
        typed_json_fields: &[nullable_object("compaction")],
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "deki-messages",
        profile: true,
        startup_json_repair: true,
        create_default_fields: &[],
        typed_json_fields: &[
            nullable_object("action"),
            nullable_object("actionApplication"),
            array("workspaceTrace"),
            array("workspaceHistory"),
        ],
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "message-swipes",
        profile: true,
        startup_json_repair: true,
        create_default_fields: &[],
        typed_json_fields: &[nullable_object("extra")],
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "custom-tools",
        profile: true,
        startup_json_repair: true,
        create_default_fields: &[],
        typed_json_fields: &[object("parametersSchema")],
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "regex-scripts",
        profile: true,
        startup_json_repair: true,
        create_default_fields: &[],
        typed_json_fields: &[
            array("placement"),
            array("trimStrings"),
            array("targetCharacterIds"),
        ],
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "app-settings",
        profile: true,
        startup_json_repair: false,
        create_default_fields: &[],
        typed_json_fields: &[],
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "gallery",
        profile: true,
        startup_json_repair: false,
        create_default_fields: &[],
        typed_json_fields: &[],
        delete_cleanup: &[DeleteCleanup::RemoveOwnedMedia],
    },
    StorageCollectionContract {
        name: "character-gallery",
        profile: true,
        startup_json_repair: false,
        create_default_fields: &[],
        typed_json_fields: &[],
        delete_cleanup: &[DeleteCleanup::RemoveOwnedMedia],
    },
    StorageCollectionContract {
        name: "persona-gallery",
        profile: true,
        startup_json_repair: false,
        create_default_fields: &[],
        typed_json_fields: &[],
        delete_cleanup: &[DeleteCleanup::RemoveOwnedMedia],
    },
    StorageCollectionContract {
        name: "global-gallery",
        profile: true,
        startup_json_repair: false,
        create_default_fields: &[],
        typed_json_fields: &[],
        delete_cleanup: &[DeleteCleanup::RemoveOwnedMedia],
    },
    StorageCollectionContract {
        name: "gallery-folders",
        profile: true,
        startup_json_repair: false,
        create_default_fields: &[],
        typed_json_fields: &[],
        delete_cleanup: &[DeleteCleanup::ClearGalleryFolder],
    },
    StorageCollectionContract {
        name: "background-metadata",
        profile: true,
        startup_json_repair: false,
        create_default_fields: &[],
        typed_json_fields: &[],
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "sprites",
        profile: true,
        startup_json_repair: false,
        create_default_fields: &[],
        typed_json_fields: &[],
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "knowledge-sources",
        profile: true,
        startup_json_repair: false,
        create_default_fields: &[],
        typed_json_fields: &[],
        delete_cleanup: &[],
    },
    StorageCollectionContract {
        name: "game-state-snapshots",
        profile: true,
        startup_json_repair: true,
        create_default_fields: &[],
        typed_json_fields: &[
            array("presentCharacters"),
            array("recentEvents"),
            nullable_object("playerStats"),
            nullable_object("metadata"),
            nullable_array("personaStats"),
        ],
        delete_cleanup: &[],
    },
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
