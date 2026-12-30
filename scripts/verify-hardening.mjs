import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const envFile = path.join(root, ".env");
const env = {};
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const i = line.indexOf("=");
    if (i >= 0) env[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
}
const BASE = process.argv[2] || "http://127.0.0.1:3000";
const UPLOAD_DIR = process.argv[3] || "";
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || env.ADMIN_EMAIL || "admin@halocoin.local";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || env.ADMIN_PASSWORD || "GantiPasswordAdmin123!";
const stamp = Date.now();

function client() {
  let cookie = "";
  return async function req(method, urlPath, body) {
    const headers = {};
    if (cookie) headers.cookie = cookie;
    let payload;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined && method !== "GET") {
      headers["content-type"] = "application/json";
      payload = JSON.stringify(body);
    }
    const res = await fetch(BASE + urlPath, { method, headers, body: payload, redirect: "manual" });
    for (const c of res.headers.getSetCookie ? res.headers.getSetCookie() : []) {
      if (c.split(";")[0].startsWith("halo.sid=")) cookie = c.split(";")[0];
    }
    const text = await res.text();
    let data = text;
    try { data = JSON.parse(text); } catch (e) { data = text.slice(0, 200); }
    return { status: res.status, data, headers: res.headers };
  };
}

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
function pngBlob() { return new Blob([Buffer.from(PNG, "base64")], { type: "image/png" }); }
function fakeBlob() { return new Blob([Buffer.from("bukan gambar sama sekali, ini teks biasa")], { type: "image/png" }); }

const results = [];
let failed = 0;
function check(name, ok, detail = "") {
  results.push(ok);
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
}
function listUploads() {
  if (!UPLOAD_DIR) return [];
  try { return fs.readdirSync(UPLOAD_DIR); } catch (e) { return []; }
}

const admin = client();
const user = client();
await admin("POST", "/api/login", { email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
const title = "Soal Uji Hardening " + stamp;
const created = await admin("POST", "/api/admin/tasks", { title, description: "Soal untuk menguji validasi unggahan dan pembersihan berkas.", reward: 5, status: "published" });
const tid = created.data.task.id;

const email = `uji.hard.${stamp}@halocoin.test`;
await user("POST", "/api/register", { name: "Uji Hardening", email, password: "UjiPass!23456" });
await user("POST", "/api/login", { email, password: "UjiPass!23456" });
const claim = await user("POST", `/api/tasks/${tid}/claim`, {});
check("Klaim tugas untuk uji unggahan", claim.status === 201, `status ${claim.status}`);

const fake = new FormData();
fake.append("title", "Jawaban palsu");
fake.append("description", "Berkas ini teks biasa yang mengaku sebagai PNG.");
fake.append("taskId", String(tid));
fake.append("image", fakeBlob(), "palsu.png");
const beforeFake = listUploads().length;
const fakeRes = await user("POST", "/api/submissions", fake);
check("Unggahan teks berkedok PNG ditolak (400)", fakeRes.status === 400 && String(fakeRes.data.error || "").includes("bukan gambar"), `status ${fakeRes.status} ${JSON.stringify(fakeRes.data).slice(0, 90)}`);
check("Berkas palsu tidak tertinggal di folder upload", listUploads().length === beforeFake, `sebelum ${beforeFake}, sesudah ${listUploads().length}`);

const real = new FormData();
real.append("title", "Jawaban asli");
real.append("description", "Jawaban dengan berkas PNG yang valid untuk uji pembersihan.");
real.append("taskId", String(tid));
real.append("image", pngBlob(), "asli.png");
const realRes = await user("POST", "/api/submissions", real);
check("Unggahan PNG valid diterima", realRes.status === 200, `status ${realRes.status} ${JSON.stringify(realRes.data).slice(0, 80)}`);
const afterReal = listUploads();
check("Berkas valid tersimpan di folder upload", afterReal.length === beforeFake + 1, `jumlah ${afterReal.length}`);

const del = await admin("DELETE", `/api/admin/tasks/${tid}`);
check("Admin menghapus tugas", del.status === 200, `status ${del.status}`);
const afterDel = listUploads();
check("Berkas bukti ikut terhapus dari folder upload", afterDel.length === beforeFake, `jumlah ${afterDel.length}`);

let lastStatus = 0;
let retryAfter = "";
for (let i = 0; i < 35; i += 1) {
  const r = await client()("POST", "/api/login", { email: "tidakada" + i + "@halocoin.test", password: "salah-sekali-123" });
  lastStatus = r.status;
  retryAfter = r.headers.get("retry-after") || "";
  if (r.status === 429) break;
}
check("Rate limit login berlaku (429 + Retry-After)", lastStatus === 429 && retryAfter.length > 0, `status ${lastStatus}, Retry-After ${retryAfter}`);

console.log(`\nRINGKASAN ${JSON.stringify({ lulus: results.filter(Boolean).length, gagal: failed, total: results.length, base: BASE })}`);
process.exit(failed ? 1 : 0);
