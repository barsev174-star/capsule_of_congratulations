import { createHash } from "node:crypto";
import { createReadStream, constants } from "node:fs";
import { copyFile, lstat, mkdir, readdir, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

const kinds = ["cards", "gift-options"];
const isInside = (parent, candidate) => {
  const offset = relative(parent, candidate);
  return offset === "" || (offset !== ".." && !offset.startsWith(".." + sep) && !isAbsolute(offset));
};

async function directory(path) {
  const info = await lstat(path);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("Expected a regular directory");
  return realpath(path);
}

async function digest(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

async function inventory(root, allowMissingKind = false) {
  const files = new Map();
  for (const kind of kinds) {
    const kindRoot = join(root, kind);
    try {
      await directory(kindRoot);
    } catch (error) {
      if (allowMissingKind && error.code === "ENOENT") continue;
      throw error;
    }
    for (const entry of await readdir(kindRoot)) {
      if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(entry)) throw new Error("Unexpected card directory");
      const cardRoot = join(kindRoot, entry);
      await directory(cardRoot);
      for (const name of await readdir(cardRoot)) {
        const path = join(cardRoot, name);
        if (name === ".views") {
          await directory(path);
          continue;
        }
        const info = await lstat(path);
        if (!info.isFile() || info.isSymbolicLink()) throw new Error("Unexpected item in card directory");
        files.set(join(kind, entry, name), { bytes: info.size, sha256: await digest(path) });
      }
    }
  }
  return files;
}

function verify(source, destination) {
  if (source.size !== destination.size) throw new Error("Different file counts");
  for (const [path, original] of source) {
    const copy = destination.get(path);
    if (!copy || original.bytes !== copy.bytes || original.sha256 !== copy.sha256) throw new Error("Size or SHA-256 mismatch");
  }
}

async function verifyReferences(files) {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required for the reference check");
  const { default: pg } = await import("pg");
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    const { rows } = await db.query(`
      SELECT 'cards' AS kind, card_id, public_url AS route, size_bytes FROM card_media_assets
      UNION ALL
      SELECT 'gift-options', p.card_id, o.image_url, NULL
      FROM gift_poll_options o JOIN gift_polls p ON p.id = o.poll_id
      WHERE o.deleted_at IS NULL AND o.image_url LIKE '/uploads/gift-options/%'
    `);
    let missing = 0;
    for (const { kind, card_id, route, size_bytes } of rows) {
      const prefix = `/uploads/${kind}/${card_id}/`;
      const name = route.startsWith(prefix) ? route.slice(prefix.length) : "";
      const file = /^[a-z0-9_-]+\.(?:jpe?g|png|webp)$/i.test(name) && files.get(join(kind, card_id, name));
      if (!file || (size_bytes !== null && file.bytes !== size_bytes)) missing++;
    }
    if (missing > 0) throw new Error(`Missing or inconsistent database file references: ${missing}`);
    return rows.length;
  } finally {
    await db.end();
  }
}

async function main() {
  const [mode, sourceArg, destinationArg, databaseFlag, extra] = process.argv.slice(2);
  if (!["copy", "verify"].includes(mode) || !sourceArg || !destinationArg ||
      (databaseFlag && databaseFlag !== "--database") || extra) {
    throw new Error("Usage: node scripts/migrate-private-card-media.mjs copy|verify SOURCE PRIVATE_DESTINATION [--database]");
  }
  const source = await directory(resolve(sourceArg));
  const destinationPath = resolve(destinationArg);
  // Require a pre-existing, resolved parent before creating anything.
  const destination = join(await directory(dirname(destinationPath)), basename(destinationPath));
  if (isInside(source, destination) || isInside(destination, source) ||
      destination.split(sep).some((part) => part.toLowerCase() === "public")) {
    throw new Error("Destination must be separate and outside public");
  }
  const original = await inventory(source, true);
  if (mode === "copy") {
    await mkdir(destination, { mode: 0o700 }).catch((error) => { if (error.code !== "EEXIST") throw error; });
    await directory(destination);
    for (const kind of kinds) {
      const path = join(destination, kind);
      await mkdir(path, { mode: 0o700 }).catch((error) => { if (error.code !== "EEXIST") throw error; });
      await directory(path);
    }
    for (const [path, metadata] of original) {
      const target = join(destination, path);
      await mkdir(dirname(target), { mode: 0o700 }).catch((error) => { if (error.code !== "EEXIST") throw error; });
      await directory(dirname(target));
      try {
        await copyFile(join(source, path), target, constants.COPYFILE_EXCL);
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
        const info = await lstat(target);
        if (!info.isFile() || info.isSymbolicLink() || info.size !== metadata.bytes || await digest(target) !== metadata.sha256) {
          throw new Error("Existing destination file differs");
        }
      }
    }
  }
  verify(original, await inventory(await directory(destination)));
  verify(original, await inventory(source, true));
  const counts = Object.fromEntries(kinds.map(kind => [kind, { files: 0, bytes: 0 }]));
  for (const [path, { bytes }] of original) {
    const bucket = counts[path.split(sep)[0]];
    bucket.files++;
    bucket.bytes += bytes;
  }
  const databaseReferences = databaseFlag ? await verifyReferences(original) : undefined;
  console.log(JSON.stringify({ verified: true, counts, databaseReferences }));
}

main().catch((error) => {
  console.error(error.code ? `Media migration failed: ${error.code}` : error.message);
  process.exitCode = 1;
});
