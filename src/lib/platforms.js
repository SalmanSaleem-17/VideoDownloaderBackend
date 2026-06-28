// Platform detection — pure functions, ported from the frontend so the backend
// validates and labels links exactly the way the UI does.

export const PLATFORMS = {
  youtube:            { id: "youtube",            name: "YouTube" },
  "youtube-shorts":   { id: "youtube-shorts",     name: "YouTube Shorts" },
  "youtube-playlist": { id: "youtube-playlist",   name: "YouTube Playlist" },
  tiktok:             { id: "tiktok",             name: "TikTok" },
  instagram:          { id: "instagram",          name: "Instagram" },
  facebook:           { id: "facebook",           name: "Facebook" },
  twitter:            { id: "twitter",            name: "X (Twitter)" },
  vimeo:              { id: "vimeo",              name: "Vimeo" },
  unknown:            { id: "unknown",            name: "Unknown" },
};

export function detectPlatform(rawUrl) {
  const url = String(rawUrl ?? "").trim().toLowerCase();
  if (!url) return PLATFORMS.unknown;

  if (/youtube\.com|youtu\.be/.test(url)) {
    if (/\/shorts\//.test(url)) return PLATFORMS["youtube-shorts"];
    if (/[?&]list=/.test(url) || /\/playlist/.test(url)) return PLATFORMS["youtube-playlist"];
    return PLATFORMS.youtube;
  }
  if (/tiktok\.com/.test(url)) return PLATFORMS.tiktok;
  if (/instagram\.com|instagr\.am/.test(url)) return PLATFORMS.instagram;
  if (/facebook\.com|fb\.watch|fb\.com/.test(url)) return PLATFORMS.facebook;
  if (/twitter\.com|x\.com|t\.co/.test(url)) return PLATFORMS.twitter;
  if (/vimeo\.com/.test(url)) return PLATFORMS.vimeo;

  return PLATFORMS.unknown;
}

export function isValidUrl(value) {
  try {
    const u = new URL(String(value ?? "").trim());
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}
