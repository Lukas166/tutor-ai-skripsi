# Sistem Retrieval-Augmented Generation (RAG)

[Indeks](README.md) · [Arsitektur](architecture.md) · [Adaptive engine](adaptive-engine-states.md) · [Evaluasi](evaluation.md)

## 1. Tujuan dan batas pengetahuan

RAG mencari potongan teks dari PDF mata kuliah dan memasukkannya ke prompt sebelum LLM menjawab. Model diarahkan memakai fakta PDF yang diberikan dan mengakui keterbatasan ketika konteks tidak cukup. Data Student Profile disediakan sebagai konteks resmi terpisah dari PDF.

Implementasi memiliki dua pipeline: **ingestion** untuk membentuk indeks dokumen, dan **retrieval/generation** untuk menjawab pertanyaan. Adaptasi pembelajaran terjadi sebelum retrieval dan dapat mengubah indikator, query pencarian, materi yang dipakai, instruksi, serta penawaran kartu latihan. Tidak ada fine-tuning model dalam pipeline ini.

| Data | Peran |
| --- | --- |
| PDF asli | Sumber materi yang diunggah ke Supabase Storage |
| `material_page` | Teks embedded, OCR, gabungan, dan metadata per halaman |
| `material_chunk` | Potongan teks dan embedding untuk pencarian |
| Profil/progres mahasiswa | Dasar keputusan mengajar; bukan chunk pengetahuan PDF |
| Bank soal | Sumber kartu dan kunci penilaian; tidak diindeks sebagai dokumen RAG |
| Riwayat chat | Menjaga konteks percakapan; bukan penambahan otomatis ke indeks pengetahuan |

## 2. Parameter yang digunakan

Acuan: [core/config.py](../services/rag/src/tutor_rag/core/config.py) dan [GeminiProvider](../services/rag/src/tutor_rag/infrastructure/gemini.py).

| Parameter | Nilai saat ini | Dampak |
| --- | --- | --- |
| Embedding model | `gemini-embedding-2` | Dipakai untuk dokumen dan query |
| Dimensi embedding | 768 | Harus cocok dengan `vector(768)` database |
| Task dokumen | `RETRIEVAL_DOCUMENT` | Mengodekan konten dokumen |
| Task query | `RETRIEVAL_QUERY` | Mengodekan kebutuhan pencarian |
| Chunk size | 2400 karakter | Ukuran target maksimum splitter |
| Chunk overlap | 300 karakter | Konteks tumpang tindih antarpotongan dalam halaman |
| OCR | `eng+ind` | Bahasa Inggris dan Indonesia |
| Render scale PDF | 2 | Raster halaman untuk Tesseract |
| Kandidat retrieval | Top 8 | Jumlah maksimum sebelum filter similarity |
| Similarity minimum | 0.5 | Kandidat di bawah ambang dibuang |
| Isi sumber pada prompt biasa | 1400 karakter per chunk | Chunk panjang dipotong dan ditambah `...` |
| Riwayat generasi | 8 pesan; batas excerpt 1600 karakter | Pesan tutor terakhir dipertahankan utuh |
| Riwayat klasifikasi intent | 4 pesan; batas excerpt 1200 karakter | Membaca kelanjutan dialog dan fokus indikator; tutor terakhir tetap utuh |
| Generasi | temperature 0.25; top-p 0.85; maksimum 8192 token | Konfigurasi jawaban dan hint melalui `generate()` |
| Klasifikasi terstruktur | temperature 0; JSON schema | Memetakan intent dan indikator |
| Model chat default | `gemini-3.5-flash` | Dapat diatur melalui `GEMINI_CHAT_MODEL` |

Konstanta chunk/retrieval bukan environment variable. Mengubah model/dimensi embedding membutuhkan penyesuaian indeks dan pengindeksan ulang; embedding dari ruang vektor berbeda tidak boleh dicampur. Mengubah chunk size tidak otomatis memperbarui dokumen lama.

Helper riwayat mempertahankan pesan tutor terakhir tanpa truncation agar pertanyaan penutupnya tetap terbaca. Pesan lain yang panjang diambil bagian awal dan akhirnya dengan penanda di tengah. Jadi angka 1600/1200 bukan batas keras panjang setiap pesan atau keseluruhan prompt. Helper juga berusaha mempertahankan pesan tutor terakhir ketika pemilihan beberapa pesan terbaru akan mengeluarkannya.

## 3. Ingestion dokumen

```mermaid
flowchart LR
    Upload[Upload PDF melalui Next.js] --> Storage[Supabase object]
    Storage --> Queue[Material queued]
    Queue --> Claim[Worker claim dan lease]
    Claim --> Extract[PDFium embedded text]
    Claim --> OCR[Render dan Tesseract]
    Extract --> Clean[Cleaning dan penggabungan per halaman]
    OCR --> Clean
    Clean --> Split[Chunk per halaman]
    Split --> Embed[Embedding dokumen]
    Embed --> Publish[Transaksi publish halaman dan vektor]
    Publish --> Ready[Material ready]
```

### 3.1 Upload dan antrean

Route upload admin/dosen menerima file PDF melalui multipart, mengunggahnya ke Storage, membuat metadata `Material`, kemudian `createMaterialProcessingJob()` menandai `queued`, progres 2, dan job awal `db:<material-id>`. Kegagalan menandai antrean dicatat terpisah dari keberhasilan upload.

Object path dibentuk dari ID course, nama folder sesi yang disanitasi, dan nama materi. Upload memakai `x-upsert: false`; bila nama bertabrakan, helper mencoba hingga sepuluh kandidat nama. Database menyimpan `storagePath`; aplikasi mengakses berkas melalui API file berizin, bukan mewajibkan URL publik.

Materi `link` dan `text` tersedia di LMS, tetapi worker hanya mengambil materi `file` dengan `storagePath` dan nama berakhiran `.pdf`.

### 3.2 Claim, lease, dan worker

[MaterialRepository](../services/rag/src/tutor_rag/repositories/materials.py) mengambil job tertua dari status `queued`/`uploaded`. Job pada tahap aktif yang `updatedAt`-nya lebih dari dua jam lalu juga dapat diklaim kembali. Pengambilan menggunakan `FOR UPDATE SKIP LOCKED`, kemudian status menjadi `processing`, progres 5, `isProcessed=false`, dan lease baru `python-worker:<uuid>`.

Semua update/publish memeriksa `processingJobId`. Jika material dihapus atau worker lain mengambil ulang job, worker lama mendapat `LostLeaseError` dan tidak boleh menimpa hasil baru. Ini koordinasi antrean melalui tabel PostgreSQL; tidak memakai Redis atau broker job eksternal.

Worker memproses satu dokumen per thread secara berurutan, lalu menunggu interval `RAG_WORKER_POLL_SECONDS` (default 5 detik). Thread dibuat oleh lifespan FastAPI jika `RAG_WORKER_ENABLED=true`. Saat shutdown normal, worker berhenti mengambil job baru setelah dokumen berjalan selesai. Job `failed` tidak dicoba ulang otomatis oleh query claim; retry perlu menandai antrean lagi.

### 3.3 Ekstraksi embedded text dan OCR

[extraction.py](../services/rag/src/tutor_rag/ingestion/extraction.py) membuka PDF dengan `pypdfium2`. Untuk **setiap halaman**, sistem:

1. Mengambil lapisan embedded text melalui PDFium dan membersihkannya.
2. Merender halaman dengan skala 2.
3. Mencoba Tesseract dengan bahasa `eng+ind` dan timeout 120 detik per halaman.
4. Membersihkan teks OCR.
5. Menggabungkan embedded text dan OCR dengan jeda paragraf, lalu membersihkan lagi.

OCR tetap dicoba walaupun embedded text tersedia. Teks embedded dan OCR tidak dideduplikasi secara semantik; dokumen digital dapat menghasilkan pengulangan. Metadata menyimpan panjang masing-masing hasil, error OCR berupa nama tipe exception, dan skala render. `imageOcrAttempted=true` berarti OCR dicoba, bukan berarti berhasil.

Urutan pencarian executable: `TESSERACT_CMD`, executable pada PATH, `.tools/tesseract/tesseract.exe`, lalu instalasi Windows standar. `TESSDATA_PREFIX` default mengarah ke root proyek yang memuat `eng.traineddata` dan `ind.traineddata`.

Kegagalan OCR satu halaman ditangkap dan embedded text tetap dapat dipakai. Halaman tanpa teks boleh tersimpan, tetapi tidak menghasilkan chunk. Jika seluruh dokumen tidak menghasilkan chunk, pipeline gagal. Status `ready` menunjukkan indeks berhasil dipublikasikan, bukan jaminan semua tabel, diagram, atau halaman scan berhasil dibaca.

### 3.4 Cleaning

[cleaning.py](../services/rag/src/tutor_rag/ingestion/cleaning.py) menghapus null byte, menormalkan carriage return ke newline, membuang whitespace akhir baris, menyambungkan kata berpola `-\n` sebelum alfanumerik, merapikan spasi/tab berulang, dan membatasi newline berturut-turut menjadi jeda paragraf.

Cleaning ini tidak melakukan koreksi ejaan OCR, segmentasi tabel struktural, pengenalan diagram, atau penghapusan header/footer berbasis layout.

### 3.5 Chunking dan metadata

[chunking.py](../services/rag/src/tutor_rag/ingestion/chunking.py) memakai `RecursiveCharacterTextSplitter` dengan separator berurutan `\n\n`, `\n`, `. `, spasi, dan karakter. Separator dipertahankan dan whitespace tepi dibuang.

Chunk dibuat **di dalam satu halaman**, sehingga rujukan `pageNumber` tetap spesifik. `chunkIndex` dimulai 0 dan meningkat sepanjang dokumen, sedangkan `pageNumber` dimulai 1 mengikuti halaman fisik PDF. Ukuran dihitung dalam karakter, bukan token. `tokenCount = max(1, ceil(jumlah_karakter / 4))` merupakan estimasi metadata.

Setiap chunk membawa halaman, indeks, content, estimasi token, serta metadata `source=pdf_page`, chunk size, overlap, dan nomor halaman.

### 3.6 Embedding dokumen

Setiap chunk dikirim satu per satu ke Gemini dengan bentuk input:

```text
title: <judul material> - halaman <nomor> | text: <isi chunk>
```

Provider meminta 768 dimensi dengan task dokumen. Hasil harus memiliki tepat 768 nilai finite; NaN, infinity, atau dimensi salah ditolak. Serialisasi pgvector memakai delapan angka desimal. Tidak ada cache embedding atau batch embedding paralel dalam loop ingestion saat ini.

### 3.7 Publish atomik dan status

Dalam satu transaksi, repository mengunci material sesuai lease, memeriksa sesi masih ada, menghapus halaman/chunk lama, menyimpan hasil baru, lalu menandai `ready`, progres 100, jumlah halaman/chunk, model, dan dimensi embedding. Jika transaksi gagal, penggantian indeks tidak dipublikasikan sebagian. Sejak claim, material ditandai belum diproses sehingga indeks lama tidak dipakai retrieval selama proses ulang.

| Status | Progres normal | Makna |
| --- | --- | --- |
| `uploaded` | Awal/default | Metadata upload terbentuk |
| `queued` | 2 | Menunggu worker |
| `processing` | 5 | Worker mengklaim job |
| `extracting` | 10 | Download dan awal pembacaan PDF |
| `ocr` | 10–60 | Laporan halaman selesai diproses |
| `chunking` | 65 | Menyiapkan potongan teks |
| `embedding` | 70–90 | Embedding tiap chunk |
| `indexing` | 95 | Publikasi indeks |
| `ready` | 100 | Indeks lengkap tersedia |
| `failed` | 100 | Gagal; periksa error/log lalu retry |

`failed` dengan progres 100 berarti proses sudah berakhir, bukan sukses. Error material mencatat tahap dan tipe exception tanpa meneruskan error SDK mentah. Log tahap disimpan pada `material_processing_log`; metadata OCR rinci berada pada halaman yang berhasil dipublikasikan.

## 4. Retrieval pertanyaan

### 4.1 Konteks dari Next.js

[prepareTutorAnswer](../src/lib/tutor-ai/service.ts) mengirim course, identitas mahasiswa, pertanyaan, `chatSessionId`, pilihan material, daftar material aktif yang dipilih, serta riwayat. Pesan saat ini dikecualikan dari riwayat karena dikirim sebagai pertanyaan tersendiri. Pesan tersembunyi `senderType=context` tidak menjadi riwayat percakapan.

Pilihan material disimpan sebagai JSON array ID dalam pesan `context`. Tanpa pilihan tersimpan yang valid, default adalah seluruh PDF siap. ID pilihan disaring terhadap daftar PDF siap course. Kontrak PATCH konteks browser membatasi 100 ID, sedangkan kontrak persiapan Python menerima maksimum 1000.

### 4.2 Adaptasi sebelum pencarian

[AdaptiveTutoring](../services/rag/src/tutor_rag/learning/tutoring.py) membaca seluruh indikator/profil course, bukan hanya indikator pada PDF yang sedang dipilih. Mata kuliah tanpa konfigurasi domain memakai RAG dasar (`adaptive=null`).

Jika indikator memiliki sesi materi, tindakan `PROFILE`, `WELCOME`, `LEARN`, `PRACTICE`, dan `PRACTICE_FOLLOWUP` mengambil PDF aktif/ready pada sesi indikator tersebut. Karena itu pilihan PDF mahasiswa bukan pembatas mutlak untuk tindakan adaptif tersebut. Aksi lain yang memiliki indikator membatasi irisan pilihan awal dengan sesi indikator. Filter course tetap diterapkan.

Query menggunakan `adaptive.retrievalQuery` jika tersedia, kemudian menambahkan nama konsep/deskripsi indikator yang belum ada dalam query. Bila akan menawarkan latihan, teks soal calon kartu dapat ditambahkan sebagai **konteks embedding saja**, bukan sebagai soal baru di prompt generasi. Untuk follow-up, query berfokus pada soal yang telah dinilai dan indikatornya.

`SOCIAL` dan `PRACTICE_HINT` melewati embedding/retrieval. Jika tidak ada material ID, pencarian juga dilewati. Pada kode saat ini, hasil konteks kosong tetap diteruskan ke generasi; instruksi model menentukan pengakuan keterbatasan, bukan jawaban tetap dari Next.js.

### 4.3 Pencarian pgvector

[ChunkRepository](../services/rag/src/tutor_rag/repositories/chunks.py) menjalankan query dengan filter:

- `chunk.courseId` dan `course_session.courseId` sama dengan course permintaan.
- Material termasuk ID yang diizinkan untuk pencarian.
- Material aktif, `isProcessed=true`, `processingStatus=ready`, dan `materialType=file`.
- Sesi materi aktif dan embedding tidak null.

Ranking memakai cosine distance pgvector:

```text
distance = embedding_dokumen <=> embedding_query
similarity = 1 - distance
```

SQL mengurutkan jarak terkecil dan mengambil delapan kandidat. Python kemudian membuang similarity di bawah 0.5. Jika hanya tiga kandidat lolos, konteks hanya berisi tiga sumber; tidak ada pengisian ulang dengan sumber di bawah ambang.

Database menyediakan indeks HNSW `vector_cosine_ops`. Tidak ada BM25, hybrid search, reranker, pencarian web, atau fallback ke seluruh course ketika hasil terpilih tidak relevan. Similarity adalah ukuran kedekatan vektor, bukan probabilitas kebenaran jawaban.

## 5. Penyusunan prompt dan generasi

[prompting.py](../services/rag/src/tutor_rag/rag/prompting.py) menyusun setiap sumber dengan label `[Sumber n]`, judul materi, nama file, judul sesi, halaman, dan content yang dipotong. Prompt juga memuat course/deskripsi, daftar material aktif awal, riwayat percakapan, serta pertanyaan/peristiwa aplikasi.

System instruction berasal dari [templates.py](../services/rag/src/tutor_rag/rag/templates.py): kebijakan tutor, format chat, serta instruksi khusus `welcome` atau `practice_followup`. Python menambahkan profil resmi, prioritas, ringkasan progres, status posttest, fokus indikator, dan instruksi kartu. Data lengkap tersebut dipakai saat generasi; tidak seluruhnya disimpan sebagai metadata pesan karena client Next.js memvalidasi subset field adaptif.

Klasifikasi intent adalah panggilan Gemini terstruktur yang terpisah dari generasi jawaban. Generasi biasa mengembalikan `{text}`; generasi stream menghasilkan event NDJSON. `responseMode` yang diterima saat ini hanya `chat`.

Kebijakan prompt membatasi fakta materi pada PDF dan skor/status pada data server. Kebijakan ini mengurangi risiko jawaban tanpa sumber, tetapi bukan verifikasi otomatis setiap klaim. Tidak ada pemeriksa entailment/citation atau filter pascagenerasi yang menjamin bebas halusinasi.

## 6. Streaming, sumber, dan pencatatan belajar

```mermaid
sequenceDiagram
    participant B as Browser
    participant N as Next.js
    participant P as Python
    participant G as Gemini
    participant D as PostgreSQL
    B->>N: POST messages
    N->>D: Simpan pesan user
    N->>P: prepare/stream
    P-->>N: progress dan prepared (NDJSON)
    N-->>B: progress (SSE)
    N->>P: generate/stream
    P->>G: Prompt dan system instruction
    G-->>P: Teks bertahap
    P-->>N: text lalu done (NDJSON)
    N-->>B: text (SSE)
    N->>D: Simpan pesan AI dan sumber
    N->>P: assessment/study jika adaptif dan bersumber
    P->>D: Verifikasi pesan dan simpan progres
    N-->>B: metadata dan done (SSE)
```

Metadata sumber yang disimpan mencakup `chunkId`, `materialId`, judul/file/sesi, halaman, indeks, similarity, dan snippet maksimum 260 karakter. Sumber adalah daftar konteks retrieval yang diberikan ke model, bukan bukti bahwa setiap sumber benar-benar dikutip atau dipakai pada setiap kalimat jawaban.

`createAiMessage()` menyimpan AI terlebih dahulu, lalu memanggil `study` bila ada metadata adaptif dan sumber. Python memverifikasi pesan AI milik mahasiswa/course/chat tersebut dan memiliki sumber. `record_study()` menghitung snapshot progres dari bukti tersimpan, termasuk pesan belajar `LEARN` dan `PRACTICE_FOLLOWUP`. Chat biasa tidak memperbarui EMA.

## 7. Timeout dan kegagalan

| Operasi | Timeout konfigurasi |
| --- | --- |
| Koneksi PostgreSQL Python | 10 detik |
| Download PDF Python | 60 detik |
| OCR per halaman | 120 detik |
| Embedding Gemini | 45 detik per panggilan |
| Generasi Gemini | 60 detik per panggilan |
| Klasifikasi terstruktur | 20 detik per panggilan |
| Request Next.js ke layanan RAG | 120 detik per request |

| Kondisi | Perilaku |
| --- | --- |
| Tidak ada chunk relevan | Prompt menyatakan konteks kosong; generasi tetap berjalan |
| Intent/embedding/retrieval gagal | `/prepare` mengembalikan 502; prepare stream mengirim event `error` |
| Generasi nonstream gagal | 502 dari Python |
| Generasi stream gagal | NDJSON `error`; Next.js mengirim SSE `error` |
| Koneksi Python terputus tanpa `done` | Client menganggap stream tidak lengkap |
| Jawaban kosong | Ditolak sebagai kegagalan oleh jalur generasi/Next.js |
| User membatalkan | Pembacaan ditutup dan jalur abort berusaha menghapus pesan user |
| Error sebelum ada teks | Jalur stream menghapus pesan user |
| Error setelah teks parsial | Pesan user dapat tetap ada; jawaban parsial tidak otomatis disimpan |
| Pencatatan belajar gagal setelah AI tersimpan | Pesan dapat sudah tersimpan walaupun respons akhir gagal |
| Generasi gagal setelah kartu ditawarkan | Kartu yang sudah commit tetap dapat ada dan dipasang kembali pada balasan berikutnya |

Pembatalan HTTP tidak menjamin thread/panggilan provider sinkron atau transaksi yang sudah berjalan dibatalkan. Periksa keadaan server sebelum menganggap suatu efek belum terjadi.

## 8. Diagnostik dan pengembangan

Telusuri urutan: material aktif/ready → hubungan topik/sesi → teks halaman → chunk/embedding → ID material query → similarity → konteks yang benar-benar masuk prompt → jawaban dan metadata. Jangan langsung mengubah prompt bila masalahnya adalah OCR kosong atau pemetaan sesi yang salah.

Untuk meningkatkan pipeline, bedakan perubahan parameter retrieval, perbaikan ekstraksi, dan perubahan kebijakan pengajaran. Catat model dan konfigurasi eksperimen, lalu evaluasi dengan [RAGAS](evaluation.md). Indeks dokumen yang sudah ada harus diproses ulang jika format embedding atau chunking berubah.

Pintu masuk kode: [ingestion/pipeline.py](../services/rag/src/tutor_rag/ingestion/pipeline.py) untuk dokumen, [rag/pipeline.py](../services/rag/src/tutor_rag/rag/pipeline.py) untuk pertanyaan, [repositories/chunks.py](../services/rag/src/tutor_rag/repositories/chunks.py) untuk SQL ranking, dan [python-client.ts](../src/lib/rag/python-client.ts) untuk batas layanan/stream.
