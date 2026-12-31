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
    if (i < 0) continue;
    env[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
}
const BASE = process.argv[2] || "http://127.0.0.1:3000";
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || env.ADMIN_EMAIL || "admin@halocoin.local";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || env.ADMIN_PASSWORD || "GantiPasswordAdmin123!";
const stamp = Date.now();

function client() {
  let cookie = "";
  async function req(method, urlPath, body, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (cookie) headers.cookie = cookie;
    let payload;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined && method !== "GET") {
      headers["content-type"] = "application/json";
      payload = JSON.stringify(body);
    }
    const res = await fetch(BASE + urlPath, { method, headers, body: payload, redirect: "manual" });
    const list = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const c of list) {
      const pair = c.split(";")[0];
      if (pair.startsWith("halo.sid=")) cookie = pair;
    }
    const text = await res.text();
    let data = text;
    try { data = JSON.parse(text); } catch (e) { data = text.slice(0, 200); }
    return { status: res.status, data };
  }
  return req;
}

function tinyPng() {
  const b64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  return new Blob([Buffer.from(b64, "base64")], { type: "image/png" });
}

const results = [];
let failed = 0;
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok });
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
}

const admin = client();
const userA = client();
const userB = client();

const aLogin = await admin("POST", "/api/login", { email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
check("1. Admin login", aLogin.status === 200 && aLogin.data.user?.role === "admin", `status ${aLogin.status}`);

const title = "Soal Uji Nataru " + stamp;
const create = await admin("POST", "/api/admin/tasks", { title, description: "Soal dibuat oleh verifikasi otomatis untuk memastikan tampil di dashboard pengguna.", reward: 11, status: "draft" });
const tid = create.data?.task?.id;
check("2. Admin membuat soal (draft)", create.status === 201 && create.data.task.status === "draft" && !!tid, `id ${tid} status ${create.data?.task?.status}`);

const emailA = `uji.a.${stamp}@halocoin.test`;
const pwA = "UjiPass!23456";
const regA = await userA("POST", "/api/register", { name: "Uji Pengguna A", email: emailA, password: pwA });
check("Pengguna A terdaftar", regA.status === 200, `status ${regA.status}`);
const loginA = await userA("POST", "/api/login", { email: emailA, password: pwA });
check("Pengguna A login", loginA.status === 200 && loginA.data.user?.role === "user", `status ${loginA.status}`);

const meA = await userA("GET", "/api/me");
check("/api/me mengembalikan userCode", meA.status === 200 && !!meA.data.user?.userCode, JSON.stringify(meA.data.user?.userCode));

const listDraft = await userA("GET", "/api/tasks");
const draftVisible = Array.isArray(listDraft.data.tasks) && listDraft.data.tasks.some((t) => t.id === tid);
check("Draft TIDAK tampil ke pengguna", listDraft.status === 200 && !draftVisible, `status ${listDraft.status}, jumlah ${listDraft.data.tasks?.length}`);

const publish = await admin("PUT", `/api/admin/tasks/${tid}`, { status: "published" });
check("3. Admin mempublikasikan soal", publish.status === 200 && publish.data.task?.status === "published", `status ${publish.status}`);

const listPub = await userA("GET", "/api/tasks");
const sample = Array.isArray(listPub.data.tasks) ? listPub.data.tasks.find((t) => t.id === tid) : null;
check("4. Soal tampil di dashboard pengguna", !!sample && sample.title === title, `status ${listPub.status}, id ${tid}`);

const claim = await userA("POST", `/api/tasks/${tid}/claim`, {});
check("5. Pengguna mengambil soal", claim.status === 201, `status ${claim.status}`);

const otherCreate = await admin("POST", "/api/admin/tasks", {
  title: "Soal Uji Lain " + stamp,
  description: "Soal kedua untuk memastikan jawaban tanpa klaim ditolak.",
  reward: 3,
  status: "published"
});
const otherTid = otherCreate.data?.task?.id;
const early = new FormData();
early.append("title", "Jawaban tanpa ambil");
early.append("description", "Mencoba mengirim jawaban untuk soal yang belum diambil pengguna.");
early.append("taskId", String(otherTid));
early.append("image", tinyPng(), "bukti.png");
const earlyRes = await userA("POST", "/api/submissions", early);
check("Kirim jawaban untuk soal yang belum diambil ditolak (400)", earlyRes.status === 400, `status ${earlyRes.status} ${JSON.stringify(earlyRes.data).slice(0, 80)}`);
if (otherTid) await admin("DELETE", `/api/admin/tasks/${otherTid}`);

const answer = new FormData();
answer.append("title", "Jawaban Uji Nataru");
answer.append("description", "Jawaban pengguna untuk soal yang dipublikasikan admin melalui verifikasi otomatis.");
answer.append("taskId", String(tid));
answer.append("image", tinyPng(), "bukti.png");
const submit = await userA("POST", "/api/submissions", answer);
check("6. Pengguna mengirim jawaban + foto bukti", submit.status === 200 && submit.data.ok === true, `status ${submit.status}`);

const dashA = await userA("GET", "/api/dashboard");
const subDash = Array.isArray(dashA.data.submissions) ? dashA.data.submissions.find((s) => s.task_title === title) : null;
check("Dashboard pengguna menampilkan status pengerjaan", !!subDash && subDash.status === "pending", `status ${subDash?.status}`);

const listAfter = await userA("GET", "/api/tasks");
const afterSample = listAfter.data.tasks.find((t) => t.id === tid);
const claimers = (() => { try { return Array.isArray(afterSample.claimers) ? afterSample.claimers : JSON.parse(afterSample.claimers || "[]"); } catch (e) { return []; } })();
const myClaim = claimers.find((c) => c.name === "Uji Pengguna A");
check("Status klaim pengguna menjadi completed", myClaim?.status === "completed" && afterSample.my_claim_status === "completed", JSON.stringify(myClaim));

const resubmit = new FormData();
resubmit.append("title", "Jawaban ganda");
resubmit.append("description", "Percobaan mengirim jawaban kedua untuk tugas yang sama.");
resubmit.append("taskId", String(tid));
resubmit.append("image", tinyPng(), "bukti.png");
const resubmitRes = await userA("POST", "/api/submissions", resubmit);
check("Jawaban ganda ditolak (409)", resubmitRes.status === 409, `status ${resubmitRes.status}`);

const adminSubs = await admin("GET", "/api/admin/submissions");
const row = Array.isArray(adminSubs.data.submissions) ? adminSubs.data.submissions.find((s) => s.task_id === tid) : null;
check("8. Admin melihat jawaban pengguna", !!row && row.user_name === "Uji Pengguna A" && row.task_title === title, `user_name=${row?.user_name} task=${row?.task_title}`);
check("Data jawaban memuat nama pengguna & status klaim", row?.claim_status === "completed", `claim_status=${row?.claim_status}`);

const coinsBefore = (await userA("GET", "/api/me")).data.user.coins;
const review = await admin("POST", `/api/admin/submissions/${row.id}/review`, { status: "approved", note: "Jawaban sudah sesuai." });
check("9. Admin menyetujui jawaban", review.status === 200 && review.data.reward === 11, `reward ${review.data?.reward}`);

const meAfter = await userA("GET", "/api/me");
check("Reward coin masuk satu kali", meAfter.data.user.coins === coinsBefore + 11, `${coinsBefore} -> ${meAfter.data.user.coins}`);

const ledger = (await userA("GET", "/api/dashboard")).data.transactions;
const rewardRows = ledger.filter((t) => t.note.includes(title));
check("Ledger hanya mencatat satu reward untuk soal ini", rewardRows.length === 1, `rows ${rewardRows.length}`);

const tasksAfterApprove = await userA("GET", "/api/tasks");
const taskAfter = tasksAfterApprove.data.tasks.find((t) => t.id === tid);
check("Soal berstatus selesai untuk pengguna", taskAfter?.my_claim_status === "approved", `my_claim_status=${taskAfter?.my_claim_status}`);

const edit = await admin("PUT", `/api/admin/tasks/${tid}`, { title: title + " (edit)", reward: 12 });
const listEdit = await userA("GET", "/api/tasks");
const edited = listEdit.data.tasks.find((t) => t.id === tid);
check("Admin dapat mengedit soal", edit.status === 200 && edited?.title === title + " (edit)" && edited?.reward === 12, `status ${edit.status}`);

const forbiddenTasks = await userA("GET", "/api/admin/tasks");
const forbiddenUsers = await userA("GET", "/api/admin/users");
const forbiddenEdit = await userA("PUT", `/api/admin/tasks/${tid}`, { title: "Hacked" });
check("Pengguna biasa ditolak dari endpoint admin", forbiddenTasks.status === 403 && forbiddenUsers.status === 403 && forbiddenEdit.status === 403, `${forbiddenTasks.status}/${forbiddenUsers.status}/${forbiddenEdit.status}`);

const idA = loginA.data.user.id;
const avatarForm = new FormData();
avatarForm.append("image", tinyPng(), "avatar.png");
const avatarUp = await userA("POST", "/api/profile/avatar", avatarForm);
const avatarName = avatarUp.data?.user?.avatar_filename;
check("Pengguna mengunggah foto profil", avatarUp.status === 200 && !!avatarName, `status ${avatarUp.status}`);

const detail = await admin("GET", `/api/admin/users/${idA}`);
const dUser = detail.data?.user || {};
const dStats = detail.data?.stats || {};
check("Admin melihat data diri pengguna", detail.status === 200 && dUser.email === emailA && dUser.userCode === meA.data.user.userCode, `status ${detail.status} email=${dUser.email}`);
check("Data diri memuat field pribadi & ringkasan aktivitas", "full_name" in dUser && "age" in dUser && "bank_name" in dUser && "bank_number" in dUser && dUser.avatar_filename === avatarName && typeof dStats.claims === "number" && typeof dStats.submissions === "number", JSON.stringify({ claims: dStats.claims, subs: dStats.submissions }));
const detailForbidden = await userA("GET", `/api/admin/users/${idA}`);
check("Pengguna biasa ditolak dari data diri admin (403)", detailForbidden.status === 403, `status ${detailForbidden.status}`);
const detailMissing = await admin("GET", "/api/admin/users/999999");
check("Data diri pengguna tidak ditemukan (404)", detailMissing.status === 404, `status ${detailMissing.status}`);
const avatarAdmin = await admin("GET", `/uploads/${encodeURIComponent(avatarName || "none.png")}`);
check("Admin dapat membuka avatar pengguna", avatarAdmin.status === 200, `status ${avatarAdmin.status}`);

const emailB = `uji.b.${stamp}@halocoin.test`;
await userB("POST", "/api/register", { name: "Uji Pengguna B", email: emailB, password: pwA });
const loginB = await userB("POST", "/api/login", { email: emailB, password: pwA });
const idB = loginB.data?.user?.id;
const avatarStranger = await userB("GET", `/uploads/${encodeURIComponent(avatarName || "none.png")}`);
check("Avatar pengguna lain ditolak (403)", avatarStranger.status === 403, `status ${avatarStranger.status}`);
await userA("POST", "/api/messages", { body: "pesan rahasia pengguna A " + stamp });
const chatB = await userB("GET", "/api/messages");
const leak = Array.isArray(chatB.data.messages) && chatB.data.messages.some((m) => String(m.body).includes("pesan rahasia pengguna A"));
check("Pesan pengguna lain tidak bocor", chatB.status === 200 && !leak, `jumlah pesan ${chatB.data.messages?.length}`);

const claimB = await userB("POST", `/api/tasks/${tid}/claim`, {});
const afterB = await userB("GET", "/api/tasks");
const taskB = (afterB.data.tasks || []).find((t) => t.id === tid);
const claimersB = (() => { try { return Array.isArray(taskB.claimers) ? taskB.claimers : JSON.parse(taskB.claimers || "[]"); } catch (e) { return []; } })();
check("Pengguna kedua dapat mengerjakan soal yang sama", claimB.status === 201 && claimersB.length === 2, `status ${claimB.status}, claimers ${claimersB.map((c) => c.name).join(" + ")}`);
const imgB = new FormData();
imgB.append("title", "Jawaban Uji Pengguna B");
imgB.append("description", "Pengguna kedua mengirim jawaban untuk soal yang sama.");
imgB.append("taskId", String(tid));
imgB.append("image", tinyPng(), "bukti.png");
const submitB = await userB("POST", "/api/submissions", imgB);
check("Pengguna kedua dapat mengirim jawaban", submitB.status === 200, `status ${submitB.status}`);

const delTask = await admin("DELETE", `/api/admin/tasks/${tid}`);
check("Admin dapat menghapus soal beserta klaim & jawabannya", delTask.status === 200, `status ${delTask.status} ${JSON.stringify(delTask.data).slice(0, 80)}`);

const afterDel = await userA("GET", "/api/tasks");
check("Soal terhapus dari daftar pengguna", !afterDel.data.tasks.some((t) => t.id === tid));

const notifyList = await userA("GET", "/api/notifications");
check("Pengguna menerima notifikasi dari Admin", Array.isArray(notifyList.data.notifications) && notifyList.data.notifications.length > 0, `jumlah ${notifyList.data.notifications?.length}`);

const adminId = aLogin.data?.user?.id;
const delAdmin = await admin("DELETE", `/api/admin/users/${adminId}`);
check("Akun admin tidak bisa dihapus lewat endpoint pengguna", delAdmin.status === 404, `status ${delAdmin.status}`);

const delActive = await admin("DELETE", `/api/admin/users/${idB}`);
check("Hapus pengguna yang belum diblokir ditolak (400)", delActive.status === 400, `status ${delActive.status} ${JSON.stringify(delActive.data).slice(0, 60)}`);

const blockB = await admin("POST", `/api/admin/users/${idB}/block`, { blocked: true });
check("Admin memblokir pengguna", blockB.status === 200, `status ${blockB.status}`);

const delBlocked = await admin("DELETE", `/api/admin/users/${idB}`);
check("Admin menghapus pengguna yang sudah diblokir", delBlocked.status === 200, `status ${delBlocked.status} ${JSON.stringify(delBlocked.data).slice(0, 60)}`);

const listAfterDel = await admin("GET", "/api/admin/users");
check("Pengguna terhapus dari daftar admin", listAfterDel.status === 200 && !(listAfterDel.data.users || []).some((u) => u.id === idB), `jumlah ${listAfterDel.data.users?.length}`);

const detailAfterDel = await admin("GET", `/api/admin/users/${idB}`);
check("Data diri pengguna terhapus tidak ditemukan (404)", detailAfterDel.status === 404, `status ${detailAfterDel.status}`);

const meAfterDel = await userB("GET", "/api/me");
check("Sesi pengguna terhapus ditolak", meAfterDel.status === 401 || meAfterDel.status === 403, `status ${meAfterDel.status}`);

console.log(`\nRINGKASAN ${JSON.stringify({ lulus: results.filter((r) => r.ok).length, gagal: failed, total: results.length, base: BASE })}`);
process.exit(failed ? 1 : 0);
