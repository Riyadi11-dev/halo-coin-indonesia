# Halo Coin Indonesia

Web app responsif untuk demonstrasi/tugas. Poin adalah pengganti nilai, bukan uang dan tidak dapat dicairkan atau ditukar dengan pembayaran nyata.

## Fitur
- Registrasi dan login pengguna, User ID unik.
- Dashboard saldo dan riwayat perubahan poin.
- Upload bukti tugas (JPG/PNG/WEBP, maksimal 4 MB).
- Chat pengguna dengan Admin Utama.
- Notifikasi pengguna dan admin.
- Dashboard admin: daftar/cari pengguna, add/remove poin, blokir/buka blokir akun.
- Pemeriksaan tugas dan permintaan penghargaan.
- Database SQLite lokal.

## Menjalankan secara lokal
1. Pasang Node.js 18 atau lebih baru.
2. Ekstrak ZIP ini, lalu buka terminal pada folder `halo-coin-indonesia`.
3. Salin `.env.example` menjadi `.env`.
4. Ganti `SESSION_SECRET` dengan string acak panjang (minimal 32 karakter), dan ganti `ADMIN_PASSWORD`.
5. Jalankan:
   ```bash
   npm install
   npm start
   ```
6. Buka `http://localhost:3000`.

Akun admin pertama dibuat otomatis dari `.env`:
- Email: nilai `ADMIN_EMAIL`
- Password: nilai `ADMIN_PASSWORD`

Jika tidak membuat `.env`, server menggunakan akun demo:
- Email: `admin@halocoin.local`
- Password: `GantiPasswordAdmin123!`

**Wajib ganti password demo sebelum digunakan.** Admin awal hanya dibuat saat database masih belum memiliki akun admin. Untuk mengulang database demo, matikan server lalu hapus folder `data/` (semua data lokal akan hilang).

## Menjalankan dengan Hermes Agent
1. Unggah/ekstrak folder proyek ini ke workspace yang dikelola Hermes Agent.
2. Minta Hermes menjalankan perintah terminal `npm install`.
3. Atur environment variables dari `.env.example` pada environment lokal.
4. Jalankan `npm start`.
5. Buka port 3000 melalui fitur preview/port forwarding yang disediakan environment Hermes.

Nama menu dan cara membuka port berbeda tergantung setup Hermes Agent. Jika workspace tidak menyediakan port publik, aplikasi tetap bisa dibuka dari komputer yang menjalankan server melalui `http://localhost:3000`.

## Catatan keamanan
- Ini starter/demo lokal, bukan sistem produksi.
- Sebelum dipublikasikan: gunakan HTTPS, secret kuat, backup database, rate limiting, perlindungan CSRF yang sesuai, validasi file berdasarkan isi/MIME sebenarnya, pemindaian file, kebijakan privasi, dan penyimpanan gambar privat.
- Jangan masukkan data identitas sensitif.
- "Login 15 menit terakhir" pada dashboard adalah perkiraan berdasarkan waktu login terakhir, bukan pelacakan sesi online real-time.
- Fitur permintaan penukaran hanya mencatat pengajuan penghargaan; tidak ada transfer uang, rekening, atau pencairan.
