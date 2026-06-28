# Video Downloader — Backend

Standalone **Node.js + Express** service that powers the DownloadClip frontend.
It wraps `yt-dlp` + `ffmpeg` to return video metadata and stream downloads, with
**CORS** and **per-IP rate limiting** built in.

> Why a separate backend? `yt-dlp` on serverless/datacenter IPs (Vercel) gets
> bot-blocked by YouTube. Running this on a normal VPS with a residential-ish IP
> avoids most of those blocks and removes the serverless time limits.

## Endpoints

| Method | Path                 | Purpose |
| ------ | -------------------- | ------- |
| `POST` | `/api/download`      | Returns `{ title, author, durationLabel, thumbnail, platform, formats[] }` |
| `GET`  | `/api/download/file` | Streams the chosen format. Query: `url`, `q` (quality), `ext`, `title`, `f` (selector) |
| `GET`  | `/health`            | Liveness probe |

These match the existing frontend exactly — point the frontend at this server
(see "Wiring the frontend" below) and it works unchanged.

## Requirements

- Node.js ≥ 18.17
- `yt-dlp` and `ffmpeg` — auto-resolved in this order:
  1. `YTDLP_PATH` / `FFMPEG_PATH` env vars
  2. bundled `yt-dlp-exec` / `ffmpeg-static` (installed via npm)
  3. system PATH
  4. (Linux, yt-dlp only) latest build downloaded from GitHub to `/tmp`

  On a VPS the most reliable setup is a system `yt-dlp` you can keep updated:
  `python3 -m pip install -U yt-dlp` and `apt install ffmpeg`.

## Setup

```bash
cd Backend
cp .env.example .env      # edit CORS_ORIGIN to your frontend URL
npm install
npm run dev               # http://localhost:4000
```

Production: `npm start` (use a process manager like `pm2` or a systemd unit).

## Configuration (`.env`)

| Var | Default | Notes |
| --- | --- | --- |
| `PORT` | `4000` | |
| `NODE_ENV` | `development` | |
| `CORS_ORIGIN` | `http://localhost:3000` | Comma-separated allow-list, or `*` |
| `RATE_LIMIT_WINDOW_MINUTES` | `15` | |
| `RATE_LIMIT_MAX` | `60` | Requests per IP per window on `/api/*` |
| `YTDLP_PATH` | _(auto)_ | Absolute path override |
| `FFMPEG_PATH` | _(auto)_ | Absolute path override |

## Wiring the frontend

The frontend currently calls `/api/download` on its own origin. To use this
backend instead, set its fetch base URL to this server (e.g. an
`NEXT_PUBLIC_API_BASE` env var) or proxy `/api/*` to it via `next.config` rewrites.

## Quick test

```bash
curl -X POST http://localhost:4000/api/download \
  -H "content-type: application/json" \
  -d '{"url":"https://www.youtube.com/watch?v=dQw4w9WgXcQ"}'
```
