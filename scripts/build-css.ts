import { watch } from "fs";
import { join } from "path";
import { brotliCompressSync } from "zlib";

import tailwind from "bun-plugin-tailwind";

import { createLogger } from "../src/utils/logger.ts";

const logger = createLogger();
const projectDirectory = join(import.meta.dirname, "..");
const stylesheet = join(projectDirectory, "public/css/style.css");

async function buildCss(): Promise<void> {
  const { outputs } = await Bun.build({
    entrypoints: [join(projectDirectory, "public/css/tailwind.css")],
    minify: true,
    plugins: [tailwind],
  });
  const css = await outputs[0]!.text();
  await Bun.write(stylesheet, css);
  // Production serves this copy to browsers that accept Brotli.
  await Bun.write(`${stylesheet}.br`, brotliCompressSync(css));
  logger.info(`Built public/css/style.css (${(css.length / 1024).toFixed(1)} KB)`);
}

await buildCss();

if (Bun.argv.includes("--watch")) {
  let pending: ReturnType<typeof setTimeout> | undefined;
  function scheduleBuild() {
    clearTimeout(pending);
    pending = setTimeout(() => {
      buildCss().catch((error: unknown) => logger.error("Stylesheet build failed", error));
    }, 50);
  }
  watch(join(projectDirectory, "src"), { recursive: true }, scheduleBuild);
  watch(join(projectDirectory, "public/css/tailwind.css"), scheduleBuild);
}
