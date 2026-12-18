# Database dan penyimpanan

[Indeks](README.md) · [Arsitektur](architecture.md) · [RAG](rag.md) · [Assessment](domain-assessment.md)

## 1. Satu database untuk LMS dan AI

[schema.prisma](../prisma/schema.prisma) mendefinisikan model aplikasi. Nama model memakai PascalCase dan dipetakan ke tabel snake_case dengan `@@map`; banyak nama kolom tetap camelCase. Python menggunakan nama tabel/kolom yang sama melalui SQL psycopg.

| Jalur | Koneksi dan fungsi |
| --- | --- |
| Next.js runtime | `DATABASE_URL`, Prisma Client dan `@prisma/adapter-pg` |
| Better Auth | `DATABASE_URL`, adapter Prisma dengan pool PostgreSQL tersendiri |
| Python runtime/importer | `DATABASE_URL`, psycopg dengan `dict_row`, autocommit, transaksi eksplisit |
| Prisma CLI/migrasi | `DIRECT_URL` melalui `prisma.config.ts` |

Client Prisma dihasilkan ke `src/app/generated/prisma`. Kolom vektor bertipe `Unsupported("vector(768)")`; penulisan/pencarian embedding dilakukan melalui SQL Python. `prepare_threshold=None` pada koneksi Python menghindari prepared statement persisten yang dapat berbenturan dengan pooler.

## 2. Inventaris model

### 2.1 Identitas dan autentikasi

| Model / tabel | Data dan relasi utama |
| --- | --- |
| `User` / `user` | Nama/email, role, academicLevel, npm, jurusan/fakultas/bio; email dan npm unik; pemilik enrollment, chat, assessment, dan profil |
| `Session` / `session` | Token unik, masa berlaku, IP/user agent, FK pengguna |
| `Account` / `account` | Provider/account ID, hash password dan token provider, FK pengguna |
| `Verification` / `verification` | Identifier, value, waktu kedaluwarsa untuk mekanisme autentikasi |

Role adalah string `admin`, `dosen`, atau `mahasiswa` pada logika aplikasi. Field akademik tersimpan pada pengguna, tetapi bukan pengganti profil indikator berbasis bukti.

### 2.2 LMS

| Model / tabel | Data dan constraint utama |
| --- | --- |
| `Course` / `course` | Pembuat, judul/deskripsi, cover, enrollment key unik, `isActive` |
| `CourseInstructor` / `course_instructor` | Relasi banyak pengampu ke course; unik `(courseId,userId)` |
| `Enrollment` / `enrollment` | Relasi mahasiswa/course; unik `(courseId,userId)`, flag akses aktif |
| `CourseSession` / `course_session` | Sesi materi; judul, urutan, pembuat, aktif; unik `(courseId,orderNumber)` |
| `Material` / `material` | Materi file/link/text, file/path/url/content, ukuran, aktif, seluruh status dan lease ingestion |

`Enrollment.isActive=false` mencabut akses tanpa harus menghapus histori. Aktivasi course/sesi/material menentukan visibilitas dan kelayakan retrieval. Field `filePath`/`publicUrl` tetap ada untuk kompatibilitas, sementara upload PDF baru menyimpan `storagePath` dan `publicUrl=null`.

### 2.3 Indeks RAG

| Model / tabel | Data dan constraint utama |
| --- | --- |
| `MaterialPage` / `material_page` | Embedded/OCR/final text, jumlah karakter, OCR attempted, metadata; unik `(materialId,pageNumber)` |
| `MaterialChunk` / `material_chunk` | Course/sesi/material/halaman, chunkIndex, content, estimasi token, `vector(768)`, metadata; unik `(materialId,chunkIndex)` |
| `MaterialProcessingLog` / `material_processing_log` | Status, pesan, error, metadata dan timestamp; indeks `(materialId,createdAt)` |

`Material` menyimpan `processingStatus`, `processingProgress`, `processingError`, `processingJobId`, waktu mulai/selesai, jumlah halaman/chunk, model/dimensi embedding, dan `isProcessed`. Daftar status serta transaksi publish dijelaskan di [RAG](rag.md).

### 2.4 Percakapan

| Model / tabel | Data dan perilaku |
| --- | --- |
| `AiChatSession` / `ai_chat_session` | Pemilik user/course, FK sesi materi anchor, judul kustom, waktu mulai/aktif |
| `AiChatMessage` / `ai_chat_message` | Sender type, content, audioUrl opsional, JSON ragSources, latensi, timestamp |
| `TutorPromptConfig` / `tutor_prompt_config` | Konfigurasi historis per `(academicLevel,responseMode)`; tidak dibaca oleh prompt tutor Python aktif |

`AiChatSession.courseSessionId` diperlukan schema dan diisi dengan sesi aktif anchor. Retrieval sekarang tidak otomatis dibatasi hanya ke FK ini: pilihan material dan keputusan adaptif menentukan ruang pencarian dalam course.

`senderType` dipakai sebagai `user`, `ai`, dan `context`. Pesan `context` menyimpan JSON array ID material terpilih, disembunyikan dari percakapan/riwayat generasi. Ini field string, bukan enum Prisma yang hanya membolehkan dua nilai.

`ragSources` menyimpan sumber serta subset metadata adaptif. Welcome/follow-up memakai field tambahan seperti `welcome`, `pending`, `progressLabel`, dan ID event untuk placeholder serta pemulihan generasi. `audioUrl` masih ada pada schema, tetapi pembacaan jawaban tutor saat ini memakai speech synthesis browser.

### 2.5 Domain pembelajaran

| Model / tabel | Data dan constraint utama |
| --- | --- |
| `LearningOutcome` / `learning_outcome` | CPMK/Sub-CPMK resmi; unik `(courseId,code)` |
| `DomainTopic` / `domain_topic` | Topik/materi, urutan, sumber PDF/halaman, sesi LMS opsional; unik course/kode dan course/urutan |
| `DomainTopicOutcome` / `domain_topic_outcome` | Tabel penghubung topik dengan outcome; PK gabungan |
| `DomainConcept` / `domain_concept` | Konsep dalam topik; unik `(topicId,name)` |
| `DomainIndicator` / `domain_indicator` | Indikator kemampuan, konsep/topik/course, CPMK/Sub-CPMK, sumber; unik `(courseId,code)` |
| `QuestionBankItem` / `question_bank_item` | Soal, empat opsi, kunci, penjelasan, tingkat kognitif, sumber, dan nomor latihan |
| `CourseLearningConfig` / `course_learning_config` | Satu konfigurasi per course: jumlah soal, dataset/checksum, alpha/ambang dan field durasi lama |

`QuestionBankItem.kind` adalah `PRE_POST` atau `PRACTICE`. Kode unik per course. Ada unique index parsial untuk satu soal PRE_POST per indikator dan constraint nomor latihan per indikator/jenis. Dataset bersumber RPL, tetapi nama tabel generik.

### 2.6 Assessment dan learner model

| Model / tabel | Data dan constraint utama |
| --- | --- |
| `AssessmentAttempt` / `assessment_attempt` | PRE/POST, state, waktu, total/benar/persentase; unik `(studentId,courseId,kind)` |
| `AssessmentItem` / `assessment_item` | Snapshot soal privat, jawaban, benar/salah, timestamp; unik per attempt/soal, attempt/indikator, dan attempt/urutan |
| `StudentIndicatorProfile` / `student_indicator_profile` | Baseline item unik, skor/status awal dan terkini, jumlah bukti; unik `(studentId,courseId,indicatorId)` |
| `PracticeSession` / `practice_session` | Soal snapshot, status, hint/answer count, firstAnsweredAt, chat opsional; unik `(studentId,courseId,questionId)` |
| `PracticeEvent` / `practice_event` | Request ID, jenis event, opsi/hasil, independensi, hint count, EMA sebelum/sesudah/alpha, feedback/sumber |
| `StudentLearningProgress` / `student_learning_progress` | PK `(studentId,courseId)`, waktu belajar awal/terakhir dan JSON `progressSnapshot` |

## 3. Relasi inti

Diagram ini merangkum relasi pembelajaran; tabel autentikasi dan beberapa FK administratif tidak ditampilkan agar mudah dibaca.

```mermaid
erDiagram
    USER ||--o{ ENROLLMENT : joins
    COURSE ||--o{ ENROLLMENT : has
    COURSE ||--o{ COURSE_SESSION : contains
    COURSE_SESSION ||--o{ MATERIAL : contains
    MATERIAL ||--o{ MATERIAL_PAGE : extracts
    MATERIAL ||--o{ MATERIAL_CHUNK : indexes
    COURSE ||--o{ DOMAIN_TOPIC : defines
    COURSE_SESSION o|--o{ DOMAIN_TOPIC : maps
    DOMAIN_TOPIC ||--o{ DOMAIN_CONCEPT : contains
    DOMAIN_TOPIC ||--o{ DOMAIN_INDICATOR : defines
    DOMAIN_CONCEPT ||--o{ DOMAIN_INDICATOR : describes
    DOMAIN_INDICATOR ||--o{ QUESTION_BANK_ITEM : tests
    USER ||--o{ ASSESSMENT_ATTEMPT : takes
    ASSESSMENT_ATTEMPT ||--o{ ASSESSMENT_ITEM : snapshots
    QUESTION_BANK_ITEM ||--o{ ASSESSMENT_ITEM : supplies
    ASSESSMENT_ITEM ||--o| STUDENT_INDICATOR_PROFILE : baseline
    DOMAIN_INDICATOR ||--o{ STUDENT_INDICATOR_PROFILE : tracks
    USER ||--o{ AI_CHAT_SESSION : owns
    AI_CHAT_SESSION ||--o{ AI_CHAT_MESSAGE : stores
    AI_CHAT_SESSION o|--o{ PRACTICE_SESSION : links
    QUESTION_BANK_ITEM ||--o{ PRACTICE_SESSION : snapshots
    PRACTICE_SESSION ||--o{ PRACTICE_EVENT : records
    USER ||--o{ STUDENT_LEARNING_PROGRESS : progresses
```

## 4. Indeks dan aturan SQL di luar Prisma

Migrasi merupakan bagian dari spesifikasi database. Beberapa aturan tidak tampak sebagai enum/model pada schema Prisma:

- Ekstensi pgvector dan kolom 768 dimensi.
- HNSW `material_chunk_embedding_hnsw_idx` dengan `vector_cosine_ops`; indeks pernah dihapus lalu dipulihkan pada migrasi tersendiri.
- CHECK jenis/state assessment, opsi jawaban, rentang skor, parameter pembelajaran, dan state/event latihan.
- Unique partial index `question_bank_one_prepost_per_indicator`.
- Unique partial index `practice_one_independent_evidence`, membatasi satu event mandiri per sesi latihan.
- Trigger `student_baseline_immutable` dengan fungsi `preserve_student_baseline()` untuk menjaga baseline profil dan sumber penilaiannya.
- Pencabutan privilege Supabase API roles pada tabel aplikasi.

Migrasi empat opsi terakhir membatasi penulisan baru pada A–D dengan constraint `NOT VALID` untuk sebagian aturan. Data historis lama tidak otomatis dihapus atau seluruhnya dibuktikan valid oleh penambahan constraint tersebut. Snapshot dengan opsi lama ditolak oleh validasi aplikasi.

Gunakan migrasi yang sudah ada untuk menyiapkan database. `prisma db push` saja tidak merepresentasikan seluruh trigger, indeks parsial/HNSW, dan privilege proyek.

## 5. Snapshot dan makna data

| Snapshot/data | Mengapa disimpan |
| --- | --- |
| `AssessmentItem.questionSnapshot` | Menjaga soal, opsi, kunci, sumber, dan penjelasan attempt stabil setelah bank diimpor ulang |
| POST dari item PRE | Memastikan paket pretest/posttest identik, termasuk urutan |
| `PracticeSession.questionSnapshot` | Menjaga isi/kunci kartu yang sudah ditawarkan |
| Baseline profil | Bukti awal yang tetap; latihan mengubah field terkini saja |
| `PracticeEvent` | Audit operasi dan perubahan EMA; request ID memberi idempotensi |
| `progressSnapshot` | Hasil perhitungan Python yang dibaca LMS tanpa memanggil AI untuk tiap tampilan |
| `ragSources.adaptive` | Keputusan saat pesan dibuat; tidak otomatis berubah mengikuti profil terbaru |

Next.js menggabungkan snapshot progres dengan profil terkini: baseline benar diperlakukan `PRETEST_MET` walaupun snapshot belum terbentuk. Snapshot progres bukan salinan semua riwayat dan bukan EMA baru per topik. Rata-rata materi dihitung dari skor indikator ketika membaca profil.

## 6. Transaksi dan lock

| Operasi | Pengamanan |
| --- | --- |
| Impor domain / mulai attempt | Advisory lock berdasarkan course |
| Save/submit assessment | `FOR UPDATE` pada attempt; snapshot dan hasil dalam transaksi |
| Claim dokumen | `SKIP LOCKED` dan lease unik |
| Publish dokumen | Row lock material + transaksi penggantian halaman/chunk/status |
| Penawaran kartu | Advisory lock mahasiswa/course dan constraint unik soal |
| Jawaban/hint | Row lock sesi, idempotensi `(practiceSessionId,requestId)` |
| Update EMA | Row lock profil indikator dari nilai terkini |
| Rekam progres | Upsert/lock baris progres sebelum hitung dan simpan snapshot |

Autocommit Python menutup query singkat di luar transaksi. Blok `connection.transaction()` mengelompokkan operasi tulis atomik. Pada hint, panggilan provider berlangsung di dalam transaksi interaksi sehingga dapat menahan lock sampai selesai/gagal. Penilaian jawaban sendiri tidak menunggu generasi pembahasan.

## 7. Penghapusan dan retensi

Sebagian besar relasi milik user/course menggunakan cascade. Penghapusan material menghapus halaman, chunk, dan log. Penghapusan chat menghapus pesan, tetapi FK `PracticeSession.chatSessionId` memakai `SET NULL` sehingga sesi/event latihan dan profil tidak ikut terhapus. Tawaran lama tanpa chat dapat dipasang kembali pada chat baru oleh adaptive engine.

Relasi dari bukti/soal ke indikator/konsep/baseline tertentu memakai `RESTRICT`, sehingga penghapusan data domain yang sudah dipakai dapat ditolak database. Impor ulang memperbarui bank/domain dengan ID deterministik dan tidak menjalankan reset riwayat mahasiswa.

Penghapusan PDF pada Supabase dilakukan oleh helper aplikasi; FK PostgreSQL tidak menghapus object Storage. Backup/restore harus mempertimbangkan database dan bucket bersamaan. Kode tidak menyediakan kebijakan retensi/arsip terjadwal.

## 8. Penyimpanan file dan keamanan

Bucket default `course-materials` dapat diubah dengan `SUPABASE_STORAGE_BUCKET` pada kedua proses. Service role key dipakai server untuk REST Storage. Role ini tidak digunakan browser untuk membaca tabel aplikasi.

Endpoint `/api/materials/{materialId}/file` mengunduh dan meneruskan PDF dengan header `private, no-store`, `application/pdf`, dan `nosniff`. Nama file ditulis di Content-Disposition. Hak akses file tidak bergantung pada status embedding; PDF dapat dilihat setelah upload oleh pihak berizin meskipun indeks belum siap.

Migrasi privilege mengacu pada role Supabase `anon`, `authenticated`, `service_role`, serta default privilege role `postgres`. PostgreSQL non-Supabase perlu penyesuaian infrastruktur role/privilege yang ditinjau sebelum migrasi, bukan menganggap semua cluster mempunyai role tersebut.

## 9. Referensi

- [Schema lengkap](../prisma/schema.prisma), [migrasi SQL](../prisma/migrations/), [konfigurasi CLI](../prisma.config.ts).
- [Prisma runtime](../src/lib/prisma.ts), [koneksi Python](../services/rag/src/tutor_rag/infrastructure/database.py).
- [Repository material](../services/rag/src/tutor_rag/repositories/materials.py), [Storage helper](../src/lib/supabase-storage.ts).
