import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const ROOT = path.resolve(import.meta.dirname, "..");
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, "data");
const UPLOAD_DIR = process.env.UPLOAD_DIR ? path.resolve(process.env.UPLOAD_DIR) : path.join(ROOT, "uploads");
const DB_SRC = process.env.DB_FILE || path.join(DATA_DIR, "halo-coin.sqlite");
const OUT_DIR = path.join(ROOT, "railway-upload");
const OUT_DB = path.join(OUT_DIR, "halo-coin.sqlite");

if (!fs.existsSync(DB_SRC)) {
  console.error(`Database tidak ditemukan: ${DB_SRC}`);
  process.exit(1);
}

fs.rmSync(OUT_DIR, { recursive: true, force: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

const db = new DatabaseSync(DB_SRC);
db.exec(`VACUUM INTO '${OUT_DB.replaceAll("'", "''")}'`);
db.close();

const uploads = fs.existsSync(UPLOAD_DIR) ? fs.readdirSync(UPLOAD_DIR) : [];
if (uploads.length > 0) {
  fs.cpSync(UPLOAD_DIR, path.join(OUT_DIR, "uploads"), { recursive: true });
}

const size = fs.statSync(OUT_DB).size;
console.log(`Database siap: ${OUT_DB} (${size} byte)`);
console.log(`Berkas unggahan: ${uploads.length} berkas`);
console.log("Unggah ke volume Railway setelah railway login dan railway link:");
console.log("  railway volume files upload ./railway-upload/halo-coin.sqlite /halo-coin.sqlite --overwrite");
console.log("  railway volume files upload ./railway-upload/uploads /uploads");
