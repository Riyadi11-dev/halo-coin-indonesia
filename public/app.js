const $ = (s) => document.querySelector(s);
let currentUser = null;
let toastTimer;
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
  const el = $("#toast"); el.textContent = message; el.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove("show"), 3200);
}
function rupiah(n) { return "Rp" + Number(n).toLocaleString("id-ID"); }
function escapeHtml(s) { return String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
function showAuth(tab = "login") {
  $("#authView").classList.remove("hidden"); $("#appView").classList.add("hidden");
  $(".tab[data-tab='login']").classList.toggle("active", tab === "login");
  $(".tab[data-tab='register']").classList.toggle("active", tab === "register");
  $("#loginForm").classList.toggle("hidden", tab !== "login");
  $("#registerForm").classList.toggle("hidden", tab !== "register");
}
function showApp(user) {
  currentUser = user;
  $("#authView").classList.add("hidden"); $("#appView").classList.remove("hidden");
  $("#topUser").classList.remove("hidden");
  $("#topUser").innerHTML = `${escapeHtml(user.name)} · <button id="logoutBtn" class="mini-btn">Keluar</button>`;
  $("#welcomeName").textContent = user.name;
  $("#profileName").textContent = user.name; $("#profileEmail").textContent = user.email;
  $("#profileCode").textContent = user.userCode; $("#avatarLetter").textContent = user.name[0].toUpperCase();
  document.querySelectorAll(".admin-only").forEach(x => x.classList.toggle("hidden", user.role !== "admin"));
  $("#logoutBtn").addEventListener("click", logout);
  goPage("home"); refreshDashboard();
}
function goPage(page) {
  document.querySelectorAll(".page").forEach(x => x.classList.add("hidden"));
  const target = $("#page-" + page);
  if (target) target.classList.remove("hidden");
  document.querySelectorAll(".nav-btn").forEach(x => x.classList.toggle("active", x.dataset.page === page));
  if (page === "tasks") { loadSubmissions(); loadTasks(); }
  if (page === "chat") loadChat();
  if (page === "notifications") loadNotifications();
  if (page === "admin" && currentUser?.role === "admin") loadAdmin();
  if (page === "redeem") $("#redeemPanel").scrollIntoView({ behavior: "smooth" });
}
async function loadTasks(){ try { const d=await api("/api/tasks"); const sel=$("#taskIdSelect"); if(sel){ sel.innerHTML='<option value="">Tanpa tugas tertaut</option>'+d.tasks.map(t=>`<option value="${t.id}">${escapeHtml(t.title)} (+${t.reward} coin)</option>`).join(""); }} catch{} const tl=$("#taskList"); if(tl){ tl.innerHTML = d.tasks.length ? d.tasks.map(t=>`<article class="panel"><b>${escapeHtml(t.title)}</b><p>${escapeHtml(t.description)}</p><small>Reward ${t.reward} coin · Sudah dikerjakan kamu: ${t.my_submissions} kali</small></article>`).join('') : '<p class="empty">Belum ada tugas terbuka.</p>'; }}
async function refreshDashboard() {
  try {
    const d = await api("/api/dashboard");
    currentUser = d.user;
    $("#coinBalance").textContent = Number(d.user.coins).toLocaleString("id-ID");
    $("#coinRupiah").textContent = rupiah(d.user.coins * 1000);
    $("#transactions").innerHTML = d.transactions.length ? d.transactions.map(t => `<div class="tx-row"><span>${escapeHtml(t.note)}<br><small>${escapeHtml(t.created_at)}</small></span><b class="${t.amount > 0 ? "positive":"negative"}">${t.amount > 0 ? "+":""}${t.amount}</b></div>`).join("") : "Belum ada perubahan poin.";
    $("#recentSubmissions").innerHTML = d.submissions.length ? d.submissions.map(s => `<div class="simple-row"><span>${escapeHtml(s.title)}</span><b>${escapeHtml(s.status)}</b></div>`).join("") : "Belum ada tugas.";
    $("#mySubmissions").innerHTML = d.submissions.length ? d.submissions.map(s => `<div class="simple-row"><span>${escapeHtml(s.title)}<br><small>${escapeHtml(s.created_at)}</small></span><b>${escapeHtml(s.status)}</b></div>`).join("") : "Belum ada pengumpulan tugas.";
  } catch (e) { toast(e.message); }
}
async function loadSubmissions() { await refreshDashboard(); }
async function loadChat() {
  try {
    const d = await api("/api/messages");
    $("#chatMessages").innerHTML = d.messages.length ? d.messages.map(m => `<div class="bubble ${m.sender_role === currentUser.role ? "mine":""}">${escapeHtml(m.body)}<small>${m.sender_role === "admin" ? "Admin Utama":"Kamu"} · ${escapeHtml(m.created_at)}</small></div>`).join("") : '<div class="empty">Belum ada percakapan. Mulai dengan mengirim pesan.</div>';
    $("#chatMessages").scrollTop = $("#chatMessages").scrollHeight;
  } catch(e) { toast(e.message); }
}
async function loadNotifications() {
  try {
    const d = await api("/api/notifications");
    $("#notificationList").innerHTML = d.notifications.length ? d.notifications.map(n => `<div class="notice"><b>${escapeHtml(n.title)}</b><p>${escapeHtml(n.body)}</p><small>${escapeHtml(n.created_at)} ${n.is_read ? "· Dibaca":"· Baru"}</small></div>`).join("") : "Belum ada notifikasi.";
    for (const n of d.notifications.filter(x => !x.is_read)) api(`/api/notifications/${n.id}/read`, {method:"POST"}).catch(()=>{});
  } catch(e) { toast(e.message); }
}
async function loadAdmin() {
  try {
    const [o,u,s,m,r] = await Promise.all([
      api("/api/admin/overview"), api("/api/admin/users"), api("/api/admin/submissions"),
      api("/api/admin/messages"), api("/api/admin/redemptions"), api("/api/admin/tasks")
    ]);
    $("#adminStats").innerHTML = [
      ["Total pengguna",o.users],["Login 15 menit terakhir*",o.onlineApprox],["Total poin",o.totalCoins],["Tugas menunggu",o.pending]
    ].map(x=>`<div class="stat"><b>${Number(x[1]).toLocaleString("id-ID")}</b><span>${x[0]}</span></div>`).join("");
    renderUsers(u.users);
    $("#adminSubmissions").innerHTML = s.submissions.length ? s.submissions.map(x => `<div class="admin-item"><b>${escapeHtml(x.title)}</b><p>${escapeHtml(x.name)} · ${escapeHtml(x.user_code)}<br>${escapeHtml(x.description)}</p><a href="/uploads/${encodeURIComponent(x.image_name)}" target="_blank" rel="noopener">Lihat foto bukti</a><div class="actions">${x.status === "pending" ? `<button class="mini-btn" data-review="${x.id}" data-status="approved">Setujui</button><button class="mini-btn danger" data-review="${x.id}" data-status="rejected">Tolak</button>` : `<span class="pill">${escapeHtml(x.status)}</span>`}</div></div>`).join("") : "Belum ada tugas.";
    $("#adminMessages").innerHTML = m.messages.length ? m.messages.map(x => `<div class="admin-item"><b>${escapeHtml(x.name)} · ${escapeHtml(x.user_code)}</b><p>${escapeHtml(x.body)}</p><button class="mini-btn" data-reply="${x.user_id}">Balas pengguna</button></div>`).join("") : "Belum ada pesan.";
    $("#adminRedemptions").innerHTML = r.requests.length ? r.requests.map(x => `<div class="admin-item"><b>${escapeHtml(x.name)} · ${x.coins} coin simulasi</b><p>${escapeHtml(x.note || "Tanpa catatan")} · ${escapeHtml(x.status)}</p>${x.status === "pending" ? `<div class="actions"><button class="mini-btn" data-redemption="${x.id}" data-status="approved">Setujui catatan</button><button class="mini-btn danger" data-redemption="${x.id}" data-status="rejected">Tolak</button></div>` : ""}</div>`).join("") : "Belum ada permintaan.";
  } catch(e) { toast(e.message); }
}
function renderUsers(users) {
  $("#userList").innerHTML = `<table><thead><tr><th>ID / PENGGUNA</th><th>POIN</th><th>STATUS</th><th>AKSI</th></tr></thead><tbody>${users.map(u=>`<tr><td><b>#${u.id} ${escapeHtml(u.name)}</b><br><small>${escapeHtml(u.userCode)} · ${escapeHtml(u.email)}</small></td><td>${u.coins}</td><td>${u.blocked ? "Diblokir":"Aktif"}</td><td><div class="table-actions"><button class="mini-btn" data-add="${u.id}">Add</button><button class="mini-btn" data-remove="${u.id}">Remove</button><button class="mini-btn ${u.blocked?"":"danger"}" data-block="${u.id}" data-blocked="${!u.blocked}">${u.blocked?"Buka":"Blokir"}</button></div></td></tr>`).join("")}</tbody></table>`;
}
async function logout() {
  try { await api("/api/logout", {method:"POST"}); currentUser = null; $("#topUser").classList.add("hidden"); showAuth("login"); toast("Kamu sudah keluar."); }
  catch(e) { toast(e.message); }
}
document.querySelectorAll(".tab").forEach(b => b.addEventListener("click", () => showAuth(b.dataset.tab)));
$("#loginForm").addEventListener("submit", async e => {
  e.preventDefault(); const f = new FormData(e.currentTarget);
  try { const d = await api("/api/login",{method:"POST",body:{email:f.get("email"),password:f.get("password")}}); showApp(d.user); toast("Berhasil masuk."); }
  catch(err) { $("#authMsg").textContent = err.message; }
});
$("#registerForm").addEventListener("submit", async e => {
  e.preventDefault(); const f = new FormData(e.currentTarget);
  try { const d = await api("/api/register",{method:"POST",body:{name:f.get("name"),email:f.get("email"),password:f.get("password")}}); $("#authMsg").textContent = `Pendaftaran berhasil. ID kamu: ${d.userCode}. Silakan masuk.`; showAuth("login"); }
  catch(err) { $("#authMsg").textContent = err.message; }
});
$("#mainNav").addEventListener("click", e => { const b=e.target.closest("[data-page]"); if(b) goPage(b.dataset.page); });
document.body.addEventListener("click", async e => {
  const go=e.target.closest("[data-go]"); if(go) goPage(go.dataset.go);
  const add=e.target.closest("[data-add]"); const remove=e.target.closest("[data-remove]");
  if(add || remove) {
    const id=Number((add||remove).dataset.add || (add||remove).dataset.remove);
    const amount=Number(prompt(add?"Jumlah coin yang akan ditambahkan:":"Jumlah coin yang akan dikurangi:"));
    if(!Number.isSafeInteger(amount)||amount<=0) return;
    const note=prompt("Catatan perubahan poin:") || "Perubahan oleh Admin Utama";
    try { await api(`/api/admin/users/${id}/coins`,{method:"POST",body:{amount:add?amount:-amount,note}}); toast("Saldo poin berhasil diperbarui."); loadAdmin(); }
    catch(err){toast(err.message);}
  }
  const block=e.target.closest("[data-block]");
  if(block) {
    try { await api(`/api/admin/users/${block.dataset.block}/block`,{method:"POST",body:{blocked:block.dataset.blocked==="true"}}); toast("Status akun diperbarui."); loadAdmin(); }
    catch(err){toast(err.message);}
  }
  const review=e.target.closest("[data-review]");
  if(review) {
    const note=prompt("Catatan untuk pengguna (opsional):") || "";
    try { await api(`/api/admin/submissions/${review.dataset.review}/review`,{method:"POST",body:{status:review.dataset.status,note}}); toast("Status tugas diperbarui."); loadAdmin(); }
    catch(err){toast(err.message);}
  }
  const reply=e.target.closest("[data-reply]");
  if(reply) {
    const body=prompt("Tulis balasan untuk pengguna:");
    if(!body) return;
    try { await api(`/api/admin/messages/${reply.dataset.reply}`,{method:"POST",body:{body}}); toast("Balasan terkirim."); loadAdmin(); }
    catch(err){toast(err.message);}
  }
  const red=e.target.closest("[data-redemption]");
  if(red) {
    try { await api(`/api/admin/redemptions/${red.dataset.redemption}/review`,{method:"POST",body:{status:red.dataset.status}}); toast("Permintaan diperbarui."); loadAdmin(); }
    catch(err){toast(err.message);}
  }
});
$("#taskForm").addEventListener("submit", async e => {
  e.preventDefault();
  try { await api("/api/submissions",{method:"POST",body:new FormData(e.currentTarget)}); e.currentTarget.reset(); toast("Bukti tugas berhasil dikirim."); refreshDashboard(); }
  catch(err){toast(err.message);}
});
$("#chatForm").addEventListener("submit", async e => {
  e.preventDefault(); const input=e.currentTarget.body;
  try { await api("/api/messages",{method:"POST",body:{body:input.value}}); input.value=""; loadChat(); toast("Pesan terkirim."); }
  catch(err){toast(err.message);}
});
$("#redeemForm").addEventListener("submit", async e => {
  e.preventDefault(); const f=new FormData(e.currentTarget);
  try { await api("/api/redemptions",{method:"POST",body:{coins:Number(f.get("coins")),note:f.get("note")}}); e.currentTarget.reset(); toast("Permintaan simulasi dikirim."); }
  catch(err){toast(err.message);}
});
$("#coinForm").addEventListener("submit", async e => {
  e.preventDefault(); const f=new FormData(e.currentTarget);
  try { await api(`/api/admin/users/${Number(f.get("userId"))}/coins`,{method:"POST",body:{amount:Number(f.get("amount")),note:f.get("note")}}); e.currentTarget.reset(); toast("Perubahan poin tersimpan."); loadAdmin(); }
  catch(err){toast(err.message);}
});
$("#broadcastForm").addEventListener("submit", async e => {
  e.preventDefault(); const f=new FormData(e.currentTarget);
  try { await api("/api/admin/notify",{method:"POST",body:{title:f.get("title"),body:f.get("body")}}); e.currentTarget.reset(); toast("Notifikasi terkirim ke semua pengguna."); }
  catch(err){toast(err.message);}
});
$("#userSearch").addEventListener("input", async e => {
  try { const d=await api("/api/admin/users?q="+encodeURIComponent(e.target.value)); renderUsers(d.users); }
  catch(err){toast(err.message);}
});
(async function init(){
  try { const d=await api("/api/me"); showApp(d.user); }
  catch { showAuth("login"); }
})();
