// Exporte video.html en MP4 avec Chrome sans interface (aucune dépendance).
//   node presentation/render.mjs              -> vidéo complète
//   node presentation/render.mjs stills 12,80 -> images PNG de contrôle
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, existsSync, mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { mux } from "./mux.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const [mode = "video", list = ""] = process.argv.slice(2);
const STILLS_DIR = process.env.STILLS_DIR ?? join(DIR, "stills");
const CHROME = [
  process.env.CHROME,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
].find((p) => p && existsSync(p));
const TYPES = { ".html": "text/html; charset=utf-8", ".woff2": "font/woff2", ".mjs": "text/javascript", ".wav": "audio/wav", ".mp3": "audio/mpeg" };

let chrome, exportMeta;
const done = (code = 0) => { chrome?.kill(); server.close(); process.exit(code); };
const body = (req) => new Promise((res) => { const parts = []; req.on("data", (c) => parts.push(c)); req.on("end", () => res(Buffer.concat(parts))); });

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (req.method === "POST") {
    const data = await body(req);
    res.end("ok");
    if (url.pathname === "/still") {
      mkdirSync(STILLS_DIR, { recursive: true });
      writeFileSync(join(STILLS_DIR, `f${url.searchParams.get("f").padStart(4, "0")}.png`), data);
    } else if (url.pathname === "/done") {
      console.log(`images enregistrées (${data} images au total)`); done();
    } else if (url.pathname === "/log") {
      console.log(data.toString());
      if (data.toString().startsWith("erreur")) done(1);
    } else if (url.pathname === "/export-meta") {
      exportMeta = JSON.parse(data.toString());
    } else if (url.pathname === "/export-data") {
      const out = join(DIR, "rip-advisor-presentation.mp4");
      const { file, seconds, frames } = mux(exportMeta, data);
      writeFileSync(out, file);
      console.log(`vidéo : ${out} (${frames} images, ${seconds.toFixed(1)} s, ${(file.length / 1e6).toFixed(1)} Mo)`); done();
    }
    return;
  }
  const file = join(DIR, decodeURIComponent(url.pathname === "/" ? "/video.html" : url.pathname));
  if (!file.startsWith(DIR) || !existsSync(file)) { res.statusCode = 404; res.end(); return; }
  res.setHeader("Content-Type", TYPES[extname(file)] ?? "application/octet-stream");
  res.end(readFileSync(file));
});

server.listen(0, "127.0.0.1", () => {
  const { port } = server.address();
  const query = mode === "stills" ? `?stills=${list}` : "?export=1";
  chrome = spawn(CHROME, [
    "--headless=new", "--hide-scrollbars", "--mute-audio", "--no-first-run", "--window-size=1920,1080",
    `--user-data-dir=${mkdtempSync(join(tmpdir(), "rip-video-"))}`,
    `http://127.0.0.1:${port}/video.html${query}`,
  ], { stdio: "ignore" });
  setTimeout(() => { console.error("délai dépassé"); done(1); }, 15 * 60 * 1000);
});
