# Roleplay Scene Coach — short design

Approved in conversation on 2026-12-16.

## Intent

A tutor for the human writer in a roleplay. On request it reads the scene and tells the user how to make their next
reply deeper, so they build the skill themselves. It comments and asks; it never writes their reply.

## Goals

- One button by the roleplay message box ("Coach"). Pressing it shows one card above the box with:
  - **What I see**: one or two sentences on the user's recent writing (e.g. agreeing to everything, short expected
    replies).
  - **Ask yourself**: one question about the user's character (want, conflict, what they hide).
  - **Tie it back**: one open thread, card detail or persona detail from the actual story to pull in. Omitted when
    nothing fits.
  - **Try next**: one concrete thing to try in the next reply, described, not written.
  - An **Another angle** button that asks again for a different take, and a close button.
- Reads the recent transcript weighted toward the user's own messages, the character cards, the persona, and the
  roleplay's open story threads.
- If the message box has a draft, the coach comments on the draft instead of the last sent reply.
- When the scene is going well it says so and names what's working.
- Aims for depth, not less heat. Never scolds or moralises about content.

## Non-goals

- Doesn't draft replies or give lines to paste (the choice buttons already do that).
- Doesn't speak on its own; no per-turn background call.
- Card isn't saved to the chat, isn't shown to the character model, and isn't part of exports.

## Anti-goals

- Spoiling a campaign: the coach reads only what's on the page, never `metadata.roleplayCampaign`'s hidden plan.
- Coaching that reads as a lecture or a content warning.

## Constraints

- Engine logic in `src/engine/modes/roleplay/coach`, React-free; runtime wrapper in `src/shared/api`; UI in
  `src/features/modes/roleplay`.
- One structured model call (`generateStructured`), like the world-tick proposer.
- Model: the Helper Models route `coach` if set, else the chat's own connection (`pickHelperConnection`).

## Approaches

1. **On button press only** (picked): one call when asked, no cost or interruption otherwise.
2. Automatically when it notices a rut: feels more like a tutor, but adds a model call every turn and breaks immersion.
3. A slash command printing advice into the chat: cheapest UI, but the advice would sit in the transcript and leak
   into the character's context.

## Left to the builder

- Exact transcript budget, prompt wording, the button's icon and placement next to the existing input buttons.
- Whether the coach's story context reuses the Continuity Director source loader or a smaller read.
