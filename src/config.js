import "dotenv/config";

const num = (val, fallback) => {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
};

export const config = {
  env:  process.env.NODE_ENV ?? "development",
  port: num(process.env.PORT, 4000),

  // CORS: "*" → reflect any origin; otherwise a fixed allow-list.
  corsOrigins:
    (process.env.CORS_ORIGIN ?? "http://localhost:3000")
      .split(",")
      .map((o) => o.trim())
      .filter(Boolean),

  rateLimit: {
    windowMs: num(process.env.RATE_LIMIT_WINDOW_MINUTES, 15) * 60 * 1000,
    max:      num(process.env.RATE_LIMIT_MAX, 60),
  },

  binaries: {
    ytdlp:  process.env.YTDLP_PATH?.trim() || null,
    ffmpeg: process.env.FFMPEG_PATH?.trim() || null,
  },
};

export const isDev = config.env === "development";
