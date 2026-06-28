import { spawn } from "child_process";
import { Readable } from "stream";
import { join, dirname, basename, extname } from "path";
import { tmpdir } from "os";
import { randomUUID } from "crypto";
import { createReadStream, statSync, unlinkSync, readdirSync } from "fs";
import { isValidUrl } from "../lib/platforms.js";
import { resolveFfmpeg, resolveYtDlp } from "../lib/binaries.js";
import { MIME, buildFilename, friendlyDownloadError } from "../lib/formats.js";
import { isDev } from "../config.js";

// ─── CDN URL extraction ───────────────────────────────────────────────────────
// yt-dlp -g returns direct signed CDN URL(s) without downloading.
//   1 line  → pre-merged stream (proxy straight through)
//   2 lines → separate video + audio (ffmpeg merge on the fly)
async function getDirectUrls(videoUrl, fmtSelector, bin, ffmpegBin) {
  const ffmpegArgs = ffmpegBin ? ["--ffmpeg-location", ffmpegBin] : [];
  const attempts = process.platform === "win32"
    ? [[]]
    : [
        ["--force-ipv4", "--extractor-args", "youtube:player_client=ios,web"],
        ["--force-ipv4", "--extractor-args", "youtube:player_client=web_safari,web"],
        ["--force-ipv4", "--extractor-args", "youtube:player_client=android,web"],
      ];
  let lastError = "";

  for (const linuxArgs of attempts) {
    try {
      return await new Promise((resolve, reject) => {
        let stdout = "";
        let stderr = "";
        const proc = spawn(
          bin,
          [videoUrl, "-g", "-f", fmtSelector, "--no-warnings", "--no-playlist", "--geo-bypass", ...linuxArgs, ...ffmpegArgs],
          { stdio: ["ignore", "pipe", "pipe"] },
        );
        proc.stdout.on("data", (d) => { stdout += d.toString(); });
        proc.stderr.on("data", (d) => { stderr += d.toString(); });
        proc.on("error", reject);
        proc.on("close", (code) => {
          const urls = stdout.trim().split("\n").map((s) => s.trim()).filter(Boolean);
          if (code !== 0 || !urls.length) reject(new Error(stderr.trim() || "yt-dlp -g returned no URLs"));
          else resolve(urls);
        });
        setTimeout(() => { proc.kill(); reject(new Error("yt-dlp -g timed out")); }, 45_000);
      });
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }
  throw new Error(lastError || "yt-dlp -g returned no URLs");
}

// ─── 1-URL: proxy the CDN stream through the server ───────────────────────────
// Forwarding Content-Length lets the browser show genuine 0%→100% progress.
async function proxyCdnStream(res, cdnUrl, mimeType, filename, range) {
  const reqHeaders = { "User-Agent": "Mozilla/5.0 (compatible; VideoDownloader/1.0)" };
  if (range) reqHeaders.Range = range;

  const upstream = await fetch(cdnUrl, { headers: reqHeaders });
  if (!upstream.ok || !upstream.body) throw new Error(`CDN ${upstream.status}`);

  res.status(upstream.status === 206 ? 206 : 200);
  res.setHeader("Content-Type", mimeType);
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Accept-Ranges", "bytes");
  const cl = upstream.headers.get("content-length");
  if (cl) res.setHeader("Content-Length", cl);
  const contentRange = upstream.headers.get("content-range");
  if (contentRange) res.setHeader("Content-Range", contentRange);

  const node = Readable.fromWeb(upstream.body);
  res.on("close", () => node.destroy());
  node.on("error", () => { if (!res.headersSent) res.status(502); res.end(); });
  node.pipe(res);
}

// ─── 2-URL: ffmpeg-merge CDN streams → piped fragmented MP4 ────────────────────
function mergeCdnStreams(res, videoUrl, audioUrl, ffmpegBin, filename) {
  let committed = false;
  const proc = spawn(ffmpegBin, [
    "-i", videoUrl,
    "-i", audioUrl,
    "-c:v", "copy",
    "-c:a", "copy",
    "-movflags", "frag_keyframe+empty_moov+default_base_moof",
    "-f", "mp4",
    "pipe:1",
  ], { stdio: ["ignore", "pipe", "pipe"] });

  const fail = (status, error) => {
    if (committed) return;
    committed = true;
    if (!res.headersSent) res.status(status).json({ error });
  };

  proc.stdout.once("data", (first) => {
    committed = true;
    res.status(200);
    res.setHeader("Content-Type", "video/mp4");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.write(first);
    proc.stdout.pipe(res);
  });

  proc.on("close", (code) => {
    if (!committed) fail(422, `ffmpeg merge failed (${code}).`);
    else res.end();
  });
  proc.on("error", () => fail(500, "ffmpeg unavailable for merge."));
  res.on("close", () => proc.kill("SIGKILL"));
  setTimeout(() => { if (!committed) { proc.kill("SIGKILL"); fail(504, "Merge timed out."); } }, 240_000);
}

// ─── Temp-file fallback (subtitles / mp3 / non-streamable) ─────────────────────
function findOutputFile(tmpBase) {
  const dir = dirname(tmpBase), prefix = basename(tmpBase);
  try {
    const hits = readdirSync(dir)
      .filter((n) => n.startsWith(prefix) && !n.endsWith(".part") &&
        !/\.[a-z]\d{2,}\.[a-z0-9]+$/i.test(n.slice(prefix.length)))
      .map((n) => join(dir, n));
    return hits.find((f) => f.endsWith(".mp4")) ?? hits.find((f) => f.endsWith(".mp3")) ??
           hits.find((f) => f.endsWith(".m4a")) ?? hits.find((f) => f.endsWith(".srt")) ??
           hits.find((f) => f.endsWith(".vtt")) ?? hits[0] ?? null;
  } catch { return null; }
}

function cleanup(tmpBase) {
  const dir = dirname(tmpBase), prefix = basename(tmpBase);
  try {
    readdirSync(dir).filter((n) => n.startsWith(prefix))
      .forEach((n) => { try { unlinkSync(join(dir, n)); } catch { /* ok */ } });
  } catch { /* ok */ }
}

async function handleViaTempFile(res, url, quality, ext, title, bin, ffmpegBin) {
  const tmpBase   = join(tmpdir(), `dlclip_${randomUUID()}`);
  const ffmpeg    = ffmpegBin ? ["--ffmpeg-location", ffmpegBin] : [];
  const linuxArgs = process.platform !== "win32"
    ? ["--force-ipv4", "--extractor-args", "youtube:player_client=ios,web"]
    : [];
  const common = [
    "--no-warnings", "--no-playlist", "--geo-bypass",
    ...linuxArgs,
    "--retries", "3", "--fragment-retries", "3", "--socket-timeout", "30",
    ...ffmpeg,
  ];
  const outPath = `${tmpBase}.%(ext)s`;

  let args;
  if (ext === "mp3") {
    args = [url, "-x", "--audio-format", "mp3", "--audio-quality", "0", ...common, "-o", outPath];
  } else if (ext === "m4a") {
    args = [url, "-f", "bestaudio[ext=m4a]/bestaudio", ...common, "-o", outPath];
  } else if (ext === "srt" || ext === "vtt") {
    args = [url, "--write-subs", "--write-auto-subs", "--sub-lang", "en",
            "--sub-format", ext, "--skip-download", ...common, "-o", outPath];
  } else {
    const h   = quality === "1080p" ? 1080 : quality === "720p" ? 720 : 360;
    const fmt = [`bestvideo[height<=${h}][ext=mp4]+bestaudio[ext=m4a]`,
      `bestvideo[height<=${h}]+bestaudio`, `best[height<=${h}][ext=mp4]`,
      `best[height<=${h}]`, `bestvideo[ext=mp4]+bestaudio[ext=m4a]`,
      `bestvideo+bestaudio`, `best[ext=mp4]`, `best`].join("/");
    args = [url, "-f", fmt, "--merge-output-format", "mp4", ...common, "-o", outPath];
  }

  const { exitCode, stderr, spawnFailed } = await new Promise((resolve) => {
    let out = ""; let done = false;
    const proc = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    proc.stderr.on("data", (d) => { out += d.toString(); });
    proc.stdout.on("data", () => {});
    proc.on("error", (e) => {
      if (done) return; done = true;
      resolve({ exitCode: 1, stderr: out, spawnFailed: e.code === "ENOENT" });
    });
    proc.on("close", (code) => {
      if (done) return; done = true;
      resolve({ exitCode: code, stderr: out, spawnFailed: false });
    });
  });

  const outputFile = findOutputFile(tmpBase);
  if (exitCode !== 0 || !outputFile) {
    cleanup(tmpBase);
    return res.status(422).json({ error: friendlyDownloadError(stderr, spawnFailed) });
  }

  const actualExt = extname(outputFile).slice(1) || ext;
  const filename  = buildFilename(title, quality, actualExt);
  const fileSize  = statSync(outputFile).size;

  res.status(200);
  res.setHeader("Content-Type", MIME[actualExt] ?? "application/octet-stream");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.setHeader("Content-Length", String(fileSize));
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");

  const node = createReadStream(outputFile, { highWaterMark: 256 * 1024 });
  node.on("end",   () => setTimeout(() => cleanup(tmpBase), 2000));
  node.on("error", () => { cleanup(tmpBase); res.end(); });
  res.on("close",  () => { node.destroy(); cleanup(tmpBase); });
  node.pipe(res);
}

// ─── Route handler: GET /api/download/file ────────────────────────────────────
export async function getFile(req, res) {
  const url      = req.query.url   ?? "";
  const quality  = req.query.q     ?? "best";
  const ext      = req.query.ext   ?? "mp4";
  const title    = req.query.title ?? req.query.label ?? "video";
  const selector = req.query.f     ?? "";

  if (!isValidUrl(url)) {
    return res.status(400).json({ error: "Invalid URL parameter." });
  }

  const { bin, source, error: resolveError } = await resolveYtDlp();
  const ffmpegBin = resolveFfmpeg();

  if (isDev) console.log("[download] ext=%s q=%s yt-dlp=%s ffmpeg=%s", ext, quality, source, ffmpegBin ?? "none");

  // Subtitles & MP3 can't stream via CDN proxy — always temp file.
  if (ext === "srt" || ext === "vtt" || ext === "mp3") {
    return handleViaTempFile(res, url, quality, ext, title, bin, ffmpegBin);
  }

  const h = quality === "1080p" ? 1080 : quality === "720p" ? 720 : 360;
  const fmtSelector = selector || (ext === "m4a"
    ? "bestaudio[ext=m4a]/bestaudio"
    : [
        `bestvideo[height<=${h}][ext=mp4]+bestaudio[ext=m4a]`,
        `bestvideo[height<=${h}]+bestaudio`,
        `best[height<=${h}][ext=mp4]`,
        `best[height<=${h}]`,
        `bestvideo[ext=mp4]+bestaudio[ext=m4a]`,
        `bestvideo+bestaudio`,
        `best`,
      ].join("/"));

  try {
    const cdnUrls = await getDirectUrls(url, fmtSelector, bin, ffmpegBin);

    if (cdnUrls.length === 1) {
      return await proxyCdnStream(res, cdnUrls[0], MIME[ext] ?? "video/mp4", buildFilename(title, quality, ext), req.headers.range ?? null);
    }
    if (cdnUrls.length >= 2) {
      if (!ffmpegBin) throw new Error("ffmpeg required for stream merge");
      return mergeCdnStreams(res, cdnUrls[0], cdnUrls[1], ffmpegBin, buildFilename(title, quality, ext));
    }
    throw new Error("yt-dlp -g returned no usable URLs");
  } catch (err) {
    if (isDev) console.warn("[download] direct stream extraction failed:", err);
    else console.error("[download:file] direct stream extraction failed", {
      platform: process.platform, source, resolveError,
      error: err instanceof Error ? err.message : String(err),
    });
    if (!res.headersSent) {
      res.status(422).json({ error: "Could not start a streaming download for this format. Try another quality." });
    }
  }
}
