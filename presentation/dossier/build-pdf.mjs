// Construit le dossier PDF (aucune dépendance) : Chrome sans interface imprime dossier.html.
// La vidéo n'est pas jointe (trop lourde) : la page « Vidéo » renvoie vers le MP4 sur GitHub.
//   node presentation/dossier/build-pdf.mjs
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const DIR = dirname(fileURLToPath(import.meta.url));
const OUT = join(DIR, "RIP-Advisor-dossier.pdf");
const CHROME = [process.env.CHROME, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find((p) => p && existsSync(p));
if (!CHROME) throw new Error("Chrome ou Edge introuvable (variable CHROME pour indiquer le chemin)");

execFileSync(CHROME, [
  "--headless=new", "--no-pdf-header-footer", "--virtual-time-budget=8000",
  `--user-data-dir=${mkdtempSync(join(tmpdir(), "rip-pdf-chrome-"))}`,
  `--print-to-pdf=${OUT}`, pathToFileURL(join(DIR, "dossier.html")).href,
], { stdio: "ignore" });
console.log(`PDF : ${OUT} (${(statSync(OUT).size / 1e6).toFixed(1)} Mo)`);
