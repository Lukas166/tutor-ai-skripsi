# Layanan Python Tutor AI

Backend FastAPI untuk ingestion PDF, RAG, dan pembelajaran adaptif. Next.js tetap menangani UI, autentikasi, izin LMS, attempt PRE/POST, sesi/pesan chat, dan konversi stream browser. Prisma dan Python memakai PostgreSQL yang sama.

Dokumentasi terperinci berada pada [indeks docs](../../docs/README.md), terutama [arsitektur](../../docs/architecture.md), [RAG](../../docs/rag.md), [adaptive engine](../../docs/adaptive-engine-states.md), [API](../../docs/api.md), dan [operasional](../../docs/operations.md).

## Struktur kode

```text
services/rag/
  pyproject.toml                 dependency, batas Python, Ruff/Mypy
  uv.lock                        dependency terkunci
  tests/                         unittest riwayat, skor, progres, prioritas, dan persiapan
  src/tutor_rag/
    api/
      application.py             FastAPI, lifespan, dan thread ingestion
      dependencies.py            Settings cache, Bearer token, dan pipeline dependency
      routes.py                  health, prepare, generate, serta NDJSON
      assessment.py              endpoint latihan dan pencatatan study
    assessment/
      service.py                 akses/config/PRE untuk adaptive engine
      scoring.py                 validasi empat opsi
    contracts/rag.py             request/response Pydantic, JSON camelCase
    core/config.py               environment dan konstanta RAG
    domain/
      workbook.py                pembaca/validator workbook RPL
      importer.py                upsert domain/bank dengan ID scoped per course
    infrastructure/
      database.py                psycopg ke database bersama
      gemini.py                  embedding, structured intent, generate/stream
      storage.py                 download PDF dari bucket Supabase
    ingestion/
      models.py                  struktur job, halaman, dan chunk
      extraction.py              PDFium dan OCR per halaman
      cleaning.py                normalisasi teks
      chunking.py                splitter per halaman dan metadata
      pipeline.py                download sampai publish indeks
      worker.py                  loop claim/proses job
    learning/
      history.py                 pemilihan riwayat dan fokus tutor terakhir
      profile.py                 status kemampuan operasional
      progress.py                agregasi tahap belajar indikator
      practice.py                kartu, hint, jawaban, EMA, dan snapshot progres
      tutoring.py                intent, prioritas, fokus, serta penawaran kartu
    rag/
      pipeline.py                konteks adaptif, query, retrieval, dan instruksi
      prompting.py               format sumber, riwayat, dan prompt
      templates.py               kebijakan chat/welcome/follow-up
    repositories/
      materials.py               claim/lease, status, dan publish indeks atomik
      chunks.py                  SQL cosine retrieval
```

Modul memakai namespace package Python dan import `tutor_rag.*`; tidak membutuhkan CLI `__main__.py`. Entry point Uvicorn adalah `tutor_rag.api.application:app`. Kontrak memakai snake_case internal dan camelCase JSON.

## Menjalankan

Dari root repository, setelah `.env`, database, bucket, dan OCR siap:

```powershell
pnpm install --frozen-lockfile
uv sync --project services/rag --locked
pnpm dev
```

`pnpm dev` menjalankan Next.js dan launcher Python dengan reload source. `pnpm dev:ai` menjalankan sisi AI saja dengan reload; `pnpm rag:api` tanpa reload. Launcher memakai `RAG_PYTHON_EXECUTABLE`, venv lokal layanan, atau `python` di PATH, dengan bind `127.0.0.1` dan port default 8001.

Konfigurasi utama: `DATABASE_URL`, `GEMINI_API_KEY`, `GEMINI_CHAT_MODEL`, `RAG_SERVICE_TOKEN`, `SUPABASE_URL`, dan `SUPABASE_SERVICE_ROLE_KEY`. Python membaca `.env` root. Token wajib nonkosong saat startup. `RAG_WORKER_ENABLED` default true; `RAG_WORKER_POLL_SECONDS` default 5. Seluruh daftar environment dan cara deployment terpisah tersedia di [operasional](../../docs/operations.md).

OCR mencari konfigurasi eksplisit/PATH/runtime lokal/instalasi Windows standar. Data `eng` dan `ind` default dibaca dari root. Embedded text dan OCR digabung; kegagalan OCR tidak selalu menggagalkan PDF digital.

## Endpoint

| Endpoint | Fungsi |
| --- | --- |
| `GET /health` | Proses hidup; tidak memanggil database/provider |
| `POST /v1/prepare` | Profil/intent, retrieval, dan prompt JSON |
| `POST /v1/prepare/stream` | Persiapan dengan progress NDJSON |
| `POST /v1/generate` | Jawaban utuh |
| `POST /v1/generate/stream` | Delta teks dan terminal done/error NDJSON |
| `POST /v1/assessment/{operation}` | current/accept/dismiss/answer/hint latihan atau study |

Semua `/v1/*` memerlukan Bearer token. FastAPI tidak mengekspos Swagger/ReDoc/OpenAPI URL. Browser memanggil Next.js; client RAG pada server mengubah NDJSON Python menjadi SSE. Tidak ada endpoint avatar-expression atau API PRE/POST di router Python aktif.

## Parameter inti dan perilaku

Embedding memakai ID `gemini-embedding-2`, 768 dimensi. Chunk 2400 karakter dengan overlap 300 dan tidak melintasi halaman. Retrieval mengambil top-8 kemudian memfilter similarity < 0.5; prompt biasa memotong isi tiap chunk pada 1400 karakter. Riwayat generasi mengambil hingga delapan pesan dengan excerpt 1600 karakter, sedangkan intent memakai empat/excerpt 1200. Pesan tutor terakhir dipertahankan utuh pada kedua jalur, sehingga batas excerpt bukan batas keras seluruh pesan/prompt.

Model chat default `gemini-3.5-flash`, temperature 0.25, top-p 0.85, dan maksimum 8192 token. Kontrak responseMode hanya chat. Prompt aktif dibentuk dari templates dan profil/progres; tabel prompt akademik lama tidak dibaca oleh pipeline.

Worker memakai `SKIP LOCKED`, lease unik, reclaim job aktif setelah dua jam tanpa pembaruan, serta publish halaman/chunk/status dalam transaksi. Job failed membutuhkan retry. Proses shutdown normal menunggu dokumen berjalan selesai.

Latihan memakai soal bank snapshot, satu hint, dan EMA pada jawaban pertama. Dua kartu selesai dan review bersumber bila diperlukan menentukan progres indikator baseline salah. Baseline benar langsung PRETEST_MET. Penilaian jawaban commit sebelum follow-up Gemini di Next.js; tidak ada transaksi lintas kedua layanan/provider.

## Pemeriksaan

Dari root:

```powershell
uv run --project services/rag --locked python -m unittest discover -s services/rag/tests
```

Dari direktori layanan:

```powershell
uv run --locked ruff check src tests
uv run --locked ruff format --check src tests
uv run --locked mypy src/tutor_rag
```

Test lokal tidak menggantikan uji database/Storage/Gemini/OCR. Untuk memahami perjalanan data, mulai dari `ingestion/pipeline.py`, `rag/pipeline.py`, dan `learning/tutoring.py`, kemudian baca dokumentasi pusat yang ditautkan di atas.
