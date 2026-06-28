// Pure helpers that turn raw yt-dlp JSON into the format list the frontend
// renders, plus human-friendly error mapping. Ported from the Next.js route.

// ─── Size helpers ─────────────────────────────────────────────────────────────

function fmtBytes(bytes) {
  if (bytes < 900 * 1024)            return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 900 * 1024 * 1024)     return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function formatBytes(f) {
  if (f.filesize && f.filesize > 0) return { bytes: f.filesize, exact: true };
  if (f.filesize_approx && f.filesize_approx > 0) return { bytes: f.filesize_approx, exact: false };
  return { bytes: null, exact: false };
}

function sizeLabel(bytes, exact) {
  if (!bytes || bytes <= 0) return "Size unknown";
  return exact ? fmtBytes(bytes) : `Approx. ${fmtBytes(bytes)}`;
}

// ─── Stream selection ─────────────────────────────────────────────────────────

function bestAudio(formats, ext) {
  return formats
    .filter(
      (f) =>
        f.acodec && f.acodec !== "none" &&
        (!f.vcodec || f.vcodec === "none") &&
        (!ext || f.ext === ext),
    )
    .sort((a, b) => (b.abr ?? b.tbr ?? 0) - (a.abr ?? a.tbr ?? 0))[0] ?? null;
}

function bestVideoForHeight(formats, maxHeight, minHeight = 0) {
  return formats
    .filter(
      (f) =>
        f.height &&
        f.height <= maxHeight &&
        f.height > minHeight &&
        f.vcodec && f.vcodec !== "none" &&
        f.ext === "mp4",
    )
    .sort((a, b) => {
      const byHeight = (b.height ?? 0) - (a.height ?? 0);
      if (byHeight !== 0) return byHeight;
      const aHasAudio = a.acodec && a.acodec !== "none" ? 1 : 0;
      const bHasAudio = b.acodec && b.acodec !== "none" ? 1 : 0;
      if (aHasAudio !== bHasAudio) return bHasAudio - aHasAudio;
      return (b.tbr ?? 0) - (a.tbr ?? 0);
    })[0] ?? null;
}

function combinedSizeLabel(video, audio) {
  const videoSize = formatBytes(video);
  if (video.acodec && video.acodec !== "none") return sizeLabel(videoSize.bytes, videoSize.exact);
  if (!audio) return sizeLabel(videoSize.bytes, videoSize.exact);
  const audioSize = formatBytes(audio);
  if (!videoSize.bytes || !audioSize.bytes) return "Size unknown";
  return sizeLabel(videoSize.bytes + audioSize.bytes, videoSize.exact && audioSize.exact);
}

function selectorFor(video, audio) {
  if (video.acodec && video.acodec !== "none") return video.format_id;
  return audio ? `${video.format_id}+${audio.format_id}` : video.format_id;
}

function buildVideoFormats(formats) {
  const audio = bestAudio(formats, "m4a") ?? bestAudio(formats);
  const tiers = [
    { label: "Full HD", max: 1080, min: 720 },
    { label: "HD",      max: 720,  min: 360 },
    { label: "SD",      max: 360,  min: 0 },
  ];
  return tiers.flatMap((tier) => {
    const video = bestVideoForHeight(formats, tier.max, tier.min);
    if (!video || !video.height) return [];
    return [{
      label:    tier.label,
      quality:  `${video.height}p`,
      ext:      "mp4",
      size:     combinedSizeLabel(video, audio),
      type:     "video",
      selector: selectorFor(video, audio),
    }];
  });
}

function buildAudioFormats(formats) {
  const audio = bestAudio(formats);
  const m4a   = bestAudio(formats, "m4a") ?? audio;
  const rows  = [];

  if (audio) {
    const sz = formatBytes(audio);
    rows.push({
      label:    "Audio",
      quality:  audio.abr ? `${Math.round(audio.abr)} kbps` : "MP3",
      ext:      "mp3",
      size:     sizeLabel(sz.bytes, false),
      type:     "audio",
      selector: audio.format_id,
    });
  } else {
    rows.push({ label: "Audio", quality: "MP3", ext: "mp3", size: "Size unknown", type: "audio", selector: "bestaudio" });
  }

  if (m4a) {
    const sz = formatBytes(m4a);
    rows.push({
      label:    "Audio (high)",
      quality:  m4a.abr ? `${Math.round(m4a.abr)} kbps` : "M4A",
      ext:      "m4a",
      size:     sizeLabel(sz.bytes, sz.exact),
      type:     "audio",
      selector: m4a.format_id,
    });
  }
  return rows;
}

function hasEnglishSubs(info) {
  const check = (dict = {}) => Object.keys(dict).some((lang) => lang === "en" || lang.startsWith("en-"));
  return check(info.subtitles ?? {}) || check(info.automatic_captions ?? {});
}

export function formatsFor(platformId, info) {
  const video = buildVideoFormats(info.formats ?? []);
  const audio = buildAudioFormats(info.formats ?? []);

  const isYouTube = platformId === "youtube" || platformId.startsWith("youtube");
  if (!isYouTube) return [...video, ...audio];

  const extras = [
    { label: "Thumbnail (HQ)", quality: "maxres", ext: "jpg", size: "Size unknown", type: "image" },
  ];
  if (hasEnglishSubs(info)) {
    extras.push({ label: "Subtitles", quality: "English", ext: "srt", size: "Size unknown", type: "subtitle", selector: "en" });
  }
  return [...video, ...audio, ...extras];
}

// ─── Misc formatters ──────────────────────────────────────────────────────────

export function fmtDuration(secs) {
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = Math.floor(secs % 60);
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${m}:${String(s).padStart(2, "0")}`;
}

export function extractYouTubeId(url) {
  const m =
    url.match(/[?&]v=([\w-]{11})/) ||
    url.match(/youtu\.be\/([\w-]{11})/) ||
    url.match(/\/shorts\/([\w-]{11})/);
  return m ? m[1] : null;
}

// ─── Filename helpers ─────────────────────────────────────────────────────────

export function sanitizeTitle(title) {
  return (
    String(title ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, "")
      .trim()
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .slice(0, 60) || "download"
  );
}

export function buildFilename(title, quality, ext) {
  const sfx = quality && quality !== "best"
    ? `-${quality.replace(/[^a-z0-9]/gi, "").toLowerCase()}`
    : "";
  return `${sanitizeTitle(title)}${sfx}.${ext}`;
}

// ─── Error mapping ────────────────────────────────────────────────────────────

export function friendlyInfoError(stderr) {
  const s = (stderr ?? "").toLowerCase();
  if (s.includes("not found") || s.includes("enoent"))
    return "Server extractor is missing on this deployment.";
  if (s.includes("eacces") || s.includes("permission denied"))
    return "Server extractor cannot run on this deployment.";
  if (s.includes("exec format") || s.includes("bad cpu type"))
    return "Server extractor binary is not compatible with this deployment.";
  if (s.includes("video unavailable") || (s.includes("unavailable") && !s.includes("format")))
    return "This video is unavailable or has been removed.";
  if (s.includes("private video") || s.includes("private"))
    return "This video is private and cannot be accessed.";
  if (s.includes("sign in") || s.includes("login required") ||
      s.includes("confirm you") || s.includes("not a bot") ||
      s.includes("suspicious") || s.includes("unusual traffic") ||
      s.includes("forbidden") || s.includes("403"))
    return "The source is blocking requests from this server. Try another link or test again later.";
  if (s.includes("age") && s.includes("restrict"))
    return "This video is age-restricted.";
  if (s.includes("copyright") || s.includes("blocked"))
    return "This video has been blocked due to copyright restrictions.";
  if (s.includes("429") || s.includes("too many"))
    return "Too many requests. Please wait 1–2 minutes and try again.";
  if (s.includes("network") || s.includes("timed out") || s.includes("connection"))
    return "Network error. Please check your connection and try again.";
  return "Could not load this video.";
}

export function friendlyDownloadError(stderr, spawnFailed) {
  if (spawnFailed) return "yt-dlp binary not found. Install yt-dlp or set YTDLP_PATH.";
  const s = (stderr ?? "").toLowerCase();
  if (s.includes("video unavailable") || (s.includes("unavailable") && !s.includes("ffmpeg")))
    return "This video is unavailable or has been removed.";
  if (s.includes("private video") || (s.includes("private") && !s.includes("ffmpeg")))
    return "This video is private and cannot be downloaded.";
  if (s.includes("sign in") || s.includes("login required"))
    return "This video requires a login and cannot be downloaded.";
  if (s.includes("age") && s.includes("restrict"))
    return "This video is age-restricted and cannot be downloaded without login.";
  if (s.includes("copyright") || s.includes("blocked by"))
    return "This video is blocked due to copyright restrictions.";
  if (s.includes("requested format") || s.includes("format is not available") || s.includes("no video formats"))
    return "This quality is not available for this video. Try a different format.";
  if (s.includes("ffprobe") || (s.includes("ffmpeg") && !s.includes("ffmpeg-location")))
    return "FFmpeg processing error. Please try a different format.";
  if (s.includes("postprocessing"))
    return "Audio conversion failed. Try Audio (high) M4A format instead.";
  if (s.includes("429") || s.includes("too many requests"))
    return "The source is rate-limiting requests. Please wait 1–2 minutes and try again.";
  if (s.includes("no subtitles") || s.includes("subtitles not available") || s.includes("no subtitle format"))
    return "No subtitles are available for this video.";
  if (s.includes("network") || s.includes("timed out") || s.includes("connection"))
    return "Network error. Please check your connection and try again.";
  return "Download failed — try a different quality or format.";
}

export const MIME = {
  mp4:  "video/mp4",
  webm: "video/webm",
  mkv:  "video/x-matroska",
  mp3:  "audio/mpeg",
  m4a:  "audio/mp4",
  ogg:  "audio/ogg",
  jpg:  "image/jpeg",
  jpeg: "image/jpeg",
  png:  "image/png",
  webp: "image/webp",
  srt:  "text/plain; charset=utf-8",
  vtt:  "text/vtt; charset=utf-8",
};
