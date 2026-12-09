# Tutor AI

Mini LMS dan Intelligent Tutoring System (ITS) berbasis Retrieval-Augmented Generation (RAG). Mahasiswa mengikuti pretest, memperoleh profil indikator, belajar dari PDF melalui tutor chat, mengerjakan kartu latihan, lalu mengikuti posttest setelah syarat pembelajaran terpenuhi.

**Dokumentasi lengkap tersedia di [docs/README.md](docs/README.md).** Dokumentasi mengikuti source code yang diperiksa pada 9 Desember 2026.

## Fitur utama

- Pengelolaan pengguna, course, pengampu, enrollment dengan kunci, sesi, serta materi PDF/link/text berdasarkan role admin, dosen, dan mahasiswa.
- Ingestion PDF asinkron: embedded text dan OCR Inggris/Indonesia, cleaning, chunking per halaman, embedding Gemini, dan indeks pgvector.
- Tutor chat dengan streaming, pilihan konteks materi, riwayat, sumber file/halaman, pembuka profil, serta pembahasan otomatis latihan.
- Pretest/posttest 15 menit, empat opsi A–D, draf tersimpan, snapshot paket soal, penilaian server, profil belajar, dan perbandingan hasil.
- Pembelajaran adaptif berdasarkan indikator: prioritas belajar, dua kartu untuk indikator yang belum terpenuhi, satu hint per sesi, EMA jawaban pertama, dan review bila diperlukan.
- Input suara melalui Groq STT dan pembacaan jawaban melalui Web Speech API browser.
- Notebook evaluasi RAGAS untuk RAG dasar, terpisah dari runtime LMS.

Kontrak tutor aktif saat ini hanya mode `chat`. Aset/dependensi avatar dan konfigurasi ElevenLabs masih ada dalam repository, tetapi tidak dipakai sebagai jalur tutor avatar/TTS ElevenLabs aktif. Personalisasi aktif memakai profil indikator/progres; prompt Python tidak memilih gaya S1/S2/S3 dari tabel prompt lama.

## Arsitektur singkat

```mermaid
flowchart LR
    Browser[Browser] --> Next[Next.js dan Better Auth]
    Next --> DB[(PostgreSQL dan pgvector)]
    Next --> Storage[Supabase Storage]
    Next -->|HTTP internal| Python[FastAPI dan adaptive engine]
    Python --> DB
    Python --> Gemini[Google Gemini]
    Python --> Worker[Thread ingestion PDF]
    Worker --> Storage
    Worker --> DB
    Worker --> Gemini
    Next --> Groq[Groq STT]
```

Next.js menangani UI, autentikasi/otorisasi, data LMS, pretest/posttest, serta penyimpanan pesan. Python menangani OCR/embedding/retrieval/generasi, latihan/EMA, dan penghitungan progres. Keduanya memakai PostgreSQL yang sama. PDF asli berada di Supabase Storage; embedding berada di tabel PostgreSQL, bukan database AI terpisah.

Teknologi utama: Next.js 16.2.2, React 19.2.4, TypeScript, Tailwind CSS 4, shadcn/Radix, Prisma 7, Better Auth, Python 3.12/3.13, FastAPI, psycopg, PDFium, Tesseract, LangChain text splitters, dan Google GenAI SDK. Versi dependency lengkap mengikuti [package.json](package.json), [pyproject.toml](services/rag/pyproject.toml), dan lockfile.

## Menjalankan proyek

Siapkan Node.js/pnpm, Python yang sesuai pyproject, uv, PostgreSQL dengan pgvector, bucket Supabase Storage, Gemini key, serta Tesseract dengan data bahasa `eng`/`ind`. Buat `.env` dari [.env.example](.env.example) bila belum ada; isi konfigurasi autentikasi, database runtime/migrasi, Storage, dan token internal yang sama untuk Next.js/Python.

Dari root repository:

```powershell
pnpm install --frozen-lockfile
uv sync --project services/rag --locked
pnpm exec prisma migrate deploy
pnpm exec prisma generate
pnpm dev
```

`pnpm dev` menjalankan Next.js, API Python dengan reload, dan thread worker ingestion. Launcher otomatis memakai `services/rag/.venv`; bila uv lokal tersedia, `.tools/uv/uv.exe` dapat menggantikan `uv`.

Seed demo opsional: `pnpm exec prisma db seed`. Setelah course tujuan dibuat, impor model domain dengan `pnpm seed:domain:rpl COURSE_ID_TUJUAN`, lalu unggah/periksa PDF sesuai sesi. Seed domain tidak mengunggah PDF atau mereset histori mahasiswa. Akun demo memakai kredensial contoh dari seed; gunakan sesuai kebutuhan environment pengembangan.

Produksi satu host: `pnpm build` lalu `pnpm start`. Deployment terpisah memakai `pnpm start:next` serta proses Uvicorn yang dikelola sendiri. Lihat [panduan operasional](docs/operations.md) untuk seluruh environment, setup OCR, asumsi migrasi Supabase, pemeriksaan, dan troubleshooting.

## Dokumentasi

| Panduan | Cakupan |
| --- | --- |
| [Indeks dokumentasi](docs/README.md) | Peta dokumen, istilah, fitur aktif, dan struktur kode |
| [Arsitektur](docs/architecture.md) | Komponen, alur data, batas layanan, akses, dan transaksi |
| [Sistem RAG](docs/rag.md) | Ingestion, OCR, chunking, embedding, retrieval, prompt, dan stream |
| [Database](docs/database.md) | Semua model, relasi, constraint, indeks, dan Storage |
| [Domain/assessment](docs/domain-assessment.md) | Impor RPL, PRE/POST, profil awal, dan integritas nilai |
| [Adaptive engine](docs/adaptive-engine-states.md) | Intent, prioritas, kartu, hint, EMA, progres, serta gate POST |
| [API](docs/api.md) | Inventaris route, payload, SSE/NDJSON, dan endpoint Python |
| [Frontend](docs/frontend.md) | Navigasi role, komponen, state, assessment, dan suara |
| [Operasional](docs/operations.md) | Instalasi, environment, migrasi, deployment, test, dan pemulihan |
| [Evaluasi RAGAS](docs/evaluation.md) | Eksperimen, dataset, metrik, dan batas interpretasi |

Panduan lokal layanan: [services/rag/README.md](services/rag/README.md). Panduan notebook: [ragas/README.md](ragas/README.md).

## Pemeriksaan pengembangan

```powershell
pnpm exec tsc --noEmit
pnpm lint
pnpm exec tsx --test src/lib/tutor-ai/practice-access.test.ts
uv run --project services/rag --locked python -m unittest discover -s services/rag/tests
```

Pemeriksaan statis Python dan skenario smoke test tersedia pada [operasional](docs/operations.md). Health API hanya menguji proses hidup; kualitas OCR, retrieval, jawaban LLM, dan hasil belajar memerlukan pemeriksaan tersendiri.
