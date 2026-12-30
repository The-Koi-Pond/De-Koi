# Character Card CSS Theming Guide

De-Koi lets character card authors include custom CSS directly inside a card so chats take on a distinct look while staying safe, scoped, and easy for users to control.

## Quick Start

1. Open a character in **Character Editor > Advanced**.
2. Add a `<style>` block inside **Creator Notes**.
3. Save the character and open a chat with **Chat Settings > Card Theming** enabled.

```html
<style>
  @chat-mode conversation {
    [data-card-css] .mari-message-body {
      background: rgba(15, 118, 110, 0.14);
      border: 1px solid rgba(15, 118, 110, 0.35);
      border-radius: 14px;
    }
  }
</style>
```

> **Note on class names:** De-Koi intentionally keeps the `mari-` class prefix (`mari-message`, `mari-typing-indicator`, and related selectors) so existing Marinara character cards work without rewriting their stylesheets.

## How It Works

When a character is active in a chat, De-Koi:

1. Extracts any `<style>` blocks from the card's **Creator Notes**.
2. Sanitizes the CSS to block unsafe URLs, scripts, and global theme overrides.
3. Rewrites and scopes the rules so they only target the chat surface.
4. Injects the resulting stylesheet according to the user's **Chat Settings > Card Theming** mode:

| Mode          | Behavior                                                                                               |
| ------------- | ------------------------------------------------------------------------------------------------------ |
| **Disabled**  | Ignores all character card CSS.                                                                        |
| **Exclusive** | Scopes each character's CSS strictly to that character's own messages and typing indicator.            |
| **Chat**      | Allows card CSS to style the broader chat view, including shared elements and overall chat atmosphere. |

## Mode-Specific CSS (`@chat-mode`)

De-Koi supports two chat presentation modes for card theming: **Roleplay** and **Conversation**. Wrap mode-specific rules inside `@chat-mode` blocks:

```css
/* Shared across both Roleplay and Conversation modes */
[data-card-css] {
  --card-accent: #0f766e;
}

@chat-mode roleplay {
  [data-card-css] .mari-message-assistant {
    border-left: 3px solid var(--card-accent);
    padding-left: 1rem;
  }
}

@chat-mode conversation {
  [data-card-css] .mari-message-body {
    border: 1px solid var(--card-accent);
    border-radius: 12px;
  }
}
```

Key `@chat-mode` behavior:

- Rules placed outside any `@chat-mode` block apply globally in both Roleplay and Conversation modes.
- Standard `@media` queries work inside `@chat-mode` blocks.
- Legacy `@chat-mode game` blocks from older Marinara cards are ignored because De-Koi does not have a Game mode.

## Roleplay Mode Selectors

Use these selectors inside `@chat-mode roleplay` (or globally) to style Roleplay messages and custom regex HTML blocks:

| Selector                  | What It Targets                                                                          |
| ------------------------- | ---------------------------------------------------------------------------------------- |
| `[data-card-css]`         | The scoped root for the card's CSS (character container in Exclusive, chat view in Chat) |
| `:root`, `body`           | Automatically rewritten to the scoped `[data-card-css]` root                             |
| `.mari-message`           | Any message container in the Roleplay feed                                               |
| `.mari-message-narrator`  | Narrator message blocks                                                                  |
| `.mari-message-assistant` | Character / assistant message blocks                                                     |
| `.mari-message-user`      | User message blocks                                                                      |
| `[data-grouped]`          | Consecutive messages grouped under the same speaker                                      |
| Custom classes            | Any custom class names rendered by regex HTML replacements inside message content        |

## Conversation Mode Selectors

Conversation mode renders chat-app style message rows with avatars, metadata, and message bubbles:

| Selector                     | What It Targets                                                       |
| ---------------------------- | --------------------------------------------------------------------- |
| `[data-card-css]`            | The scoped root for the card's CSS                                    |
| `.mari-message-body`         | The message bubble wrapper containing one or more paragraphs          |
| `.mari-message-meta`         | Header row holding the speaker name and timestamp                     |
| `.mari-message-name`         | Speaker display name                                                  |
| `.mari-message-timestamp`    | Message timestamp label                                               |
| `.mari-message-content`      | Inner text/HTML container inside the bubble                           |
| `.mari-message-avatar`       | Outer avatar slot for the message row                                 |
| `.mari-message-avatar > div` | Visual avatar frame (defaults to a `40px` circle)                     |
| `p`, `span`                  | Paragraphs and inline spans inside message content                    |
| `.mari-typing-indicator`     | Typing indicator container when the character is generating a reply   |
| `[data-grouped]`             | Follow-up messages grouped directly beneath a prior message from self |

### Concise Conversation Bubble Example

```css
@chat-mode conversation {
  [data-card-css] .mari-message-body {
    background: rgba(30, 41, 59, 0.72);
    border: 1px solid rgba(148, 163, 184, 0.28);
    border-radius: 16px 16px 16px 4px;
    padding: 0.65rem 0.9rem;
  }

  [data-card-css][data-grouped] .mari-message-body {
    border-radius: 10px 16px 16px 4px;
  }

  [data-card-css] .mari-message-name {
    font-weight: 600;
    letter-spacing: 0.02em;
  }

  [data-card-css] .mari-message-timestamp {
    opacity: 0.7;
    font-size: 0.75rem;
  }
}
```

## Typing Indicator

De-Koi displays typing feedback in two places:

- **Standalone row:** Shown at the bottom of the chat while a new reply is generating.
- **In-bubble indicator:** Shown inside an existing message bubble when regenerating that reply.

### Typing Selectors and Attributes

| Selector / Attribute     | Purpose                                                                      |
| ------------------------ | ---------------------------------------------------------------------------- |
| `.mari-typing-indicator` | Root element of the typing indicator                                         |
| `.mari-typing-dots`      | Wrapper around the animated typing dots                                      |
| `.mari-typing-dots span` | Individual dot elements                                                      |
| `.mari-typing-text`      | Status text label next to the dots                                           |
| `data-typing-name`       | Attribute holding the typing character's name for `content: attr(...)` usage |

### Scoping Distinction

Pay attention to the space (or lack of space) when targeting the typing indicator root versus its children:

- **Target the indicator element itself (no space):** `[data-card-css].mari-typing-indicator`
- **Target descendants inside it (with space):** `[data-card-css] .mari-typing-dots span` and `[data-card-css] .mari-typing-text`

```css
@chat-mode conversation {
  [data-card-css].mari-typing-indicator {
    background: rgba(15, 118, 110, 0.12);
    border: 1px dashed rgba(15, 118, 110, 0.45);
    border-radius: 12px;
    padding: 0.4rem 0.75rem;
  }

  [data-card-css] .mari-typing-dots span {
    background-color: #14b8a6;
  }

  [data-card-css] .mari-typing-text::before {
    content: attr(data-typing-name) " is composing...";
  }
}
```

### Exclusive-Mode Group Chat Behavior

In **Exclusive** mode during group chats, any typing character whose card defines typing indicator CSS is split out into its own standalone typing row, sorted alphabetically by character name, so each card's typing style renders cleanly without colliding with other characters.

## Avatar, Editing, and Multi-Paragraph Notes

- **Reshaping avatars:** `.mari-message-avatar > div` defaults to a `40px` circle. You can override `border-radius`, `border`, `box-shadow`, or dimensions to create rounded squares, frames, or badges.
- **Conversation Avatar setting:** Pair avatar CSS with the Colors tab **Conversation Avatar** option (emoji, sprite, gallery image, or hidden). That setting applies in Conversation mode only.
- **Message editing:** Card CSS is intentionally disabled while a message is in edit mode so custom backgrounds, transforms, or overlays never block text selection or save/cancel controls.
- **Multi-paragraph messages:** A multi-paragraph reply stays wrapped inside a single `.mari-message-body`, with individual `<p>` elements inside `.mari-message-content`. Style `p + p` margins rather than expecting separate bubbles per paragraph.

## Sanitizer Restrictions

De-Koi sanitizes all card CSS before injecting it. Rules or declarations that violate these limits are rewritten or stripped automatically:

| Feature / Construct | Sanitizer Behavior                                                                                                                                                                                                   |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| External `url(...)` | Blocked (`http://`, `https://`, protocol-relative, etc.). Only safe `url(data:...)` values are allowed.                                                                                                              |
| `@font-face`        | External font URLs are stripped. Base64 `data:` font URIs are allowed for `font/*`, `application/font*`, and `application/x-font*` MIME types, and font families are rewritten with a namespaced `mc-font-*` prefix. |
| `@import`           | Blocked completely.                                                                                                                                                                                                  |
| `:has()`            | Blocked completely.                                                                                                                                                                                                  |
| `content` property  | Strips `<` and `>` characters and caps length at 200 characters. `attr()` and `counter()` functions are allowed.                                                                                                     |
| `position: fixed`   | Rewritten to `position: absolute` so cards cannot pin elements over the app chrome.                                                                                                                                  |
| `!important`        | Stripped from declarations.                                                                                                                                                                                          |
| App theme tokens    | Core UI custom properties (`--background`, `--primary`, `--foreground`, `--card`, `--muted`, etc.) are stripped to protect the app shell.                                                                            |

## Exclusive vs. Chat Scope Guidance

- **Exclusive mode** is the safest default for character cards, especially cards used in group chats. Every rule stays anchored to that character's messages and typing indicator, so multiple themed characters can share a chat without fighting over backgrounds or typography.
- **Chat mode** is best for atmospheric or single-character cards that intentionally style the broader chat canvas (for example, styling `.mari-message-narrator`, `.mari-message-user`, or shared typography via `:root`).
- If you design a Chat-mode theme, still keep message-level rules scoped under `[data-card-css]` and documented `.mari-*` classes so the card degrades gracefully when a user prefers **Exclusive** mode.

## Practical Creator Tips

1. **Build for Exclusive mode first:** Make sure the character's bubbles, borders, and typing state look complete in Exclusive mode before adding optional Chat-mode polish.
2. **Split layouts with `@chat-mode`:** Roleplay prose and Conversation bubbles have very different structures; keep their layout rules separated inside `@chat-mode roleplay` and `@chat-mode conversation`.
3. **Favor `rgba()` for light and dark themes:** Translucent fills and borders blend naturally with the user's chosen De-Koi theme instead of clashing with hard-coded solid white or black surfaces.
4. **Keep animations subtle:** Gentle fades, glows, or typing-dot pulses feel responsive without tiring the reader's eyes over long sessions.
5. **Stick to documented selectors:** Target `[data-card-css]`, `[data-grouped]`, `.mari-message*`, and `.mari-typing*` instead of brittle internal utility classes that may change across releases.
6. **Add mobile `@media` rules:** Test narrow widths (for example `@media (max-width: 640px)`) to trim large paddings, margins, or decorative borders on smaller viewports.
7. **Respect layering and usability:** Avoid oversized `z-index` values, clipped `overflow`, or decorative pseudo-elements without `pointer-events: none` that could block message buttons or links.
8. **Style the typing state intentionally:** Matching `.mari-typing-indicator` and `.mari-typing-dots span` to the character's palette makes wait states feel cohesive.
9. **Coordinate avatar framing:** Check how `.mari-message-avatar > div` looks across the Conversation Avatar options (sprite, gallery, emoji, and hidden) so the layout never shifts awkwardly.

## AI Assistant Prompt Template

If you use an AI assistant to draft card CSS for De-Koi, give it the constraints upfront so it generates valid, sanitizer-safe styles on the first try:

```text
Write a De-Koi character card <style> block for Creator Notes with this visual vibe: [describe aesthetic, colors, mood].

Requirements:
- Design for Exclusive mode first, using [data-card-css] scoping.
- Use @chat-mode conversation { ... } for chat-bubble styling and @chat-mode roleplay { ... } for narrative prose styling. Do not use @chat-mode game.
- Only use documented selectors: [data-card-css], [data-grouped], .mari-message, .mari-message-narrator, .mari-message-assistant, .mari-message-user, .mari-message-body, .mari-message-meta, .mari-message-name, .mari-message-timestamp, .mari-message-content, .mari-message-avatar, .mari-message-avatar > div, .mari-typing-indicator, .mari-typing-dots, .mari-typing-dots span, .mari-typing-text.
- For the typing indicator root, use [data-card-css].mari-typing-indicator (no space); for descendants, include a space.
- Follow sanitizer rules: no external url(...), no @import, no :has(), no !important, no position: fixed, no overriding app theme tokens like --background or --primary, and keep any CSS content strings under 200 characters without < or >.
- Use rgba() colors so text stays legible in both light and dark themes.
- Include a responsive @media (max-width: 640px) adjustment for smaller screens.
```

### Testing Checklist

Before sharing a card with custom CSS, verify:

- [ ] **Exclusive mode** renders cleanly in both Roleplay and Conversation modes.
- [ ] **Chat mode** does not obscure toolbars, scrollbars, or message action buttons.
- [ ] **Light and dark themes** maintain readable text contrast.
- [ ] **Grouped messages** (`[data-grouped]`) and multi-paragraph replies space cleanly inside `.mari-message-body`.
- [ ] **Typing indicator** looks right both as a standalone row and during in-bubble regeneration.
- [ ] **Message editing** still feels clean and unblocked (card CSS suspends during edit).
- [ ] **Mobile / narrow viewport** does not cause horizontal overflow or clipped text.

## Complete Multi-Mode Example

```html
<style>
  [data-card-css] {
    --koi-accent: #0f766e;
    --koi-accent-soft: rgba(15, 118, 110, 0.14);
    --koi-border: rgba(20, 184, 166, 0.38);
    --koi-glow: rgba(20, 184, 166, 0.2);
  }

  @chat-mode conversation {
    [data-card-css] .mari-message-body {
      background: var(--koi-accent-soft);
      border: 1px solid var(--koi-border);
      border-radius: 16px 16px 16px 4px;
      padding: 0.7rem 0.95rem;
      box-shadow: 0 2px 10px var(--koi-glow);
    }

    [data-card-css][data-grouped] .mari-message-body {
      border-radius: 8px 16px 16px 4px;
    }

    [data-card-css] .mari-message-meta {
      gap: 0.5rem;
      margin-bottom: 0.25rem;
    }

    [data-card-css] .mari-message-name {
      font-weight: 600;
      letter-spacing: 0.02em;
    }

    [data-card-css] .mari-message-timestamp {
      opacity: 0.68;
      font-size: 0.75rem;
    }

    [data-card-css] .mari-message-content p + p {
      margin-top: 0.55rem;
    }

    [data-card-css] .mari-message-avatar > div {
      border-radius: 12px;
      border: 2px solid var(--koi-border);
      box-shadow: 0 2px 8px var(--koi-glow);
    }

    [data-card-css].mari-typing-indicator {
      background: var(--koi-accent-soft);
      border: 1px dashed var(--koi-border);
      border-radius: 12px;
      padding: 0.4rem 0.75rem;
    }

    [data-card-css] .mari-typing-dots span {
      background-color: var(--koi-accent);
    }

    [data-card-css] .mari-typing-text {
      font-style: italic;
      opacity: 0.85;
    }

    @media (max-width: 640px) {
      [data-card-css] .mari-message-body {
        padding: 0.55rem 0.75rem;
        border-radius: 12px 12px 12px 4px;
      }
    }
  }

  @chat-mode roleplay {
    [data-card-css] .mari-message-assistant {
      background: var(--koi-accent-soft);
      border-left: 3px solid var(--koi-accent);
      border-radius: 0 10px 10px 0;
      padding: 0.85rem 1rem;
    }

    [data-card-css][data-grouped] .mari-message-assistant {
      border-top-right-radius: 4px;
    }

    [data-card-css] .mari-message-narrator {
      font-style: italic;
      opacity: 0.9;
    }

    @media (max-width: 640px) {
      [data-card-css] .mari-message-assistant {
        padding: 0.65rem 0.75rem;
      }
    }
  }
</style>
```
