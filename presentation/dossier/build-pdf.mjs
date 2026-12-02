// Construit le dossier PDF (aucune dépendance) :
//   1. Chrome sans interface imprime dossier.html en PDF ;
//   2. une mise à jour incrémentale du PDF y joint la vidéo MP4 : pièce jointe du
//      document + zone cliquable sur l'image de la page « Vidéo » (lecteurs comme Acrobat).
//   node presentation/dossier/build-pdf.mjs
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const DIR = dirname(fileURLToPath(import.meta.url));
const OUT = join(DIR, "RIP-Advisor-dossier.pdf");
const VIDEO = join(DIR, "..", "rip-advisor-presentation.mp4");
const VIDEO_NAME = "rip-advisor-presentation.mp4";
const VIDEO_PAGE = 13;                               // page « Vidéo » (1 = couverture)
const PX = 0.75;                                     // 1 px CSS = 0,75 pt ; page de 1280 × 720 px
const POSTER = { left: 72, top: 190, width: 704, height: 396 }; // position de l'image dans dossier.html
const CHROME = [process.env.CHROME, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find((p) => p && existsSync(p));

// ---------- 1. impression ----------
const printed = join(mkdtempSync(join(tmpdir(), "rip-pdf-")), "dossier.pdf");
execFileSync(CHROME, [
  "--headless=new", "--no-pdf-header-footer", "--virtual-time-budget=8000",
  `--user-data-dir=${mkdtempSync(join(tmpdir(), "rip-pdf-chrome-"))}`,
  `--print-to-pdf=${printed}`, pathToFileURL(join(DIR, "dossier.html")).href,
], { stdio: "ignore" });
let pdf = readFileSync(printed);
if (!existsSync(VIDEO)) {
  writeFileSync(OUT, pdf);
  console.log(`PDF sans vidéo (lancez d'abord node presentation/render.mjs) : ${OUT}`);
  process.exit(0);
}

// ---------- 2. lecture minimale de la structure ----------
const text = pdf.toString("latin1");
const prevXref = Number(text.slice(text.lastIndexOf("startxref") + 9).trim().split(/\s/)[0]);
const trailer = text.slice(text.lastIndexOf("trailer"));
const ref = (dict, key) => { const m = dict.match(new RegExp(`/${key}\\s+(\\d+)\\s+0\\s+R`)); return m ? Number(m[1]) : null; };
const size = Number(trailer.match(/\/Size\s+(\d+)/)[1]);
const rootNum = ref(trailer, "Root"), infoNum = ref(trailer, "Info");

/** dictionnaire de premier niveau d'un objet (sans flux) */
function objDict(num) {
  const at = text.lastIndexOf(`\n${num} 0 obj`);
  if (at < 0) throw new Error(`objet ${num} introuvable`);
  const start = text.indexOf("<<", at);
  let depth = 0, i = start;
  for (; i < text.length; i++) {
    if (text.startsWith("<<", i)) { depth++; i++; } else if (text.startsWith(">>", i)) { depth--; i++; if (depth === 0) break; }
  }
  return text.slice(start, i + 1);
}
function leaves(num) {
  const d = objDict(num);
  if (/\/Type\s*\/Page\b/.test(d)) return [num];
  const kids = d.match(/\/Kids\s*\[([^\]]*)\]/)[1].match(/\d+\s+0\s+R/g).map((k) => Number(k.split(/\s/)[0]));
  return kids.flatMap(leaves);
}
const root = objDict(rootNum);
if (/\/Names\b/.test(root)) throw new Error("le catalogue a déjà une entrée /Names : cas non géré");
const pages = leaves(ref(root, "Pages"));
const pageNum = pages[VIDEO_PAGE - 1];
let page = objDict(pageNum);

// ---------- 3. nouveaux objets ----------
const utf16 = (s) => "<FEFF" + [...s].map((c) => c.charCodeAt(0).toString(16).padStart(4, "0")).join("").toUpperCase() + ">";
const video = readFileSync(VIDEO);
const n = { file: size, spec: size + 1, ap: size + 2, annot: size + 3 };
const x1 = POSTER.left * PX, x2 = (POSTER.left + POSTER.width) * PX;
const y2 = (720 - POSTER.top) * PX, y1 = y2 - POSTER.height * PX;

const parts = []; // [numéro, Buffer]
parts.push([n.file, Buffer.concat([
  Buffer.from(`${n.file} 0 obj\n<< /Type /EmbeddedFile /Subtype /video#2Fmp4 /Length ${video.length} /Params << /Size ${video.length} >> >>\nstream\n`, "latin1"),
  video, Buffer.from("\nendstream\nendobj\n", "latin1"),
])]);
parts.push([n.spec, Buffer.from(`${n.spec} 0 obj\n<< /Type /Filespec /F (${VIDEO_NAME}) /UF ${utf16(VIDEO_NAME)} /Desc ${utf16("Vidéo de présentation de RIP-Advisor")} /EF << /F ${n.file} 0 R >> >>\nendobj\n`, "latin1")]);
parts.push([n.ap, Buffer.from(`${n.ap} 0 obj\n<< /Type /XObject /Subtype /Form /BBox [0 0 1 1] /Length 0 >>\nstream\n\nendstream\nendobj\n`, "latin1")]);
parts.push([n.annot, Buffer.from(`${n.annot} 0 obj\n<< /Type /Annot /Subtype /FileAttachment /Rect [${x1} ${y1} ${x2} ${y2}] /FS ${n.spec} 0 R /Name /Paperclip /F 4 /P ${pageNum} 0 R /Contents ${utf16("Double-cliquez pour lire la vidéo de présentation")} /AP << /N ${n.ap} 0 R >> >>\nendobj\n`, "latin1")]);

// catalogue : la vidéo apparaît dans le panneau « Pièces jointes »
const newRoot = root.replace(/>>$/, ` /Names << /EmbeddedFiles << /Names [(${VIDEO_NAME}) ${n.spec} 0 R] >> >> >>`);
parts.push([rootNum, Buffer.from(`${rootNum} 0 obj\n${newRoot}\nendobj\n`, "latin1")]);

// page « Vidéo » : ajout de l'annotation
const annots = page.match(/\/Annots\s*\[([^\]]*)\]/);
if (annots) page = page.replace(annots[0], `/Annots [${annots[1]} ${n.annot} 0 R]`);
else if (/\/Annots\s+\d+\s+0\s+R/.test(page)) throw new Error("/Annots indirect : cas non géré");
else page = page.replace(/>>$/, ` /Annots [${n.annot} 0 R] >>`);
parts.push([pageNum, Buffer.from(`${pageNum} 0 obj\n${page}\nendobj\n`, "latin1")]);

// ---------- 4. mise à jour incrémentale ----------
let offset = pdf.length + 1;
const chunks = [pdf, Buffer.from("\n")];
const offsets = new Map();
for (const [num, buf] of parts) { offsets.set(num, offset); chunks.push(buf); offset += buf.length; }
const nums = [...offsets.keys()].sort((a, b) => a - b);
let xref = "xref\n";
for (let i = 0; i < nums.length; ) {
  let j = i; while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
  xref += `${nums[i]} ${j - i + 1}\n`;
  for (let k = i; k <= j; k++) xref += `${String(offsets.get(nums[k])).padStart(10, "0")} 00000 n \n`;
  i = j + 1;
}
xref += `trailer\n<< /Size ${size + 4} /Root ${rootNum} 0 R${infoNum ? ` /Info ${infoNum} 0 R` : ""} /Prev ${prevXref} >>\nstartxref\n${offset}\n%%EOF\n`;
chunks.push(Buffer.from(xref, "latin1"));
pdf = Buffer.concat(chunks);
writeFileSync(OUT, pdf);
console.log(`PDF : ${OUT} (${pages.length} pages, ${(pdf.length / 1e6).toFixed(1)} Mo, vidéo jointe page ${VIDEO_PAGE})`);
