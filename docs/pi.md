# Raspberry Pi Fast Install And Update

Use the prebuilt De-Koi Pi images. Do not run `cargo build`, `pnpm build`, or
`docker compose build` on the Pi for normal updates.

For Raspberry Pi OS Lite 64-bit installs that should run without Docker, use
the [bare-metal Pi guide](pi-bare-metal.md). That path installs the prebuilt
ARM64 `de-koi-server` binary as a systemd service and serves the web shell from
Caddy or nginx.

## Home LAN Or Tailscale

For a trusted home LAN or Tailscale Pi, run this from the De-Koi repository
root:

```sh
sh scripts/pi-update.sh --trusted-lan
```

That command pulls the public ARM64 images and recreates the containers:

```sh
docker compose -f docker-compose.pi.yml -f docker-compose.pi.trusted-lan.yml pull
docker compose -f docker-compose.pi.yml -f docker-compose.pi.trusted-lan.yml up -d
```

The updater checks the pulled image labels before recreating containers. It uses
the newest successful cooked batch: `de-koi-server` and `de-koi-web` must report
the same `org.opencontainers.image.revision`, and the candidate batch must not
be older than the currently deployed image batch when that current revision is
detectable.

After the replacement containers match the pulled image pair and the health
check succeeds, the updater removes only the exact previous server and web
images when they are untagged and no longer running. It does not run a global
Docker image prune. If that targeted cleanup cannot be proven safe, the update
stays live and the old images are retained with a warning.

For emergency manual recovery only, set `DE_KOI_PI_ALLOW_REVISION=<sha>` to
allow a specific matched image batch. This bypasses the freshness comparison for
that exact candidate revision only; it does not repair mixed running containers
or missing image labels, and it can deploy an older batch if you choose the wrong
SHA.

Set `DE_KOI_PI_EXTRA_COMPOSE_FILES` to a comma-separated list of local override
files when a Pi needs host-specific ports or volumes, such as exposing backend
port `8787` on a trusted Tailscale network.

### ChatGPT And Image Generation Through Local Codex Login

The ChatGPT connection uses the local Codex `auth.json` file instead of an API
key. The Codex Subscription image-generation source also uses the local Codex
CLI and that same login instead of image API billing. The prebuilt Pi server
image includes the Codex CLI; run `codex login` as the host user that owns the
De-Koi install, then mount that host Codex directory into the server container.
This lets De-Koi read the login and persist token refreshes back to the host
after container recreation.

For the default `chai` Pi user, create a local override such as
`docker-compose.pi.local.yml`:

```yaml
services:
  de-koi-server:
    environment:
      CODEX_HOME: /root/.codex
    volumes:
      - /home/chai/.codex:/root/.codex
```

Then include that override when updating:

```sh
DE_KOI_PI_EXTRA_COMPOSE_FILES=docker-compose.pi.local.yml sh scripts/pi-update.sh --trusted-lan
```

For timer-driven updates, keep the same override in `/etc/de-koi/pi-update.env`
so future image updates recreate the container with the Codex auth mount.

In De-Koi, use the ChatGPT connection's **Test Connection** to verify the local
login, **Fetch ChatGPT Models** to confirm live model access, and **Send Test Message** to prove generation for the selected model. For image generation, create an Image Generation connection with Service set to **Codex Subscription**, leave API Key and Base URL blank, then use **Test Image** to verify the Codex CLI image path.

### Claude Through Local Claude Code Login

The Claude Subscription connection runs the Claude Code CLI instead of using an
API key. The prebuilt Pi server image includes the Claude Code CLI; mount a host
directory as its config home so the login survives container recreation. Add
this to the same local override:

```yaml
services:
  de-koi-server:
    environment:
      CLAUDE_CONFIG_DIR: /root/.claude
    volumes:
      - /home/chai/.claude:/root/.claude
```

After the update recreates the container, log in once inside it:

```sh
docker exec -it de-koi-server claude
```

Type `/login`, finish the browser sign-in, then `/exit`. In De-Koi, use the
Claude Subscription connection's **Test Connection** and **Send Test Message**
to prove the login and generation.

Each request runs `claude -p` in a fresh private temp directory with
`--safe-mode` and De-Koi's own system prompt, so Claude Code's instruction files
(CLAUDE.md, AGENTS.md), skills, and hooks never reach your chats. A Claude Code
install older than 2.1.169, the first release with `--safe-mode`, rejects that
option, and the chat fails with an error asking you to run `claude update`.
**Test Connection** checks this ahead of time by running `claude -p` with the
same options and a blank prompt, which uses no tokens.

For timer-driven updates, put the same override setting in the optional systemd
environment file:

```sh
sudo install -d /etc/de-koi
printf 'DE_KOI_PI_EXTRA_COMPOSE_FILES=docker-compose.pi.local.yml\n' | sudo tee /etc/de-koi/pi-update.env
```

Open De-Koi at:

```text
http://<pi-host>:7860/
```

For example:

```text
http://pi:7860/
http://pi.local:7860/
```

If you open De-Koi through a LAN IP, Tailscale IP, or another hostname, add the
exact browser origins to `.env`:

```env
CORS_ORIGINS=http://pi:7860,http://pi.local:7860,http://192.168.1.231:7860,http://100.64.240.39:7860
CSRF_TRUSTED_ORIGINS=http://pi:7860,http://pi.local:7860,http://192.168.1.231:7860,http://100.64.240.39:7860
```

### HTTPS With Tailscale

Phone notifications and voice calls (the microphone) only work on an `https://` page. With the trusted-LAN
install, Tailscale can give the Pi one that only your own Tailscale devices can reach (this is not Funnel).

Once, in the Tailscale admin console, open **DNS** and turn on **MagicDNS** and **HTTPS Certificates**. Then
run this on the Pi from the De-Koi repository root:

```sh
sh scripts/pi-https.sh
```

It turns on `tailscale serve` for port 7860 (asking for `sudo`), adds `https://pi.<tailnet>.ts.net` to
`CORS_ORIGINS` and `CSRF_TRUSTED_ORIGINS` in `.env` (backup in `.env.bak-before-https`), recreates the
containers with `scripts/pi-update.sh --trusted-lan`, and checks the HTTPS page, API and reply runner. It
prints the address when it's done. Running it again changes nothing that's already set, and `tailscale serve`
keeps serving after reboots.

Then, on the phone (signed in to Tailscale):

1. Open the printed `https://` address. On Android Chrome you can use **Add to Home screen**.
2. In **Settings → Appearance**, turn on **Phone notifications** and allow them when the browser asks.
   **Send a test notification** checks the whole path.
3. In a Conversation chat's settings, turn on **Autonomous Messages**. The server's reply runner then sends a
   notification when a character texts first, or when a reply finishes while De-Koi is closed.

The trusted-LAN override sets `TRUSTED_PROXIES` to the Docker range, so the server judges each visitor by the
address the web container passes on rather than blocking `tailscale serve` as an unknown proxy. Leave
`TRUSTED_PROXIES` unset in `.env` to keep that default. To stop serving HTTPS, run
`sh scripts/pi-https.sh --off`.

## Replies That Keep Going

The server image includes a small reply runner. `de-koi-server` starts it next to itself (port 8790 inside the
container) and the web container routes `/runner/` to it. Replies then run on the Pi instead of in the browser
tab, so closing the tab or locking the phone no longer cuts a reply off: it finishes and saves, and reopening
the chat shows it (still streaming if it isn't done). Stop still stops it.

Nothing to configure. If the runner isn't running, De-Koi falls back to running replies in the tab as before. The
runner lets in exactly who the server lets in: it asks `de-koi-server` about each request, so `BASIC_AUTH_USER`/
`BASIC_AUTH_PASS`, `IP_ALLOWLIST`, `TRUSTED_PROXIES`, the trusted-LAN and Tailscale opt-ins and
`CSRF_TRUSTED_ORIGINS` all apply to it too (only `/runner/health` is open). If the server can't answer, the runner
refuses the request. The runner's memory is capped at 512 MB; set `DE_KOI_RUNNER_MAX_OLD_SPACE_MB` on the server
container to change it. Replies keep running in the tab when "review image prompts before sending" or debug mode
is on.

## Spotify In The Music Player

The Music Player can use Spotify as its source (Music Player settings). Sign-in sends you back to a redirect
address that you register in your own Spotify developer app. On a server, the easiest way is to press Connect,
then paste the address the browser ends up on into "Browser couldn't reach the callback?".

To let the server receive the sign-in itself, the page has to be on `https://` (see above). Set
`SPOTIFY_REDIRECT_URI=https://<your address>/spotify/callback` in `.env`, register that exact address in the Spotify
app, and restart the containers. The web container forwards `/spotify/callback` to the server.

## Auto Update Timer

After one manual image update works, install the systemd timer templates:

```sh
sudo cp deploy/pi/systemd/de-koi-pi-update.service /etc/systemd/system/
sudo cp deploy/pi/systemd/de-koi-pi-update.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now de-koi-pi-update.timer
systemctl list-timers de-koi-pi-update.timer
```

The timer checks every 6 hours with a randomized delay. The service uses `flock`
so overlapping updates cannot run.

## Hardened Default

For a hardened default install, skip the LAN-trust override:

```sh
sh scripts/pi-update.sh
```

or:

```sh
docker compose -f docker-compose.pi.yml pull
docker compose -f docker-compose.pi.yml up -d
```

Configure `BASIC_AUTH_USER` and `BASIC_AUTH_PASS`, or `IP_ALLOWLIST`, before
using the hardened default from another device.

## What Makes This Fast

GitHub builds and publishes these ARM64 images:

```text
ghcr.io/the-koi-pond/de-koi-server:prealpha
ghcr.io/the-koi-pond/de-koi-web:prealpha
```

The Pi only pulls images and recreates containers. Source builds are still
available for contributors, but they can take 30-40+ minutes on Pi hardware.

The server image includes a read-only source snapshot at /app, and the Pi
compose file sets DE_KOI_REPO_ROOT=/app so Deki-senpai can inspect current
De-Koi code. If you mount a different checkout into the container, point
DE_KOI_REPO_ROOT at that repository root; it must contain AGENTS.md and
package.json.
