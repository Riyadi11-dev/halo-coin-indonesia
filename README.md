# Halo Coin Indonesia

Aplikasi web poin & tugas bertema Nataru 2027. Admin membuat soal/tugas, mempublikasikannya, pengguna mengambil soal, mengirim jawaban + foto bukti, lalu Admin memeriksa dan memberi reward coin.

## Stack & struktur

- Node.js >= 22.5 (memakai `node:sqlite`), Express 4, express-session, helmet, multer, bcryptjs, dotenv.
- Database SQLite lokal di `data/halo-coin.sqlite`, upload di `uploads/`, sesi di `data/sessions.json`.
- Frontend statis tanpa framework: `public/index.html`, `public/style.css`, `public/app.js` (ikon vektor inline SVG, tanpa emoji).

```
server.js              API Express + migrasi skema + seed admin
Dockerfile             Image produksi (Node 24 slim, data di volume /data)
.railway/railway.ts    Konfigurasi Railway IaC (service halo-coin, volume /data, Dockerfile, healthcheck /)
.dockerignore          Pengecualian build (data, uploads, .env, backups, railway-upload)
public/index.html      Markup dashboard Admin & User
public/app.js          Semua interaksi (fetch, render, event delegation)
public/style.css       Token desain (hijau #047857, gold #d9b96e, cream #f7f5ee)
scripts/verify-flow.mjs Uji end-to-end alur Admin -> User (42 pemeriksaan)
scripts/verify-hardening.mjs Uji validasi unggahan, pembersihan berkas, rate limit (8 pemeriksaan)
scripts/export-data.mjs Salinan database konsisten (VACUUM INTO) + uploads ke railway-upload/
scripts/public.mjs     Jalankan server produksi + Cloudflare Quick Tunnel sekali jalan
backupcode_coding-high/ Cadangan file sebelum perbaikan
```

## Fitur

Admin:
- Membuat soal/tugas dengan status `draft` atau `published`, reward coin, dan deskripsi.
- Mengedit (judul, deskripsi, reward), mempublikasikan/menjadikan draft, serta menghapus soal beserta klaim & jawabannya.
- Melihat daftar pengguna + pencarian, menambah/mengurangi poin, memblokir/membuka blokir akun, serta menghapus permanen pengguna yang sudah diblokir lewat tombol "Hapus" (konfirmasi dulu; pengguna aktif wajib diblokir dulu; akun admin tidak bisa dihapus; seluruh data terkait klaim, jawaban, poin, notifikasi, pesan, dan pengajuan penukaran ikut terhapus beserta berkas unggahannya).
- Melihat data diri pengguna lewat tombol "Data diri" pada daftar pengguna: nama lengkap, umur, bank/e-wallet, nomor rekening, foto profil, saldo coin, status akun, tanggal terdaftar, login terakhir, serta ringkasan aktivitas (tugas diambil, jawaban dikirim, pengajuan penukaran, pesan terkirim). Data diambil dari `GET /api/admin/users/:id`.
- Melihat jawaban pengguna (nama, ID pengguna, judul soal, klaim) dan menyetujui/menolak dengan catatan.
- Membalas pesan pengguna, menghapus pesan, mengirim pengumuman ke semua pengguna, meninjau permintaan penukaran poin.

Pengguna:
- Melihat soal yang sudah dipublikasikan Admin (draft & ditutup tidak tampil).
- Mengambil soal (`Ambil tugas ini`), mengirim jawaban + foto bukti (JPG/PNG/WEBP, maks 4 MB).
- Melihat status pengerjaan (sedang dikerjakan, menunggu pemeriksaan, disetujui, ditolak) dan catatan admin.
- Melihat saldo coin, nilai rupiah, riwayat poin, notifikasi, serta chat dengan Admin.
- Satu pengguna hanya bisa mengirim satu jawaban aktif per soal; soal yang sama boleh dikerjakan beberapa pengguna.

## Alur status tugas

- `tasks.status`: `draft` (hanya admin) -> `published` (tampil di `/api/tasks` pengguna) -> `closed`. Publikasi mengirim notifikasi broadcast.
- `task_claims.status`: `claimed` (diambil) -> `completed` (jawaban dikirim) -> `approved` / `rejected` (hasil pemeriksaan admin). Klaim `rejected` bisa diambil ulang.
- Reward coin hanya diberikan sekali, saat admin menyetujui jawaban (bukan saat pengguna mengirim).

## Menjalankan secara lokal

1. Pasang Node.js 22.5 atau lebih baru.
2. Salin `.env.example` menjadi `.env` lalu isi `SESSION_SECRET` acak minimal 32 karakter dan `ADMIN_PASSWORD` baru.
3. Jalankan:
   ```bash
   npm install
   npm start
   ```
4. Buka `http://localhost:3000`.

Akun admin pertama dibuat otomatis dari `.env` (`ADMIN_EMAIL` / `ADMIN_PASSWORD`). Bila `.env` tidak ada, dipakai akun demo `admin@halocoin.local` / `GantiPasswordAdmin123!` — wajib diganti sebelum dipakai.

Variabel opsional: `PORT` (default 3000), `DATA_DIR` (folder database & sesi), `DB_FILE` (path file SQLite), `UPLOAD_DIR` (folder upload), `TRUST_PROXY_HOPS` (jumlah hop reverse proxy tepercaya, isi `1` saat berada di belakang tunnel/nginx), `NODE_ENV=production` (mengaktifkan cookie sesi `Secure`, wajib HTTPS). Nilai tukar tampilan dihitung di frontend: 1 coin = Rp1.000.

## Publikasi (akses publik lewat HTTPS)

Aplikasi berjalan di komputer sendiri, jadi publikasi memakai Cloudflare Quick Tunnel: Cloudflare meneruskan HTTPS ke `http://localhost:3000` tanpa akun/domain.

1. Siapkan `.env` berisi `SESSION_SECRET` acak minimal 32 karakter, `ADMIN_EMAIL`, `ADMIN_PASSWORD` kuat, `TRUST_PROXY_HOPS=1`, dan `NODE_ENV=production`.
2. Jalankan server:
   ```bash
   npm install
   NODE_ENV=production TRUST_PROXY_HOPS=1 npm start
   ```
3. Di terminal lain jalankan tunnel (cloudflared ada di `C:\Users\Advan\tools\cloudflared.exe`):
   ```bash
   cloudflared tunnel --no-autoupdate --url http://localhost:3000
   ```
   Atau sekali jalan untuk server + tunnel: `npm run public` (menjalankan server dengan `NODE_ENV=production TRUST_PROXY_HOPS=1`, membuka tunnel, dan mencetak URL publik; `Ctrl+C` menghentikan keduanya).
4. Salin alamat `https://<acak>.trycloudflare.com` dari log cloudflared dan bagikan ke pengguna.

Catatan publikasi:

- `NODE_ENV=production` + HTTPS tunnel membuat cookie sesi `Secure`, `HttpOnly`, `SameSite=Strict`.
- `TRUST_PROXY_HOPS=1` membuat Express membaca `X-Forwarded-For` dari Cloudflare, sehingga rate limit memakai IP klien asli. Jangan isi lebih dari jumlah proxy yang benar-benar ada (bisa dipalsukan bila salah).
- URL Quick Tunnel berubah setiap cloudflared dijalankan ulang dan tidak ada jaminan uptime; untuk alamat tetap gunakan Named Tunnel berdomain sendiri atau hosting Node dengan disk permanen (`data/` dan `uploads/` wajib persisten).
- Komputer harus menyala dan kedua proses harus tetap jalan selama situs dipakai publik.
- Cek cepat: `curl -I https://<acak>.trycloudflare.com` (200) dan `curl https://<acak>.trycloudflare.com/api/me` (401 untuk anonim).

## Deploy gratis 24/7 di Railway (tanpa kartu kredit)

Aplikasi ini berjalan produksi di Railway Free (tanpa Visa/Mastercard): project `halo-coin-indonesia`, service `halo-coin`, volume `halo-coin-volume` di-mount ke `/data`, domain publik **https://halo-coin-production.up.railway.app**. Railway Free memberi $5 kredit pemakaian per bulan, 1 project berisi hingga 3 service, volume 0,5 GB per project, dan service tidur saat idle lalu bangun otomatis saat ada permintaan. Image produksi dibangun dari `Dockerfile` (Node 24 slim); SQLite (`/data/halo-coin.sqlite`), sesi (`/data/sessions.json`), dan upload (`/data/uploads`) semuanya di volume.

Konfigurasi infrastruktur dikelola sebagai IaC di `.railway/railway.ts` (menggantikan `railway.toml` yang sudah deprecated; Railway berhenti membaca Config as Code pada 2027-01-01). Isinya: service `halo-coin` (builder `DOCKERFILE`, healthcheck `/` 120 detik, region `ams`), volume `halo-coin-volume` 500 MB, dan mount `/data`. SDK `railway` ada di `devDependencies` karena CLI memerlukannya untuk membaca file IaC.

Variabel service di Railway (unmanaged — tidak ditulis ke repo):

- `SESSION_SECRET` = teks acak minimal 32 karakter
- `ADMIN_EMAIL` dan `ADMIN_PASSWORD` = akun admin pertama
- `DATA_DIR` = `/data`
- `UPLOAD_DIR` = `/data/uploads`
- `TRUST_PROXY_HOPS` = `1`

Langkah deploy ulang / mengubah konfigurasi (butuh Railway CLI: `npm install -g @railway/cli`, lalu `railway login` dan `railway link --project halo-coin-indonesia` di folder project):

```bash
railway up -y -d                          # bangun & deploy dari folder lokal
railway config plan                       # pratinjau perubahan IaC
railway config apply --yes                # terapkan perubahan IaC
railway domain                            # alamat *.up.railway.app
railway service restart -y                # restart container tanpa rebuild
railway ssh                               # shell ke container (butuh SSH key terdaftar: railway ssh keys add)
```

Pindahkan data lama ke volume (sekali saja, orisinal di repo publik sehingga DB dan upload tidak di-commit):

```bash
npm run export:railway
railway volume add --mount-path /data
railway volume files upload ./railway-upload/halo-coin.sqlite /halo-coin.sqlite --overwrite
railway volume files upload ./railway-upload/uploads /            # folder uploads/ mendarat di /data/uploads
railway service restart -y                # buka ulang DB setelah file diganti
```

`npm run export:railway` membuat snapshot SQLite mandiri lewat `VACUUM INTO` (tetap konsisten walau server sedang berjalan dengan WAL) lalu menyalin seluruh isi `uploads/` ke folder `railway-upload/` (sudah di-`.gitignore` dan `.dockerignore`).

Catatan Railway Free:

- Volume 0,5 GB cukup untuk database SQLite + folder upload; upload bertambah seiring pemakaian.
- Service tidur setelah idle dan bangun saat ada pengunjung (permintaan pertama lebih lambat), jadi data tetap aman di volume.
- Jangan ubah atau buang volume; seluruh data pengguna ada di sana.
- Alternatif tanpa kartu selain Railway: tetap di komputer sendiri lewat Cloudflare Quick Tunnel (`npm run public`, URL berubah tiap restart).

## Migrasi database

Server menjalankan migrasi otomatis saat start:

- Tabel `tasks` dimigrasikan ke CHECK `('draft','published','closed')`; nilai lama `open` menjadi `published`, `closed` tetap `closed`. Data, id, klaim, dan jawaban lama dipertahankan.
- Kolom `submissions.claim_id` ditambahkan bila belum ada, tertaut ke `task_claims(id)`.
- Kolom profil pengguna (`full_name`, `avatar_filename`, `age`, `bank_name`, `bank_number`) ditambahkan setelah tabel `users` dibuat, sehingga database baru (seperti volume Railway yang masih kosong) langsung lengkap.
- Backup database sebelum migrasi: `backupcode_coding-high/halo-coin.sqlite_backup_<timestamp>.sqlite`.

## Pengujian

```bash
npm run verify
npm run verify:hardening
```

`npm run verify` menjalankan 42 pemeriksaan end-to-end terhadap server yang sedang berjalan (default `http://127.0.0.1:3000`, bisa diarahkan: `node scripts/verify-flow.mjs http://127.0.0.1:3101`): login admin, buat draft, pastikan draft tidak terlihat pengguna, publikasi, klaim, tolak jawaban tanpa klaim, kirim jawaban + foto, tolak jawaban ganda, admin melihat & menyetujui, reward hanya sekali di ledger, edit, hapus tugas berklaim, otorisasi admin/user, data diri pengguna (Admin bisa melihat field pribadi + ringkasan aktivitas; pengguna biasa 403; ID tidak ada 404), unggah & akses avatar (Admin/pemilik 200, pengguna lain 403), isolasi chat antar pengguna, hapus pengguna terblokir (pengguna aktif 400, akun admin 404, data diri & sesi pengguna terhapus ditolak, pengguna hilang dari daftar admin).

`npm run verify:hardening` menjalankan 8 pemeriksaan keamanan: file teks berkedok PNG ditolak (magic bytes), file palsu tidak tertinggal di folder upload, PNG valid tersimpan, berkas ikut terhapus saat tugas dihapus, dan rate limit login menghasilkan 429 + `Retry-After`. Argumen kedua opsional untuk memeriksa isi folder upload, misal `node scripts/verify-hardening.mjs http://127.0.0.1:3101 "C:/path/uploads"`.

Untuk uji tanpa menyentuh database asli, jalankan server kedua:

```bash
PORT=3101 DATA_DIR="C:/Users/Advan/AppData/Local/Temp/hci_test/data" UPLOAD_DIR="C:/Users/Advan/AppData/Local/Temp/hci_test/uploads" node server.js
```

## Catatan keamanan

- Sudah dipublikasikan lewat HTTPS (Cloudflare Tunnel) dengan `NODE_ENV=production` + `TRUST_PROXY_HOPS=1`; tetap gunakan `SESSION_SECRET` acak dan `ADMIN_PASSWORD` kuat sebelum dibagikan ke publik.
- Rate limit 30 permintaan / 10 menit per IP untuk `POST /api/login` dan `POST /api/register` (membalas 429 + `Retry-After`); simpul di memori proses dan reset saat server di-restart.
- Validasi unggahan: MIME diperiksa multer, ekstensi file mengikuti MIME (`IMAGE_EXT`), lalu isi file dicek magic bytes (JPEG/PNG/WEBP) sebelum diterima; file yang ditolak dihapus lagi.
- Berkas di `uploads/` ikut dihapus saat tugas/jawaban dihapus atau avatar diganti.
- Semua endpoint `/api/admin/*` dijaga `auth` + `admin`; pengguna biasa mendapat 403.
- Cookie sesi `httpOnly` + `SameSite=Strict` (+ `secure` saat `NODE_ENV=production`), sehingga permintaan lintas situs tidak membawa sesi.
- Foto bukti dan foto profil (avatar) hanya dapat diakses setelah login (`/uploads/:name` di belakang `auth`; admin atau pemilik berkas).
- Data diri pengguna (`GET /api/admin/users/:id`) hanya untuk admin (`auth` + `admin`), mengembalikan whitelist field aman (tanpa password hash) + ringkasan aktivitas.
- Hapus pengguna (`DELETE /api/admin/users/:id`) hanya untuk admin, hanya untuk akun `role='user'` yang sudah diblokir (pengguna aktif → 400), berjalan dalam satu transaksi agar tidak ada data yatim, dan menghapus berkas avatar serta foto bukti pengguna tersebut.
- Pesan chat pengguna difilter per `user_id`; pengguna tidak bisa membaca pesan pengguna lain.
- Jangan masukkan data identitas sensitif. "Login 15 menit terakhir" adalah perkiraan dari `last_login`, bukan pelacakan sesi real-time.
- Fitur penukaran poin hanya mencatat pengajuan penghargaan; tidak ada pencairan uang.

## Antarmuka

Tema Nataru dipertahankan (hijau tua, gold, cream, aksen salju) dengan ikon garis SVG inline, target sentuh minimal 44px di mobile, tanpa overflow horizontal pada 390px/768px, dan teks sekunder berkontras AA.
