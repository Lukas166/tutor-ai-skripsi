# Adaptive engine: keputusan, state, dan skenario

[Indeks](README.md) · [Assessment](domain-assessment.md) · [RAG](rag.md) · [Database](database.md)

Dokumen ini merekam perilaku source code yang diperiksa pada 9 Desember 2026. Tabel skenario menjelaskan cabang implementasi, bukan laporan uji integrasi terhadap akun mahasiswa, database deployment, atau Gemini.

## 1. State yang berbeda

| Objek | Tempat | Nilai utama |
| --- | --- | --- |
| Attempt PRE/POST | `assessment_attempt.status` | `IN_PROGRESS`, `SUBMITTED`; belum ada berarti `NOT_STARTED` di UI |
| Baseline kemampuan | `student_indicator_profile.initialStatus` | `INITIAL_POSITIVE_EVIDENCE`, `NEEDS_REINFORCEMENT` |
| Kemampuan terkini | `currentStatus`, dihitung ulang dengan `operational_status()` | Baseline bila bukti baru satu; kemudian `DEVELOPING`, `READY_TO_ADVANCE`, atau `NEEDS_REINFORCEMENT` |
| Intent LLM | `LearningIntent.intent` | `PROFILE`, `LEARN`, `SUMMARY`, `PRACTICE`, `SOCIAL` |
| Tindakan per balasan | `adaptive.action` | Intent tersebut atau `WELCOME`, `PRACTICE_HINT`, `PRACTICE_FOLLOWUP` |
| Kartu latihan | `practice_session.status` | `OFFERED`, `ACTIVE`, `DISMISSED`, `COMPLETED` |
| Progres indikator | Hasil `learner_progress()`, lalu snapshot | `UNAVAILABLE`, `NOT_STARTED`, `LESSON_REQUIRED`, `PRACTICING`, `REVIEW_REQUIRED`, `PRETEST_MET`, `COMPLETED` |
| Kelayakan POST | Respons/snapshot, bukan enum attempt | `available`/`posttestReady`, jumlah indikator selesai, dan reason |

Aksi lama `FOUNDATION`, `APPLICATION`, `REVIEW`, dan pemetaan `CLARIFY` bukan daftar aksi aktif pada engine sekarang. Histori pesan lama masih dapat memuat nilai tersebut karena metadata adalah snapshot.

## 2. Status kemampuan dan bukti

[operational_status()](../services/rag/src/tutor_rag/learning/profile.py) mengembalikan:

1. `NOT_ASSESSED` bila profil/skor awal tidak tersedia.
2. `initialStatus` bila `evidenceCount == 1`.
3. `READY_TO_ADVANCE` bila EMA mencapai `readyThreshold`.
4. `DEVELOPING` bila EMA mencapai `developingThreshold`.
5. `NEEDS_REINFORCEMENT` untuk nilai lebih rendah.

Dengan default 0.5/0.8, baseline benar tetap `INITIAL_POSITIVE_EVIDENCE` sampai ada jawaban pertama latihan. Chat, pembacaan PDF, sapaan, penerimaan kartu, dan hint tidak menambah evidence count. Jawaban pertama latihan dengan hint tetap menambah bukti, meskipun `independent=false`.

`currentStatus` disimpan ketika EMA diperbarui; engine Python juga menghitung status operasional dari profil/config ketika menyiapkan jawaban. Perubahan ambang konfigurasi dapat membuat hasil hitung runtime berbeda dari status tersimpan sampai pembaruan berikutnya.

## 3. Pemilihan intent dan indikator

### 3.1 Pemeriksaan awal

Python memerlukan user ID untuk adaptasi. Engine memeriksa role/enrollment/course, konfigurasi domain, PRE `SUBMITTED`, dan kepemilikan chat. Tanpa konfigurasi domain, hasilnya `adaptive=null` dan jalur RAG dasar tetap tersedia. `purpose=welcome` dapat diproses tanpa chat ID pada kontrak adaptif; request lain memerlukan sesi.

Seluruh kandidat indikator diambil dari course dan profil mahasiswa. Kandidat tidak dibatasi hanya ke PDF yang dipilih browser. Setiap kandidat memuat kode, konsep, deskripsi, topik/sesi, urutan, baseline, EMA, serta jumlah bukti.

### 3.2 Klasifikasi terstruktur

Gemini menerima purpose, pesan saat ini, hingga empat pesan riwayat dengan perannya, profil resmi, dan priority plan. Pesan tutor terakhir dipertahankan utuh; pesan panjang lain memakai excerpt awal/akhir dengan batas 1200 karakter. Schema `LearningIntent` meminta intent, `indicator_id`, `retrieval_query`, `offer_practice`, serta `responds_to_tutor_question`. ID hasil model divalidasi dengan mencari kecocokan pada kandidat resmi.

Ini bukan lagi algoritma utama pencocokan kata/kode lokal. Klasifikasi terstruktur adalah panggilan model; bila gagal atau JSON tidak valid, persiapan RAG dapat gagal. Engine tidak otomatis mengganti semua kegagalan klasifikasi dengan `CLARIFY`.

| Kasus | Pemilihan/fokus |
| --- | --- |
| Welcome | Dipaksa memakai indikator prioritas saat ini; seluruh kode profil wajib muncul pada peta awal |
| LEARN tanpa indikator valid | Fallback ke indikator prioritas saat ini |
| “mulai/lanjut/prioritas/berikutnya” tanpa menyebut kode/konsep/topik kandidat | LEARN mengikuti prioritas server |
| Jawaban terhadap pertanyaan pemahaman tutor | Pertahankan indikator tutor terakhir bila valid, tanggapi jawaban dahulu, tidak otomatis menawarkan kartu |
| PRACTICE tanpa indikator valid | Coba indikator pada pesan AI terakhir dengan metadata fokus dalam chat yang sama |
| PROFILE seluruh profil | ID dapat null; data profil lengkap tetap tersedia untuk generasi |
| SOCIAL | Tidak melakukan retrieval |

Untuk jawaban terhadap pertanyaan tutor, query pencarian menyertakan pertanyaan tutor dan jawaban mahasiswa. Umpan balik percakapan itu tidak menjadi penilaian resmi dan tidak mengubah EMA.

### 3.3 Prioritas belajar

`learner_progress()` mengurutkan topik menurut `orderNumber`, lalu baseline lebih rendah dahulu di dalam topik, kemudian kode indikator. Priority plan hanya berisi indikator yang belum `PRETEST_MET`/`COMPLETED`.

Prioritas merupakan saran fokus berikutnya. Mahasiswa tetap dapat bertanya tentang indikator yang sudah terpenuhi. Baseline benar dilewati oleh rencana wajib, tetapi boleh dilatih secara eksplisit.

Next.js membaca snapshot untuk tampilan dan menghitung `nextIndicatorCode` dari urutan topik/kode yang dibacanya. Python membangun prioritas runtime dengan aturan baseline di atas. Keduanya tidak boleh diasumsikan menjalankan seluruh algoritma pengajaran yang sama; keputusan generasi berasal dari Python.

## 4. Aksi, sumber, dan penawaran kartu

| Aksi | Perilaku utama |
| --- | --- |
| `WELCOME` | Pembuka otomatis, peta lengkap kode profil, prioritas langkah pertama, tanpa penawaran kartu otomatis |
| `PROFILE` | Menjawab status/inventaris profil memakai data server |
| `LEARN` | Mengajarkan konsep; dapat memberi instruksi lebih bertahap atau review dan menawarkan kartu |
| `SUMMARY` | Ringkasan materi; tidak otomatis menjadi pelajaran `LEARN` untuk progres |
| `PRACTICE` | Permintaan latihan eksplisit; dapat menawarkan kartu walau retrieval kosong jika material tersedia |
| `SOCIAL` | Percakapan tanpa materi; embedding/retrieval dilewati |
| `PRACTICE_HINT` | Ada kartu ACTIVE belum dijawab untuk permintaan latihan pada chat yang sama; arahkan bantuan ke kartu |
| `PRACTICE_FOLLOWUP` | Pembahasan otomatis event ANSWER yang sudah dinilai, memakai sumber indikator soal |

Untuk aksi adaptif berfokus indikator, pipeline dapat mengambil PDF pada sesi indikator di luar pilihan awal pengguna. Tidak ada chunk berarti prompt konteks kosong; generasi tetap berjalan. Tidak ada teks jawaban tetap khusus `CLARIFY` atau “sumber kosong” pada alur aktif sekarang.

Penawaran otomatis setelah LEARN hanya untuk indikator yang belum `PRETEST_MET` dan bukan tanggapan pertanyaan pemahaman tutor. Retrieval perlu memberi chunk untuk penawaran LEARN biasa. PRACTICE/PRACTICE_FOLLOWUP eksplisit dapat tetap menawarkan dengan material tersedia walaupun tak ada chunk lolos ambang. Tawaran dibuat pada persiapan, sebelum generasi selesai.

### 4.1 Kartu yang sudah ada

Engine mencari OFFERED/ACTIVE untuk mahasiswa/course/indikator tersebut. Jika kartu terkait chat yang sama dan sudah pernah ditampilkan, balasan biasa mengarah ke kartu lama; permintaan PRACTICE eksplisit dapat memasang kartu yang sama lagi. Jika chat berbeda, metadata menandai `practiceLocation=other_chat`. Jika chat lama dihapus dan FK null, kartu dapat dihubungkan ke chat baru.

`practiceLocation` membedakan `attached`, `current_chat`, dan `other_chat`. `practiceId` pada metadata berarti kartu terlampir pada balasan, bukan selalu sesi latihan baru.

### 4.2 Penguncian chat saat kartu belum dijawab

Next.js menolak chat baru dengan 409 jika pada **chat tersebut** ada kartu `ACTIVE` dengan `answerCount=0`. Kondisi ini tidak memeriksa hint count: sesudah hint, chat tetap terkunci sampai jawaban pertama dikirim. UI menerapkan penguncian input yang sama. Setelah jawaban pertama salah, chat dapat terbuka untuk pembahasan/lanjutan.

## 5. State kartu latihan

```mermaid
stateDiagram-v2
    [*] --> OFFERED: soal baru ditawarkan
    OFFERED --> ACTIVE: terima
    OFFERED --> DISMISSED: lewati
    ACTIVE --> ACTIVE: salah atau hint
    ACTIVE --> COMPLETED: benar
    ACTIVE --> DISMISSED: akhiri setelah jawaban atau hint
    DISMISSED --> OFFERED: tawarkan ulang kartu tanpa interaksi
    DISMISSED --> ACTIVE: lanjutkan kartu yang sudah berinteraksi
```

| State/kondisi | Perilaku |
| --- | --- |
| OFFERED | UI menampilkan tawaran; soal belum dibuka; terima atau lewati |
| ACTIVE, belum interaksi | Jawab atau minta satu hint; mengakhiri belum mengubah state melalui aturan server |
| ACTIVE, salah | Tetap ACTIVE; boleh mencoba ulang atau mengakhiri |
| ACTIVE, benar | Menjadi COMPLETED, termasuk setelah hint/ulang |
| DISMISSED tanpa interaksi | Kartu disembunyikan UI; dapat ditawarkan ulang |
| DISMISSED dengan interaksi | Riwayat tetap ada; dapat dilanjutkan lagi oleh engine bila tidak ada soal baru |
| COMPLETED | Tidak menerima jawaban/hint baru; bukti tidak direset |

Urutan pemilihan `PracticeService.offer()`:

1. Gunakan OFFERED/ACTIVE yang sudah ada untuk indikator.
2. Pilih bank PRACTICE yang belum pernah memiliki sesi mahasiswa/course, urut nomor latihan/kode.
3. Bila tidak ada soal baru, cari DISMISSED; prioritaskan belum pernah dijawab, lalu waktu dibuat.
4. Kartu DISMISSED tanpa interaksi kembali OFFERED; dengan jawaban/hint kembali ACTIVE dengan counter lama.
5. Bila tidak ada, hasil null. Aksi tidak otomatis diganti menjadi REVIEW.

## 6. Jawaban, hint, dan EMA

```text
independent = (answerCount == 0) and (hintCount == 0)
hasil = 0 jika salah, 0.5 jika benar dengan hint, 1 jika benar tanpa hint
EMA_baru = (1 - alpha) * EMA_lama + alpha * hasil
```

| Skenario | EMA/bukti | State |
| --- | --- | --- |
| Jawaban pertama benar tanpa hint | Update EMA hasil 1; evidence +1; independent true | COMPLETED |
| Jawaban pertama salah tanpa hint | Update EMA hasil 0; evidence +1; independent true | ACTIVE |
| Hint lalu jawaban pertama benar | Update EMA hasil 0.5; evidence +1; independent false | COMPLETED |
| Hint lalu jawaban pertama salah | Update EMA hasil 0; evidence +1; independent false | ACTIVE |
| Salah lalu mencoba ulang benar | Tidak update EMA/evidence kedua | COMPLETED |
| Salah lalu mencoba ulang salah | Tidak update EMA/evidence kedua | ACTIVE |
| Hint saja | Tidak mengubah EMA/evidence | ACTIVE |
| Hanya chat/membuka materi/mengaku paham | Tidak mengubah EMA/evidence | Tidak mengubah state kartu |

Setiap jawaban sukses menambah `answerCount`; `firstAnsweredAt` diisi sekali. Event menyimpan opsi, correctness, independensi, hint count, skor sebelum/sesudah/alpha bila ada update, feedback, dan sumber.

### 6.1 Satu hint per sesi

Hint pertama meminta kerangka konsep singkat dari Gemini. Input internal memuat soal, seluruh opsi, kunci, penjelasan bank, indikator, dan sumber hasil retrieval. Prompt melarang menyebut huruf/karakteristik jawaban benar dan meminta paragraf maksimal 60 kata. Materi retrieval hint memakai batas isi 2400 karakter per chunk.

Hint kedua ditolak 409. Jika retrieval atau generasi hint gagal, exception membatalkan transaksi: counter dan event hint tidak commit. Tidak ada fallback otomatis yang tetap menghabiskan jatah hint pada kode ini.

Jawaban salah hanya menyimpan feedback ringkas `Jawaban belum tepat.`. Penjelasan LLM dihasilkan kemudian oleh follow-up di luar transaksi penilaian, bukan dengan memanggil hint tambahan secara tersembunyi.

### 6.2 Contoh dua soal tanpa hint

Asumsi alpha 0.3, dua soal berbeda, yang dihitung adalah jawaban pertama pada masing-masing soal:

| Baseline | Soal pertama | Soal kedua | EMA akhir | Status kemampuan |
| --- | --- | --- | --- | --- |
| 0 | Salah | Salah | 0 | NEEDS_REINFORCEMENT |
| 0 | Salah | Benar | 0.30 | NEEDS_REINFORCEMENT |
| 0 | Benar | Salah | 0.21 | NEEDS_REINFORCEMENT |
| 0 | Benar | Benar | 0.51 | DEVELOPING |
| 1 | Salah | Salah | 0.49 | NEEDS_REINFORCEMENT |
| 1 | Salah | Benar | 0.79 | DEVELOPING |
| 1 | Benar | Salah | 0.70 | DEVELOPING |
| 1 | Benar | Benar | 1 | READY_TO_ADVANCE |

Dengan dua soal pada bank RPL, baseline 0 tidak mencapai 0.8 hanya dari dua jawaban benar pada alpha default. Progres tetap dapat selesai melalui aturan dua kartu/review; gate posttest tidak mensyaratkan seluruh EMA mencapai 0.8.

## 7. Progres indikator dan snapshot

[learner_progress()](../services/rag/src/tutor_rag/learning/progress.py) mengagregasi jumlah soal tersedia, sesi pernah dijawab, kartu COMPLETED, dan pesan AI bersumber dengan metadata indikator. Pelajaran terhitung bila action `LEARN` atau `PRACTICE_FOLLOWUP`; welcome/profil/ringkasan tidak menggantikannya.

Urutan keputusan tahap:

| Prioritas kondisi | Stage |
| --- | --- |
| Baseline `initialScore == 1` | PRETEST_MET |
| Kurang dari dua soal PRACTICE tersedia | UNAVAILABLE |
| Belum ada pelajaran bersumber; belum pernah menjawab | NOT_STARTED |
| Belum ada pelajaran bersumber; sudah pernah menjawab | LESSON_REQUIRED |
| Pelajaran ada, kartu selesai kurang dari dua | PRACTICING |
| Dua kartu selesai, EMA < developingThreshold, belum review sesudah kartu terakhir | REVIEW_REQUIRED |
| Syarat pembelajaran/dua kartu/review terpenuhi | COMPLETED |

`reviewDone` mensyaratkan timestamp pesan `LEARN` bersumber lebih baru dari kartu COMPLETED terakhir. Balasan otomatis PRACTICE_FOLLOWUP dapat memenuhi `lessonDelivered`, tetapi tidak menggantikan review tersebut. Jika pesan belajar tidak memiliki sources, pesan itu tidak memenuhi agregasi pelajaran/review.

```mermaid
flowchart TD
    B{Baseline benar?} -->|Ya| P[PRETEST_MET]
    B -->|Tidak| Q{Bank berisi dua latihan?}
    Q -->|Tidak| U[UNAVAILABLE]
    Q -->|Ya| L{Pelajaran bersumber ada?}
    L -->|Tidak| N[NOT_STARTED atau LESSON_REQUIRED]
    L -->|Ya| C{Dua kartu selesai?}
    C -->|Tidak| T[PRACTICING]
    C -->|Ya| R{EMA rendah dan belum review?}
    R -->|Ya| V[REVIEW_REQUIRED]
    R -->|Tidak| D[COMPLETED]
```

`record_study()` meng-upsert waktu belajar, mengunci baris progres, menghitung ulang dari database, lalu menyimpan `progressSnapshot`. Fungsi dipanggil setelah jawaban/hint berhasil dan setelah pesan AI adaptif/bersumber diverifikasi melalui endpoint `study`.

`startedAt`/`lastStudiedAt` tetap disimpan untuk jejak aktivitas. Waktu kalender sejak `startedAt` tidak membuka posttest. `posttestReady` true bila daftar indikator tidak kosong dan seluruh stage PRETEST_MET/COMPLETED. Next.js juga menerapkan baseline PRETEST_MET ketika membaca snapshot lama/tidak ada.

## 8. Follow-up dan efek samping pesan

Setelah ANSWER commit, Next.js menjadwalkan follow-up menggunakan `after()`. `ensurePracticeFollowup()` mengaitkan event dengan chat, membuat placeholder jika diperlukan, dan generasi `purpose=practice_followup` membaca hasil server. Query RAG mengambil PDF indikator yang baru dijawab; indikator berikutnya hanya konteks langkah lanjutan.

Jika kartu pertama benar dan indikator belum PRETEST_MET, follow-up dapat menawarkan kartu kedua. Jika dua kartu selesai dengan EMA rendah, tutor mengajak LEARN ulang pada indikator yang sama. Jika indikator terpenuhi, langkah berikutnya mengikuti prioritas yang belum selesai.

Welcome/follow-up memakai Map pekerjaan dalam proses Next.js untuk mengurangi pekerjaan ganda. Placeholder database memungkinkan UI memuat progres dan memicu generasi kembali pada jalur yang disediakan. Map tersebut bukan jaminan lock lintas beberapa instance Next.js.

## 9. Konkurensi dan kegagalan

| Case | Hasil/mekanisme |
| --- | --- |
| Dua request mulai assessment | Advisory lock course dan unique attempt mengembalikan sesi existing |
| Save dan submit bersamaan | Lock attempt menserialisasi; save setelah final ditolak |
| Dua chat menawarkan soal | Advisory lock mahasiswa/course dan constraint soal |
| Dua jawaban/hint satu kartu | Lock sesi memeriksa state/counter secara berurutan |
| Dua soal satu indikator memperbarui EMA | Lock profil memakai nilai terkini |
| Request ID yang sama diulang | Event existing ditemukan; hasil sesi kini dikembalikan sebelum pemeriksaan state baru |
| Request ID baru | Operasi baru; jawaban ulang pada ACTIVE tetap bukan bukti pertama |
| Hint provider gagal | Transaksi gagal; tidak menambah counter/event |
| Penilaian commit, follow-up gagal | Nilai/event tetap ada; pembahasan dapat dihasilkan ulang |
| Generasi chat gagal setelah offer | Tawaran yang sudah commit tidak rollback bersama teks |
| Browser membatalkan request | Tidak membuktikan transaksi server belum commit |
| Study gagal setelah pesan AI tersimpan | Pesan tetap dapat tersimpan sementara snapshot belum diperbarui |
| Token internal salah | 401; token kosong ditolak saat startup/dependency |
| `/prepare` menangkap exception domain | Respons 502 dapat menyembunyikan status domain aslinya |
| Health sukses | Hanya proses API hidup; bukan bukti engine/DB/Gemini sehat |

UI menyimpan request ID retry dalam ref komponen sampai sukses. Refresh tidak menjamin request ID sama. Unique partial index database membatasi satu event `independent=true` per kartu, sedangkan aturan `answerCount==0` membatasi update EMA jawaban pertama termasuk yang berbantuan.

## 10. Cara membaca hasil dengan benar

| Tampilan | Makna yang tepat |
| --- | --- |
| COMPLETED pada kartu | Pernah menjawab benar, termasuk setelah salah/hint |
| COMPLETED pada progres indikator | Syarat pelajaran, dua kartu, dan review bila perlu sudah terpenuhi |
| PRETEST_MET | Indikator terpenuhi lewat baseline benar, terpisah dari sinyal kemampuan terkini |
| READY_TO_ADVANCE | EMA melampaui ambang status; bukan satu-satunya jalur posttest |
| EMA tetap | Bisa karena hint/chat/ulang, atau hasil rumus tidak mengubah nilai |
| Reinforcement count profil | Ringkasan baseline yang tetap |
| Posttest tersedia | Semua indikator terpenuhi atau attempt POST sudah ada |
| Chat dihapus | Pesan hilang; sesi latihan/event dan baseline tidak otomatis hilang |
| Ada sources pada pesan | Konteks retrieval tersedia; bukan validasi otomatis semua klaim LLM |

Sumber utama: [tutoring.py](../services/rag/src/tutor_rag/learning/tutoring.py), [practice.py](../services/rag/src/tutor_rag/learning/practice.py), [progress.py](../services/rag/src/tutor_rag/learning/progress.py), [service tutor Next.js](../src/lib/tutor-ai/service.ts), dan [progres Next.js](../src/lib/assessment/progress.ts).
