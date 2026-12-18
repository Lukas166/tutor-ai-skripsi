# Arsitektur sistem

[Indeks dokumentasi](README.md) · [RAG](rag.md) · [Database](database.md) · [API](api.md)

## 1. Tujuan dan susunan aplikasi

Tutor AI menggabungkan Mini LMS dengan ITS. LMS menyediakan identitas, hak akses, kelas, materi, dan assessment. ITS menggunakan hasil pretest sebagai profil awal, mengarahkan pembelajaran dari PDF, menawarkan latihan dari bank soal, menghitung kemampuan terkini, dan menentukan kesiapan posttest.

Arsitektur terdiri dari aplikasi web Next.js dan layanan Python FastAPI yang memakai satu PostgreSQL. Worker ingestion berjalan sebagai thread di dalam proses API Python. Pemisahan ini memindahkan OCR, embedding, retrieval, dan logika adaptif dari proses Next.js, tetapi tidak membuat ingestion menjadi layanan antrean independen.

| Komponen | Implementasi | Tanggung jawab |
| --- | --- | --- |
| Web dan API LMS | Next.js 16.2.2, React 19.2.4, TypeScript | Halaman, Route Handlers, akses course, assessment PRE/POST, sesi/pesan tutor, dan SSE |
| UI | Tailwind CSS 4, shadcn/Radix, Lucide | Panel role, form, tabel, dialog, status, dan responsif |
| Autentikasi | Better Auth + adapter Prisma | Login email/password, session, dan field tambahan pengguna |
| ORM aplikasi | Prisma 7 + adapter PostgreSQL | Data LMS dan pembacaan snapshot progres |
| API AI | FastAPI + Pydantic | Persiapan RAG, generasi, klasifikasi intent, latihan, dan pencatatan belajar |
| Ingestion | Thread Python, PDFium, Tesseract, LangChain text splitters | Antrean PDF sampai indeks vektor siap |
| Database | PostgreSQL + pgvector | Data relasional, job, teks PDF, embedding, assessment, dan jejak belajar |
| Penyimpanan file | Supabase Storage REST API | PDF asli dalam bucket `course-materials` atau bucket konfigurasi |
| Provider AI | Google Gemini melalui `google-genai` | Embedding, klasifikasi terstruktur, jawaban, dan hint |
| Input suara | Groq SDK di Next.js | Transkripsi audio dengan ID model `whisper-large-v3-turbo` |
| Output suara | Web Speech API browser | Membacakan jawaban chat memakai voice yang tersedia di perangkat |
| Evaluasi | Notebook di `ragas/` | Eksperimen RAG dasar dan pengukuran RAGAS |

Versi persis dependency ditentukan lockfile. ID model pada dokumentasi adalah nilai konfigurasi kode, bukan pernyataan ketersediaan model pada akun provider.

## 2. Batas proses dan komunikasi

```mermaid
flowchart TB
    subgraph Client[Browser]
        UI[Halaman dan komponen React]
        Speech[Mikrofon dan speechSynthesis]
    end
    subgraph Web[Proses Next.js]
        Routes[Route Handlers]
        Auth[Better Auth dan pemeriksaan role]
        LMS[Layanan LMS dan assessment]
        Tutor[Tutor orchestration dan penyimpanan pesan]
    end
    subgraph AI[Proses Python FastAPI]
        API[Router internal dan Bearer authorization]
        Rag[RagPipeline dan GeminiProvider]
        Learn[AdaptiveTutoring dan PracticeService]
        Worker[Thread ingestion]
    end
    DB[(PostgreSQL bersama dengan pgvector)]
    Store[Supabase Storage]
    Gemini[Google Gemini]
    Groq[Groq STT]
    UI --> Routes
    Speech --> Routes
    Routes --> Auth
    Routes --> LMS
    Routes --> Tutor
    LMS --> DB
    Tutor --> DB
    Tutor -->|HTTP JSON atau NDJSON| API
    API --> Rag
    Rag --> Learn
    Rag --> DB
    Learn --> DB
    Rag --> Gemini
    Learn --> Gemini
    Worker --> DB
    Worker --> Store
    Worker --> Gemini
    Routes --> Store
    Routes --> Groq
```

Browser mengakses Next.js menggunakan session pengguna. Next.js mengirim konteks pengguna/course ke Python melalui HTTP server ke server dengan `Authorization: Bearer ...`. Python mempercayai identitas yang dikirim server LMS, kemudian memeriksa enrollment, role mahasiswa, pretest, dan kepemilikan latihan/chat pada jalur adaptif.

`GET /health` terbuka sebagai pemeriksaan proses. Seluruh `/v1/*` membutuhkan token. FastAPI menonaktifkan `/docs`, `/redoc`, dan OpenAPI URL pada objek aplikasi. Tidak ada kebutuhan CORS untuk alur standar karena browser tidak memanggil Python langsung.

## 3. Pembagian kepemilikan logika

| Area | Pemilik logika utama | Penyimpanan |
| --- | --- | --- |
| Login/session | Better Auth pada Next.js | `user`, `session`, `account`, `verification` |
| Pengguna, course, enrollment, sesi, upload | `src/lib/services` dan Route Handlers | Tabel LMS serta Supabase Storage |
| Antrean upload/retry | Next.js menandai `queued` | Field processing pada `material` |
| Ekstraksi dan indeks PDF | Worker Python | `material_page`, `material_chunk`, log dan status material |
| Pretest/posttest | `src/lib/assessment/lms-service.ts` | Attempt, item snapshot, hasil, dan baseline profil |
| Sesi, pilihan materi, pesan, welcome/follow-up | `src/lib/tutor-ai/service.ts` | `ai_chat_session`, `ai_chat_message` |
| Intent, prioritas, pemilihan konteks | `learning/tutoring.py` | Membaca domain, profil, latihan, dan pesan |
| Penerimaan/pelewatan kartu dari browser | Next.js `practice-session.ts` | Status `practice_session` |
| Jawaban/hint kartu dan EMA | Python `PracticeService` | Sesi, event, profil, snapshot progres |
| Penghitungan tahap belajar | Python `learner_progress()` | Hasil disimpan pada `progressSnapshot` |
| Status/CTA posttest di LMS | Next.js membaca profil dan snapshot | Menggabungkan baseline dengan snapshot Python |

Next.js tidak menghitung ulang EMA latihan. Python tidak membentuk/menilai attempt PRE/POST melalui endpoint HTTP saat ini. Keberadaan folder `assessment/` Python tidak berarti seluruh assessment telah dipindahkan ke Python.

## 4. Alur utama

### 4.1 Materi sampai siap dicari

1. Admin atau dosen berizin mengunggah PDF dalam sebuah sesi.
2. Next.js mengirim file ke Supabase Storage, membuat baris `material`, lalu menandai job `queued`.
3. Worker mengambil satu job dengan `FOR UPDATE SKIP LOCKED`, memberi `processingJobId` baru, dan memproses PDF.
4. Python mengekstrak embedded text serta OCR, membersihkan teks, memotong per halaman, dan meminta embedding Gemini.
5. Halaman, chunk, vektor, dan status `ready` dipublikasikan dalam satu transaksi.
6. Tutor hanya menampilkan PDF aktif/ready dengan chunk sebagai pilihan konteks. Materi link dan teks LMS tidak masuk ingestion ini.

Rincian status, lease, dan fallback ada di [dokumentasi RAG](rag.md).

### 4.2 Pembelajaran mahasiswa

```mermaid
flowchart LR
    E[Enrollment aktif] --> C{Domain dikonfigurasi?}
    C -->|Tidak| R[RAG dasar]
    C -->|Ya| PRE[Pretest]
    PRE --> Profile[Baseline profil indikator]
    Profile --> Welcome[Pembuka dan peta profil]
    Welcome --> Learn[Belajar PDF dan kartu latihan]
    Learn --> Progress[EMA serta progres indikator]
    Progress --> Gate{Semua indikator terpenuhi?}
    Gate -->|Belum| Learn
    Gate -->|Ya| POST[Posttest]
    POST --> Compare[Perbandingan hasil]
```

Baseline benar langsung menghasilkan tahap `PRETEST_MET`. Indikator baseline salah perlu pembelajaran bersumber, dua kartu selesai, serta tinjauan ulang jika EMA di bawah ambang berkembang. Ini aturan progres aplikasi; label kemampuan seperti `READY_TO_ADVANCE` mempunyai arti berbeda. Lihat [state adaptif](adaptive-engine-states.md).

### 4.3 Pertanyaan tutor

1. Next.js memeriksa mahasiswa, course aktif, enrollment, pretest, kepemilikan chat, serta kartu aktif yang belum dijawab.
2. Pesan user disimpan. Delapan pesan nonkosong terbaru dan pilihan materi dikirim ke Python.
3. Python membaca profil/progres, mengklasifikasi intent, memilih indikator, menyusun query embedding, dan mencari chunk.
4. Prompt menggabungkan instruksi, sumber PDF, riwayat, dan data resmi profil/progres. Penawaran kartu dapat sudah tersimpan pada tahap persiapan.
5. Gemini menghasilkan jawaban. Python mengirim NDJSON, Next.js mengubahnya menjadi SSE untuk browser.
6. Setelah generasi selesai, Next.js menyimpan jawaban, sumber, dan metadata adaptif. Chat bersumber/adaptif dapat memicu pembaruan snapshot progres Python.
7. Next.js mengirim metadata dan event `done` ke browser.

### 4.4 Jawaban latihan dan pembahasan

Browser mengirim `practice-answer` ke API `learning`. Next.js memverifikasi identitas/enrollment dan meneruskannya ke Python. Python mengunci sesi/profil, menilai dari snapshot, memperbarui EMA hanya pada jawaban pertama, menyimpan event, dan memperbarui progres dalam transaksi.

Respons penilaian tidak menunggu pembahasan LLM. Next.js menjadwalkan pembahasan dengan `after()`, membuat/mengisi pesan follow-up, kemudian UI memuat hasilnya. Pemuatan chat juga dapat menjadwalkan ulang follow-up yang masih kosong. Kegagalan generasi pembahasan tidak membatalkan nilai latihan yang sudah commit.

## 5. Autentikasi dan otorisasi

- `src/proxy.ts` mengarahkan halaman `/admin`, `/dosen`, `/mahasiswa`, `/dashboard`, dan `/login` sesuai session/role. Proxy halaman tidak menggantikan pemeriksaan API.
- `requireAdmin`, `requireDosen`, dan `requireMahasiswa` memeriksa session dan role pada Route Handlers.
- Layanan LMS memeriksa hubungan course/pengampu/enrollment. Tutor hanya tersedia bagi role mahasiswa dengan enrollment aktif pada course aktif.
- Halaman tutor layar penuh berada di `/courses/...`, di luar matcher proxy role; akses data dan operasi tutor dilindungi pemeriksaan session/course pada API dan service tutor.
- API file mengirim PDF melalui Next.js setelah memeriksa izin. Mahasiswa membutuhkan material/sesi/course aktif dan enrollment aktif; dosen membutuhkan penugasan pengampu; admin memiliki akses administratif.
- Token Python menggunakan perbandingan konstan waktu `hmac.compare_digest`. Token, key Gemini/Groq, service role Storage, dan URL database dipakai di server.
- Query SQL Python mengikat parameter. Download ingestion mengambil object path dari bucket konfigurasi, dengan penolakan path absolut atau segmen `.`/`..`.
- Migrasi mencabut akses Supabase Data API dari role publik ke tabel aplikasi. Akses aplikasi memakai koneksi PostgreSQL, bukan query tabel dari browser.

Latihan saat ini mengirim `answerKey` pada respons Next.js ketika kartu `ACTIVE`/`COMPLETED` untuk feedback optimistis di UI. Penilaian resmi tetap di Python, tetapi kunci latihan aktif dapat dilihat melalui respons jaringan. Perlindungan kunci PRE/POST berbeda: kunci tidak dikirim saat tes berlangsung dan API review PRE selalu ditolak. Lihat [assessment](domain-assessment.md).

## 6. Konsistensi, konkurensi, dan kegagalan

| Batas operasi | Jaminan implementasi | Batas jaminan |
| --- | --- | --- |
| Publish indeks PDF | Satu transaksi halaman/chunk/status, token lease diverifikasi | Biaya OCR/embedding yang sudah terjadi tidak dibatalkan |
| Impor dan mulai assessment | Advisory lock course yang sama | Tidak otomatis memigrasikan snapshot attempt lama |
| Simpan/submit attempt | Row lock dan transaksi; submit ulang memakai hasil final | UI perlu memastikan draf telah tersimpan sebelum submit |
| Pemilihan soal latihan | Advisory lock mahasiswa/course dan unique soal | Penawaran kartu dapat tetap ada meski generasi chat gagal |
| Jawaban/hint | Row lock sesi, lock profil, request ID unik, transaksi | Retry dengan request ID baru merupakan operasi baru |
| Jawaban AI dan pencatatan belajar | Pesan disimpan, lalu request `study` | Tidak ada transaksi lintas Next.js, Python, dan Gemini |
| Welcome/follow-up | Placeholder database dan Map pekerjaan dalam proses Next.js | Map bukan antrean durable atau lock lintas instance |
| Supabase file dan metadata database | Ada cleanup pada jalur upload gagal | Object storage dan PostgreSQL tidak berbagi transaksi |

Pembatalan browser menutup pembacaan stream. Side effect Python yang telah commit tidak otomatis rollback. Pada stream gagal setelah teks parsial, teks di browser belum membuktikan jawaban AI telah tersimpan. `done` Python menandai generasi lengkap; `done` SSE baru dikirim setelah alur penyimpanan Next.js selesai.

## 7. Deployment dan kapasitas

`pnpm dev` menjalankan Next.js dan API Python bersama; worker aktif secara default. `pnpm start` menjalankan Next.js produksi dan launcher Python setelah build. Launcher bind Python ke `127.0.0.1` dengan port default 8001.

Untuk proses/host terpisah, jalankan `pnpm start:next` dan kelola Uvicorn sendiri. Sesuaikan `RAG_SERVICE_URL`, token yang sama, akses database/Storage, serta kebijakan reverse proxy untuk SSE. `RAG_WORKER_ENABLED=false` mematikan ingestion pada proses API tertentu. Setiap proses API dengan worker aktif membuat thread worker sendiri; koordinasi job mengandalkan PostgreSQL.

Tidak ada Docker Compose, Redis, Celery, antrean durable untuk follow-up, atau monitoring terpusat yang disediakan konfigurasi proyek saat ini. `/health` tidak menguji database, Storage, Gemini, OCR, atau kualitas retrieval. [Operasional](operations.md) menjelaskan cara memeriksa masing-masing lapisan.

## 8. Referensi implementasi

- [Launcher proses](../scripts/services/start-ai.ts), [lifespan FastAPI](../services/rag/src/tutor_rag/api/application.py).
- [Otorisasi LMS](../src/lib/api-utils.ts), [otorisasi Python](../services/rag/src/tutor_rag/api/dependencies.py).
- [Orkestrasi tutor](../src/lib/tutor-ai/service.ts), [client Python](../src/lib/rag/python-client.ts).
- [Assessment LMS](../src/lib/assessment/lms-service.ts), [progres LMS](../src/lib/assessment/progress.ts).
- [AdaptiveTutoring](../services/rag/src/tutor_rag/learning/tutoring.py), [PracticeService](../services/rag/src/tutor_rag/learning/practice.py).
