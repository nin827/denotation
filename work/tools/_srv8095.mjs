// Dev-only static server for benchmarks: node work/tools/_srv8095.mjs [port=8095]
import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../source/app");
const T = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".webmanifest": "application/json", ".woff2": "font/woff2", ".png": "image/png" };
http.createServer((q, s) => { let p = decodeURIComponent(q.url.split("?")[0]); if (p.endsWith("/")) p += "index.html"; const f = path.join(root, p); if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { s.writeHead(404); return s.end(); } s.writeHead(200, { "content-type": T[path.extname(f)] ?? "application/octet-stream", "cache-control": "no-store" }); fs.createReadStream(f).pipe(s); }).listen(Number(process.argv[2] ?? 8095), "127.0.0.1");
