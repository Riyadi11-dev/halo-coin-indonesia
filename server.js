const express = require("express");
const session = require("express-session");
const { DatabaseSync } = require("node:sqlite");
const bcrypt = require("bcryptjs");
const helmet = require("helmet");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const dotenv = require("dotenv");
dotenv.config();

const app = express();
const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, "data");
const UPLOAD_DIR = process.env.UPLOAD_DIR ? path.resolve(process.env.UPLOAD_DIR) : path.join(ROOT, "uploads");
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
  console.warn("PERINGATAN: Atur SESSION_SECRET minimal 32 karakter di .env sebelum digunakan.");
}
const sessionSecret = process.env.SESSION_SECRET || crypto.randomBytes(48).toString("hex");

const DB_PATH = process.env.DB_FILE || path.join(DATA_DIR, "halo-coin.sqlite");
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA journal_mode = WAL");
db.exec("PRAGMA foreign_keys = ON");
try { db.exec("ALTER TABLE users ADD COLUMN full_name TEXT"); } catch (e) {}
try { db.exec("ALTER TABLE users ADD COLUMN avatar_filename TEXT"); } catch (e) {}
try { db.exec("ALTER TABLE users ADD COLUMN age INTEGER"); } catch (e) {}
try { db.exec("ALTER TABLE users ADD COLUMN bank_name TEXT"); } catch (e) {}
try { db.exec("ALTER TABLE users ADD COLUMN bank_number TEXT"); } catch (e) {}
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('user','admin')),
  coins INTEGER NOT NULL DEFAULT 0 CHECK(coins >= 0),
  is_blocked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_login TEXT
);
CREATE TABLE IF NOT EXISTS ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  admin_id INTEGER REFERENCES users(id),
  amount INTEGER NOT NULL,
  note TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  image_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
  admin_note TEXT DEFAULT '',
  task_id INTEGER REFERENCES tasks(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  reward INTEGER NOT NULL DEFAULT 5,
  created_by INTEGER REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'published' CHECK(status IN ('draft','published','closed')),
  taken_by INTEGER REFERENCES users(id),
  taken_at TEXT
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  sender_role TEXT NOT NULL CHECK(sender_role IN ('user','admin')),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS redemption_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  coins INTEGER NOT NULL CHECK(coins > 0),
  note TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
`);

try { db.exec(`
CREATE TABLE IF NOT EXISTS task_claims (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 task_id INTEGER NOT NULL REFERENCES tasks(id),
 user_id INTEGER NOT NULL REFERENCES users(id),
 status TEXT NOT NULL DEFAULT 'claimed',
 claimed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 completed_at TEXT,
 UNIQUE(task_id, user_id)
)`);} catch(e){}
try { db.exec("CREATE INDEX IF NOT EXISTS idx_task_claims_task ON task_claims(task_id)"); } catch(e){}
try { db.exec("ALTER TABLE submissions ADD COLUMN claim_id INTEGER REFERENCES task_claims(id)"); } catch(e){}

function migrateTaskStatuses() {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='tasks'").get();
  if (!row || !row.sql || !row.sql.includes("'open'")) return;
  db.exec("PRAGMA foreign_keys = OFF");
  try {
    db.exec("BEGIN IMMEDIATE");
    db.exec(`CREATE TABLE tasks_migrated (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      reward INTEGER NOT NULL DEFAULT 5,
      created_by INTEGER REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'published' CHECK(status IN ('draft','published','closed')),
      taken_by INTEGER REFERENCES users(id),
      taken_at TEXT
    )`);
    db.exec(`INSERT INTO tasks_migrated (id,title,description,reward,created_by,status,taken_by,taken_at)
      SELECT id,title,description,reward,created_by,
        CASE status WHEN 'open' THEN 'published' WHEN 'closed' THEN 'closed' ELSE 'draft' END,
        taken_by,taken_at FROM tasks`);
    db.exec("DROP TABLE tasks");
    db.exec("ALTER TABLE tasks_migrated RENAME TO tasks");
    db.exec("COMMIT");
    console.log("Migrasi status tugas selesai: open -> published.");
  } catch (e) {
    try { db.exec("ROLLBACK"); } catch (rollbackErr) {}
    throw e;
  } finally {
    db.exec("PRAGMA foreign_keys = ON");
  }
}
migrateTaskStatuses();

function tx(fn) {
  db.exec("BEGIN IMMEDIATE");
  try { const result = fn(); db.exec("COMMIT"); return result; }
  catch (e) { try { db.exec("ROLLBACK"); } catch (rollbackErr) {} throw e; }
}

const countAdmin = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin'").get().n;
if (countAdmin === 0) {
  const email = (process.env.ADMIN_EMAIL || "admin@halocoin.local").toLowerCase();
  const password = process.env.ADMIN_PASSWORD || "GantiPasswordAdmin123!";
  const name = process.env.ADMIN_NAME || "Admin Utama";
  const hash = bcrypt.hashSync(password, 12);
  db.prepare(`INSERT INTO users (user_code,name,email,password_hash,role)
              VALUES (?,?,?,?, 'admin')`).run("HC-ADMIN-001", name, email, hash);
  console.log("Admin awal dibuat. Email:", email);
  if (!process.env.ADMIN_PASSWORD) console.log("Password awal: GantiPasswordAdmin123! (segera ubah melalui .env dan reset database demo bila perlu)");
} else {
  try {
    const envPw = process.env.ADMIN_PASSWORD || "";
    if (envPw && !bcrypt.compareSync(envPw, db.prepare("SELECT password_hash FROM users WHERE email=?").get((process.env.ADMIN_EMAIL || "admin@halocoin.local").toLowerCase()).password_hash)) {
      db.prepare("UPDATE users SET password_hash=? WHERE email=?").run(bcrypt.hashSync(envPw, 12), (process.env.ADMIN_EMAIL || "admin@halocoin.local").toLowerCase());
      console.log("Password Admin Utama diperbarui sesuai ADMIN_PASSWORD di .env.");
    }
  } catch (e) {}
}

// File-based session store (pure JS, no native addon needed)
class JsonSessionStore extends session.Store {
  constructor(filePath) {
    super();
    this.filePath = filePath;
    this.data = {};
    this.load();
  }
  load() {
    try {
      const raw = fs.readFileSync(this.filePath, "utf8");
      const parsed = JSON.parse(raw || "{}");
      this.data = (parsed && typeof parsed === "object") ? parsed : {};
    } catch {
      this.data = {};
    }
  }
  save() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(this.data));
  }
  get(sid, cb) { cb(null, this.data[sid]); }
  set(sid, sess, cb) { this.data[sid] = sess; this.save(); cb(null); }
  destroy(sid, cb) { delete this.data[sid]; this.save(); cb(null); }
  touch(sid, sess, cb) { this.set(sid, sess, cb); }
  length(cb) { cb(null, Object.keys(this.data).length); }
  all(cb) { cb(null, { ...this.data }); }
}

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com"],
      imgSrc: ["'self'", "data:"],
      scriptSrc: ["'self'"]
    }
  }
}));
app.set("trust proxy", Number(process.env.TRUST_PROXY_HOPS) || 0);
app.use(express.json({ limit: "200kb" }));
app.use(express.urlencoded({ extended: false, limit: "200kb" }));
app.use(session({
  store: new JsonSessionStore(path.join(DATA_DIR, "sessions.json")),
  name: "halo.sid",
  secret: sessionSecret,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    maxAge: 1000 * 60 * 60 * 8
  }
}));

const IMAGE_EXT = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp" };
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => cb(null, crypto.randomUUID() + (IMAGE_EXT[file.mimetype] || ".jpg"))
});
const upload = multer({
  storage,
  limits: { fileSize: 4 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ok = ["image/jpeg", "image/png", "image/webp"].includes(file.mimetype);
    cb(ok ? null : new Error("Format foto harus JPG, PNG, atau WEBP."), ok);
  }
});

function auth(req, res, next) {
  if (!req.session.userId) return res.status(401).json({ error: "Silakan login terlebih dahulu." });
  const user = db.prepare("SELECT * FROM users WHERE id=?").get(req.session.userId);
  if (!user || user.is_blocked) {
    req.session.destroy(() => {});
    return res.status(403).json({ error: "Akun tidak tersedia atau diblokir." });
  }
  req.user = user;
  next();
}
function admin(req, res, next) {
  if (req.user.role !== "admin") return res.status(403).json({ error: "Khusus Admin Utama." });
  next();
}
function safeUser(u) {
  return {
    id: u.id, userCode: u.user_code, user_code: u.user_code, name: u.name, email: u.email,
    role: u.role, coins: u.coins, blocked: !!u.is_blocked, is_blocked: u.is_blocked,
    createdAt: u.created_at, created_at: u.created_at, lastLogin: u.last_login, last_login: u.last_login,
    full_name: u.full_name || "", age: u.age ?? null, bank_name: u.bank_name || "",
    bank_number: u.bank_number || "", avatar_filename: u.avatar_filename || ""
  };
}

function adminProfile(u) {
  return safeUser(u);
}
function notify(userId, title, body) {
  db.prepare("INSERT INTO notifications (user_id,title,body) VALUES (?,?,?)")
    .run(userId, title, body);
}
function looksLikeImage(filePath) {
  try {
    const buf = Buffer.alloc(12);
    const fd = fs.openSync(filePath, "r");
    const read = fs.readSync(fd, buf, 0, 12, 0);
    fs.closeSync(fd);
    if (read < 12) return false;
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true;
    return buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP";
  } catch (e) {
    return false;
  }
}
function removeUpload(name) {
  if (!name) return;
  try { fs.unlinkSync(path.join(UPLOAD_DIR, path.basename(name))); } catch (e) {}
}
const rateBuckets = new Map();
function hitRate(key, max, windowMs) {
  const now = Date.now();
  const entry = rateBuckets.get(key) || { count: 0, reset: now + windowMs };
  if (now > entry.reset) { entry.count = 0; entry.reset = now + windowMs; }
  entry.count += 1;
  if (rateBuckets.size > 5000) rateBuckets.clear();
  rateBuckets.set(key, entry);
  return entry.count > max ? Math.ceil((entry.reset - now) / 1000) : 0;
}
function limitAuth(bucket, max) {
  return (req, res, next) => {
    const retry = hitRate(bucket + ":" + req.ip, max, 10 * 60 * 1000);
    if (!retry) return next();
    res.set("Retry-After", String(retry));
    res.status(429).json({ error: "Terlalu banyak percobaan. Coba lagi beberapa saat lagi." });
  };
}

function makeUserCode() {
  let code;
  do { code = "HC-" + crypto.randomBytes(4).toString("hex").toUpperCase(); }
  while (db.prepare("SELECT 1 FROM users WHERE user_code=?").get(code));
  return code;
}

app.post("/api/register", limitAuth("register", 30), async (req, res) => {
  try {
    const name = String(req.body.name || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    if (name.length < 2 || name.length > 70) return res.status(400).json({ error: "Nama harus 2–70 karakter." });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) return res.status(400).json({ error: "Email tidak valid." });
    if (password.length < 8 || password.length > 72) return res.status(400).json({ error: "Password minimal 8 karakter." });
    if (db.prepare("SELECT 1 FROM users WHERE email=?").get(email)) return res.status(409).json({ error: "Email sudah terdaftar." });
    const code = makeUserCode();
    const hash = await bcrypt.hash(password, 12);
    const result = db.prepare("INSERT INTO users (user_code,name,email,password_hash) VALUES (?,?,?,?)")
      .run(code, name, email, hash);
    notify(Number(result.lastInsertRowid), "Selamat datang!", "Akun Halo Coin berhasil dibuat. Kumpulkan poin melalui tugas.");
    res.json({ ok: true, message: "Pendaftaran berhasil. Silakan login.", userCode: code });
  } catch (e) {
    res.status(500).json({ error: "Pendaftaran gagal." });
  }
});

app.post("/api/login", limitAuth("login", 30), async (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  const user = db.prepare("SELECT * FROM users WHERE email=?").get(email);
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    return res.status(401).json({ error: "Email atau password salah." });
  }
  if (user.is_blocked) return res.status(403).json({ error: "Akun diblokir. Hubungi Admin Utama." });
  req.session.regenerate((err) => {
    if (err) return res.status(500).json({ error: "Tidak dapat membuat sesi login." });
    req.session.userId = user.id;
    db.prepare("UPDATE users SET last_login=CURRENT_TIMESTAMP WHERE id=?").run(user.id);
    res.json({ ok: true, user: safeUser(user) });
  });
});

app.post("/api/logout", auth, (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});
app.get("/api/me", auth, (req, res) => {
  res.json({ user: safeUser(req.user) });
});

app.put("/api/profile", auth, (req, res) => {
  const limits = { full_name: 120, bank_name: 80, bank_number: 64 };
  const fields = {};
  for (const [key, max] of Object.entries(limits)) {
    if (req.body[key] !== undefined) fields[key] = String(req.body[key]).trim().slice(0, max);
  }
  if (req.body.age !== undefined && req.body.age !== "") {
    const age = Number(req.body.age);
    if (!Number.isInteger(age) || age < 1 || age > 120) return res.status(400).json({ error: "Umur harus antara 1 dan 120." });
    fields.age = age;
  } else if (req.body.age === "") {
    fields.age = null;
  }
  const keys = Object.keys(fields);
  if (keys.length) {
    db.prepare(`UPDATE users SET ${keys.map((k) => `${k}=?`).join(", ")} WHERE id=?`).run(...keys.map((k) => fields[k]), req.user.id);
  }
  const user = db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id);
  res.json({ ok: true, user: safeUser(user) });
});

app.post("/api/profile/avatar", auth, upload.single("image"), (req, res) => {
  if (!req.file) return res.status(400).json({ error: "Pilih file avatar." });
  if (!looksLikeImage(req.file.path)) {
    removeUpload(req.file.filename);
    return res.status(400).json({ error: "Isi file bukan gambar JPG, PNG, atau WEBP yang valid." });
  }
  const previous = req.user.avatar_filename;
  db.prepare("UPDATE users SET avatar_filename=? WHERE id=?").run(req.file.filename, req.user.id);
  if (previous && previous !== req.file.filename) removeUpload(previous);
  const user = db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id);
  res.json({ ok: true, user: safeUser(user) });
});

app.get("/api/dashboard", auth, (req, res) => {
  const transactions = db.prepare("SELECT amount,note,created_at FROM ledger WHERE user_id=? ORDER BY id DESC LIMIT 8").all(req.user.id);
  const notifications = db.prepare("SELECT * FROM notifications WHERE user_id=? OR user_id IS NULL ORDER BY id DESC LIMIT 10").all(req.user.id);
  const submissions = db.prepare(`SELECT s.id, s.title, s.status, s.admin_note, s.created_at, t.title AS task_title
    FROM submissions s LEFT JOIN tasks t ON t.id=s.task_id WHERE s.user_id=? ORDER BY s.id DESC LIMIT 8`).all(req.user.id);
  res.json({ user: safeUser(req.user), transactions, notifications, submissions });
});

app.post("/api/submissions", auth, upload.single("image"), (req, res) => {
  const cleanup = () => { try { fs.unlinkSync(req.file.path); } catch (e) {} };
  if (!req.file) return res.status(400).json({ error: "Pilih foto bukti tugas." });
  if (!looksLikeImage(req.file.path)) {
    cleanup();
    return res.status(400).json({ error: "Isi file bukan gambar JPG, PNG, atau WEBP yang valid." });
  }
  const title = String(req.body.title || "").trim();
  const description = String(req.body.description || "").trim();
  if (title.length < 3 || title.length > 100 || description.length < 5 || description.length > 1000) {
    cleanup();
    return res.status(400).json({ error: "Judul atau deskripsi tugas tidak sesuai." });
  }
  const tid = Number(req.body.taskId) || null;
  let claim = null;
  if (tid) {
    const task = db.prepare("SELECT * FROM tasks WHERE id=?").get(tid);
    if (!task) { cleanup(); return res.status(404).json({ error: "Tugas tidak ditemukan." }); }
    if (task.status !== "published") { cleanup(); return res.status(400).json({ error: "Tugas belum dipublikasikan atau sudah ditutup." }); }
    claim = db.prepare("SELECT * FROM task_claims WHERE task_id=? AND user_id=? ORDER BY id DESC LIMIT 1").get(tid, req.user.id);
    if (!claim || claim.status === "rejected") {
      cleanup();
      return res.status(400).json({ error: "Ambil tugas ini terlebih dahulu sebelum mengirim jawaban." });
    }
    if (claim.status !== "claimed") {
      cleanup();
      return res.status(409).json({ error: "Jawaban untuk tugas ini sudah kamu kirim." });
    }
    const active = db.prepare("SELECT 1 FROM submissions WHERE task_id=? AND user_id=? AND status IN ('pending','approved')").get(tid, req.user.id);
    if (active) { cleanup(); return res.status(409).json({ error: "Anda sudah mengumpulkan tugas ini." }); }
  }
  tx(() => {
    db.prepare("INSERT INTO submissions (user_id,title,description,image_name,task_id,claim_id) VALUES (?,?,?,?,?,?)")
      .run(req.user.id, title, description, req.file.filename, tid, claim ? claim.id : null);
    if (claim) db.prepare("UPDATE task_claims SET status='completed', completed_at=CURRENT_TIMESTAMP WHERE id=?").run(claim.id);
    notify(null, "Bukti tugas baru", `${req.user.name} mengirim bukti tugas untuk diperiksa.`);
    notify(req.user.id, "Tugas terkirim", "Bukti tugas kamu sudah diterima dan menunggu pemeriksaan admin.");
  });
  res.json({ ok: true, message: "Bukti tugas berhasil dikirim." });
});

app.get("/uploads/:name", auth, (req, res) => {
  const name = path.basename(req.params.name);
  const row = db.prepare("SELECT user_id FROM submissions WHERE image_name=?").get(name);
  if (row) {
    if (req.user.role !== "admin" && row.user_id !== req.user.id) return res.sendStatus(403);
    return res.sendFile(path.join(UPLOAD_DIR, name));
  }
  const owner = db.prepare("SELECT id FROM users WHERE avatar_filename=?").get(name);
  if (!owner) return res.sendStatus(404);
  if (req.user.role !== "admin" && owner.id !== req.user.id) return res.sendStatus(403);
  res.sendFile(path.join(UPLOAD_DIR, name));
});

app.get("/api/notifications", auth, (req, res) => {
  const rows = db.prepare("SELECT * FROM notifications WHERE user_id=? OR user_id IS NULL ORDER BY id DESC LIMIT 50").all(req.user.id);
  res.json({ notifications: rows });
});
app.post("/api/notifications/:id/read", auth, (req, res) => {
  db.prepare("UPDATE notifications SET is_read=1 WHERE id=? AND (user_id=? OR user_id IS NULL)")
    .run(Number(req.params.id), req.user.id);
  res.json({ ok: true });
});
app.get("/api/messages", auth, (req, res) => {
  const rows = req.user.role === "admin"
    ? db.prepare(`SELECT m.*, u.name AS user_name, u.user_code FROM messages m JOIN users u ON u.id=m.user_id ORDER BY m.id ASC LIMIT 200`).all()
    : db.prepare(`SELECT m.*, u.name AS user_name, u.user_code FROM messages m JOIN users u ON u.id=m.user_id WHERE m.user_id=? ORDER BY m.id ASC LIMIT 200`).all(req.user.id);
  res.json({ messages: rows });
});

app.post("/api/messages", auth, (req, res) => {
  if (req.user.role === "admin") return res.status(400).json({ error: "Admin Utama membalas pesan melalui panel Admin." });
  const body = String(req.body.body || "").trim();
  if (body.length < 1 || body.length > 1000) return res.status(400).json({ error: "Pesan maksimal 1.000 karakter." });
  db.prepare("INSERT INTO messages (user_id,sender_role,body) VALUES (?, 'user', ?)").run(req.user.id, body);
  notify(null, "Pesan masuk", `Ada pesan baru dari ${req.user.name}.`);
  res.json({ ok: true });
});

app.post("/api/redemptions", auth, (req, res) => {
  const coins = Number(req.body.coins);
  const note = String(req.body.note || "").trim().slice(0, 300);
  if (!Number.isSafeInteger(coins) || coins < 1 || coins > req.user.coins) {
    return res.status(400).json({ error: "Jumlah poin tidak valid atau saldo tidak cukup." });
  }
  db.prepare("INSERT INTO redemption_requests (user_id,coins,note) VALUES (?,?,?)").run(req.user.id, coins, note);
  notify(req.user.id, "Pengajuan penukaran diterima", "Permintaan penukaran untuk penghargaan acara keluarga sudah dikirim ke Admin Utama dan siap diproses secara manual.");
  notify(null, "Pengajuan penukaran", `${req.user.name} mengirim pengajuan penghargaan acara melalui poin.`);
  res.json({ ok: true, message: "Pengajuan penghargaan acara tercatat ke admin." });
});

// Endpoints untuk tugas tugas (open tasks)
app.get("/api/tasks", auth, (req, res) => {
  const rows = db.prepare(`SELECT t.id, t.title, t.description, t.reward, t.status, t.created_by,
    COALESCE((SELECT COUNT(*) FROM submissions s WHERE s.task_id=t.id AND s.user_id=?),0) AS my_submissions,
    (SELECT json_group_array(json_object('user_id',u.id,'name',u.name,'claimed_at',tc.claimed_at,'status',tc.status))
      FROM task_claims tc JOIN users u ON u.id=tc.user_id WHERE tc.task_id=t.id AND tc.status <> 'rejected') AS claimers,
    COALESCE((SELECT tc2.status FROM task_claims tc2 WHERE tc2.task_id=t.id AND tc2.user_id=?),'') AS my_claim_status
    FROM tasks t WHERE t.status='published' ORDER BY t.id DESC`).all(req.user.id, req.user.id);
  res.json({ tasks: rows });
});

app.post("/api/tasks/:id/claim", auth, (req, res) => {
  const tid = Number(req.params.id);
  const task = db.prepare("SELECT * FROM tasks WHERE id=?").get(tid);
  if (!task) return res.status(404).json({ error: "Tugas tidak ditemukan." });
  if (task.status !== "published") return res.status(400).json({ error: "Tugas belum dipublikasikan atau sudah ditutup." });
  const existing = db.prepare("SELECT id,status FROM task_claims WHERE task_id=? AND user_id=?").get(tid, req.user.id);
  if (existing && existing.status !== "rejected") {
    const info = { claimed: "sedang kamu kerjakan", completed: "menunggu pemeriksaan admin", approved: "sudah selesai" }[existing.status] || existing.status;
    return res.status(409).json({ error: `Tugas ini ${info}.` });
  }
  if (existing) db.prepare("UPDATE task_claims SET status='claimed', claimed_at=CURRENT_TIMESTAMP, completed_at=NULL WHERE id=?").run(existing.id);
  else db.prepare("INSERT INTO task_claims (task_id,user_id,status) VALUES (?,?,'claimed')").run(tid, req.user.id);
  res.status(201).json({ ok: true, task_id: tid, claimer: req.user.name || null });
});

app.get("/api/admin/tasks", auth, admin, (_req, res) => {
  const rows = db.prepare(`SELECT t.*, u.name AS creator_name,
      (SELECT COUNT(*) FROM task_claims tc WHERE tc.task_id=t.id AND tc.status <> 'rejected') AS claimers_count,
      (SELECT COUNT(*) FROM submissions s WHERE s.task_id=t.id) AS answers_count
    FROM tasks t LEFT JOIN users u ON u.id=t.created_by ORDER BY t.id DESC`).all();
  res.json({ tasks: rows });
});

app.post("/api/admin/tasks", auth, admin, (req, res) => {
  const title = String(req.body.title || "").trim();
  const description = String(req.body.description || "").trim();
  const reward = Number.isSafeInteger(Number(req.body.reward)) ? Number(req.body.reward) : 5;
  const status = req.body.status === "draft" ? "draft" : "published";
  if (title.length < 3 || title.length > 100) return res.status(400).json({ error: "Judul tugas harus 3–100 karakter." });
  if (description.length < 5 || description.length > 1000) return res.status(400).json({ error: "Deskripsi tugas harus 5–1000 karakter." });
  if (reward < 1 || reward > 1000000) return res.status(400).json({ error: "Reward poin tidak valid." });
  const r = db.prepare("INSERT INTO tasks (title, description, reward, created_by, status) VALUES (?, ?, ?, ?, ?)").run(title, description, reward, req.user.id, status);
  if (status === "published") notify(null, "Tugas baru dari Admin Utama", `${title} — Reward ${reward} coin. Buka menu Pertanyaan untuk mengerjakannya.`);
  res.status(201).json({ ok: true, task: { id: Number(r.lastInsertRowid), title, description, reward, status } });
});

app.put("/api/admin/tasks/:id", auth, admin, (req, res) => {
  const tid = Number(req.params.id);
  const cur = db.prepare("SELECT * FROM tasks WHERE id=?").get(tid);
  if (!cur) return res.status(404).json({ error: "Tugas tidak ditemukan." });
  const title = req.body.title !== undefined ? String(req.body.title).trim() : cur.title;
  const description = req.body.description !== undefined ? String(req.body.description).trim() : cur.description;
  const reward = req.body.reward !== undefined ? Number(req.body.reward) : cur.reward;
  const status = req.body.status !== undefined ? String(req.body.status) : cur.status;
  if (title.length < 3 || title.length > 100) return res.status(400).json({ error: "Judul tugas harus 3–100 karakter." });
  if (description.length < 5 || description.length > 1000) return res.status(400).json({ error: "Deskripsi tugas harus 5–1000 karakter." });
  if (!Number.isSafeInteger(reward) || reward < 1 || reward > 1000000) return res.status(400).json({ error: "Reward poin tidak valid." });
  if (!["draft", "published", "closed"].includes(status)) return res.status(400).json({ error: "Status tugas tidak valid." });
  db.prepare("UPDATE tasks SET title=?, description=?, reward=?, status=? WHERE id=?").run(title, description, reward, status, tid);
  if (status === "published" && cur.status !== "published") {
    notify(null, "Tugas baru dari Admin Utama", `${title} — Reward ${reward} coin. Buka menu Pertanyaan untuk mengerjakannya.`);
  }
  res.json({ ok: true, task: { id: tid, title, description, reward, status } });
});

// Admin endpoints
app.get("/api/admin/overview", auth, admin, (_req, res) => {
  const users = db.prepare("SELECT COUNT(*) n FROM users WHERE role='user'").get().n;
  const online = db.prepare("SELECT COUNT(*) n FROM users WHERE role='user' AND last_login >= datetime('now','-15 minutes')").get().n;
  const totalCoins = db.prepare("SELECT COALESCE(SUM(coins),0) n FROM users").get().n;
  const pending = db.prepare("SELECT COUNT(*) n FROM submissions WHERE status='pending'").get().n;
  const pendingRedeems = db.prepare("SELECT COUNT(*) n FROM redemption_requests WHERE status='pending'").get().n;
  res.json({ users, onlineApprox: online, totalCoins, pending, pendingRedeems });
});
app.get("/api/admin/users", auth, admin, (req, res) => {
  const q = `%${String(req.query.q || "").slice(0, 80)}%`;
  const rows = db.prepare(`SELECT * FROM users WHERE role='user' AND (name LIKE ? OR email LIKE ? OR user_code LIKE ?) ORDER BY id DESC LIMIT 200`).all(q,q,q);
  res.json({ users: rows.map(adminProfile) });
});
app.get("/api/admin/users/:id", auth, admin, (req, res) => {
  const userId = Number(req.params.id);
  if (!Number.isSafeInteger(userId) || userId < 1) return res.status(400).json({ error: "ID pengguna tidak valid." });
  const user = db.prepare("SELECT * FROM users WHERE id=? AND role='user'").get(userId);
  if (!user) return res.status(404).json({ error: "Pengguna tidak ditemukan." });
  const ledger = db.prepare("SELECT COALESCE(SUM(amount),0) AS n FROM ledger WHERE user_id=?").get(userId).n;
  res.json({
    user: adminProfile(user),
    stats: {
      claims: db.prepare("SELECT COUNT(*) AS n FROM task_claims WHERE user_id=?").get(userId).n,
      submissions: db.prepare("SELECT COUNT(*) AS n FROM submissions WHERE user_id=?").get(userId).n,
      redemptions: db.prepare("SELECT COUNT(*) AS n FROM redemption_requests WHERE user_id=?").get(userId).n,
      messages: db.prepare("SELECT COUNT(*) AS n FROM messages WHERE user_id=?").get(userId).n,
      ledgerTotal: ledger
    }
  });
});
app.post("/api/admin/users/:id/coins", auth, admin, (req, res) => {
  const userId = Number(req.params.id);
  const amount = Number(req.body.amount);
  const note = String(req.body.note || "").trim().slice(0, 200);
  if (!Number.isSafeInteger(userId) || !Number.isSafeInteger(amount) || amount === 0 || Math.abs(amount) > 1000000) {
    return res.status(400).json({ error: "Jumlah poin tidak valid (maksimal 1.000.000)." });
  }
  const user = db.prepare("SELECT * FROM users WHERE id=? AND role='user'").get(userId);
  if (!user) return res.status(404).json({ error: "Pengguna tidak ditemukan." });
  if (user.coins + amount < 0) return res.status(400).json({ error: "Saldo tidak mencukupi untuk pengurangan." });
  db.prepare("UPDATE users SET coins=coins+? WHERE id=?").run(amount, userId);
  db.prepare("INSERT INTO ledger (user_id,admin_id,amount,note) VALUES (?,?,?,?)")
    .run(userId, req.user.id, amount, note || (amount > 0 ? "Penambahan poin oleh admin" : "Pengurangan poin oleh admin"));
  const updated = db.prepare("SELECT coins FROM users WHERE id=?").get(userId);
  notify(userId, amount > 0 ? "Poin bertambah" : "Poin berkurang",
    `${amount > 0 ? "+" : ""}${amount} coin. Catatan: ${note || "Perubahan oleh admin"}`);
  res.json({ ok: true, coins: updated.coins });
});
app.post("/api/admin/users/:id/block", auth, admin, (req, res) => {
  const userId = Number(req.params.id);
  const blocked = req.body.blocked === true;
  const user = db.prepare("SELECT * FROM users WHERE id=? AND role='user'").get(userId);
  if (!user) return res.status(404).json({ error: "Pengguna tidak ditemukan." });
  db.prepare("UPDATE users SET is_blocked=? WHERE id=?").run(blocked ? 1 : 0, userId);
  notify(userId, blocked ? "Akun diblokir" : "Akun diaktifkan kembali",
    blocked ? "Akses akun kamu dibatasi oleh Admin Utama." : "Akun kamu sudah dapat digunakan kembali.");
  res.json({ ok: true });
});

app.delete("/api/admin/users/:id", auth, admin, (req, res) => {
  const userId = Number(req.params.id);
  if (!Number.isSafeInteger(userId) || userId < 1) return res.status(400).json({ error: "ID pengguna tidak valid." });
  const user = db.prepare("SELECT * FROM users WHERE id=? AND role='user'").get(userId);
  if (!user) return res.status(404).json({ error: "Pengguna tidak ditemukan." });
  if (!user.is_blocked) return res.status(400).json({ error: "Blokir pengguna terlebih dahulu sebelum menghapus." });
  const files = db.prepare("SELECT image_name FROM submissions WHERE user_id=?").all(userId).map((r) => r.image_name);
  if (user.avatar_filename) files.push(user.avatar_filename);
  tx(() => {
    db.prepare("DELETE FROM submissions WHERE user_id=?").run(userId);
    db.prepare("UPDATE submissions SET claim_id=NULL WHERE claim_id IN (SELECT id FROM task_claims WHERE user_id=?)").run(userId);
    db.prepare("DELETE FROM task_claims WHERE user_id=?").run(userId);
    db.prepare("DELETE FROM ledger WHERE user_id=?").run(userId);
    db.prepare("UPDATE ledger SET admin_id=NULL WHERE admin_id=?").run(userId);
    db.prepare("DELETE FROM notifications WHERE user_id=?").run(userId);
    db.prepare("DELETE FROM messages WHERE user_id=?").run(userId);
    db.prepare("DELETE FROM redemption_requests WHERE user_id=?").run(userId);
    db.prepare("UPDATE tasks SET taken_by=NULL, taken_at=NULL WHERE taken_by=?").run(userId);
    db.prepare("UPDATE tasks SET created_by=NULL WHERE created_by=?").run(userId);
    db.prepare("DELETE FROM users WHERE id=?").run(userId);
  });
  files.forEach(removeUpload);
  res.json({ ok: true, message: "Pengguna dihapus." });
});

app.get("/api/admin/submissions", auth, admin, (_req, res) => {
  const rows = db.prepare(`SELECT s.*, u.name AS user_name, u.user_code, t.title AS task_title,
      tc.status AS claim_status, cu.name AS claimer_name
    FROM submissions s
    JOIN users u ON u.id=s.user_id
    LEFT JOIN tasks t ON t.id=s.task_id
    LEFT JOIN task_claims tc ON tc.id=s.claim_id
    LEFT JOIN users cu ON cu.id=tc.user_id
    ORDER BY s.id DESC LIMIT 100`).all();
  res.json({ submissions: rows });
});

app.post("/api/admin/submissions/:id/review", auth, admin, (req, res) => {
  const id = Number(req.params.id);
  const status = req.body.status;
  const note = String(req.body.note || "").trim().slice(0, 300);
  if (!["approved", "rejected"].includes(status)) return res.status(400).json({ error: "Status tidak valid." });
  const item = db.prepare("SELECT * FROM submissions WHERE id=?").get(id);
  if (!item) return res.status(404).json({ error: "Pengumpulan tugas tidak ditemukan." });
  if (item.status !== "pending") return res.status(409).json({ error: "Pengumpulan tugas sudah diperiksa." });
  let taskReward = null;
  let taskTitle = "";
  tx(() => {
    const task = item.task_id ? db.prepare("SELECT * FROM tasks WHERE id=?").get(item.task_id) : null;
    if (status === "approved" && task) {
      db.prepare("UPDATE users SET coins = coins + ? WHERE id = ?").run(task.reward, item.user_id);
      db.prepare("INSERT INTO ledger (user_id, admin_id, amount, note) VALUES (?, ?, ?, ?)")
        .run(item.user_id, req.user.id, task.reward, "Reward penyelesaian tugas: " + task.title);
      taskReward = task.reward;
      taskTitle = task.title;
    }
    if (item.claim_id) {
      db.prepare("UPDATE task_claims SET status=? WHERE id=?").run(status === "approved" ? "approved" : "rejected", item.claim_id);
    }
    db.prepare("UPDATE submissions SET status = ?, admin_note = ? WHERE id = ?").run(status, note, id);
  });
  if (status === "approved") {
    const body = taskReward
      ? `Tugas "${taskTitle}" disetujui. Kamu menerima +${taskReward} coin.${note ? " Catatan admin: " + note : ""}`
      : (note || "Admin menyetujui bukti tugas kamu.");
    notify(item.user_id, "Tugas disetujui", body);
  } else {
    notify(item.user_id, "Tugas perlu diperbaiki", note || "Admin menolak bukti tugas kamu. Ambil ulang tugas ini untuk mengirim ulang jawaban.");
  }
  res.json({ ok: true, reward: taskReward });
});

app.get("/api/admin/messages", auth, admin, (_req, res) => {
  const rows = db.prepare(`SELECT m.*,u.name,u.user_code FROM messages m JOIN users u ON u.id=m.user_id ORDER BY m.id DESC LIMIT 200`).all();
  res.json({ messages: rows });
});
app.post("/api/admin/messages/:userId", auth, admin, (req, res) => {
  const userId = Number(req.params.userId);
  const body = String(req.body.body || "").trim();
  if (!body || body.length > 1000) return res.status(400).json({ error: "Pesan maksimal 1.000 karakter." });
  const user = db.prepare("SELECT id FROM users WHERE id=? AND role='user'").get(userId);
  if (!user) return res.status(404).json({ error: "Pengguna tidak ditemukan." });
  db.prepare("INSERT INTO messages (user_id,sender_role,body) VALUES (?, 'admin', ?)").run(userId, body);
  notify(userId, "Pesan dari Admin Utama", body);
  res.json({ ok: true });
});

app.delete("/api/admin/messages/:id", auth, admin, (req, res) => {
  const r = db.prepare("DELETE FROM messages WHERE id = ?").run(Number(req.params.id));
  if (!r.changes) return res.status(404).json({ error: "Pesan tidak ditemukan." });
  res.json({ ok: true });
});

app.delete("/api/admin/tasks/:id", auth, admin, (req, res) => {
  const tid = Number(req.params.id);
  if (!db.prepare("SELECT id FROM tasks WHERE id = ?").get(tid)) return res.status(404).json({ error: "Tugas tidak ditemukan." });
  const files = db.prepare("SELECT image_name FROM submissions WHERE task_id = ?").all(tid).map((r) => r.image_name);
  tx(() => {
    db.prepare("DELETE FROM submissions WHERE task_id = ?").run(tid);
    db.prepare("DELETE FROM task_claims WHERE task_id = ?").run(tid);
    db.prepare("DELETE FROM tasks WHERE id = ?").run(tid);
  });
  files.forEach(removeUpload);
  res.json({ ok: true });
});

app.delete("/api/admin/submissions/:id", auth, admin, (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare("SELECT * FROM submissions WHERE id = ?").get(id);
  if (!row) return res.status(404).json({ error: "Pengumpulan tugas tidak ditemukan." });
  tx(() => {
    if (row.claim_id) db.prepare("UPDATE task_claims SET status='claimed', completed_at=NULL WHERE id=?").run(row.claim_id);
    db.prepare("DELETE FROM submissions WHERE id = ?").run(id);
  });
  removeUpload(row.image_name);
  res.json({ ok: true });
});

app.delete("/api/admin/tasks/:taskId/submissions", auth, admin, (req, res) => {
  const tid = Number(req.params.taskId);
  if (!db.prepare("SELECT id FROM tasks WHERE id = ?").get(tid)) return res.status(404).json({ error: "Tugas tidak ditemukan." });
  const files = db.prepare("SELECT image_name FROM submissions WHERE task_id = ?").all(tid).map((x) => x.image_name);
  const r = db.prepare("DELETE FROM submissions WHERE task_id = ?").run(tid);
  files.forEach(removeUpload);
  res.json({ deletedSubmissions: r.changes });
});

app.get("/api/admin/redemptions", auth, admin, (_req, res) => {
  const rows = db.prepare(`SELECT r.*,u.name,u.user_code FROM redemption_requests r JOIN users u ON u.id=r.user_id ORDER BY r.id DESC LIMIT 100`).all();
  res.json({ requests: rows });
});
app.post("/api/admin/redemptions/:id/review", auth, admin, (req, res) => {
  const id = Number(req.params.id);
  const status = req.body.status;
  if (!["approved","rejected"].includes(status)) return res.status(400).json({ error: "Status tidak valid." });
  const item = db.prepare("SELECT * FROM redemption_requests WHERE id=?").get(id);
  if (!item || item.status !== "pending") return res.status(404).json({ error: "Permintaan tidak ditemukan atau sudah diproses." });
  db.prepare("UPDATE redemption_requests SET status=? WHERE id=?").run(status, id);
  notify(item.user_id, status === "approved" ? "Penghargaan acara disetujui" : "Pengajuan penukaran ditolak",
    status === "approved" ? `Pengajuan penghargaan acara keluarga disetujui. Klaim manual kepada Admin Utama.` : "Pengajuan penghargaan acara ditolak.");
  res.json({ ok: true });
});
app.post("/api/admin/notify", auth, admin, (req, res) => {
  const title = String(req.body.title || "").trim().slice(0, 100);
  const body = String(req.body.body || "").trim().slice(0, 500);
  if (!title || !body) return res.status(400).json({ error: "Judul dan isi notifikasi wajib." });
  db.prepare("INSERT INTO notifications (user_id,title,body) VALUES (NULL,?,?)").run(title, body);
  res.json({ ok: true });
});

app.use("/api", (_req, res) => res.status(404).json({ error: "Endpoint tidak ditemukan." }));
app.use(express.static(path.join(ROOT, "public")));
app.get("*", (_req, res) => res.sendFile(path.join(ROOT, "public", "index.html")));
app.use((err, _req, res, _next) => {
  console.error(err.message);
  res.status(400).json({ error: err.message || "Permintaan tidak dapat diproses." });
});

app.listen(PORT, "0.0.0.0", () => console.log(`Halo Coin Indonesia berjalan di http://localhost:${PORT}`));