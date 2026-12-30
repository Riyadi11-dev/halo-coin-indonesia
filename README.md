# Halo Coin Indonesia

Aplikasi web poin & tugas bertema Nataru 2027. Admin membuat soal/tugas, mempublikasikannya, pengguna mengambil soal, mengirim jawaban + foto bukti, lalu Admin memeriksa dan memberi reward coin.

## Stack & struktur

- Node.js >= 22.5 (memakai `node:sqlite`), Express 4, express-session, helmet, multer, bcryptjs, dotenv.
- Database SQLite lokal di `data/halo-coin.sqlite`, upload di `uploads/`, sesi di `data/sessions.json`.
- Frontend statis tanpa framework: `public/index.html`, `public/style.css`, `public/app.js` (ikon vektor inline SVG, tanpa emoji).

```
server.js              API Express + migrasi skema + seed admin
public/index.html      Markup dashboard Admin & User
public/app.js          Semua interaksi (fetch, render, event delegation)
public/style.css       Token desain (hijau #047857, gold #d9b96e, cream #f7f5ee)
scripts/verify-flow.mjs Uji end-to-end alur Admin -> User (28 pemeriksaan)
backupcode_coding-high/ Cadangan file sebelum perbaikan
```

## Fitur

Admin:
- Membuat soal/tugas dengan status `draft` atau `published`, reward coin, dan deskripsi.
- Mengedit (judul, deskripsi, reward), mempublikasikan/menjadikan draft, serta menghapus soal beserta klaim & jawabannya.
- Melihat daftar pengguna + pencarian, menambah/mengurangi poin, memblokir/membuka blokir akun.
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

Variabel opsional: `PORT` (default 3000), `DATA_DIR` (folder database & sesi), `DB_FILE` (path file SQLite), `UPLOAD_DIR` (folder upload). Nilai tukar tampilan dihitung di frontend: 1 coin = Rp1.000.

## Migrasi database

Server menjalankan migrasi otomatis saat start:

- Tabel `tasks` dimigrasikan ke CHECK `('draft','published','closed')`; nilai lama `open` menjadi `published`, `closed` tetap `closed`. Data, id, klaim, dan jawaban lama dipertahankan.
- Kolom `submissions.claim_id` ditambahkan bila belum ada, tertaut ke `task_claims(id)`.
- Backup database sebelum migrasi: `backupcode_coding-high/halo-coin.sqlite_backup_<timestamp>.sqlite`.

## Pengujian

```bash
npm run verify
```

Menjalankan 28 pemeriksaan end-to-end terhadap server yang sedang berjalan (default `http://127.0.0.1:3000`, bisa diarahkan: `node scripts/verify-flow.mjs http://127.0.0.1:3101`): login admin, buat draft, pastikan draft tidak terlihat pengguna, publikasi, klaim, tolak jawaban tanpa klaim, kirim jawaban + foto, tolak jawaban ganda, admin melihat & menyetujui, reward hanya sekali di ledger, edit, hapus tugas berklaim, otorisasi admin/user, isolasi chat antar pengguna.

Untuk uji tanpa menyentuh database asli, jalankan server kedua:

```bash
PORT=3101 DATA_DIR="C:/Users/Advan/AppData/Local/Temp/hci_test/data" UPLOAD_DIR="C:/Users/Advan/AppData/Local/Temp/hci_test/uploads" node server.js
```

## Catatan keamanan

- Aplikasi lokal/demo, belum untuk produksi publik: gunakan HTTPS, rate limiting, CSRF, validasi isi file, dan penyimpanan gambar privat.
- Semua endpoint `/api/admin/*` dijaga `auth` + `admin`; pengguna biasa mendapat 403.
- Foto bukti hanya dapat diakses setelah login (`/uploads/:name` di belakang `auth`).
- Pesan chat pengguna difilter per `user_id`; pengguna tidak bisa membaca pesan pengguna lain.
- Jangan masukkan data identitas sensitif. "Login 15 menit terakhir" adalah perkiraan dari `last_login`, bukan pelacakan sesi real-time.
- Fitur penukaran poin hanya mencatat pengajuan penghargaan; tidak ada pencairan uang.

## Antarmuka

Tema Nataru dipertahankan (hijau tua, gold, cream, aksen salju) dengan ikon garis SVG inline, target sentuh minimal 44px di mobile, tanpa overflow horizontal pada 390px/768px, dan teks sekunder berkontras AA.
