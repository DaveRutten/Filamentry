/**
 * Builds the bundled catalogue snapshot from SpoolmanDB (https://github.com/Donkie/SpoolmanDB, MIT).
 *
 *   npx tsx scripts/build-catalog.ts [filaments.json] [materials.json]
 *
 * Without arguments the compiled files are downloaded from the SpoolmanDB site. Writes
 * server/catalog/spoolmandb/catalog.json and meta.json. LICENSE is kept next to them (copy it from the repository when updating).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CATALOG_SOURCE, MATERIALS_SOURCE } from "../src/catalog/source.js";
import { DERIVATION_NOTE, deriveCatalog, type CatalogMeta, type RawFilament } from "../src/catalog/derive.js";

const outDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "catalog", "spoolmandb");

async function read(arg: string | undefined, url: string): Promise<unknown> {
  if (arg) return JSON.parse(fs.readFileSync(arg, "utf8"));
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

const raw = (await read(process.argv[2], CATALOG_SOURCE)) as RawFilament[];
await read(process.argv[3], MATERIALS_SOURCE); // checked to exist; materials are not needed for the snapshot
const catalog = deriveCatalog(raw);
const meta: CatalogMeta = {
  source: CATALOG_SOURCE,
  materialsSource: MATERIALS_SOURCE,
  fetchedAt: new Date().toISOString(),
  entries: catalog.rows.length,
  manufacturers: catalog.manufacturers.length,
  license: "MIT",
  copyright: "Copyright (c) 2024 Donkie",
  derivation: DERIVATION_NOTE,
};
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, "catalog.json"), JSON.stringify(catalog));
fs.writeFileSync(path.join(outDir, "meta.json"), JSON.stringify(meta, null, 2) + "\n");
console.log(`${meta.entries} filaments from ${meta.manufacturers} manufacturers -> ${outDir}`);
