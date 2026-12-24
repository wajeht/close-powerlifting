import { join } from "path";
import { pathToFileURL } from "url";

import { createLogger } from "../src/utils/logger.ts";

const logger = createLogger();
const page = pathToFileURL(join(import.meta.dirname, "og-image.html"));
const outputFile = join(import.meta.dirname, "../public/img/og.png");

// Drives an installed Chrome or Chromium, always as a fresh headless process.
await using view = new Bun.WebView({ backend: { type: "chrome", url: false } });
await view.navigate(page.href);
// The initial size includes Chrome's window frame; resizing sets the page itself.
await view.resize(1200, 630);
await view.evaluate("document.fonts.ready.then(() => true)");
const screenshot = await view.screenshot({ encoding: "buffer" });
await new Bun.Image(screenshot).png({ palette: true, compressionLevel: 9 }).write(outputFile);

logger.info(`OG image generated at ${outputFile}`);
