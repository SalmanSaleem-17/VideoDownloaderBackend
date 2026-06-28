// Root entry point — `node server.js` or `npm start`.
// Bootstraps the Express app and handles graceful shutdown.

import { createApp } from "./src/app.js";
import { config } from "./src/config.js";

const app = createApp();

const server = app.listen(config.port, () => {
  console.log(`▶  Video Downloader backend listening on http://localhost:${config.port}`);
  console.log(`   env=${config.env}  cors=${config.corsOrigins.join(", ") || "*"}`);
});

// Long downloads need generous socket timeouts; disable Node's default caps.
server.requestTimeout = 0;
server.headersTimeout = 0;

const shutdown = (sig) => {
  console.log(`\n${sig} received — shutting down.`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();
};
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT",  () => shutdown("SIGINT"));
