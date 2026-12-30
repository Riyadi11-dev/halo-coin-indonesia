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
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed'))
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

try { db.exec("ALTER TABLE submissions ADD COLUMN task_id INTEGER REFERENCES tasks(id)"); } catch(e) {}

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

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, crypto.randomUUID() + ext);
  }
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
    id: u.id, userCode: u.user_code, name: u.name, email: u.email,
    role: u.role, coins: u.coins, blocked: !!u.is_blocked,
    createdAt: u.created_at, lastLogin: u.last_login
  };
}
function notify(userId, title, body) {
  db.prepare("INSERT INTO notifications (user_id,title,body) VALUES (?,?,?)")
    .run(userId, title, body);
}
function makeUserCode() {
  let code;
  do { code = "HC-" + crypto.randomBytes(4).toString("hex").toUpperCase(); }
  while (db.prepare("SELECT 1 FROM users WHERE user_code=?").get(code));
  return code;
}

app.post("/api/register", async (req, res) => {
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

app.post("/api/login", async (req, res) => {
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
app.get("/api/me", auth, (req, res) => res.json({ user: safeUser(req.user) }));

app.get("/api/dashboard", auth, (req, res) => {
  const transactions = db.prepare("SELECT amount,note,created_at FROM ledger WHERE user_id=? ORDER BY id DESC LIMIT 8").all(req.user.id);
  const notifications = db.prepare("SELECT * FROM notifications WHERE user_id=? OR user_id IS NULL ORDER BY id DESC LIMIT 10").all(req.user.id);
  const submissions = db.prepare("SELECT id,title,status,created_at FROM submissions WHERE user_id=? ORDER BY id DESC LIMIT 8").all(req.user.id);
  res.json({ user: safeUser(req.user), transactions, notifications, submissions });
});

app.post("/api/submissions", auth, upload.single("image"), (req, res) => {
  if (!req.file) return res.status(400).json({ error: "Pilih foto bukti tugas." });
  const title = String(req.body.title || "").trim();
  const description = String(req.body.description || "").trim();
  if (title.length < 3 || title.length > 100 || description.length < 5 || description.length > 1000) {
    fs.unlinkSync(req.file.path);
    return res.status(400).json({ error: "Judul atau deskripsi tugas tidak sesuai." });
  }
const taskId = req.body.taskId ? Number(req.body.taskId) : null;
  db.prepare("INSERT INTO submissions (user_id,title,description,image_name,task_id) VALUES (?,?,?,?,?)")
    .run(req.user.id, title, description, req.file.filename, taskId);
  notify(null, "Bukti tugas baru", `${req.user.name} mengirim bukti tugas untuk diperiksa.`);
  notify(req.user.id, "Tugas terkirim", "Bukti tugas kamu sudah diterima dan menunggu pemeriksaan admin.");
  res.json({ ok: true, message: "Bukti tugas berhasil dikirim." });
});

app.get("/uploads/:name", auth, (req, res) => {
  const row = db.prepare("SELECT user_id FROM submissions WHERE image_name=?").get(req.params.name);
  if (!row) return res.sendStatus(404);
  if (req.user.role !== "admin" && row.user_id !== req.user.id) return res.sendStatus(403);
  res.sendFile(path.join(UPLOAD_DIR, path.basename(req.params.name)));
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
  const rows = db.prepare("SELECT id,sender_role,body,created_at FROM messages WHERE user_id=? ORDER BY id ASC LIMIT 200").all(req.user.id);
  res.json({ messages: rows });
});
app.post("/api/messages", auth, (req, res) => {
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
  const rows = db.prepare(`SELECT t.*, COALESCE((SELECT COUNT(*) FROM submissions WHERE task_id=t.id AND user_id=?),0) AS my_submissions FROM tasks t WHERE t.status='open' ORDER BY t.id DESC`).all(req.user.id);
  res.json({ tasks: rows });
});
app.post("/api/tasks/:id/submit", auth, upload.single("image"), (req, res) => {
  const task = db.prepare("SELECT * FROM tasks WHERE id=? AND status='open'").get(Number(req.params.id));
  if (!task) return res.status(404).json({ error: "Tugas tidak ditemukan atau sudah ditutup." });
  const title = String(req.body.title || "").trim();
  const description = String(req.body.description || "").trim();
  if (!req.file) return res.status(400).json({ error: "Pilih foto bukti tugas." });
  if (title.length < 3 || title.length > 100 || description.length < 5 || description.length > 1000) {
    fs.unlinkSync(req.file.path);
    return res.status(400).json({ error: "Judul atau deskripsi tugas tidak sesuai." });
  }
  const dup = db.prepare("SELECT 1 FROM submissions WHERE task_id=? AND user_id=?").get(task.id, req.user.id);
  if (dup) return res.status(409).json({ error: "Anda sudah mengumpulkan tugas ini." });
  db.prepare("INSERT INTO submissions (user_id,title,description,image_name,task_id) VALUES (?,?,?,?,?)")
    .run(req.user.id, title, description, req.file.filename, task.id);
  notify(null, "Bukti tugas baru", `${req.user.name} mengirim bukti tugas untuk tugas "${task.title}".`);
  notify(req.user.id, "Tugas terkirim", `Bukti tugas tugas "${task.title}" sudah diterima dan menunggu pemeriksaan admin.`);
  res.json({ ok: true, message: `Bukti tugas berhasil dikirim untuk tugas "${task.title}".` });
});

// Admin task creation
app.get("/api/admin/tasks", auth, admin, (_req, res) => {
  const rows = db.prepare("SELECT t.*,u.name AS creator_name FROM tasks t LEFT JOIN users u ON u.id=t.created_by ORDER BY t.id DESC").all();
  res.json({ tasks: rows });
});
app.post("/api/admin/tasks", auth, admin, (req, res) => {
  const title = String(req.body.title || "").trim();
  const description = String(req.body.description || "").trim();
  const reward = Number.isSafeInteger(Number(req.body.reward)) ? Number(req.body.reward) : 5;
  if (title.length < 3 || title.length > 100) return res.status(400).json({ error: "Judul tugas harus 3–100 karakter." });
  if (description.length < 5 || description.length > 1000) return res.status(400).json({ error: "Deskripsi tugas harus 5–1000 karakter." });
  if (reward < 1 || reward > 1000000) return res.status(400).json({ error: "Reward poin tidak valid." });
  const r = db.prepare("INSERT INTO tasks (title, description, reward, created_by) VALUES (?, ?, ?, ?)").run(title, description, reward, req.user.id);
  res.json({ ok: true, task: { id: r.lastInsertRowid, title, description, reward } });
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
  res.json({ users: rows.map(safeUser) });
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
app.get("/api/admin/submissions", auth, admin, (_req, res) => {
  const rows = db.prepare(`SELECT s.*,u.name,u.user_code FROM submissions s JOIN users u ON u.id=s.user_id ORDER BY s.id DESC LIMIT 100`).all();
  res.json({ submissions: rows });
});
app.post("/api/admin/submissions/:id/review", auth, admin, (req, res) => {
  const id = Number(req.params.id);
  const status = req.body.status;
  const note = String(req.body.note || "").trim().slice(0, 300);
  if (!["approved","rejected"].includes(status)) return res.status(400).json({ error: "Status tidak valid." });
  const item = db.prepare("SELECT * FROM submissions WHERE id=?").get(id);
  if (!item) return res.status(404).json({ error: "Tugas tidak ditemukan." });
  if (item.status !== "pending") return res.status(409).json({ error: "Tugas sudah diperiksa." });
  let taskReward = null;
  if (status === "approved" && item.task_id) {
    const task = db.prepare("SELECT * FROM tasks WHERE id=?").get(item.task_id);
    if (task) {
      db.prepare("UPDATE users SET coins = coins + ? WHERE id = ?").run(task.reward, item.user_id);
      db.prepare("INSERT INTO ledger (user_id, admin_id, amount, note) VALUES (?, ?, ?, ?)")
        .run(item.user_id, req.user.id, task.reward, "Reward penyelesaian tugas: " + task.title);
      notify(item.user_id, "Reward tugas terima", `Tugas "${task.title}" disetujui. Kamu menerima +${task.reward} coin.`);
      taskReward = task.reward;
    }
  }
  const plainNote = note || (status === "approved" ? "Admin menyetujui bukti tugas kamu." : "Admin menolak bukti tugas kamu.");
  db.prepare("UPDATE submissions SET status = ?, admin_note = ? WHERE id = ?").run(status, note || "", id);
  if (!taskReward) notify(item.user_id, status === "approved" ? "Tugas disetujui" : "Tugas perlu diperbaiki", plainNote);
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

app.use(express.static(path.join(ROOT, "public")));
app.get("*", (_req, res) => res.sendFile(path.join(ROOT, "public", "index.html")));
app.use((err, _req, res, _next) => {
  console.error(err.message);
  res.status(400).json({ error: err.message || "Permintaan tidak dapat diproses." });
});

app.listen(PORT, "0.0.0.0", () => console.log(`Halo Coin Indonesia berjalan di http://localhost:${PORT}`));