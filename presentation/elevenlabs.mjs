// Narration avec ElevenLabs. La clé est lue dans presentation/.env (ignoré par git), jamais affichée.
//   node presentation/elevenlabs.mjs voices                 -> voix disponibles + crédits restants
//   node presentation/elevenlabs.mjs sample <voiceId> <nom>  -> essai court dans voice-samples/
//   node presentation/elevenlabs.mjs all <voiceId>           -> voice/sceneNN.mp3 pour chaque scène
import { mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DIR = dirname(fileURLToPath(import.meta.url));
const API = "https://api.elevenlabs.io/v1";
const MODEL = "eleven_multilingual_v2";
const SETTINGS = { stability: 0.5, similarity_boost: 0.75, style: 0.15, use_speaker_boost: true };

const envFile = join(DIR, ".env");
const KEY = existsSync(envFile) && readFileSync(envFile, "utf8").match(/^\s*ELEVENLABS_API_KEY\s*=\s*"?([^"\r\n]+)"?/m)?.[1].trim();
if (!KEY) { console.error("Clé introuvable : ajoutez ELEVENLABS_API_KEY=... dans presentation/.env"); process.exit(1); }
const headers = { "xi-api-key": KEY, "Content-Type": "application/json" };

async function call(path, init = {}) {
  const res = await fetch(API + path, { ...init, headers });
  if (!res.ok) { const t = await res.text(); throw new Error(`${res.status} ${t.slice(0, 300)}`); }
  return res;
}
async function speak(voiceId, text, file) {
  const res = await call(`/text-to-speech/${voiceId}?output_format=mp3_44100_128`, {
    method: "POST", body: JSON.stringify({ text, model_id: MODEL, voice_settings: SETTINGS, language_code: "fr" }),
  });
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}

const [cmd, voiceId, name] = process.argv.slice(2);
if (cmd === "voices") {
  const { voices } = await (await call("/voices")).json();
  for (const v of voices) console.log(`${v.voice_id}  ${v.name.padEnd(28)} ${[v.labels?.gender, v.labels?.age, v.labels?.accent, v.labels?.description ?? v.labels?.descriptive].filter(Boolean).join(", ")}`);
  try { const sub = await (await call("/user/subscription")).json(); console.log(`\ncrédits : ${sub.character_count} / ${sub.character_limit} utilisés (offre ${sub.tier})`); }
  catch (e) { console.log(`\ncrédits : non lisibles (${e.message.slice(0, 40)})`); }
} else if (cmd === "sample") {
  mkdirSync(join(DIR, "voice-samples"), { recursive: true });
  const text = "Bienvenue sur R.I.P. Advisor, le Trip Advisor de l'au-delà. Une carte des vrais cimetières du monde.";
  await speak(voiceId, text, join(DIR, "voice-samples", `${name}.mp3`));
  console.log(`essai : voice-samples/${name}.mp3`);
} else if (cmd === "all") {
  const lines = JSON.parse(readFileSync(join(DIR, "narration.json"), "utf8"));
  mkdirSync(join(DIR, "voice"), { recursive: true });
  for (let i = 0; i < lines.length; i++) {
    const base = join(DIR, "voice", `scene${String(i).padStart(2, "0")}`);
    await speak(voiceId, lines[i], `${base}.mp3`);
    rmSync(`${base}.wav`, { force: true });
    console.log(`scène ${i} : ok`);
  }
} else {
  console.error("usage : voices | sample <voiceId> <nom> | all <voiceId>"); process.exit(1);
}
