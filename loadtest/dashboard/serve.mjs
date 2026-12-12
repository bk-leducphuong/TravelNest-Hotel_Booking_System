#!/usr/bin/env node
/**
 * Zero-dependency static server for the read-only dashboard.
 *
 *   node loadtest/dashboard/serve.mjs
 *   PORT=8080 node loadtest/dashboard/serve.mjs
 *
 * The dashboard serves its static assets and an allowlisted documentation route.
 * No test can be started from the browser.
 */

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { isEvidencePath } from "./evidence.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || "127.0.0.1";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".md": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

function safePath(urlPath) {
  const decoded = decodeURIComponent((urlPath || "/").split("?")[0]);
  if (decoded.startsWith("/evidence/")) {
    const evidence = decoded.slice("/evidence/".length);
    return isEvidencePath(evidence)
      ? path.resolve(ROOT, "../..", evidence)
      : null;
  }
  const relative = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
  const absolute = path.resolve(ROOT, relative);
  if (!absolute.startsWith(`${ROOT}${path.sep}`) && absolute !== ROOT)
    return null;
  return absolute;
}

export function createDashboardServer() {
  return http.createServer((req, res) => {
    let file;
    try {
      file = safePath(req.url);
    } catch {
      res.writeHead(400);
      res.end("Invalid path");
      return;
    }
    if (!file) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Forbidden");
      return;
    }
    fs.stat(file, (statError, stat) => {
      if (statError || !stat.isFile()) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Not found");
        return;
      }
      res.writeHead(200, {
        "Content-Type": MIME[path.extname(file)] ?? "application/octet-stream",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      fs.createReadStream(file).pipe(res);
    });
  });
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const server = createDashboardServer();
  server.listen(PORT, HOST, () => {
    process.stdout.write(
      `dashboard: http://${HOST}:${PORT}/  (Ctrl-C to stop)\n`,
    );
  });
}
