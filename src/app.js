import express from "express";
import cors from "cors";
import rateLimit from "express-rate-limit";
import { config } from "./config.js";
import downloadRoutes from "./routes/download.routes.js";

export function createApp() {
  const app = express();

  // Behind a reverse proxy (nginx / Vercel / Fly) so rate-limit sees real IPs.
  app.set("trust proxy", 1);
  app.disable("x-powered-by");

  // ── CORS ──────────────────────────────────────────────────────────────────
  const allowAll = config.corsOrigins.includes("*");
  app.use(
    cors({
      origin: allowAll
        ? true
        : (origin, cb) => {
            // Allow non-browser clients (curl, server-to-server) with no Origin.
            if (!origin || config.corsOrigins.includes(origin)) return cb(null, true);
            cb(new Error(`Origin ${origin} not allowed by CORS`));
          },
      methods: ["GET", "POST", "OPTIONS"],
    }),
  );

  app.use(express.json({ limit: "1mb" }));

  // ── Rate limiting ──────────────────────────────────────────────────────────
  const limiter = rateLimit({
    windowMs: config.rateLimit.windowMs,
    max:      config.rateLimit.max,
    standardHeaders: true,
    legacyHeaders:   false,
    message: { error: "Too many requests. Please slow down and try again shortly." },
  });
  app.use("/api/", limiter);

  // ── Health check ─────────────────────────────────────────────────────────
  app.get("/health", (_req, res) => res.json({ ok: true, uptime: process.uptime() }));

  // ── Routes ────────────────────────────────────────────────────────────────
  app.use("/api", downloadRoutes);

  // ── 404 ──────────────────────────────────────────────────────────────────
  app.use((_req, res) => res.status(404).json({ error: "Not found." }));

  // ── Error handler ───────────────────────────────────────────────────────────
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    const cors = /not allowed by CORS/.test(err?.message ?? "");
    if (cors) return res.status(403).json({ error: err.message });
    console.error("[error]", err);
    if (res.headersSent) return;
    res.status(500).json({ error: "Internal server error." });
  });

  return app;
}
