// astral-age-sprint-20261208 — make.fun entry:
// "Astral Age Sprint: One Minute of Star Magic"
// Copies the sheet of 8 stills (keyframes.jpg, made from video.mp4 with the
// exact ffmpeg commands in RULES.txt) to /output/entry.png and prints its path.
// Node 22+ stdlib only. No network, no randomness, no secrets.
import { copyFileSync, mkdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
mkdirSync(outDir, { recursive: true });
const sheet = join(dirname(fileURLToPath(import.meta.url)), "keyframes.jpg");
// The gate refuses /output/entry.png over 1,048,576 bytes; the sheet of an
// ordinary video is far under it, but fail loudly instead of handing in
// a sheet the gate would reject.
if (statSync(sheet).size > 1048576) {
  throw new Error(`keyframes.jpg is ${statSync(sheet).size} bytes, over the 1 MiB gate cap`);
}
const out = join(outDir, "entry.png");
copyFileSync(sheet, out);
console.log(out);
