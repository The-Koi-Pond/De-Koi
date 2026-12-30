use super::normalization::string_array;
use serde_json::Value;

const ENTRY_TAG_SIGNALS: &[(&str, &[&str])] = &[
    (
        "location",
        &[
            "city", "town", "village", "forest", "mountain", "river", "cave", "dungeon", "castle",
            "tower", "temple", "tavern", "inn",
        ],
    ),
    (
        "character",
        &[
            "personality",
            "backstory",
            "appearance",
            "motivation",
            "fear",
            "goal",
            "trait",
        ],
    ),
    (
        "item",
        &[
            "sword", "potion", "artifact", "weapon", "armor", "ring", "amulet", "scroll", "tome",
        ],
    ),
    (
        "faction",
        &[
            "guild", "order", "alliance", "faction", "clan", "tribe", "house", "court",
        ],
    ),
    (
        "lore",
        &[
            "history", "legend", "myth", "prophecy", "ancient", "origin", "creation", "divine",
        ],
    ),
    (
        "magic",
        &[
            "spell", "enchant", "ritual", "arcane", "mana", "rune", "conjur", "summon",
        ],
    ),
    (
        "creature",
        &[
            "dragon",
            "beast",
            "monster",
            "demon",
            "undead",
            "spirit",
            "elemental",
            "golem",
        ],
    ),
    (
        "event",
        &[
            "battle",
            "war",
            "festival",
            "ceremony",
            "ritual",
            "tournament",
            "coronation",
        ],
    ),
];

const CATEGORY_SIGNALS: &[(&str, &[&str])] = &[
    (
        "world",
        &[
            "world",
            "realm",
            "kingdom",
            "empire",
            "continent",
            "geography",
            "climate",
            "history",
            "era",
            "age",
            "calendar",
            "religion",
            "magic system",
            "faction",
            "political",
            "economy",
            "trade",
            "war",
            "alliance",
            "treaty",
            "culture",
        ],
    ),
    (
        "character",
        &[
            "personality",
            "backstory",
            "motivation",
            "goal",
            "fear",
            "trait",
            "relationship",
            "family",
            "appearance",
            "outfit",
            "skill",
            "ability",
            "power",
            "weakness",
            "likes",
            "dislikes",
            "occupation",
            "class",
        ],
    ),
    (
        "npc",
        &[
            "shopkeeper",
            "innkeeper",
            "guard",
            "merchant",
            "villager",
            "bartender",
            "noble",
            "servant",
            "priest",
            "soldier",
            "bandit",
            "traveler",
            "stranger",
            "quest giver",
            "companion",
            "ally",
            "enemy",
            "rival",
            "mentor",
        ],
    ),
    (
        "spellbook",
        &[
            "spell",
            "incantation",
            "cantrip",
            "ritual",
            "fireball",
            "heal",
            "magic missile",
            "lightning bolt",
            "summon",
            "enchant",
            "curse",
            "ward",
            "buff",
            "debuff",
            "attack skill",
            "special attack",
            "technique",
            "martial art",
            "combo",
        ],
    ),
];

fn entry_signal_text(entry: &Value) -> String {
    let title = entry
        .get("comment")
        .or_else(|| entry.get("name"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let content = entry.get("content").and_then(Value::as_str).unwrap_or("");
    let keys = string_array(entry.get("key").or_else(|| entry.get("keys"))).join(" ");
    format!("{title} {content} {keys}").to_ascii_lowercase()
}

fn count_signal_matches(text: &str, signals: &[&str]) -> usize {
    signals
        .iter()
        .filter(|signal| text.contains(**signal))
        .count()
}

pub(super) fn detect_entry_tag(entry: &Value) -> String {
    let text = entry_signal_text(entry);
    let mut best_tag = "";
    let mut best_score = 0;

    for (tag, signals) in ENTRY_TAG_SIGNALS {
        let score = count_signal_matches(&text, signals);
        if score > best_score {
            best_score = score;
            best_tag = tag;
        }
    }

    best_tag.to_string()
}

pub(super) fn detect_category(entries: &[Value], name: &str) -> &'static str {
    let mut combined = name.to_ascii_lowercase();
    for entry in entries {
        combined.push(' ');
        combined.push_str(&entry_signal_text(entry));
    }

    let mut best_category = "world";
    let mut best_score = 0;

    for (category, signals) in CATEGORY_SIGNALS {
        let score = count_signal_matches(&combined, signals);
        if score > best_score {
            best_score = score;
            best_category = category;
        }
    }

    best_category
}
