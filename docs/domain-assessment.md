# Domain pembelajaran dan assessment

[Indeks](README.md) · [Database](database.md) · [State adaptif](adaptive-engine-states.md) · [API](api.md)

Dokumen ini mengikuti implementasi yang diperiksa pada 9 Desember 2026. Pretest/posttest dijalankan dan dinilai oleh Next.js; Python menangani latihan dan adaptive engine. Keduanya memakai database yang sama.

## 1. Model domain per mata kuliah

Model domain menjelaskan apa yang diajarkan dan diukur: outcome CPMK/Sub-CPMK, topik, konsep, indikator kemampuan, dan bank soal. Tidak ada tabel khusus `rpl_*`; dataset RPL adalah adapter awal untuk schema generik per course.

```text
Course
  CourseLearningConfig
  LearningOutcome -- DomainTopicOutcome -- DomainTopic
  DomainTopic -- CourseSession (opsional)
    DomainConcept
    DomainIndicator -- DomainConcept
    QuestionBankItem -- DomainIndicator
  AssessmentAttempt -- User
    AssessmentItem -- QuestionBankItem / DomainIndicator
  StudentIndicatorProfile -- User / DomainIndicator / baseline AssessmentItem
  PracticeSession -- QuestionBankItem / User / AiChatSession (opsional)
    PracticeEvent
  StudentLearningProgress -- User
```

`DomainTopic.courseSessionId` menghubungkan indikator dengan PDF pada sesi LMS. Metadata nama PDF bukan pengganti FK sesi. Kesalahan pemetaan ini dapat membuat tutor mencari sumber yang salah meskipun bank soal benar.

## 2. Dataset dan importer RPL

Sumber: [RPL.xlsm](../data/rpl/RPL.xlsm), [workbook.py](../services/rag/src/tutor_rag/domain/workbook.py), dan [importer.py](../services/rag/src/tutor_rag/domain/importer.py).

| Sheet | Isi yang diimpor |
| --- | --- |
| `RPS RPL` | Outcome CPMK/Sub-CPMK dan deskripsinya |
| `Materi RPL` | Tujuh topik `RPL-M01` sampai `RPL-M07`, urutan, sumber PDF/halaman |
| `Indikator RPL` | Empat belas indikator `RPL-I01` sampai `RPL-I14`, dua per topik |
| `Soal Pre-Post RPL` | Empat belas soal `PRE_POST`, satu per indikator |
| `Soal Latihan RPL` | Dua puluh delapan soal `PRACTICE`, dua per indikator |

Pembaca menggunakan ZIP/XML OOXML dan hanya mengambil nilai sel; makro workbook tidak dijalankan. Validator memeriksa kelima sheet, kode/jumlah, distribusi indikator/soal, relasi, CPMK/Sub-CPMK, kolom wajib, empat opsi A–D, dan kunci. Adapter RPL juga memiliki pemeriksaan revisi materi yang spesifik. Dukungan course lain membutuhkan adapter dataset lain; schema generik tidak berarti importer RPL menerima workbook sembarang.

### 2.1 Menjalankan impor

Dari root repository, setelah environment/database siap:

```powershell
pnpm exec prisma migrate deploy
pnpm exec prisma generate
uv sync --project services/rag --locked
pnpm seed:domain:rpl COURSE_ID_TUJUAN
```

Alternatif interpreter pada Windows:

```powershell
services/rag/.venv/Scripts/python.exe scripts/data/import-rpl.py COURSE_ID_TUJUAN
```

`COURSE_ID_TUJUAN` harus ID course yang sudah ada. Importer tidak memilih course berdasarkan kesamaan judul dan tidak membuat course baru secara implisit.

### 2.2 ID, pemetaan sesi, dan transaksi

Kode workbook tetap tersimpan pada `code`. Primary key deterministik menggunakan UUID v5 dari `learning:<courseId>:<kode>`. Impor ulang memakai ID sama; course berbeda dapat memakai kode RPL sama tanpa bertabrakan.

Untuk setiap topik, importer menormalkan nama PDF dalam course dan memprioritaskan satu kecocokan sesi dari file yang sudah diunggah. Bila tidak ada kecocokan tunggal, digunakan sesi dengan `(courseId,orderNumber)`, atau sesi dibuat jika belum ada. Karena impor melakukan pemetaan saat dijalankan, unggahan yang mengubah susunan materi mungkin memerlukan pemeriksaan/impor ulang untuk menyelaraskan FK domain.

Seluruh validasi workbook dilakukan sebelum penulisan. Upsert domain, pemetaan, bank soal, dan konfigurasi dilakukan dalam satu transaksi dengan advisory lock course yang juga dipakai saat memulai assessment. `datasetChecksum` menyimpan SHA-256 workbook.

Impor tidak mengunggah PDF, membuat file palsu, mengindeks bank soal ke RAG, menghapus attempt, atau mengganti baseline mahasiswa. Snapshot attempt/kartu lama tetap memakai isi saat dibentuk. Impor berhasil tidak membuktikan validitas akademik soal; itu memerlukan review isi oleh pengampu.

## 3. Akses dan navigasi

Assessment hanya tersedia bagi mahasiswa dengan enrollment aktif pada course aktif. Role dan identitas diambil dari session server. API tidak menerima student ID bebas dari browser.

| Halaman | Fungsi |
| --- | --- |
| `/mahasiswa/courses/{id}/pretest` | Panduan dan pengerjaan PRE |
| `/mahasiswa/courses/{id}/student-profile` | Hasil awal, profil indikator, progres, dan akses belajar |
| `/mahasiswa/courses/{id}/posttest` | Panduan dan pengerjaan POST bila tersedia |
| `/mahasiswa/courses/{id}/posttest/result` | Hasil/perbandingan PRE–POST |
| `/mahasiswa/courses/{id}/posttest/review` | Ulasan POST setelah submit |
| `/courses/{id}/tutor` | Tutor layar penuh |

URL `pretest/result` dan halaman `pretest/review` mengarah ke profil belajar. Endpoint API review PRE tetap ada tetapi tidak menyediakan ulasan jawaban: `assessmentReview(...,"PRE")` selalu menolak dengan 403. Jangan menganggap adanya file route sebagai jaminan fiturnya diizinkan.

Course tanpa `CourseLearningConfig` tidak mewajibkan pretest pada tutor dan tidak menyediakan paket PRE. Course tersebut dapat memakai RAG dasar dengan PDF yang siap.

## 4. Siklus pretest

### 4.1 Memulai paket

`startAssessment(...,"PRE")` mengambil advisory lock course dan mencari attempt existing. Constraint `(studentId,courseId,kind)` membatasi satu attempt PRE dan satu POST per mahasiswa/course. Memulai ulang mengembalikan attempt yang sama.

Paket PRE mengambil seluruh `QuestionBankItem.kind=PRE_POST` untuk course, diurutkan berdasarkan kode indikator. Jumlah soal harus sama dengan `pretestQuestionCount` dan setiap soal harus berasal dari indikator berbeda. Setiap item menyimpan snapshot pertanyaan, opsi, kunci, penjelasan, sumber PDF, dan halaman. Opsi harus tepat A–D.

State tersimpan adalah `IN_PROGRESS` atau `SUBMITTED`. `NOT_STARTED` merupakan nilai presentasi ketika belum ada attempt, bukan baris attempt terpisah.

### 4.2 Payload publik dan draf

Saat `IN_PROGRESS`, API mengirim ID soal, nomor, pertanyaan, opsi, pilihan tersimpan, dan sisa waktu. Kunci, penjelasan, dan snapshot privat tidak dikirim. Setelah submit, `publicAttempt()` mengirim hasil tanpa daftar soal aktif.

UI menyimpan jawaban otomatis ke server melalui PATCH. Draf lokal dan timer membantu pemulihan saat refresh/koneksi gagal; database tetap acuan jawaban yang dinilai. Jawaban dapat dikosongkan dengan `selectedOption=null` selama waktu masih tersedia.

Save mengunci attempt dengan `FOR UPDATE`, memeriksa pemilik/course/jenis/ID attempt, state aktif, tenggat, serta keanggotaan soal. Save ke attempt final atau setelah waktu habis ditolak.

### 4.3 Durasi dan submit

Durasi setiap PRE/POST adalah **15 menit** dari `AssessmentAttempt.startedAt`. Server menghitung sisa waktu dari timestamp tersebut; manipulasi timer browser tidak memperpanjang tenggat server.

Sebelum tenggat, semua soal harus dijawab sebelum submit. Setelah tenggat, submit boleh menilai jawaban tersimpan dan menghitung jawaban kosong sebagai salah. Server tidak menyediakan scheduler untuk otomatis menutup semua attempt kedaluwarsa; UI memicu submit saat waktu habis atau saat melanjutkan sesi yang kedaluwarsa.

Dalam transaksi submit:

1. Lock attempt, lalu kembalikan hasil existing jika sudah `SUBMITTED`.
2. Validasi jumlah soal, satu indikator per soal, kelengkapan sesuai tenggat, dan format snapshot.
3. Nilai melalui perbandingan pilihan dengan kunci snapshot; nilai null menjadi salah.
4. Untuk PRE, buat seluruh profil indikator sekaligus.
5. Simpan `correctCount`, `percentage`, `submittedAt`, dan state `SUBMITTED`.

```text
nilai_item = 1 bila selectedOption == correctOption, selain itu 0
percentage = correctCount / totalQuestions * 100
```

Submit ulang tidak membuat profil baru. Save/submit bersamaan diserialisasi oleh lock attempt. Bila client menerima timeout, muat ulang hasil sebelum menganggap transaksi gagal.

## 5. Profil awal dan kemampuan terkini

| Field awal | Jika PRE benar | Jika PRE salah/kosong setelah tenggat |
| --- | --- | --- |
| `initialScore` | 1 | 0 |
| `currentScore` | 1 | 0 |
| `initialStatus` | `INITIAL_POSITIVE_EVIDENCE` | `NEEDS_REINFORCEMENT` |
| `currentStatus` | Sama dengan status awal | Sama dengan status awal |
| `evidenceCount` | 1 | 1 |

`baselineItemId` menghubungkan profil ke bukti PRE resmi. Trigger database melindungi field baseline/identitas yang ditentukan fungsi trigger. Latihan memperbarui skor/status terkini dan jumlah bukti, bukan baseline.

Satu jawaban PRE benar adalah bukti positif awal, bukan diagnosis penguasaan penuh. Dalam aturan progres aplikasi, jawaban tersebut langsung memenuhi indikator sebagai `PRETEST_MET`. Jadi status kemampuan dan kelayakan progres tidak boleh dibaca sebagai satu hal.

API profil menyajikan topik, indikator, skor/status awal/terkini, jumlah bukti, dan tahap belajar. Rata-rata topik dihitung dari skor indikator yang tersedia. `positiveCount` dan `reinforcementCount` merangkum baseline, sehingga tidak otomatis berkurang/bertambah saat latihan mengubah kemampuan terkini.

## 6. Latihan dan EMA

Soal latihan berasal dari bank `PRACTICE`, bukan dibuat LLM. Setiap mahasiswa/course/soal hanya mempunyai satu `PracticeSession`. Tawaran, penerimaan, jawaban, hint, pemulihan kartu, dan state terperinci ada di [adaptive engine](adaptive-engine-states.md).

Jawaban pertama per sesi memperbarui EMA:

```text
EMA_baru = (1 - emaAlpha) * EMA_lama + emaAlpha * hasil
hasil = 1 jika benar tanpa hint
hasil = 0.5 jika benar dengan hint
hasil = 0 jika salah
```

Jawaban pertama menambah `evidenceCount` walaupun memakai hint. Field `independent` hanya true untuk jawaban pertama tanpa hint. Jawaban ulang dan hint sendiri tidak menghitung ulang EMA. Jawaban benar setelah beberapa percobaan menutup kartu sebagai `COMPLETED`, tetapi tidak memperbaiki kembali EMA dari jawaban pertama.

| Konfigurasi course | Default | Pemakaian |
| --- | --- | --- |
| `emaAlpha` | 0.3 | Bobot hasil jawaban pertama baru |
| `developingThreshold` | 0.5 | Batas status berkembang dan kebutuhan review progres |
| `readyThreshold` | 0.8 | Batas status kemampuan siap lanjut |
| `minimumStudySeconds` | 0 | Field lama; tidak menjadi gate posttest saat ini |

Nilai default adalah keputusan konfigurasi aplikasi. Tidak ada klaim bahwa ambang tersebut merupakan standar ilmiah yang sudah divalidasi.

## 7. Kesiapan posttest

POST tersedia setelah PRE submit dan seluruh indikator bertahap `PRETEST_MET` atau `COMPLETED`. Jika attempt POST sudah ada, API tetap memperbolehkan melanjutkan/melihat attempt existing.

Untuk indikator baseline salah, progres Python memerlukan:

1. Bank memiliki sedikitnya dua soal latihan.
2. Ada pembelajaran bersumber yang tercatat sebagai `LEARN` atau `PRACTICE_FOLLOWUP`.
3. Dua kartu berbeda berstatus `COMPLETED` setelah pernah dijawab.
4. Bila EMA masih di bawah `developingThreshold`, ada pesan `LEARN` bersumber sesudah waktu kartu terakhir selesai.

EMA rendah bukan larangan permanen posttest setelah review terpenuhi. Dua kartu selesai juga tidak sama dengan dua jawaban pertama benar tanpa bantuan. Indikator baseline benar tetap `PRETEST_MET` meski latihan opsional berikutnya menurunkan EMA.

Python menghitung progres dari pesan/kartu yang tersimpan dan menulis `progressSnapshot` setelah interaksi belajar/latihan. Next.js membaca snapshot serta profil untuk UI dan gate POST. Tidak ada syarat menunggu `minimumStudySeconds`; `remainingStudySeconds` pada hasil LMS bernilai 0.

## 8. Posttest dan hasil akhir

POST menyalin snapshot soal dari PRE yang sudah final, termasuk question ID, indicator ID, urutan, opsi, dan kunci. Paket tidak diambil ulang dari bank versi terbaru. Durasi/save/submit menggunakan logika assessment yang sama, tetapi submit POST tidak membuat baseline atau mengubah EMA.

Setelah PRE dan POST sama-sama submit, API perbandingan mengirim skor, delta dalam **poin persentase**, serta hasil benar/salah per indikator yang dikelompokkan menurut topik. Sebelum lengkap, `completed=false`, `delta=null`, dan daftar topik perbandingan kosong.

Review POST membutuhkan POST `SUBMITTED`, lalu dapat mengirim opsi benar, benar/salah, dan penjelasan. Review PRE tetap 403 pada implementasi saat ini, termasuk setelah POST selesai.

Admin dapat membaca ringkasan nilai mahasiswa per course melalui halaman `/admin/assessments` dan API `/api/admin/assessments`. Ini readout nilai, bukan endpoint reset attempt atau perubahan baseline.

## 9. Integritas dan batas implementasi

- Kunci PRE/POST tetap di server selama pengerjaan; grading memakai snapshot server.
- Respons kartu latihan Next.js saat `ACTIVE`/`COMPLETED` menyertakan `answerKey` untuk feedback optimistis browser. Kunci itu dapat dilihat pada network response; penilaian resmi tetap di Python. Jangan menyatakan seluruh kunci latihan selalu tersembunyi.
- Hint Python menerima opsi, kunci, penjelasan bank, dan konteks retrieval secara internal. Prompt melarang mengungkap jawaban; larangan prompt bukan bukti tidak pernah terjadi kebocoran semantik.
- Request ID dan lock mencegah penghitungan ulang operasi yang sama; refresh dengan ID baru tidak otomatis merupakan retry identik.
- Penilaian kartu commit sebelum pembahasan LLM. Kegagalan follow-up tidak menghilangkan event nilai.
- Seed domain tidak mereset histori. Tidak ada endpoint reset massal yang didokumentasikan sebagai bagian penggunaan normal.
- Angka jumlah halaman/chunk pada deployment harus diukur dari database aktual; jumlah dataset tidak membuktikan jumlah PDF yang sudah siap.

## 10. Sumber implementasi

- [Assessment LMS](../src/lib/assessment/lms-service.ts), [pemeriksaan request](../src/lib/assessment/lms-request.ts), [timer UI](../src/lib/assessment/timer.ts).
- [Progres LMS](../src/lib/assessment/progress.ts), [progres Python](../services/rag/src/tutor_rag/learning/progress.py).
- [Praktik/EMA Python](../services/rag/src/tutor_rag/learning/practice.py), [akses kartu Next.js](../src/lib/assessment/practice-session.ts).
- [Migrasi domain](../prisma/migrations/20261030000000_add_domain_assessment_profiles/migration.sql), [migrasi latihan](../prisma/migrations/20261030010000_adaptive_learning/migration.sql).
