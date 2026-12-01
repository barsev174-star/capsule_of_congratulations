import { copyFileSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";

const [mode, destination] = process.argv.slice(2);
if (!destination || !["none", "marketing", "runtime"].includes(mode)) {
  throw new Error("Usage: package-personal-gift-runtime.mjs <none|marketing|runtime> <destination>");
}
mkdirSync(destination, { recursive: true });
if (mode === "none") process.exit(0);

for (const product of readdirSync("gift-runtime", { withFileTypes: true }).filter((entry) => entry.isDirectory())) {
  const root = join("gift-runtime", product.name);
  for (const version of readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory() && /^v\d+$/.test(entry.name))) {
    const source = join(root, version.name);
    const manifest = JSON.parse(readFileSync(join(source, "files.json"), "utf8"));
    for (const file of manifest) {
      if (!/^[\w.\/-]+$/.test(file) || file.split("/").some((part) => !part || part === "." || part === "..")) {
        throw new Error("Invalid gift asset: " + file);
      }
      if (mode === "marketing" && (!file.startsWith("media/") || file === "media/loading.webp")) continue;
      const target = join(destination, product.name, version.name, file);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(join(source, file), target);
    }
  }
}
