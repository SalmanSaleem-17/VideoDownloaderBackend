// Resolve the yt-dlp and ffmpeg binaries for the current host.
//
// Resolution order for yt-dlp:
//   1. YTDLP_PATH env override
//   2. bundled binary in Backend/bin (yt-dlp / yt-dlp.exe)
//   3. /tmp cache (Linux) — a freshly downloaded build from a previous request
//   4. GitHub latest release (Linux) — keeps yt-dlp current; YouTube breaks old builds
//   5. "yt-dlp" on the system PATH
//
// Resolution order for ffmpeg:
//   1. FFMPEG_PATH env override
//   2. bundled ffmpeg-static
//   3. "ffmpeg" on the system PATH

import { execSync } from "child_process";
import { chmod, writeFile } from "fs/promises";
import { existsSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { createRequire } from "module";
import { config } from "../config.js";

const require   = createRequire(import.meta.url);
const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

function ytDlpReleaseAsset() {
  if (process.platform === "linux") {
    return process.arch === "arm64" ? "yt-dlp_linux_aarch64" : "yt-dlp_linux";
  }
  return "yt-dlp";
}

function bundledYtDlpPath() {
  const exe = process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp";
  return join(projectRoot, "bin", exe);
}

async function useBundledYtDlp() {
  const pkgBin = bundledYtDlpPath();
  if (existsSync(pkgBin)) {
    try {
      if (process.platform !== "win32") await chmod(pkgBin, 0o755);
    } catch {
      try { execSync(`chmod 755 "${pkgBin}"`); } catch { /* ignore */ }
    }
    return { bin: pkgBin, source: "bundled-bin" };
  }
  return null;
}

export async function resolveYtDlp() {
  // 1. Explicit override
  if (config.binaries.ytdlp) {
    return { bin: config.binaries.ytdlp, source: "env" };
  }

  // 2. Bundled binary in Backend/bin
  const bundled = await useBundledYtDlp();
  if (bundled) return bundled;

  // Windows without a bundled binary: fall back to PATH.
  if (process.platform === "win32") {
    return { bin: "yt-dlp", source: "system-path" };
  }

  // 3. /tmp cache from a previous download
  const tmp = "/tmp/yt-dlp";
  if (existsSync(tmp)) return { bin: tmp, source: "tmp-cache" };

  // 4. GitHub latest (keeps extractor logic fresh)
  try {
    const asset = ytDlpReleaseAsset();
    const res = await fetch(
      `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`,
      { cache: "no-store" },
    );
    if (!res.ok) throw new Error(`GitHub ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    await writeFile(tmp, buf);
    await chmod(tmp, 0o755);
    if (existsSync(tmp)) return { bin: tmp, source: "github-latest" };
  } catch (err) {
    return { bin: "yt-dlp", source: "system-path", error: err instanceof Error ? err.message : String(err) };
  }

  // 5. PATH
  return { bin: "yt-dlp", source: "system-path" };
}

export function resolveFfmpeg() {
  // 1. Explicit override
  if (config.binaries.ffmpeg) return config.binaries.ffmpeg;

  // 2. bundled ffmpeg-static
  const suffix = process.platform === "win32" ? ".exe" : "";
  const direct = join(process.cwd(), "node_modules", "ffmpeg-static", `ffmpeg${suffix}`);
  if (existsSync(direct)) return direct;
  try {
    const p = require("ffmpeg-static");
    if (p && existsSync(p)) return p;
  } catch { /* ignore */ }

  // 3. system PATH
  return "ffmpeg";
}
