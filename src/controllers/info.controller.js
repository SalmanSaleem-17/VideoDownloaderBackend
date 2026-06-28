import { spawn } from "child_process";
import { detectPlatform, isValidUrl } from "../lib/platforms.js";
import { resolveFfmpeg, resolveYtDlp } from "../lib/binaries.js";
import {
  formatsFor,
  fmtDuration,
  extractYouTubeId,
  friendlyInfoError,
} from "../lib/formats.js";

// On non-Windows hosts (datacenter IPs) YouTube blocks plain web requests, so
// we rotate through a few extractor client profiles.
function ytdlpClientArgs(attempt) {
  if (process.platform === "win32") return [];
  const clients = [
    "youtube:player_client=ios,web",
    "youtube:player_client=web_safari,web",
    "youtube:player_client=android,web",
  ];
  return ["--force-ipv4", "--extractor-args", clients[attempt] ?? clients[0]];
}

function fetchVideoInfoOnce(url, attempt) {
  return new Promise((resolve) => {
    const ffmpegBin = resolveFfmpeg();
    resolveYtDlp()
      .then(({ bin, source, error: resolveError }) => {
        const args = [url, "--dump-json", "--no-warnings", "--no-playlist"];
        if (process.platform !== "win32") args.push(...ytdlpClientArgs(attempt));
        if (ffmpegBin) args.push("--ffmpeg-location", ffmpegBin);

        const proc = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
        let stdout = "";
        let stderr = "";
        proc.stdout.on("data", (d) => { stdout += d.toString(); });
        proc.stderr.on("data", (d) => { stderr += d.toString(); });
        proc.on("error", (err) => resolve({ info: null, stderr: err.message, bin, source, resolveError }));
        proc.on("close", (code) => {
          if (code !== 0 || !stdout.trim()) return resolve({ info: null, stderr, bin, source, resolveError });
          try {
            resolve({ info: JSON.parse(stdout), stderr, bin, source, resolveError });
          } catch {
            resolve({ info: null, stderr: "Failed to parse video info.", bin, source, resolveError });
          }
        });
      })
      .catch((err) =>
        resolve({ info: null, stderr: err instanceof Error ? err.message : String(err), bin: "", source: "resolve-failed" }),
      );
  });
}

async function fetchVideoInfo(url) {
  const attempts = process.platform === "win32" ? 1 : 3;
  let last = { info: null, stderr: "", bin: "", source: "" };
  for (let i = 0; i < attempts; i += 1) {
    last = await fetchVideoInfoOnce(url, i);
    if (last.info) return last;
  }
  return last;
}

// POST /api/download  →  { title, author, durationLabel, thumbnail, platform, formats }
export async function getInfo(req, res) {
  const url = String(req.body?.url ?? "").trim();

  if (!isValidUrl(url)) {
    return res.status(400).json({ error: "Please provide a valid http(s) URL." });
  }

  const platform = detectPlatform(url);
  if (platform.id === "unknown") {
    return res.status(422).json({
      error: "Unsupported link. Supported: YouTube, TikTok, Instagram, Facebook, X and Vimeo.",
    });
  }

  const { info, stderr, bin, source, resolveError } = await fetchVideoInfo(url);
  if (!info) {
    console.error("[download:info] extraction failed", {
      platform: process.platform, bin, source, resolveError, stderr: (stderr ?? "").slice(0, 1000),
    });
    return res.status(422).json({
      error: friendlyInfoError(stderr || resolveError || ""),
      diagnostic: source || "unknown",
    });
  }

  // Best thumbnail
  let thumbnail = info.thumbnail ?? "";
  if (info.thumbnails && info.thumbnails.length > 0) {
    const sorted = [...info.thumbnails].sort((a, b) => (a.preference ?? 0) - (b.preference ?? 0));
    thumbnail = sorted[sorted.length - 1]?.url ?? thumbnail;
  }
  const ytId = extractYouTubeId(url);
  if (ytId) thumbnail = `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`;

  const author        = `@${(info.channel ?? info.uploader ?? "creator").replace(/^@/, "")}`;
  const durationLabel = info.duration ? fmtDuration(info.duration) : "—";

  return res.json({
    title:         info.title,
    author,
    durationLabel,
    thumbnail,
    platform:      platform.name,
    formats:       formatsFor(platform.id, info),
  });
}
