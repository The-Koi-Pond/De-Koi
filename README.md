# De-Koi

**Local-first AI chat, roleplay, and fanfic.** Run it on your desktop, on a Raspberry Pi, or on a server you own, and
open it from your phone. Bring your own model: a hosted API, your Claude or ChatGPT subscription, or a local model
De-Koi downloads and runs for you.

![A roleplay scene in De-Koi: Captain Elias Marr in the chart room of the Halcyon, over a stormy sea painting](docs/screenshots/readme/roleplay.jpg)

> [!IMPORTANT]
> De-Koi is an unofficial project that began as a fork of
> [Marinara Engine](https://github.com/Pasta-Devs/Marinara-Engine) and has
> been substantially reworked since. It is a separate project and is not an
> official Marinara Engine release, support channel, or distribution.
>
> De-Koi is not sponsored by, endorsed by, or released on behalf of Marinara
> Engine, Spicy Marinara, Pasta Devs, or the Marinara Engine project.
>
> De-Koi is licensed under the GNU Affero General Public License version 3.
> See [`LICENSE.txt`](./LICENSE.txt) for the full license and
> [`NOTICE.md`](./NOTICE.md) for fork, attribution, source, and other notices.
>
> If you receive or use a De-Koi binary, installer, Docker image, APK,
> pre-release build, or hosted network service, you should also have access to
> the exact corresponding source code for that version.

## Three ways to write with AI

### Conversation

Text characters the way you text friends. One-on-one or group chats, characters with statuses and schedules who can
message you first, per-character bubble styles, and slash commands.

![A conversation with Wren Hollis, a lighthouse keeper, about tide tables and the weather](docs/screenshots/readme/conversation.png)

### Roleplay

Scene-based roleplay with personas, character portraits and sprites, backgrounds, choices, and lorebooks. For long
campaigns, the Continuity Director plans arcs and beats you approve, and memory recall keeps earlier events in view.

Wisp, one of the starter characters, comes with her own sprites and painted scene backgrounds, so a first roleplay
looks like this with nothing but a text model connected:

![Wisp, a spirit of blue fire, standing in a rainy apartment at midnight as her roleplay opens](docs/screenshots/readme/roleplay-wisp.jpg)

### Fanfic

Request a fic like an AO3 prompt: fandom, ships, rating, tropes, point of view, length. De-Koi can look up the canon
online first, shows you an outline to edit or skip, then writes it chapter by chapter.

| Request it                                                                                                       | Read it                                                                                                            |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| ![The fanfic request form, filled in for a Sherlock Holmes case fic](docs/screenshots/readme/fanfic-request.png) | ![The chapter reader showing "Before the Lamps Are Lit" with its tools](docs/screenshots/readme/fanfic-reader.png) |

Then make it better without starting over: check a chapter for continuity slips and fix them in one tap, keep a story
ledger of who knows what, check that characters sound like themselves, run an editor pass that rewrites only weak
scenes, let the outline re-plan itself after each chapter, rewrite any passage you select, listen to it read aloud,
and save it as HTML or Markdown.

### And around all three

- **Any model.** OpenAI, Anthropic, Google Gemini and Vertex AI, Mistral, Cohere, OpenRouter, NanoGPT, xAI, any
  OpenAI-compatible endpoint, your Claude or ChatGPT subscription, or the built-in local model.
- **Your library.** Characters (imports SillyTavern cards), personas, lorebooks, prompt presets, regex scripts, and a
  gallery, all stored on your machine.
- **Deki-senpai.** A built-in assistant that answers questions about the app and can draft or tidy your library, with
  a preview before anything changes.
- **Voice and images.** Text-to-speech (ElevenLabs, OpenAI, or a local voice) and image generation.
- **Phone-ready.** Host it on a Pi or server and the same chats open on your phone and your PC.

![The same conversation, roleplay, and fic open on a phone-sized screen](docs/screenshots/readme/phone.jpg)

## Get De-Koi

De-Koi is in **beta**. Back up before you install or update ([how](docs/install.md#before-you-update-or-reinstall-back-up)).

| Platform     | Download                                                                                                                   |
| ------------ | -------------------------------------------------------------------------------------------------------------------------- |
| Windows      | `De-Koi_<version>_windows-x64-setup.exe` from the [latest release](https://github.com/The-Koi-Pond/De-Koi/releases/latest) |
| Linux        | `.AppImage` or `.deb` from the same release                                                                                |
| Android      | the signed `.apk` from the same release                                                                                    |
| Raspberry Pi | prebuilt images: [Pi guide](docs/pi.md), or [without Docker](docs/pi-bare-metal.md)                                        |
| VPS / server | the [VDS / VPS guide](docs/vds.md) (web app for your phone and PC, behind HTTPS or a private network)                      |
| macOS        | no build yet; [run from source](#run-from-source)                                                                          |

Step-by-step install, checksum and uninstall help: [Install De-Koi](docs/install.md). Windows and Linux builds update
themselves once you say yes, and every update is signature-checked. On Android, install the new APK over the old one.
The Windows installer isn't Authenticode-signed yet, so SmartScreen warns the first time you install.

## Every feature

This list is generated from the app's in-app Discover guide, so it matches what the app ships. Open a section to see
it.

<!-- features:start (generated from the Discover registry by `pnpm docs:readme-features`; do not edit) -->

<details>
<summary><b>Chat modes</b> (17)</summary>

- **Conversation Mode**: Text characters the way you text friends: one-on-one or group chats, per-character bubble styles, statuses and schedules, characters who can message you first (now and then with a selfie, set per character from never to sometimes), slash commands, editing a text you sent and resending it (your old wording and its reply stay one tap away), translation of messages and drafts (you can cancel it), and guards against repetitive replies. To carry a chat on in person, press Make from this at the top and pick A roleplay: the chat's model writes the story so far into the new roleplay's summaries and opens it on a scene that picks up from your texts, and the two are linked so each knows what happens in the other.
- **Message Reactions**: React to a character's text with a quick tapback (❤️ 😂 😮 😢 👍 👎) from the message's action bar, and characters can react to yours too. Reactions show under the message, and the character sees how its texts landed. Tap your reaction again to take it back.
- **Roleplay Mode**: Long-form story roleplay in the narration style you choose. It steers the AI away from repeating itself, gently corrects replies that act for your character (with a note showing what changed and a way to restore the original), and can translate messages and drafts. Includes character narration, controls to start and end scenes, sprites, backgrounds, lorebooks, trackers, and optional agents. To keep texting a character after a scene, press Make from this at the top (on a phone, the sparkle button or the ⋮ menu) and pick A chat with them: the roleplay's model writes the story so far into the new chat's summaries and has the character text you first, and the two are linked so each knows what happens in the other.
- **Fanfic Mode**: Request a fanfic like an AO3 prompt: fandom, ships, rating, warnings, tropes, point of view, and length, plus character cards and lorebooks from your library as canon notes. De-Koi can look up the canon online first, shows an outline you can edit or skip, then writes it chapter by chapter, each new chapter opening on its own page as it starts. Write all remaining writes every planned chapter left, one after another, in one tap. On a hosted install (like a Raspberry Pi) chapters are written on the server, so they keep going and get saved when your phone locks or you leave the page, and the reader picks the chapter back up when you return. Each new chapter, redo, extra chapter and rewrite with notes is polished automatically (a switch on the request form and in the reader, on by default): prose that sounds AI-written or keeps repeating itself is rewritten, then continuity and in-character checks run and their fixes are applied, all in one new version with the chapter as first written one tap back and a note saying what changed. Steer or rewrite chapters with notes, listen to them read aloud (audio-script fics can play their [SFX] cues as ElevenLabs sound effects), and run quality, continuity, and in-character checks yourself with one-tap fixes. A story ledger of who knows what and per-character voice sheets with real canon lines keep long fics consistent. An editor pass rewrites only the weak scenes, the outline re-plans itself after each chapter and can be edited from the reader (Tools, then Outline, then Edit outline), you can rewrite any passage you select and pick from versions, and local models can ban phrases outright. Switch the fic's model from the reader's Tools between chapters without re-planning, and each chapter shows which model wrote the version you're reading. If the provider cuts a chapter off (a content filter, a restarted reply, a failure, or the length limit) or you stop it mid-write, the text so far is kept as an unfinished chapter that says why, and you can Reset it, Continue it, or keep it as is, with a model change first if you like. After any chapter you can write extra chapters, numbered 2.5, 2.6 and so on, with an optional instruction. They start as side stories that later chapters ignore; tick Canon to let the next chapters build on them, and the next-chapter box shows and lets you switch what it continues from. Every chapter has an AO3-style comments section: leave a comment and the author (the model that wrote the chapter) replies with the request, the outline and the story so far in mind, talking through why the story went that way and offering alternatives and what each would change later. Reply back and forth in threads, redo a reply, and start a new thread for a new topic. When a thread lands on a change, Rewrite chapter with this or Re-plan with this has the author turn it into notes you can edit, then rewrites the chapter as a new version or re-plans the chapters still to come. Comments change nothing until you do that, and they stay out of your chat list. Any chat, roleplay or trance session can become a fic too: press Make from this at the top of the chat or roleplay (or beside a written session's settings) and pick A fic has its model draft a request that retells its story, which opens as a new fic for you to check before anything is written. To keep a story going in play, Make from this above the chapters (A roleplay or chat) or Roleplays and chats (under Tools in the reader) starts a roleplay or a texting chat that picks up after the last chapter, or after any earlier chapter you pick (Picks up after) to branch off and take the story somewhere else: you play your own persona or one of the fic's characters, the story up to there goes into the chat's summary, and characters without a card get one written from the fic. A branch only knows the chapters up to where it starts. Link a fic and any roleplay or chat (both conversions link them for you, except a branch) and each knows what happens in the other: the next chapter works in what happened in the linked chats since the previous chapter, and replies there know where the fic stands. Save it as HTML or Markdown.
- **Trance Mode**: A text hypnosis session in a character's voice, with no back-and-forth chat. Pick the character and say how you feel today: tap any feelings that fit (calm, stressed, sad, lonely, numb and more), add your own words with Something else, or skip it. Then choose how much you want to decide. Just put me under picks a gentle session for you (about 10 minutes, or 20 minutes drifting to sleep late at night) and starts writing. Help me choose shows three session ideas, each with what it is, its settings and its first few lines in the character's voice; write one as it is, or Tweak it to adjust it. I'll build it lets you pick the type (Gentle, Erotic or Kinky), category (Relax, Sleep, Fantasy, Transformation or Effect), features (Fractionation, Amnesia, Obedience, Arousal, Orgasm), length (5 to 30 minutes), ending (wake up or drift to sleep) and your own idea, with Preview to read a taste of exactly those settings before anything is written. A session picked from an idea or preview opens with the lines you saw. Before you start, pick a background (Drift: soft colour clouds; Breathe: a glow that swells and settles at a slow breathing pace; Spiral: a faint, slowly turning spiral; or Plain) whose colours deepen as you go under and brighten as you wake, a sound underneath (Picked for you from the session's own words, or Rain, Waves, Wind, Chimes, Soft synth, Binaural for headphones, or Off, with a volume; made on the device, so it's free and works offline, and a button at the top of the session names it and turns it off), whether lines wait for you (I press) or move on by themselves at a slow reading pace (On its own, with Pause and press-to-skip; the screen stays on while they do, and can sleep again once you pause or finish), whether the button says quiet words (Go on, Okay, Next; the default) or affirming ones (Yes..., Feels nice), and whether to have it read to you: Read along speaks each line as it appears, Eyes closed speaks each line and moves on by itself so you can close your eyes and listen. Read-aloud uses your Text to Speech voice (ElevenLabs or another provider in Connections), the character's own voice when one is assigned, and keeps spoken lines on the device so replays are free; the session page points you to set one up if you haven't. When the character has colours set (name, dialogue and box colours in their card's Colors tab), the session takes them on: the background is built from their colours, the words appear in their dialogue colour (lightened only if needed to stay readable) and their name sits above each line in their name colour, so it reads as them talking to you even without a voice; the ways out keep their own calm colours. The script is written in the character's own voice, and each session picks a different way in (breath, a countdown, a place from their world, the hands and more), a different way of going deeper and a different slice of their world (one place, one object, a habit of theirs, just the hour, or their voice alone) instead of reciting their description. New sessions steer clear of the settings, images and phrases of your last few with that character. The whole session is written at once, then shown one large line at a time: press the button under each line or Space to go on. "I need out" is always at the top, dimmed so it doesn't catch your eye until the pointer comes near (it always works, and Escape opens it): wake gently with a short count up, a calm exit if something upset you, or just stop. Afterwards say how you feel (1 to 10), whether you're fully awake (if not, it walks you back up), and what worked. Play a session again, write a new one with the same settings, or change them. Share saves a written session as a .trance.json file (the script, its settings and the guide's name, never how you said you felt or your past runs); a friend opens it with Open a shared trance on a new Trance session and plays it with no model call. If their library has a card with the same name, it becomes the guide, voice included. Any chat, roleplay or fic can become a trance too: press Make from this at the top of the chat or roleplay (on a phone, the sparkle button or the ⋮ menu) or above a fic's chapters and pick A trance, or start a new Trance session and use Start from one of your chats. Its model suggests three sessions drawn from what happened there, in the voice of the character you pick to guide it, each saying what it draws on (a place, what they call you, a moment you share). A new session opens on those ideas; say how you feel, then write one, tweak it, or build your own, and Help me choose and Preview keep drawing on the same chat. What a session draws on stays out of shared files. It works the other way too: once a session is written, Make from this (beside Change settings) lets you Talk it over with your guide, a texting chat where they check in on how it went with the session in its memory, or turn the session into A fic.
- **Message Search**: Find anything you or a character said in any Conversation or Roleplay chat. Type in the sidebar search, switch to Messages, and tap a result to open that chat right at the message, even if it was hundreds of messages ago.
- **Roleplay workflow profiles**: Choose a setup for your roleplay: Simple Roleplay for a short or casual chat, Long-Running Story for a campaign across scenes or sessions, Cinematic Roleplay when visuals matter, or Local Helpers once your local model is ready. Before applying one, you see what it adds and how many extra model calls it makes. Your main writing connection stays as it is.
- **Roleplay Context Panels**: Use roleplay helper panels for author notes, context injections, active world info, sprites, and HUD state.
- **Roleplay Continuity Director**: Plans a long roleplay as a story: arcs, open threads, and upcoming beats you can see. Apply and confirm the Long-Running Story profile to turn it on. If that newly turns on the Director and there's no saved plan yet, it makes one extra planning call to your model right away; after that it makes one more in the background every 10 replies, without holding up the chat. New beats stay proposed until you approve them, and a badge shows when some are waiting. The Director only plans: your writer model still writes, and your character's choices stay yours.
- **Let time pass**: Skip ahead in a Roleplay chat and see what the world got up to. Say how much time passes, optionally steer it, and your chat's model suggests a few things that happened off-screen. Nothing changes until you review each suggestion: accept, edit, put off for later, or reject it, and add your own. Applying adds one narrator message with the time skip and the events you accepted, so the next reply picks up from there. Suggestions that decide anything for your character are left out. When a formal scene ends, or your own message skips ahead ("Three days later..."), a small bar offers to let time pass; offers cost no model call, you can turn them off per chat, and nothing happens until you review. It makes one model call per suggestion round and never runs on its own.
- **Scene coach**: A writing coach for you, not the characters. Press Coach by the Roleplay message box and it reads the scene and your recent replies, then tells you its thoughts in a few plain sentences, like a person who just read your scene. A chip says how much it thinks your reply needs changing (Nothing to fix, Small tweak or Worth fixing): when nothing needs fixing it says what's working and leaves it there, otherwise it names what it notices and one thing to try or think about. With text in the box, it comments on that draft before you send it. Tell your coach what you want from it, per chat: "critique like Ernest Hemingway", "help me write better sex scenes", "I just want to have more fun", "keep it realistic". It never writes your reply, aims for depth rather than less heat, and says so when your writing is already working. Another take asks again for a different angle. The coach's note is never saved to the chat or shown to the character's model, never reads a campaign's hidden plan, and makes one model call per press (the Scene coach Helper Models route, else the chat's own connection).
- **Flesh it out**: For when you're on your phone, tired, or too into the scene to write much. Type a quick sketch of your next Roleplay reply ("kiss him, pull his hair") and press Flesh it out: your sketch becomes the fuller reply you'd have written, in your own style, right in the message box for you to edit before you send. It keeps every action, line and choice you sketched, adds only the how (body language, senses, your character's thoughts), never acts or speaks for other characters, and doesn't tone the scene down. Undo brings your sketch back, and if you change the box while it's writing it leaves your text alone. Unlike Impersonate, nothing is sent until you send it. One model call per press (the Flesh it out Helper Models route, else the chat's own connection); it never reads a campaign's hidden plan.
- **Roleplay campaigns**: Say what you're in the mood for and play a pre-planned campaign without directing it. De-Koi asks at most three spoiler-free questions (how spicy, anything off the table, how long, teaser or blind), then plans it like a published adventure: a hidden truth, a cast that wants things, situations with real choices, clues, consequences that come back and several endings. Pick your own characters to star in it (they play themselves, exactly as their cards are written) and your own lorebooks for its world, or let it cast everything. It writes a lorebook of world facts and the opening (plus a narrator card when you didn't pick characters), and opens a Roleplay chat. Each reply sees only the current situation and the campaign's table rules; after each reply a short extra call keeps the game master's notes (what changed, what's owed, how the next reply should pace), and when you go somewhere unplanned the unplayed part of the plan is rewritten around you. Don't like where a plot is going? Swipe a reply away and the redo leaves out what the game master was pushing; swipe the same thing away again, or name it under Not interested in (in the campaign panel), and it's dropped from the story and the plan. Behind the screen shows the whole plan behind a spoiler warning. Building takes a few minutes. Setup lets you plan on a different model than the one that writes the replies (Planning model and Message model), each with its own reasoning effort, plus the replies' verbosity; planning and the notes can also get their own models in Connections > Helper Models.
- **Combat encounters**: Play out a fight from a Roleplay chat in its own window, turn by turn. Your chat's model sets up the enemies and your party from the scene, your persona and characters, and an optional spellbook lorebook. Each round you pick an attack or item and a target, or describe what you do; the model then has every enemy and ally act and narrates the round. HP bars, status effects and a combat log keep track. The fight ends when one side is down, when you flee or win by the model's call, or when you conclude it early, and then one summary of the whole fight is added to the chat. Nothing in the chat changes until then. It makes one model call to set up, one per round and one for the summary, all on the chat's connection unless you pick one for Encounters in Connections > Helper Models.
- **Scene sound**: Roleplay scenes can play a quiet background loop that fits where you are (rain, a tavern, the sea, a forest, a carnival at night) and one sound effect for a clear event in a reply, like a door slamming, thunder or breaking glass. The ambience changes when the scene moves, not on every reply, and an effect never plays twice in a row. The scene comes from World State, or from the scene text when a chat has none, with no extra model call. A reply that writes its own [SFX: ...] line plays that sound. Sounds are made by ElevenLabs the first time they're needed (it uses your ElevenLabs credits, shown in Settings before you turn it on), then kept on the device and replay free. Off by default, with separate ambience and effect volumes. If the browser holds sound back, as phones do until you tap, a bar above the message box says so and starts it in one tap.
- **Wisp, the starter that comes with art**: When your character library is empty, new Roleplay setup offers ready-made starter characters. Wisp, a proud spirit of blue fire trapped in an old lantern, comes with her own art: an avatar, twelve expression sprites and three painted scene backgrounds. A new Roleplay with her opens in your apartment with her sprite on screen, the background moves to the midnight back street and the Lantern Market as the story gets there, and her sprite changes with her mood. It all works with just a text model connected; no image connection needed. The Expression agent is switched on for that chat and runs on the chat's own model; the background changes need no model call. Pick your own background and it stays. Characters you make can do the same by listing scene backgrounds on their card.
- **Character Web Research**: Let characters look things up on the public web when they need current facts. The research can stay in the background or show up as in-character narration; De-Koi asks your permission first and lists the sources, collapsed, at the end.

</details>

<details>
<summary><b>Getting started</b> (3)</summary>

- **Connections**: Configure and organize model providers, API keys, local endpoints, managed Local Model setup, subscription image generation, voice providers, separate chat, agent, and Illustrator defaults, and per-chat vision connections for image input. New to AI apps? Log in with OpenRouter: De-Koi saves the key for you and starts on a free model.
- **Imports**: Bring in characters, personas, lorebooks, presets, SillyTavern data, and Marinara profile exports.
- **Backups And Profile Export**: Create managed backups, download backup files, export a native profile JSON, and restore data through profile import.

</details>

<details>
<summary><b>Library</b> (9)</summary>

- **Characters**: Create, import, group, and edit character cards, with version history and per-character memories. Imported cards, including SillyTavern folder imports, get a quick check for garbled text, name labels in greetings, old Claude 2 scaffolding and stock AI phrases, each with a previewed Fix it; Check my cards runs it on cards you already have. Export Character Card V3 JSON or CHARX packages with avatar, banner, and sprites, or De-Koi's own format with cleaned-up memories if you want them. Choose whether a character remembers across chats, generate missing card fields, and set a public profile and music taste (shown as what they're listening to, with songs you can play). When a card is thin, De-Koi quietly infers a few tendencies from how the character actually behaves in chats; what you wrote always wins.
- **Improved Opening Alternatives**: Generate one reviewable opening alternative that preserves the original first message, user agency, card premise, formatting, and macros until you explicitly save it as an alternate greeting.
- **Conversation Avatar**: Override a character's avatar in Conversation mode — show an emoji, one of its sprites, a gallery image, or hide it entirely.
- **Personas**: Manage who you play as, including persona descriptions, avatars, and groups that chats can use for context.
- **Lorebooks**: Store, organize, test, and inspect world info, setting details, rules, backstory, and keyword-triggered context assigned to chats, characters, or personas.
- **Prompt Presets**: Control how prompts are built for different chat styles: sections, variables, generation settings, and where each piece of context comes from.
- **Bot Browser**: Browse downloadable character cards and related community resources from inside De-Koi.
- **Character Gallery**: Store and review character-specific images separately from chat gallery images and generated scene attachments.
- **Gallery**: Keep a profile-wide image library organized into folders, reusable across the whole app and independent of any chat.

</details>

<details>
<summary><b>Agents</b> (2)</summary>

- **Agents**: Optional helpers that run alongside your chats: track the state of the world, review or write lorebooks, create images, or run your own custom behavior. Turn each one on or off everywhere, rename it, edit its credits, and import or export it.
- **Trackers**: Keep track of the world, your persona, characters, quests, or anything custom. Trackers show that state alongside your Roleplay chats.

</details>

<details>
<summary><b>Media</b> (5)</summary>

- **Text-to-Speech**: Configure voice providers and let chats, narration, or characters speak with assigned voices. With ElevenLabs, a character's voice can also get a tag like "strong Russian accent" that is sent before every sentence it speaks, to keep an accent or delivery the voice alone loses. If the character's card names an accent ("speaks with a thick Scottish accent"), that tag is used automatically unless you type your own or none. Replay any message with its speaker button, in Conversation and Roleplay.
- **Voice Notes**: Now and then a Conversation character sends a reply, or a text they send first, as a short voice message in their Text to Speech voice: a play button with its length and the words behind Show transcript. Each one is made once and kept with the chat, so it replays without a new request, goes into backups and is deleted with the chat. Set per character from never to sometimes (rare by default); at most one photo or voice note until you reply when they text first. Notifications say "sent a voice message" without the words.
- **Voice Calls And Voice Input**: Call a Conversation character: talk, and they answer out loud in their Text to Speech voice, hands-free, with every turn kept in the chat as texts. With provider transcription (OpenAI Whisper or ElevenLabs Scribe, also used by the mic button) you can talk over them to cut in; the desktop app needs it for calls. A character with expression sprites reacts on the call: listening, thinking, the mood of what they say, startled when you cut in. While they think up a reply they sometimes make a short sound like "Hmm…" in their own voice, never while you're talking (Connections > Text to Speech > Voice Call Sounds turns it off). With an ElevenLabs Eleven v3 or v4 voice they can sigh, laugh or whisper a line instead of just saying it. A mic light shows whenever the microphone is on and where your voice is sent. Needs microphone access, so hosted installs need an https:// address.
- **Image Generation**: Set up and test image connections, including image generation with a Codex Subscription, plus style profiles for selfies, sprites, backgrounds, tracker portraits, and scene illustrations. Selfies can be sent with the character's full-body sprite (or avatar) so they look like that character, and each character's Selfie look, outfit, headwear and avoid tags (on the Appearance tab) keep them on model; the outfit steps aside when a selfie asks for something else, like shirtless or in pajamas, and headwear comes off when the moment calls for it. A character can also have their own Selfie connection there, so in a group chat each one's selfies use their own setup. A ComfyUI, AUTOMATIC1111 or NovelAI connection can set its own selfie Prompt wording (Tags for anime models, which draw long sentences as text in the picture).
- **Music Player**: Turn on the Music Player module and it picks music that fits the roleplay scene, with a Fresh Pick button for a new track. It plays from YouTube, or from your Spotify account (Liked Songs, a playlist, an artist, or anything) once you connect it. Each character's Music Taste adds songs to their profile that you can play yourself.

</details>

<details>
<summary><b>Settings</b> (10)</summary>

- **Settings**: Global controls for appearance, chat behavior, sound preferences, imports, themes, extensions, backups, updates, and advanced runtime options.
- **Privacy And Data Controls**: Review how De-Koi stores and sends data, export or back up your library, erase selected categories, or perform a typed-confirmation complete wipe of De-Koi-managed data.
- **Health And Diagnostics**: Check that setup is complete and everything is working: the local model, your providers, storage, and recent errors. Copy a troubleshooting report with private details removed.
- **Notification Sounds**: Choose the Frog default, the Legacy ding, or a small custom audio file for local chat alerts.
- **Phone Notifications**: On a hosted De-Koi (like a Raspberry Pi), get a notification on your phone or computer when a character texts you first or a reply finishes while De-Koi is closed. Characters can text first even with no tab open. Needs De-Koi on an https:// address. Message text is never included.
- **Modules**: Enable or disable bundled modules like ME Notes and Music Player without importing custom extension files.
- **Extensions**: Install CSS, JavaScript, or package manifest extensions, then enable, disable, and manage local behavior without editing core source.
- **Extension Device Access**: Before an extension runs, check that it's compatible and see what it asks for, then turn on its CSS or trusted page-level JavaScript on this device and this De-Koi install only.
- **Themes, Fonts, And Backgrounds**: Customize visual themes, custom CSS themes, fonts, chat backgrounds, gradient styling, and mode-specific appearance.
- **Custom Font Upload**: Install your own fonts (TTF, OTF, WOFF, or WOFF2) from Settings. On a self-hosted server you upload the file; in the desktop app you can also open the fonts folder.

</details>

<details>
<summary><b>Advanced</b> (13)</summary>

- **Regex Scripts**: Manage SillyTavern-style find/replace scripts that change what you see, what the AI reads, or both.
- **Slash Commands**: Type / in the chat input to see command autocomplete for actions such as help, dice rolls, reminders, guided replies, response amendments, private scene illustration guidance, and impersonation.
- **Discord Mirror**: Mirror chat messages into a Discord channel through a webhook while keeping character names and narration labels readable.
- **Inline Model Reasoning**: Optionally show reasoning returned by the model in a separate collapsible panel beneath character replies while keeping final answers primary.
- **Recommended Generation Profiles**: Let De-Koi choose stable generation and prompt-budget settings for each chat mode and model, or switch to explicit Custom values. A connection's Use my own sampling settings switch keeps its own and its preset's values instead.
- **Helper Models**: Send background helper work to its own model, such as a cheaper or local one, while replies stay on each chat's connection. One button, Use the cheaper model, copies a connection onto its small model (Claude Haiku, Gemini Flash or a GPT mini) and sends every helper without a model to it. Or pick a connection for memory (search words before each reply, which only run once memory has a connection here, saving, checking, cleanup), summaries (story recaps, daily chat summaries, Summarize chat), the habit check, the judge a fanfic quality check starts on, the group responder (who answers in a group chat), Conversation status blurbs and schedules, character reads (how a thin Roleplay card acts), fanfic planning (research, outline, voice sheets, outline updates), fanfic checks (story ledger, continuity and voice checks, editor pass), Roleplay combat encounters (setup, each turn, the fight summary), Roleplay campaigns (campaign planning and campaign notes), Scene coach, and Flesh it out; fanfic chapters stay on the fic's connection. Tick Keep on my device on any helper and it only runs on a connection on this device or network, never anywhere else. Each helper shows which connection it uses right now and where it last ran and why (also shown in the fanfic panels), and a helper set to a missing connection stops with a clear message instead of quietly using another.
- **Prompt Overrides**: Customize selected prompt templates for specialized generation behavior without editing core source.
- **Quick Replies**: Optional input actions for posting without generation, guiding a reply, impersonating a character, or saving custom slash-command buttons from mode input toolbars.
- **Chat Settings Presets**: Save, apply, import, export, rename, and delete reusable chat settings bundles for repeated chat setups.
- **Prompt Inspector**: Inspect advanced prompt details including budget estimates, context attribution, section token counts, warnings, assembled prompt sections, roles, variables, generation parameters, and replay details before or after generation.
- **Swipes And Rerolls**: Move between alternate generations, regenerate replies, amend the latest response with a targeted instruction, and optionally use your draft as guidance for the next retry. In a texting chat, the send button with an empty box retries after your unanswered message and becomes Keep going after a character's text, asking them for another one.
- **Message Moment Actions**: Start from a chat message and route it to continuity actions, including remembering the beat in chat summaries, or drafting lorebook entries. Use the brain action for Remember this, the adjacent branch action for branching, and the paintbrush to illustrate that exact message.
- **Chat Continuity Overview**: See what your characters will remember, and manually add your own memories: chat-local ones in the Memory Console, or character-wide ones in the Character Editor. "Who knows this?" decides which characters, personas, or groups may use a memory in Roleplay; facts about the world never count as a character knowing them. In Roleplay, De-Koi also groups the story into episodes and four-episode arcs in the background, each linked to its source, which you can inspect, edit, regenerate, pin, or retry, or build for a story you already have. De-Koi automatically rejects low-value memories and quietly combines or removes stored ones in the background (automatic memory hygiene); pinned, edited, and hand-written memories follow the same rules, and you can undo the latest cleanup. Repair from chat history rebuilds automatic memories without AI. The Memory Console's capture log shows, per chat, how many replies were checked, what was saved, and why each other memory was not (failed the fact check, judged not worth remembering, and so on); a reply whose memories were all skipped says "nothing saved" with the reasons. When you delete a chat, choose whether memories learned only from it go too. It keeps speaker-labeled exchanges, and matching memories are ranked by relevance next to summaries, world info, and trackers. Before each reply, a quick helper model lists the words your message is likely about, so a question that shares no words with a saved memory can still find it (it runs on the Memory helper and is skipped on Claude Subscription, which is too slow for it).

</details>

<details>
<summary><b>Help</b> (5)</summary>

- **Help Hub**: A central Help surface for diagnostics, bug reports, onboarding replay, the shortcut reference, and About De-Koi: the app version, the project notice, the licence and source links, and credits.
- **Show Me Around**: Replay the short five-step orientation tour for Chats, workspace navigation, and the main workspace. Use the readiness checklist to resume setup without changing your library or settings.
- **Report A Bug**: Copy a short support report and open the configured GitHub issue form.
- **Deki-senpai**: Deki-senpai, De-Koi's built-in assistant. Ask about the app or its code, have it draft characters and other library items, or let it edit and tidy your library. Every change waits for your approval, with a preview that lists everything a delete would also remove or change. Watch it work step by step and stop it at any time, review the memories it can see, and come back to its sessions later, separate from your chats.
- **Customization Safe Mode**: Recover from a broken theme or extension without loading customizations by opening De-Koi with ?safe-mode=customizations.

</details>

<!-- features:end -->

## Run from source

You need Node.js, pnpm, the Rust stable toolchain, and the
[Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your operating system. Then:

```sh
pnpm install
pnpm tauri dev
```

That opens the desktop app. `pnpm dev` runs only the web interface (some desktop-only features are unavailable there),
and `pnpm tauri build` builds an installer.

<details>
<summary><b>Arch-family Linux setup and WebKit troubleshooting</b></summary>

On CachyOS, Arch, Manjaro, EndeavourOS, and other Arch-family systems:

```sh
sudo pacman -Syu
sudo pacman -S --needed git nodejs pnpm rustup webkit2gtk-4.1 base-devel curl wget file openssl appmenu-gtk-module libappindicator-gtk3 librsvg xdotool
rustup default stable
```

If the Linux window opens blank, crashes, or has WebKit/GPU rendering trouble, disable WebKit's DMA-BUF renderer:

```sh
WEBKIT_DISABLE_DMABUF_RENDERER=1 pnpm tauri dev
```

On Wayland, also try forcing the GTK backend to X11 for that run:

```sh
GDK_BACKEND=x11 WEBKIT_DISABLE_DMABUF_RENDERER=1 pnpm tauri dev
```

As a browser-only fallback, run the web interface and the Rust runtime in two terminals, then open the Vite URL in
Firefox:

```sh
pnpm dev
cargo run --manifest-path src-tauri/Cargo.toml --bin de-koi-server
```

The web interface opens at `http://127.0.0.1:1420/`. Set Settings > Advanced > Remote Runtime URL to
`http://127.0.0.1:8787`.

</details>

<details>
<summary><b>Track <code>main</code> on Windows</b></summary>

```powershell
.\start-main.cmd
```

This launcher fetches `origin/main`, rebuilds when the checkout changed, and starts the desktop app. See
[Source Main-Channel Launcher](docs/source-main-launcher.md) for shortcut setup, options, and risk notes.

</details>

## Self-hosting

<details>
<summary><b>Optional remote runtime</b></summary>

De-Koi includes an optional Rust API runtime for advanced local or self-hosted setups. It does not serve the
interface on its own.

```sh
cargo run --manifest-path src-tauri/Cargo.toml --bin de-koi-server
```

It listens on `http://127.0.0.1:8787` by default and refuses non-loopback clients unless you configure access control
(basic auth, an IP allowlist, or another trusted private-network opt-in). See the
[run and build guide](./docs/developer/run-build.html) for Docker, CORS, CSRF, proxy, and data-directory details.

</details>

<details>
<summary><b>VDS / VPS Pre-Alpha Web Shell</b></summary>

VDS/VPS users can run the same web-app plus Rust-runtime container pair on a normal self-hosted server: one trusted
personal instance you open from your phone and PC against the same data. Start with the
[VDS fast install and update guide](docs/vds.md). It covers multi-arch pre-alpha images, reverse-proxy HTTPS,
Tailscale/VPN use, auth, and why port `8787` should stay private behind the web container.

</details>

<details>
<summary><b>Raspberry Pi</b></summary>

Use the prebuilt Pi container images instead of building on the Pi. The shortest path is the
[Pi fast install and update guide](docs/pi.md). For Raspberry Pi OS Lite without Docker, use the
[bare-metal Pi guide](docs/pi-bare-metal.md).

Start or update a trusted home LAN or Tailscale Pi from the repository root:

```sh
sh scripts/pi-update.sh --trusted-lan
```

Or start the hardened default web app and update it later:

```sh
docker compose -f docker-compose.pi.yml up -d
docker compose -f docker-compose.pi.yml pull
docker compose -f docker-compose.pi.yml up -d
curl -I http://127.0.0.1:7860/
```

Only the web container is exposed, on port `7860`; the Rust runtime stays private on the Docker network behind nginx.

</details>

<details>
<summary><b>Local network prompts</b></summary>

Some operating systems ask whether De-Koi can reach devices on your local network. De-Koi uses that only for opt-in
local workflows: local model servers, image tools, OAuth callbacks, or a self-hosted runtime. If you
use none of those, you can deny the prompt and still use ordinary hosted providers.

</details>

## For contributors

Developer docs are static HTML under [`docs/developer`](./docs/developer/index.html); `pnpm docs:dev` serves them at
`http://127.0.0.1:4174/`. Good starting points: [architecture](./docs/developer/architecture.html),
[module ownership](./docs/developer/modules.html), [extensions](./docs/developer/extensions.html), and the
[storage schema](./docs/database-schema.md).

Before a pull request, run `pnpm check` (types, architecture, security/storage/docs/discovery policy, script tests,
Rust check, and unused-code check), along with `pnpm lint`, `pnpm format:check`, and `pnpm test`. Rust changes also
need `cargo fmt` and `cargo clippy`. When you add or change a feature, update the Discover registry in
`src/features/shell/discovery/discovery-entries.json` and run `pnpm docs:readme-features` so this page stays current.
The screenshots above come from `pnpm docs:readme-screenshots`; see [screenshot guidance](docs/screenshot-guidance.md).
