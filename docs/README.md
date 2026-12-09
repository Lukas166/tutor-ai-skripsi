# Dokumentasi Tutor AI

Dokumentasi teknis Mini LMS dan Intelligent Tutoring System (ITS) berbasis Retrieval-Augmented Generation (RAG). Acuan dokumen ini adalah source code dalam repositori, diperiksa pada **9 Desember 2026**. Perilaku runtime, kredensial, isi database deployment, dan kualitas jawaban provider tidak diasumsikan sudah terverifikasi hanya dari pembacaan kode.

## Daftar dokumentasi

| Dokumen | Isi |
| --- | --- |
| [Arsitektur sistem](architecture.md) | Komponen, batas tanggung jawab Next.js/Python, integrasi, alur data, keamanan, dan keterbatasan |
| [Frontend dan navigasi](frontend.md) | Halaman berdasarkan role, komponen UI, state chat, streaming, assessment, dan interaksi suara |
| [Sistem RAG](rag.md) | Upload, antrean worker, PDF/OCR, cleaning, chunking, embedding, retrieval, prompt, sumber, dan kegagalan |
| [Database dan penyimpanan](database.md) | Semua model Prisma, relasi, indeks vektor, constraint, transaksi, dan object storage |
| [Domain dan assessment](domain-assessment.md) | Impor RPL, pretest/posttest, snapshot soal, profil mahasiswa, dan integritas penilaian |
| [Adaptive engine dan state](adaptive-engine-states.md) | Klasifikasi intent, prioritas belajar, latihan, EMA, progres indikator, dan syarat posttest |
| [Referensi API](api.md) | Inventaris Route Handlers, API internal Python, payload utama, dan protokol stream |
| [Setup dan operasional](operations.md) | Instalasi, konfigurasi environment, migrasi, seed, development, deployment, pemeriksaan, dan troubleshooting |
| [Evaluasi RAGAS](evaluation.md) | Dataset, notebook, eksperimen RAG dasar, empat metrik, serta batas metodologi |

Dokumentasi tambahan: [README proyek](../README.md), [README layanan Python](../services/rag/README.md), dan [panduan eksperimen RAGAS](../ragas/README.md).

## Gambaran sistem

```mermaid
flowchart LR
    U[Browser mahasiswa, dosen, admin] --> N[Next.js App Router]
    N --> A[Better Auth]
    N --> P[(PostgreSQL dan pgvector)]
    N --> S[Supabase Storage]
    N -->|HTTP internal dan Bearer token| F[FastAPI Python]
    F --> P
    F --> G[Google Gemini]
    F --> W[Thread worker ingestion]
    W --> S
    W --> P
    W --> G
    N --> Q[Groq STT]
```

PostgreSQL merupakan database bersama. Prisma pada Next.js dan psycopg pada Python membaca/menulis tabel yang sama. Supabase Storage menyimpan berkas PDF, sedangkan embedding disimpan di `material_chunk.embedding` pada PostgreSQL dengan pgvector. Tidak ada database vektor kedua atau message broker terpisah dalam implementasi ini.

## Kemampuan yang tersedia

- **LMS:** pengelolaan pengguna, mata kuliah, pengampu, enrollment, sesi, dan materi `file`, `link`, atau `text`.
- **RAG PDF:** ekstraksi embedded text dan OCR Inggris/Indonesia, pemotongan per halaman, embedding Gemini, pencarian cosine similarity, serta sumber dengan nomor halaman.
- **Tutor chat:** sesi percakapan per mahasiswa/course, pilihan materi, rename/hapus chat, respons bertahap, pembuka profil otomatis, dan pembahasan otomatis setelah latihan.
- **Assessment:** pretest dan posttest masing-masing 15 menit, empat opsi A–D, penyimpanan draf, penilaian server, snapshot soal, profil belajar, serta perbandingan hasil.
- **Adaptasi:** prioritas indikator berdasarkan domain/profil, dua kartu latihan untuk indikator yang belum terpenuhi, satu hint per sesi, pembaruan EMA pada jawaban pertama, dan tinjauan ulang bila diperlukan.
- **Suara:** input mikrofon melalui Groq STT dan pembacaan jawaban melalui `speechSynthesis` browser.
- **Penelitian:** notebook dan workbook evaluasi RAGAS terpisah dari layanan aplikasi.

## Hal yang perlu dibedakan

| Istilah | Arti dalam implementasi saat ini |
| --- | --- |
| Sesi materi | `CourseSession`, tempat dosen/admin menempatkan materi LMS |
| Sesi chat | `AiChatSession`, percakapan mahasiswa dalam satu course |
| Materi siap | PDF aktif, diproses, berstatus `ready`, dan memiliki chunk untuk ditampilkan sebagai konteks tutor |
| Profil awal | Skor/status indikator yang dibentuk dari hasil pretest dan dilindungi dari perubahan |
| Kemampuan terkini | EMA dan status operasional yang dapat berubah melalui jawaban pertama latihan |
| Progres belajar | Tahap pembelajaran/latihan indikator; berbeda dari skor kemampuan |
| Indikator terpenuhi | `PRETEST_MET` atau `COMPLETED`; menjadi dasar membuka posttest |
| Latihan selesai | Kartu pernah dijawab benar, termasuk setelah hint atau percobaan ulang |

Kontrak tutor saat ini menerima `responseMode: "chat"`. Aset avatar, dependensi Three.js/ElevenLabs, variabel ElevenLabs, dan tabel prompt lama masih ada di repositori, tetapi tidak menjadi jalur avatar/TTS ElevenLabs aktif pada tutor sekarang. Personalisasi aktif berasal dari profil indikator, progres, intent, dan riwayat; prompt Python saat ini tidak memilih gaya S1/S2/S3 dari `TutorPromptConfig`.

## Urutan membaca

1. Untuk memahami rancangan: [arsitektur](architecture.md) → [database](database.md) → [RAG](rag.md).
2. Untuk memahami pembelajaran: [domain/assessment](domain-assessment.md) → [adaptive engine](adaptive-engine-states.md) → [frontend](frontend.md).
3. Untuk menjalankan atau mengintegrasikan: [operasional](operations.md) → [API](api.md).
4. Untuk penelitian: [RAG](rag.md) → [evaluasi](evaluation.md).

## Peta source code

```text
src/
  app/                         halaman, layout, dan Route Handlers Next.js
    api/                       API browser, autentikasi, proxy latihan, dan stream tutor
    generated/prisma/          hasil prisma generate
  components/assessment/       tes, profil belajar, hasil, dan ulasan
  components/tutor/            chat, sumber, progres, latihan, dan suara
  components/ui/               komponen UI bersama
  lib/assessment/              assessment LMS, progres snapshot, dan penghubung latihan
  lib/material-processing/     penulisan antrean dan status upload/retry
  lib/rag/                     client HTTP/NDJSON Python
  lib/services/                layanan pengguna dan LMS per role
  lib/tutor-ai/                akses tutor, sesi, pesan, welcome, follow-up, dan SSE
  proxy.ts                     pengalihan halaman berdasarkan autentikasi/role
services/rag/src/tutor_rag/
  api/                         FastAPI, otorisasi internal, dan lifespan worker
  assessment/                  pemeriksaan akses/config serta validasi opsi
  contracts/                   kontrak JSON dengan alias camelCase
  core/                        Settings dan konstanta RAG
  domain/                      pembaca workbook serta importer RPL
  infrastructure/              PostgreSQL, Gemini, dan Supabase Storage
  ingestion/                   ekstraksi, cleaning, chunking, dan worker PDF
  learning/                    intent, profil, latihan, progres, dan riwayat
  rag/                         persiapan retrieval dan prompt
  repositories/                SQL antrean/index dokumen dan retrieval
prisma/                        schema, migrasi SQL, dan seed
scripts/                       launcher Python dan impor dataset
data/rpl/                      workbook sumber domain RPL
ragas/                         notebook, PDF eksperimen, dataset, dan dependency penelitian
```

## Menjaga dokumentasi tetap sesuai kode

Perbarui dokumen yang terkait ketika mengubah endpoint, schema/migrasi, parameter RAG, aturan skor, progres indikator, atau environment. Gunakan [konfigurasi Python](../services/rag/src/tutor_rag/core/config.py), [schema Prisma](../prisma/schema.prisma), [kontrak RAG](../services/rag/src/tutor_rag/contracts/rag.py), dan [scripts package](../package.json) sebagai acuan. Jangan menambahkan klaim skor evaluasi, jumlah data deployment, atau hasil uji integrasi tanpa bukti eksekusi yang sesuai.
