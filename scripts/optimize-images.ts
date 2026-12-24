import { join } from "path";

import { createLogger } from "../src/utils/logger.ts";

const logger = createLogger();
const imageDirectory = join(import.meta.dirname, "../public/img");

async function optimizeImage(name: string): Promise<{ original: number; optimized: number }> {
  const file = Bun.file(join(imageDirectory, name));
  const image = file.image();
  if (name.endsWith(".png")) image.png({ palette: true, compressionLevel: 9 });
  else if (name.endsWith(".webp")) image.webp({ quality: 80 });
  else image.jpeg({ quality: 80, progressive: true });

  const original = file.size;
  const bytes = await image.bytes();
  if (bytes.byteLength >= original) return { original, optimized: original };
  await file.write(bytes);
  return { original, optimized: bytes.byteLength };
}

function formatRow(name: string, original: number, optimized: number): string {
  const saved = original - optimized;
  const savings =
    saved > 0 ? `${formatBytes(saved)} (${((saved / original) * 100).toFixed(1)}%)` : "no change";
  return `${name.padEnd(30)}${formatBytes(original).padEnd(12)}${formatBytes(optimized).padEnd(12)}${savings}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const names = [...new Bun.Glob("*.{png,webp,jpg,jpeg}").scanSync(imageDirectory)].sort();
const rows: string[] = [];
const total = { original: 0, optimized: 0 };
for (const name of names) {
  const { original, optimized } = await optimizeImage(name);
  rows.push(formatRow(name, original, optimized));
  total.original += original;
  total.optimized += optimized;
}

const header = `${"File".padEnd(30)}${"Original".padEnd(12)}${"Optimized".padEnd(12)}Savings`;
const divider = "-".repeat(70);
logger.box(
  "Image Optimization Results",
  [header, divider, ...rows, divider, formatRow("Total", total.original, total.optimized)].join(
    "\n",
  ),
);
