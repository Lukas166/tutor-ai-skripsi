# Evaluasi RAG dengan RAGAS

[Indeks](README.md) · [Sistem RAG](rag.md) · [Panduan eksperimen lengkap](../ragas/README.md)

## 1. Tujuan dan cakupan

Direktori `ragas/` menyediakan eksperimen untuk mengevaluasi retrieval dan jawaban RAG dasar menggunakan modul aplikasi yang sama. Eksperimen ini terpisah dari server LMS dan tidak menjadi gate otomatis untuk menampilkan jawaban pada pengguna.

Semua pertanyaan menggunakan tujuh PDF, riwayat kosong, serta `user.id=None` untuk melewati adaptive engine. Hasil eksperimen tidak mengukur personalisasi, perubahan EMA, efektivitas kartu latihan, kualitas welcome/follow-up, atau peningkatan hasil belajar mahasiswa.

## 2. Berkas dan alur artefak

| Lokasi | Fungsi |
| --- | --- |
| `ragas/materials/` | Tujuh PDF sumber eksperimen |
| `ragas/datasets/ragas_testset.xlsx` | Pertanyaan, reference, kutipan/halaman, dan label |
| `ragas/notebooks/rag_pipeline.ipynb` | Empat belas tahap dari ekstraksi hingga batch inference dan export |
| `ragas/datasets/ragas_dataset.xlsx` | Hasil inferensi dan konteks aktual untuk evaluator |
| `ragas/notebooks/ragas_evaluation.ipynb` | Sembilan tahap persiapan evaluator, metrik, visualisasi, dan export |
| `ragas/datasets/ragas_results.xlsx` | Dataset dengan empat kolom skor evaluasi |
| `ragas/requirements.txt` | Dependency penelitian yang dipatok serta instalasi editable layanan RAG |

```mermaid
flowchart LR
    PDF[Tujuh PDF] --> P[Notebook pipeline ITS]
    Test[Testset 56 pertanyaan] --> P
    P --> Data[ragas_dataset.xlsx]
    Data --> Eval[Notebook RAGAS]
    Eval --> Result[ragas_results.xlsx dan visualisasi]
```

## 3. Dataset

Testset didokumentasikan memiliki 56 pertanyaan: empat per indikator, dua indikator per PDF, delapan pertanyaan per PDF. Jenis pertanyaan adalah `factual_definition`, `conceptual_explanation`, `relationship_comparison`, dan `application_analysis`, masing-masing satu per indikator.

Metadata materi/indikator mengikuti workbook RPL. `RPL-M05` adalah Designing Software dan `RPL-M06` adalah UML. `reference_contexts` berupa JSON array kutipan pendukung; `source_pages` berupa JSON array halaman yang bersesuaian. Nomor halaman memakai halaman fisik PDF mulai 1, termasuk sampul.

Label materi, indikator, reference, dan kutipan acuan tidak diberikan sebagai petunjuk ke retriever/tutor. Retriever menerima pertanyaan dan akses ke seluruh tujuh PDF. Pemisahan ini diperlukan agar reference tidak bocor ke tahap jawaban.

## 4. Environment penelitian

Dari root, gunakan environment penelitian tersendiri:

```powershell
uv venv --python 3.12 ragas/.venv
uv pip install --python ragas/.venv/Scripts/python.exe -r ragas/requirements.txt
ragas/.venv/Scripts/python.exe -m ipykernel install --user --name its-ragas --display-name "ITS RAGAS"
```

Requirements memasang `services/rag` secara editable agar source eksperimen mengikuti repository. Pin RAGAS 0.3.9, LangChain Community 0.4.1, dan adapter Google 3.0.3 merupakan bagian konfigurasi notebook yang ada; perubahan dependency perlu pemeriksaan kompatibilitas kembali.

| Variabel | Pemakaian |
| --- | --- |
| `DATABASE_URL` | PostgreSQL dengan pgvector untuk vector store sementara |
| `GEMINI_API_KEY` | Embedding dan generasi ITS |
| `GEMINI_CHAT_MODEL` | Model tutor melalui Settings aplikasi |
| `TESSERACT_CMD`, `TESSDATA_PREFIX` | Ekstraksi/OCR sesuai pipeline aplikasi |
| `RAGAS_EVALUATOR_API_KEY` | Opsional, key evaluator terpisah; bila tidak diatur memakai key Gemini |
| `RAGAS_EVALUATOR_MODEL` | Override model penilai; default mengikuti ID model ITS |
| `RAGAS_EVALUATOR_EMBEDDING_MODEL` | Override embedding evaluator; default mengikuti ID embedding ITS |

Environment/konfigurasi tidak perlu dicetak dengan nilai secret. Notebook menampilkan model, versi paket, dan commit untuk konteks eksperimen. Restart kernel setelah mengubah dependency.

## 5. Notebook pipeline

Tahap: import → konfigurasi → loading dataset → ekstraksi/cleaning → chunking → embedding dokumen → vector store → embedding query → retrieval → visualisasi retrieval → augmentation → generation → batch inference → export.

Modul aplikasi menyediakan ekstraksi/OCR, splitter, provider, SQL retrieval, formatter konteks, system prompt, dan generasi. Parameter mengikuti source: chunk 2400 karakter, overlap 300, embedding 768 dimensi, top-8, similarity minimum 0.5, dan pemotongan isi konteks 1400 karakter.

Vector store memakai tabel sementara dalam transaksi koneksi penelitian, dengan rollback/penutupan koneksi. Notebook tidak menulis tabel permanen LMS. Jika cell sesudah pembukaan vector store gagal, tutup `connection` atau restart kernel sebelum mengulang. Batch mempunyai cleanup koneksi melalui `finally`.

`retrieved_contexts` merekam JSON array blok konteks **aktual yang masuk prompt**, termasuk metadata, urutan, dan content setelah truncation. PCA hanya untuk visualisasi embedding; ranking tetap memakai embedding asli melalui pgvector.

Flag `RUN_PIPELINE` mengendalikan lanjut ke operasi model; pada source yang diperiksa nilainya `True`. Jalankan cell dengan sadar bahwa embedding/batch/evaluasi memanggil provider cloud. Pembaruan dokumentasi ini tidak menjalankan notebook atau menghasilkan skor baru.

Export batch mensyaratkan kelengkapan jawaban 56 baris. Error embedding/inferensi menghentikan tahap terkait; workbook lengkap tidak dianggap tersedia hanya karena sebagian jawaban berhasil.

## 6. Empat metrik

| Metrik | Pertanyaan yang dijawab | Masukan utama |
| --- | --- | --- |
| `context_precision` | Apakah konteks relevan ditempatkan pada urutan atas? | Pertanyaan, retrieved contexts, reference |
| `context_recall` | Seberapa banyak informasi reference didukung konteks yang ditemukan? | Pertanyaan/reference dan retrieved contexts |
| `faithfulness` | Apakah klaim jawaban didukung retrieved contexts? | Jawaban dan retrieved contexts |
| `response_relevancy` | Apakah jawaban sesuai pertanyaan? | Pertanyaan, jawaban, model/embedding evaluator |

Notebook memakai `LLMContextPrecisionWithReference`, `LLMContextRecall`, `Faithfulness`, dan `ResponseRelevancy` dengan nama output di atas. Formula/penilaian mengikuti implementasi metrik RAGAS yang dipatok notebook; skor merupakan hasil evaluator model, bukan verifikasi deterministik semua fakta.

Response Relevancy memakai strictness 3. Wrapper Gemini menggunakan `bypass_n=True` dan `n=1` agar sampel dibuat lewat permintaan terpisah sesuai adapter yang digunakan.

## 7. Menjalankan dan membaca hasil

1. Review pertanyaan, reference, kutipan, dan halaman pada testset.
2. Pilih kernel ITS RAGAS; jalankan notebook pipeline berurutan dengan flag yang sesuai.
3. Periksa hasil jawaban/konteks pada `ragas_dataset.xlsx`.
4. Jalankan notebook evaluasi, lalu periksa skor per pertanyaan, agregat, visualisasi, dan contoh error analysis.
5. Simpan hasil konfigurasi cell dan workbook eksperimen bersama konteks source yang dipakai.

NaN dipertahankan sebagai NaN, diekspor sebagai sel kosong, dan tidak dianggap nol. Rerata perlu dibaca bersama jumlah skor valid dan NaN. Notebook tidak membuat skor gabungan tunggal untuk menyatakan sistem “lulus”.

## 8. Batas interpretasi

- Skor RAGAS mengevaluasi konfigurasi, pertanyaan, sumber, dan model pada saat eksekusi; hasil cloud dapat berubah meskipun parameter sama.
- Jika tutor/evaluator memakai keluarga model sama, catat kemungkinan bias penilai dalam metodologi.
- Reference yang keliru atau kutipan yang tidak lengkap dapat mengubah makna skor; review akademik dataset tetap diperlukan.
- Kualitas OCR/tabel/diagram membatasi teks yang dapat ditemukan. Skor rendah tidak selalu berasal dari model jawaban.
- Eksperimen RAG dasar tidak menggantikan pengujian role/akses, concurrency, assessment, progres adaptif, atau studi hasil belajar.
- Workbook hasil yang ada di repository bukan bukti seluruh deployment memakai indeks/model yang sama; verifikasi konfigurasi eksperimen sebelum membandingkan angka.

Detail dependency, cara menjalankan, serta kondisi eksperimen tersedia pada [README RAGAS](../ragas/README.md). Detail source pipeline ada di [dokumentasi RAG](rag.md).
