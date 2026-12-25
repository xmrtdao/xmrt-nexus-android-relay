# XMRT Nexus Android Relay

A self-hosted, 24/7-capable relay dashboard for the XMRT DAO / MobileMonero fleet, designed to run on Android under Termux (termux-services / runit).

## What it is

`server.js` is the XMRT-DAO Relay (Exliza-Dev v5 / v10.0.0): an HTTP + WebSocket server exposing fleet-chat, tools, inbox sync, campaign scheduling, and the Nexus dashboard (`/`), listening on `0.0.0.0:8080`.

`supervisor-termux.mjs` is a Termux-specific supervisor that keeps `server.js` (plus `health-server.mjs` on `:8088` and `cron-engine-v2.mjs`) alive via a 30s health-check loop, restarting anything that dies. Run it under `~/.termux/service/xmrt-supervisor/run` (termux-services/runit) so it survives session close and device reboot.

## Authentication

The dashboard (`/`) and API require the `x-api-key` header set to `RELAY_API_KEY` from `.env`.

- Without a valid key: `GET /` returns the sign-in page; API calls return `401/403`.
- With the key: `GET /` returns the Nexus Command & Control Center dashboard.

Set `RELAY_API_KEY` in `.env` (copy `.env.example` → `.env`). Do not commit real secrets.

## Running on Termux (Android)

```bash
# 1. Copy env template and set your key
cp .env.example .env
# edit .env and set RELAY_API_KEY

# 2. Install deps (once)
npm install

# 3. Start the relay
node server.js

# 4. Run under the supervisor (24/7) via termux-services
#   ~/.termux/service/xmrt-supervisor/run  ->  node supervisor-termux.mjs
sv status ~/.termux/service/xmrt-supervisor
curl http://127.0.0.1:8080/health
```

## Endpoints

- `GET /health` — relay health (no auth required)
- `GET /` — Nexus dashboard (requires `x-api-key`)
- `GET /monitor` — service monitor
- `GET /state/<key>` — state lookup
- `GET /cron/status` — cron status
- `GET /tools` — registered tools
- `GET /ollama/chat` — Ollama proxy

## Notes

- `server.js` is intentionally not modified by the auth fix; authentication is driven entirely by `RELAY_API_KEY` from `.env`.
- Do not commit `.env`. Add real keys there only on this device.
- Some optional features (Stripe money tools, Supabase tables, Resend email, libp2p mesh) degrade gracefully when their keys/tables are absent.
