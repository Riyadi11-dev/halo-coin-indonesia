const $ = (s) => document.querySelector(s);
let currentUser = null;
let toastTimer;
let taskCache = [];
let adminTasksCache = [];

async function api(url, options = {}) {
  const opts = { credentials: "same-origin", ...options, headers: { ...(options.headers || {}) } };
  if (opts.body && !(opts.body instanceof FormData)) {
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(opts.body);
  }
  const response = await fetch(url, opts);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Terjadi kesalahan.");
  return data;
}
function toast(message) {
  const el = $("#toast");
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 3200);
}
function rupiah(n) { return "Rp" + Number(n).toLocaleString("id-ID"); }
function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function showAuth(tab = "login") {
  $("#authView").classList.remove("hidden");
  $("#appView").classList.add("hidden");
  $(".tab[data-tab='login']").classList.toggle("active", tab === "login");
  $(".tab[data-tab='register']").classList.toggle("active", tab === "register");
  $("#loginForm").classList.toggle("hidden", tab !== "login");
  $("#registerForm").classList.toggle("hidden", tab !== "register");
}
function showApp(user) {
  currentUser = user;
  $("#authView").classList.add("hidden");
  $("#appView").classList.remove("hidden");
  $("#topUser").classList.remove("hidden");
  $("#topUser").innerHTML = `${escapeHtml(user.name)} · <button id="logoutBtn" class="mini-btn">Keluar</button>`;
  $("#welcomeName").textContent = user.name;
  $("#profileName").textContent = user.name;
  $("#profileEmail").textContent = user.email;
  $("#profileCode").textContent = user.userCode || user.user_code || "";
  $("#avatarLetter").textContent = (user.name || "H").charAt(0).toUpperCase();
  document.querySelectorAll(".admin-only").forEach((x) => x.classList.toggle("hidden", user.role !== "admin"));
  const chatForm = $("#chatForm");
  if (chatForm) chatForm.classList.toggle("hidden", user.role === "admin");
  const chatNote = $("#chatAdminNote");
  if (chatNote) chatNote.classList.toggle("hidden", user.role !== "admin");
  $("#logoutBtn").addEventListener("click", logout);
  goPage("home");
  refreshDashboard();
}
function goPage(page) {
  const targetPage = page === "redeem" ? "home" : page;
  document.querySelectorAll(".page").forEach((x) => x.classList.add("hidden"));
  const target = $("#page-" + targetPage);
  if (target) target.classList.remove("hidden");
  document.querySelectorAll(".nav-btn").forEach((x) => x.classList.toggle("active", x.dataset.page === targetPage));
  if (page === "redeem") {
    const panel = $("#redeemPanel");
    if (panel) panel.scrollIntoView({ behavior: "smooth", block: "center" });
  }
  if (targetPage === "pertanyaan") { loadSubmissions(); loadTasks(); }
  if (targetPage === "chat") loadChat();
  if (targetPage === "notifications") loadNotifications();
  if (targetPage === "admin" && currentUser?.role === "admin") loadAdmin();
}

function claimersOf(task) {
  const raw = task ? task.claimers : null;
  try {
    const parsed = Array.isArray(raw) ? raw : JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) { return []; }
}
function myClaimOf(task) {
  if (!currentUser) return null;
  return claimersOf(task).find((c) => c.user_id === currentUser.id) || null;
}
function claimStatusText(status) {
  return {
    claimed: "Sedang kamu kerjakan — kirim jawaban lewat formulir di bawah.",
    completed: "Jawaban terkirim — menunggu pemeriksaan Admin.",
    approved: "Selesai — reward coin sudah diterima.",
    rejected: "Jawaban ditolak — ambil ulang tugas untuk mencoba lagi."
  }[status] || status;
}
function taskActionsHtml(t) {
  const buttons = [];
  const mine = myClaimOf(t);
  if (currentUser && currentUser.role !== "admin") {
    if (!mine) buttons.push(`<button class="btn primary claim-task" data-claim="${t.id}">Ambil tugas ini</button>`);
    else if (mine.status === "claimed") buttons.push(`<button class="btn primary" data-use-task="${t.id}">Tulis jawaban</button>`);
    else if (mine.status === "rejected") buttons.push(`<button class="btn primary claim-task" data-claim="${t.id}">Ambil ulang tugas</button>`);
  }
  if (currentUser && currentUser.role === "admin") {
    buttons.push(`<button class="mini-btn danger" data-del-task="${t.id}">Hapus tugas</button>`);
  }
  return buttons.join("");
}
function taskCardHtml(t) {
  const mine = myClaimOf(t);
  const others = claimersOf(t).filter((c) => !currentUser || c.user_id !== currentUser.id).map((c) => c.name);
  const othersLine = others.length ? `<p class="muted">Sedang dikerjakan: ${others.map(escapeHtml).join(", ")}</p>` : "";
  const mineLine = mine ? `<p class="muted">${escapeHtml(claimStatusText(mine.status))}</p>` : "";
  return `<article class="panel task-card">
    <div class="task-card-head"><b>${escapeHtml(t.title)}</b><span class="pill">+${Number(t.reward) || 0} coin</span></div>
    <p>${escapeHtml(t.description)}</p>
    ${othersLine}${mineLine}
    <div class="task-actions">${taskActionsHtml(t)}</div>
    <small>Sudah kamu kirim: ${Number(t.my_submissions) || 0} kali</small>
  </article>`;
}
function renderTaskList(tasks) {
  const tl = $("#taskList");
  if (!tl) return;
  tl.innerHTML = tasks.length ? tasks.map(taskCardHtml).join("") : '<p class="empty">Belum ada tugas yang dipublikasikan Admin Utama.</p>';
}
function renderLiveTasks(tasks) {
  const live = $("#liveTasks");
  if (!live) return;
  live.innerHTML = tasks.length ? tasks.slice(0, 5).map(taskCardHtml).join("") : '<p class="empty">Belum ada tugas terbuka.</p>';
}
function syncTaskSelect(tasks) {
  const sel = $("#taskIdSelect");
  if (!sel) return;
  const active = tasks.filter((t) => { const mine = myClaimOf(t); return mine && mine.status === "claimed"; });
  const previous = sel.value;
  sel.innerHTML = '<option value="">Tanpa tugas tertaut (kirim bukti umum)</option>' + active.map((t) => `<option value="${t.id}">${escapeHtml(t.title)} (+${Number(t.reward) || 0} coin)</option>`).join("");
  if (active.some((t) => String(t.id) === previous)) sel.value = previous;
  else if (active.length === 1) sel.value = String(active[0].id);
  const hint = $("#taskFormHint");
  if (hint) {
    hint.textContent = active.length
      ? "Pilih tugas yang sedang kamu kerjakan, lalu kirim bukti pengerjaannya."
      : 'Belum ada tugas yang kamu ambil. Tekan "Ambil tugas ini" pada daftar soal di atas terlebih dahulu.';
  }
}
async function loadTasks() {
  try {
    const d = await api("/api/tasks");
    taskCache = Array.isArray(d?.tasks) ? d.tasks : [];
  } catch (err) {
    const tl = $("#taskList");
    if (tl) tl.innerHTML = '<p class="empty">Gagal memuat daftar tugas. Muat ulang halaman atau coba lagi.</p>';
    return;
  }
  renderTaskList(taskCache);
  syncTaskSelect(taskCache);
  renderLiveTasks(taskCache);
}
async function refreshLiveTasks() {
  try {
    const d = await api("/api/tasks");
    taskCache = Array.isArray(d?.tasks) ? d.tasks : [];
    renderLiveTasks(taskCache);
    syncTaskSelect(taskCache);
  } catch (err) { return; }
}

async function refreshDashboard() {
  try {
    const d = await api("/api/dashboard");
    currentUser = d.user;
    $("#coinBalance").textContent = Number(d.user.coins).toLocaleString("id-ID");
    $("#coinRupiah").textContent = rupiah(d.user.coins * 1000);
    $("#profileName").textContent = d.user.name;
    $("#profileEmail").textContent = d.user.email;
    $("#profileCode").textContent = d.user.userCode || d.user.user_code || "";
    $("#transactions").innerHTML = d.transactions.length ? d.transactions.map((t) => `<div class="tx-row"><span>${escapeHtml(t.note)}<br><small>${escapeHtml(t.created_at)}</small></span><b class="${t.amount > 0 ? "positive" : "negative"}">${t.amount > 0 ? "+" : ""}${t.amount}</b></div>`).join("") : "Belum ada perubahan poin.";
    $("#recentSubmissions").innerHTML = d.submissions.length ? d.submissions.map((s) => `<div class="simple-row"><span>${escapeHtml(s.title)}</span><b>${escapeHtml(s.status)}</b></div>`).join("") : "Belum ada tugas.";
    const pf = $("#profileForm");
    if (pf) {
      ["full_name", "age", "bank_name", "bank_number"].forEach((k) => {
        const el = pf.elements[k];
        if (el) el.value = d.user[k] ?? "";
      });
    }
    const tasksRes = await api("/api/tasks").catch(() => null);
    if (tasksRes && Array.isArray(tasksRes.tasks)) {
      taskCache = tasksRes.tasks;
      renderLiveTasks(taskCache);
      syncTaskSelect(taskCache);
    }
    $("#mySubmissions").innerHTML = d.submissions.length ? d.submissions.map((s) => {
      const label = { pending: "Menunggu pemeriksaan", approved: "Disetujui", rejected: "Ditolak" }[s.status] || s.status;
      const taskLine = s.task_title ? ` · ${escapeHtml(s.task_title)}` : "";
      const noteLine = s.admin_note ? `<br><small>Catatan admin: ${escapeHtml(s.admin_note)}</small>` : "";
      return `<div class="simple-row"><span>${escapeHtml(s.title)}${taskLine}<br><small>${escapeHtml(s.created_at)}</small>${noteLine}</span><b>${escapeHtml(label)}</b></div>`;
    }).join("") : "Belum ada pengumpulan tugas.";
  } catch (e) { toast(e.message); }
}
async function loadSubmissions() { await refreshDashboard(); }
async function loadChat() {
  try {
    const d = await api("/api/messages");
    const rows = Array.isArray(d.messages) ? d.messages : [];
    const box = $("#chatMessages");
    box.innerHTML = rows.length ? rows.map((m) => {
      const mine = m.sender_role === currentUser.role;
      const who = m.sender_role === "admin" ? "Admin Utama" : (currentUser.role === "admin" ? escapeHtml(m.user_name || "Pengguna") : "Kamu");
      return `<div class="bubble ${mine ? "mine" : ""}">${escapeHtml(m.body)}<small>${who} · ${escapeHtml(m.created_at)}</small></div>`;
    }).join("") : '<div class="empty">Belum ada percakapan. Mulai dengan mengirim pesan.</div>';
    box.scrollTop = box.scrollHeight;
  } catch (e) { toast(e.message); }
}
async function loadNotifications() {
  try {
    const d = await api("/api/notifications");
    const rows = Array.isArray(d.notifications) ? d.notifications : [];
    $("#notificationList").innerHTML = rows.length ? rows.map((n) => `<div class="notice" data-go="pertanyaan"><b>${escapeHtml(n.title)}</b><p>${escapeHtml(n.body)}</p><small>${escapeHtml(n.created_at)} ${n.is_read ? "· Dibaca" : "· Baru"}</small></div>`).join("") : "Belum ada notifikasi.";
    for (const n of rows.filter((x) => !x.is_read)) api(`/api/notifications/${n.id}/read`, { method: "POST" }).catch(() => {});
  } catch (e) { toast(e.message); }
}
async function loadAdmin() {
  try {
    const [o, u, s, m, r, t] = await Promise.all([
      api("/api/admin/overview"), api("/api/admin/users"),
      api("/api/admin/submissions"), api("/api/admin/messages"),
      api("/api/admin/redemptions"), api("/api/admin/tasks")
    ]);
    $("#adminStats").innerHTML = [
      ["Total pengguna", o.users], ["Login 15 menit terakhir*", o.onlineApprox], ["Total poin", o.totalCoins], ["Tugas menunggu", o.pending]
    ].map((x) => `<div class="stat"><b>${Number(x[1]).toLocaleString("id-ID")}</b><span>${x[0]}</span></div>`).join("");
    renderUsers(u.users);
    adminTasksCache = Array.isArray(t?.tasks) ? t.tasks : [];
    renderAdminTasks(adminTasksCache);
    $("#adminSubmissions").innerHTML = s.submissions.length ? s.submissions.map((x) => `<div class="admin-item"><b>${escapeHtml(x.title)}</b><p>${escapeHtml(x.user_name || "-")} · ${escapeHtml(x.user_code || "")}${x.task_title ? ` · Tugas: ${escapeHtml(x.task_title)}` : ""}<br>${escapeHtml(x.description)}${x.claimer_name ? `<br><small>Dikerjakan oleh: ${escapeHtml(x.claimer_name)}</small>` : ""}</p><a href="/uploads/${encodeURIComponent(x.image_name)}" target="_blank" rel="noopener">Lihat foto bukti</a><div class="actions">${x.status === "pending" ? `<button class="mini-btn" data-review="${x.id}" data-status="approved">Setujui</button><button class="mini-btn danger" data-review="${x.id}" data-status="rejected">Tolak</button>` : `<span class="pill">${escapeHtml(x.status === "approved" ? "disetujui" : "ditolak")}</span>`}</div><button class="mini-btn danger" data-del-submission="${x.id}">Hapus bukti</button></div>`).join("") : "Belum ada tugas.";
    $("#adminMessages").innerHTML = m.messages.length ? m.messages.map((x) => `<div class="admin-item"><b>${escapeHtml(x.name)} · ${escapeHtml(x.user_code)}</b><p>${escapeHtml(x.body)}</p><button class="mini-btn" data-reply="${x.user_id}">Balas pengguna</button><button class="mini-btn danger" data-del-message="${x.id}">Hapus pesan</button></div>`).join("") : "Belum ada pesan.";
    $("#adminRedemptions").innerHTML = r.requests.length ? r.requests.map((x) => `<div class="admin-item"><b>${escapeHtml(x.name)} · ${x.coins} coin</b><p>${escapeHtml(x.note || "Tanpa catatan")} · ${escapeHtml(x.status)}</p>${x.status === "pending" ? `<div class="actions"><button class="mini-btn" data-redemption="${x.id}" data-status="approved">Setujui catatan</button><button class="mini-btn danger" data-redemption="${x.id}" data-status="rejected">Tolak</button></div>` : ""}</div>`).join("") : "Belum ada permintaan.";
  } catch (e) { toast(e.message); }
}
function taskStatusLabel(status) {
  return { published: "Dipublikasikan", draft: "Draft", closed: "Ditutup" }[status] || status;
}
function renderAdminTasks(tasks) {
  const box = $("#adminTaskListBody");
  if (!box) return;
  box.innerHTML = tasks.length ? tasks.map((t) => `<div class="admin-item">
      <div class="task-card-head"><b>#${t.id} ${escapeHtml(t.title)}</b><span class="pill">${escapeHtml(taskStatusLabel(t.status))}</span></div>
      <p>${escapeHtml(t.description)}<br><small>Reward ${Number(t.reward) || 0} coin · ${Number(t.claimers_count) || 0} pengguna mengerjakan · ${Number(t.answers_count) || 0} jawaban masuk · dibuat oleh ${escapeHtml(t.creator_name || "Admin Utama")}</small></p>
      <div class="actions">
        ${t.status === "published"
          ? `<button class="mini-btn" data-task-status="draft" data-task-id="${t.id}">Jadikan draft</button>`
          : `<button class="mini-btn" data-task-status="published" data-task-id="${t.id}">Publikasikan</button>`}
        <button class="mini-btn" data-edit-task="${t.id}">Edit</button>
        <button class="mini-btn danger" data-del-task="${t.id}">Hapus</button>
      </div>
    </div>`).join("") : '<p class="empty">Belum ada tugas. Buat tugas lewat formulir di atas.</p>';
}
function renderUsers(users) {
  $("#userList").innerHTML = `<table><thead><tr><th>ID / PENGGUNA</th><th>POIN</th><th>STATUS</th><th>AKSI</th></tr></thead><tbody>${users.map((u) => `<tr><td><b>#${u.id} ${escapeHtml(u.name)}</b><br><small>${escapeHtml(u.userCode)} · ${escapeHtml(u.email)}</small></td><td>${u.coins}</td><td>${u.blocked ? "Diblokir" : "Aktif"}</td><td><div class="table-actions"><button class="mini-btn" data-user-detail="${u.id}">Data diri</button><button class="mini-btn" data-add="${u.id}">Add</button><button class="mini-btn" data-remove="${u.id}">Remove</button>${u.blocked ? `<button class="mini-btn danger" data-del-user="${u.id}">Hapus</button>` : ""}<button class="mini-btn ${u.blocked ? "" : "danger"}" data-block="${u.id}" data-blocked="${!u.blocked}">${u.blocked ? "Buka" : "Blokir"}</button></div></td></tr>`).join("")}</tbody></table>`;
}
function closeUserDetail() {
  $("#userDetailModal").classList.add("hidden");
}
function detailTime(value) {
  if (!value) return "Belum pernah";
  return String(value).replace("T", " ").slice(0, 16);
}
async function openUserDetail(id) {
  const modal = $("#userDetailModal");
  const body = $("#userDetailBody");
  modal.classList.remove("hidden");
  body.innerHTML = '<p class="muted">Memuat data diri...</p>';
  try {
    const d = await api(`/api/admin/users/${Number(id)}`);
    const u = d.user || {};
    const s = d.stats || {};
    const photo = u.avatar_filename
      ? `<img class="detail-photo" src="/uploads/${encodeURIComponent(u.avatar_filename)}" alt="Foto profil ${escapeHtml(u.name)}">`
      : `<span class="detail-initial" aria-hidden="true">${escapeHtml((u.name || "H").charAt(0).toUpperCase())}</span>`;
    const fields = [
      ["ID pengguna", u.userCode || "-"],
      ["Email", u.email || "-"],
      ["Nama lengkap", u.full_name || "Belum diisi"],
      ["Umur", u.age === null || u.age === undefined ? "Belum diisi" : `${u.age} tahun`],
      ["Bank / E-Wallet", u.bank_name || "Belum diisi"],
      ["Nomor rekening / e-wallet", u.bank_number || "Belum diisi"],
      ["Saldo coin", `${Number(u.coins).toLocaleString("id-ID")} coin (${rupiah(Number(u.coins) * 1000)})`],
      ["Status akun", u.blocked ? "Diblokir" : "Aktif"],
      ["Terdaftar", detailTime(u.created_at)],
      ["Login terakhir", detailTime(u.last_login)]
    ];
    body.innerHTML = `<div class="detail-identity">${photo}<div><b>${escapeHtml(u.name || "-")}</b><small>#${u.id} · ${escapeHtml(u.role || "user")}</small></div></div>
      <dl class="detail-grid">${fields.map(([k, v]) => `<div><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd></div>`).join("")}</dl>
      <div class="detail-stats">
        <div><b>${Number(s.claims) || 0}</b><span>Tugas diambil</span></div>
        <div><b>${Number(s.submissions) || 0}</b><span>Jawaban dikirim</span></div>
        <div><b>${Number(s.redemptions) || 0}</b><span>Pengajuan penukaran</span></div>
        <div><b>${Number(s.messages) || 0}</b><span>Pesan terkirim</span></div>
      </div>`;
  } catch (e) {
    body.innerHTML = `<p class="detail-error">${escapeHtml(e.message)}</p>`;
  }
}
$("#userDetailClose").addEventListener("click", closeUserDetail);
$("#userDetailModal").addEventListener("click", (e) => {
  if (e.target.id === "userDetailModal") closeUserDetail();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("#userDetailModal").classList.contains("hidden")) closeUserDetail();
});
async function logout() {
  try {
    await api("/api/logout", { method: "POST" });
    currentUser = null;
    $("#topUser").classList.add("hidden");
    showAuth("login");
    toast("Kamu sudah keluar.");
  } catch (e) { toast(e.message); }
}

document.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => showAuth(b.dataset.tab)));
$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.currentTarget);
  try {
    const d = await api("/api/login", { method: "POST", body: { email: f.get("email"), password: f.get("password") } });
    showApp(d.user);
    toast("Berhasil masuk.");
  } catch (err) { $("#authMsg").textContent = err.message; }
});
$("#registerForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.currentTarget);
  try {
    const d = await api("/api/register", { method: "POST", body: { name: f.get("name"), email: f.get("email"), password: f.get("password") } });
    $("#authMsg").textContent = `Pendaftaran berhasil. ID kamu: ${d.userCode}. Silakan masuk.`;
    showAuth("login");
  } catch (err) { $("#authMsg").textContent = err.message; }
});
$("#mainNav").addEventListener("click", (e) => {
  const b = e.target.closest("[data-page]");
  if (b) goPage(b.dataset.page);
});
$("#taskForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  try {
    await api("/api/submissions", { method: "POST", body: new FormData(form) });
    form.reset();
    toast("Bukti tugas berhasil dikirim.");
    await loadTasks();
    await refreshDashboard();
  } catch (err) { toast(err.message); }
});
$("#chatForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = e.currentTarget.body;
  try {
    await api("/api/messages", { method: "POST", body: { body: input.value } });
    input.value = "";
    loadChat();
    toast("Pesan terkirim.");
  } catch (err) { toast(err.message); }
});
$("#redeemForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  const f = new FormData(form);
  try {
    await api("/api/redemptions", { method: "POST", body: { coins: Number(f.get("coins")), note: f.get("note") } });
    form.reset();
    toast("Permintaan pengajuan dikirim.");
  } catch (err) { toast(err.message); }
});
$("#coinForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  const f = new FormData(form);
  try {
    await api(`/api/admin/users/${Number(f.get("userId"))}/coins`, { method: "POST", body: { amount: Number(f.get("amount")), note: f.get("note") } });
    form.reset();
    toast("Perubahan poin tersimpan.");
    loadAdmin();
  } catch (err) { toast(err.message); }
});
$("#broadcastForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  const f = new FormData(form);
  try {
    await api("/api/admin/notify", { method: "POST", body: { title: f.get("title"), body: f.get("body") } });
    form.reset();
    toast("Notifikasi terkirim ke semua pengguna.");
  } catch (err) { toast(err.message); }
});
$("#adminTaskForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  const f = new FormData(form);
  try {
    const r = await api("/api/admin/tasks", { method: "POST", body: { title: f.get("title"), description: f.get("description"), reward: Number(f.get("reward")), status: f.get("status") || "published" } });
    toast(r.task.status === "published" ? `Tugas "${r.task.title}" dipublikasikan ke pengguna.` : `Tugas "${r.task.title}" disimpan sebagai draft.`);
    form.reset();
    await loadAdmin();
    await loadTasks();
  } catch (err) { toast(err.message); }
});
$("#profileForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const fd = new FormData(e.currentTarget);
  const payload = {};
  for (const [k, v] of fd.entries()) { if (k !== "avatar") payload[k] = v; }
  try {
    const d = await api("/api/profile", { method: "PUT", body: payload });
    currentUser = d.user;
    toast("Profil disimpan.");
  } catch (err) { toast(err.message); }
});
$("#avatarInput").addEventListener("change", async (e) => {
  const f = e.target.files?.[0];
  if (!f) return;
  const form = new FormData();
  form.append("image", f);
  try {
    await api("/api/profile/avatar", { method: "POST", body: form });
    toast("Foto profil diperbarui.");
    await refreshDashboard();
  } catch (err) { toast(err.message); }
});
$("#userSearch").addEventListener("input", async (e) => {
  try {
    const d = await api("/api/admin/users?q=" + encodeURIComponent(e.target.value));
    renderUsers(d.users);
  } catch (err) { toast(err.message); }
});
document.addEventListener("click", async (e) => {
  const go = e.target.closest("[data-go]");
  if (go) { goPage(go.dataset.go); return; }
  const claimBtn = e.target.closest("[data-claim]");
  if (claimBtn) {
    const id = claimBtn.dataset.claim;
    try {
      await api(`/api/tasks/${id}/claim`, { method: "POST" });
      toast("Tugas berhasil diambil. Lanjut isi jawaban di formulir.");
      await loadTasks();
      const sel = $("#taskIdSelect");
      if (sel) sel.value = id;
      const form = $("#taskForm");
      if (form) {
        form.scrollIntoView({ behavior: "smooth", block: "center" });
        if (form.elements.title) form.elements.title.focus({ preventScroll: true });
      }
    } catch (err) { toast(err.message); }
    return;
  }
  const useTask = e.target.closest("[data-use-task]");
  if (useTask) {
    const sel = $("#taskIdSelect");
    if (sel) sel.value = useTask.dataset.useTask;
    const form = $("#taskForm");
    if (form) {
      form.scrollIntoView({ behavior: "smooth", block: "center" });
      if (form.elements.title) form.elements.title.focus({ preventScroll: true });
    }
    return;
  }
  const taskStatus = e.target.closest("[data-task-status]");
  if (taskStatus) {
    try {
      await api(`/api/admin/tasks/${taskStatus.dataset.taskId}`, { method: "PUT", body: { status: taskStatus.dataset.taskStatus } });
      toast(taskStatus.dataset.taskStatus === "published" ? "Tugas dipublikasikan ke pengguna." : "Tugas dijadikan draft.");
      await loadAdmin();
      await loadTasks();
    } catch (err) { toast(err.message); }
    return;
  }
  const editTask = e.target.closest("[data-edit-task]");
  if (editTask) {
    const id = Number(editTask.dataset.editTask);
    const cur = adminTasksCache.find((t) => t.id === id);
    if (!cur) return;
    const title = prompt("Judul tugas:", cur.title);
    if (title === null) return;
    const description = prompt("Deskripsi tugas:", cur.description);
    if (description === null) return;
    const reward = prompt("Reward coin:", cur.reward);
    if (reward === null) return;
    try {
      await api(`/api/admin/tasks/${id}`, { method: "PUT", body: { title, description, reward: Number(reward) } });
      toast("Tugas diperbarui.");
      await loadAdmin();
      await loadTasks();
    } catch (err) { toast(err.message); }
    return;
  }
  const delTask = e.target.closest("[data-del-task]");
  if (delTask) {
    if (!confirm("Hapus tugas ini beserta jawaban pengguna yang tertaut?")) return;
    try {
      await api(`/api/admin/tasks/${delTask.dataset.delTask}`, { method: "DELETE" });
      toast("Tugas dihapus.");
      await loadAdmin();
      await loadTasks();
    } catch (err) { toast(err.message); }
    return;
  }
  const add = e.target.closest("[data-add]");
  const remove = e.target.closest("[data-remove]");
  if (add || remove) {
    const id = Number((add || remove).dataset.add || (add || remove).dataset.remove);
    const amount = Number(prompt(add ? "Jumlah coin yang akan ditambahkan:" : "Jumlah coin yang akan dikurangi:"));
    if (!Number.isSafeInteger(amount) || amount <= 0) return;
    const note = prompt("Catatan perubahan poin:") || "Perubahan oleh Admin Utama";
    try {
      await api(`/api/admin/users/${id}/coins`, { method: "POST", body: { amount: add ? amount : -amount, note } });
      toast("Saldo poin berhasil diperbarui.");
      loadAdmin();
    } catch (err) { toast(err.message); }
    return;
  }
  const block = e.target.closest("[data-block]");
  if (block) {
    try {
      await api(`/api/admin/users/${block.dataset.block}/block`, { method: "POST", body: { blocked: block.dataset.blocked === "true" } });
      toast("Status akun diperbarui.");
      loadAdmin();
    } catch (err) { toast(err.message); }
    return;
  }
  const delUser = e.target.closest("[data-del-user]");
  if (delUser) {
    if (!confirm("Hapus pengguna ini beserta seluruh datanya? Tindakan ini tidak dapat dibatalkan.")) return;
    try {
      await api(`/api/admin/users/${delUser.dataset.delUser}`, { method: "DELETE" });
      closeUserDetail();
      toast("Pengguna dihapus.");
      loadAdmin();
    } catch (err) { toast(err.message); }
    return;
  }
  const detail = e.target.closest("[data-user-detail]");
  if (detail) {
    await openUserDetail(detail.dataset.userDetail);
    return;
  }
  const review = e.target.closest("[data-review]");
  if (review) {
    const note = prompt("Catatan untuk pengguna (opsional):") || "";
    try {
      await api(`/api/admin/submissions/${review.dataset.review}/review`, { method: "POST", body: { status: review.dataset.status, note } });
      toast("Status tugas diperbarui.");
      loadAdmin();
    } catch (err) { toast(err.message); }
    return;
  }
  const reply = e.target.closest("[data-reply]");
  if (reply) {
    const body = prompt("Tulis balasan untuk pengguna:");
    if (!body) return;
    try {
      await api(`/api/admin/messages/${reply.dataset.reply}`, { method: "POST", body: { body } });
      toast("Balasan terkirim.");
      loadAdmin();
    } catch (err) { toast(err.message); }
    return;
  }
  const red = e.target.closest("[data-redemption]");
  if (red) {
    try {
      await api(`/api/admin/redemptions/${red.dataset.redemption}/review`, { method: "POST", body: { status: red.dataset.status } });
      toast("Permintaan diperbarui.");
      loadAdmin();
    } catch (err) { toast(err.message); }
    return;
  }
  const delMsg = e.target.closest("[data-del-message]");
  if (delMsg) {
    try {
      await api(`/api/admin/messages/${delMsg.dataset.delMessage}`, { method: "DELETE" });
      toast("Pesan dihapus.");
      loadAdmin();
    } catch (err) { toast(err.message); }
    return;
  }
  const delSub = e.target.closest("[data-del-submission]");
  if (delSub) {
    try {
      await api(`/api/admin/submissions/${delSub.dataset.delSubmission}`, { method: "DELETE" });
      toast("Pengumpulan tugas dihapus.");
      loadAdmin();
    } catch (err) { toast(err.message); }
  }
});
setInterval(() => {
  if (!currentUser) return;
  const pertanyaan = $("#page-pertanyaan");
  const home = $("#page-home");
  if (pertanyaan && !pertanyaan.classList.contains("hidden")) loadTasks();
  else if (home && !home.classList.contains("hidden")) refreshLiveTasks();
}, 12000);

(async function init() {
  try {
    const d = await api("/api/me");
    showApp(d.user);
  } catch (err) { showAuth("login"); }
})();
