# Gigbareng

[English](README.md) | **Bahasa Indonesia**

Gigbareng adalah game ritme band berbasis browser yang dibangun dengan Next.js, Web Audio API, Prisma (SQLite), dan Socket.IO. Maksimal lima pemain masing-masing memegang satu stem instrumen (`drums`, `bass`, `rhythm`, `keys`, atau `lead`) lalu bermain mengikuti trek audio yang tersinkron. Pada mode solo, sisa instrumen yang kosong dimainkan oleh bot dengan skor deterministik.

## Fitur

- **Pencarian lagu di halaman utama (`/`)**: Cari lagu yang tersedia dan atur nyala atau mati vokal sebelum mulai bermain, khusus untuk lagu yang punya stem vokal terpisah.
- **Mode solo (`/play`)**: Tersedia hitung mundur 5 detik mengikuti jam audio serta menu jeda atau kembali ke beranda lewat tombol `Esc`. Pemain dapat memilih tingkat kesulitan `Easy`, `Normal`, dan `Hard`. Instrumen yang sedang dimainkan otomatis senyap ketika not meleset, lalu skor seluruh band dirangkum di akhir lagu.
- **Multiplayer berbasis room (`/multiplayer`)**: Mendukung kode room enam karakter untuk maksimal lima pemain dengan instrumen berbeda. Host dapat mengaktifkan bot untuk mengisi bagian kosong sekaligus mengatur sakelar vokal, sementara waktu mulai disinkronkan lewat estimasi offset jam.
- **Upload lagu dan editor chart (`/upload`, `/upload/[id]/record`)**: Halaman upload dilindungi password bersama. Pengguna dapat mengunggah stem OGG atau MP3 terpisah maupun ZIP hasil pemisah stem, mengimpor file MIDI menjadi chart, atau merekam ketukan langsung di browser.
- **Pengaturan tombol dan kalibrasi (`/controls`, `/calibration`)**: Tombol lima jalur dapat disesuaikan melalui halaman `/controls`, sedangkan offset audio disimpan terpisah per perangkat di `localStorage`.
- **Alat pemisah stem lokal (`stem-separator/`, `scripts/`)**: Folder `stem-separator/` berisi aplikasi FastAPI lokal berbasis Demucs `htdemucs_6s` untuk memisahkan audio. Folder `scripts/` memuat skrip Python untuk membuat lagu demo, membagi gitar secara eksperimental, serta menyusun chart otomatis mengikuti tempo.

## Tombol dan penilaian

Tombol bawaan dapat diubah di halaman `/controls`, sebab sistem akan menukar posisi tombol secara otomatis apabila tombol pilihan Anda sudah dipakai jalur lain.

| Tata letak | Jalur 1 | Jalur 2 | Jalur 3 | Jalur 4 | Jalur 5 |
| --- | --- | --- | --- | --- | --- |
| Melodik (`bass`, `rhythm`, `keys`, `lead`) | `A` | `S` | `D` | `J` | `K` |
| Drum (`Kick`, `Snare`, `Hi-hat`, `Tom`, `Cymbal`) | `Space` | `D` | `F` | `J` | `K` |

Jendela waktu dan aturan skor didefinisikan di [`src/lib/scoring.ts`](src/lib/scoring.ts):

- **Perfect**: selisih maksimal `+-45 ms` (`100` poin dasar)
- **Good**: selisih maksimal `+-100 ms` (`60` poin dasar)
- **Not tahan** (khusus instrumen melodik): `10` poin dasar setiap `100 ms` selama tombol ditahan
- **Pengali combo**: `x2` mulai combo 10, `x3` mulai combo 20, `x4` mulai combo 30 ke atas, lalu kembali ke `x1` saat meleset

## Struktur folder

```text
src/
  app/
    page.tsx                  Pencarian lagu dan sakelar vokal
    play/page.tsx             Mode solo, hitung mundur, menu Esc
    multiplayer/page.tsx      Lobi Socket.IO dan permainan tersinkron
    upload/                   Halaman upload berpassword dan tap recorder
    controls/page.tsx         Pengaturan ulang tombol (localStorage)
    calibration/page.tsx      Kalibrasi offset audio (localStorage)
    api/                      Daftar lagu, upload, chart, stem, autentikasi
  game/highway.ts             Renderer jalur not di Canvas
  lib/                        Mesin audio, skor, sinkron jam, konversi MIDI, storage
server/
  index.ts                    Server realtime Socket.IO terpisah (port 4001)
  roomManager.ts              Manajemen room, klaim instrumen, alih bot, hasil
prisma/schema.prisma          Model Song pada SQLite
public/songs/demo/            Loop demo sintesis berdurasi 48 detik
stem-separator/               Aplikasi lokal FastAPI + Demucs htdemucs_6s
scripts/                      Generator demo, auto-chart, split gitar, tes MP
```

## Menjalankan di komputer lokal

### Kebutuhan

- Node.js (proyek memakai `node --test` dan menjalankan `server/index.ts` langsung lewat Node)
- Python 3.12+ beserta `ffmpeg` dan `ffprobe` (hanya wajib jika memakai `stem-separator/` atau `scripts/*.py`)

### Aplikasi web

```bash
npm install
cp .env.example .env
npx prisma generate
npx prisma db push
npm run dev
```

Setelah server menyala, buka `http://localhost:3000` untuk mencoba lagu demo bawaan (`public/songs/demo/`) tanpa perlu mengunggah file apa pun.

### Server multiplayer

Jalankan server Socket.IO di terminal terpisah:

```bash
npm run dev:server
```

Server akan berjalan di port `REALTIME_PORT` (atau `PORT`), dengan nilai bawaan `4001`.

### Pemisah stem lokal (opsional)

Petunjuk lengkapnya ada di [`stem-separator/README.md`](stem-separator/README.md). Ringkasnya seperti berikut:

```bash
cd stem-separator
python3.12 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python server.py
```

Antarmuka pratinjau itu hanya mengikat alamat lokal `http://127.0.0.1:8000`. File ZIP hasil ekspornya kemudian dapat diunggah di `/upload` lewat mode **Stem separator ZIP**.

## Variabel lingkungan

Daftar variabel diambil dari [`.env.example`](.env.example):

| Variabel | Fungsi |
| --- | --- |
| `DATABASE_URL` | Lokasi file SQLite untuk Prisma (bawaan `file:../storage/bandroom.db`) |
| `UPLOAD_PASSWORD` | Password bersama untuk membuka `/upload`, menyimpan chart, dan melihat lagu privat |
| `SESSION_SECRET` | Secret tambahan opsional untuk tanda tangan cookie sesi upload |
| `REALTIME_PORT` | Port untuk `server/index.ts` (cadangan `PORT`, lalu `4001`) |
| `NEXT_PUBLIC_REALTIME_URL` | URL publik server Socket.IO (kosongkan jika memakai proxy Caddy HTTPS) |
| `CLIENT_ORIGIN` | Origin CORS yang diizinkan Socket.IO, dipisah koma |
| `DOMAIN` | Domain untuk HTTPS otomatis Caddy pada Docker Compose |
| `PUBLIC_SONG_LIST` | Opsional. Isi `true` agar lagu yang sudah diunggah tampil di `/` tanpa login `/upload` |
| `SONG_STORAGE_DIR` | Opsional. Pengganti direktori simpan audio dan chart lokal (bawaan `storage/songs`) |

## Perintah dan pengujian

```bash
npm run typecheck      # Pemeriksaan tipe TypeScript (tsc --noEmit)
npm test               # Uji unit skor, room manager, upload/storage/MIDI, dan auth
npm run build          # Build produksi Next.js
npm run generate:demo  # Membuat ulang stem dan chart lagu demo sintesis
```

## Deploy

- **Vercel (frontend Next.js + lagu demo)**: Baca [`VERCEL_DEPLOY.md`](VERCEL_DEPLOY.md) untuk langkah deploy aplikasi web, alasan route tulis mengembalikan HTTP `501` di hosting serverless read-only, dan cara menyambungkan server Socket.IO terpisah dari `Dockerfile.server`.
- **VPS dengan Docker Compose + Caddy (stack lengkap)**: Baca [`DEPLOY.md`](DEPLOY.md) untuk menjalankan Next.js, Socket.IO, SQLite, penyimpanan upload permanen, dan HTTPS otomatis dalam satu server.

## Keterbatasan yang perlu diketahui

- **Hosting serverless Vercel**: SQLite dan file audio lokal tidak dapat bertahan di disk sementara Vercel. Server Socket.IO juga tidak dapat dijalankan di dalam fungsi serverless. Untuk multiplayer, deploy `server/index.ts` di host terpisah. Jika Anda membutuhkan upload permanen, gunakan Docker Compose di VPS atau pindahkan ke Postgres dan object storage.
- **Kualitas pemisahan stem**: Model Demucs `htdemucs_6s` hanya mengeluarkan satu stem `guitar`, sehingga gitar lead dan rhythm tidak bisa dipisahkan secara bersih. Karena itu, tetapkan stem tersebut ke `lead` atau `rhythm` saat upload, jangan keduanya sekaligus. Stem `piano` pun masih lemah dan sering melewatkan suara synth. Selain itu, alat pemisah stem tidak membuat note chart otomatis.
- **File lokal dan rahasia**: Folder `storage/`, `stem-separator/jobs/`, dan file `.env` tercantum di `.gitignore` agar audio pribadi serta password tidak ikut terunggah ke GitHub.
