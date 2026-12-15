import fs from "fs";
import path from "path";
import { brotliCompressSync } from "node:zlib";
import { minify as minifyHtml } from "html-minifier-terser";
import { minify as terserMinify } from "terser";

// __dirname exists in the CommonJS build; ESM runners (vpx) resolve from the project root instead.
const projectRoot = typeof __dirname !== "undefined" ? path.join(__dirname, "..") : process.cwd();
const distDir = path.join(projectRoot, "dist");
const viewsDir = path.join(projectRoot, "src", "routes");

function getAllFiles(dir: string, ext: string, files: string[] = []): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "fixtures") continue;
      getAllFiles(fullPath, ext, files);
    } else if (entry.name.endsWith(ext) && !entry.name.endsWith(`.min${ext}`)) {
      files.push(fullPath);
    }
  }

  return files;
}

async function minifyJavaScript(): Promise<void> {
  const jsFiles = getAllFiles(distDir, ".js");

  console.log(`Minifying ${jsFiles.length} JavaScript files...`);

  for (const file of jsFiles) {
    const code = fs.readFileSync(file, "utf8");

    const out = await terserMinify(code, {
      compress: true,
      mangle: true,
      format: {
        comments: true,
      },
    });

    fs.writeFileSync(file, out.code ?? code, "utf8");
  }

  console.log(`Minified ${jsFiles.length} JavaScript files`);
}

async function minifyHtmlFiles(): Promise<void> {
  const htmlFiles = getAllFiles(viewsDir, ".html");

  console.log(`Minifying ${htmlFiles.length} HTML files...`);

  const minifyOptions = {
    collapseWhitespace: true,
    removeComments: true,
    removeOptionalTags: false,
    removeRedundantAttributes: false,
    removeScriptTypeAttributes: false,
    removeStyleLinkTypeAttributes: false,
    useShortDoctype: true,
    minifyCSS: true,
    minifyJS: {
      compress: false,
      mangle: false,
      output: { comments: false },
    },
    conservativeCollapse: false,
    preserveLineBreaks: false,
    removeEmptyAttributes: true,
    removeAttributeQuotes: false,
    keepClosingSlash: true,
    ignoreCustomFragments: [/<%[\s\S]*?%>/, /<\?[\s\S]*?\?>/],
  };

  for (const file of htmlFiles) {
    const content = fs.readFileSync(file, "utf8");
    const minified = (await minifyHtml(content, minifyOptions)) as string;
    fs.writeFileSync(file, minified, "utf8");
  }

  console.log(`Minified ${htmlFiles.length} HTML files`);
}

async function main(): Promise<void> {
  console.log("Starting minification...\n");

  await Promise.all([minifyJavaScript(), minifyHtmlFiles()]);

  const stylesheet = path.join(projectRoot, "public", "css", "style.css");
  if (fs.existsSync(stylesheet)) {
    fs.writeFileSync(`${stylesheet}.br`, brotliCompressSync(fs.readFileSync(stylesheet)));
  }

  console.log("\nMinification complete!");
}

main().catch((error) => {
  console.error("Minification failed:", error);
  process.exit(1);
});
