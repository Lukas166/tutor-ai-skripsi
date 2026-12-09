# Evaluasi RAG ITS dengan RAGAS

Lihat juga [dokumentasi evaluasi sistem](../docs/evaluation.md),
[pipeline RAG](../docs/rag.md), dan [indeks dokumentasi](../docs/README.md).

Dataset dan notebook mendokumentasikan pipeline RAG ITS dan evaluasi RAGAS.
Source utama serta dependency aplikasi ITS tidak diubah.

## Berkas

- `datasets/ragas_testset.xlsx`: 56 pertanyaan, empat per indikator dan delapan per
  PDF. Sembilan kolom awal dipertahankan; ID dan isi 28 pertanyaan lama tetap ada.
- `notebooks/rag_pipeline.ipynb`: 14 tahap pipeline ITS, demonstrasi retrieval/PCA,
  dan batch inference untuk seluruh pertanyaan.
- `notebooks/ragas_evaluation.ipynb`: sembilan tahap evaluasi, formula empat metrik,
  visualisasi, dan contoh untuk error analysis.
- `requirements.txt`: satu daftar dependency dan satu kernel untuk kedua notebook.

## Dataset

`question_type` memakai `factual_definition`, `conceptual_explanation`,
`relationship_comparison`, dan `application_analysis`, masing-masing satu per
indikator. Baris dikelompokkan menurut indikator dan jenis pertanyaan. Materi dan
indikator mengikuti `data/rpl/RPL.xlsm`; RPL-M05 adalah Designing Software dan
RPL-M06 adalah UML.

`reference_contexts` berisi JSON array kutipan pendukung. `source_pages` berisi JSON
array halaman dengan urutan bersesuaian. Halaman dihitung dari halaman fisik PDF
mulai 1, termasuk sampul. Kutipan tabel/diagram ditranskripsikan secara linear;
spasi dirapikan dan isi diperiksa pada PDF. Reference dirangkum dari materi.

## Instalasi

Dari **root repository**, gunakan Python 3.12 dan satu environment penelitian:

```powershell
uv venv --python 3.12 ragas/.venv
uv pip install --python ragas/.venv/Scripts/python.exe -r ragas/requirements.txt
ragas/.venv/Scripts/python.exe -m ipykernel install --user --name its-ragas --display-name "ITS RAGAS"
```

Pada workspace ini, `.tools/uv/uv.exe` dapat menggantikan `uv`. Paket ITS dipasang
editable agar import langsung memakai source repository. Resolusi dependency
gabungan dan import library evaluator sudah diperiksa tanpa menjalankan evaluasi.
RAGAS 0.3.9 menggantikan pin 0.2.15 agar evaluator dapat dipakai bersama LangChain
Core 1.7.1 dan text splitters 1.1.3 milik ITS. `langchain-community` dipatok ke
0.4.1 karena versi 0.4.2 menghapus modul Vertex AI yang masih diimpor RAGAS.
Setelah memperbarui dependency, restart kernel sebelum mengulangi import.

Response Relevancy tetap memakai `strictness=3`. Pada wrapper Gemini,
`bypass_n=True` dan `n=1` menghasilkan tiga sampel melalui permintaan terpisah,
agar tidak meminta beberapa kandidat dalam satu panggilan yang ditolak model.

Pipeline memerlukan Tesseract 5 dengan data `eng` dan `ind`, serta `GEMINI_API_KEY`
dan `DATABASE_URL` pada `.env` root. URL dibaca melalui `Settings` yang sama dengan
ITS; PostgreSQL tersebut harus memiliki pgvector. Notebook menggunakan tabel
sementara dalam satu transaksi yang di-rollback saat koneksi ditutup, tanpa menulis
tabel permanen LMS. Konfigurasi hanya menampilkan status ketersediaan, tanpa nilai key atau URL.

Evaluator memakai key yang sama, atau `RAGAS_EVALUATOR_API_KEY` jika diatur.
`RAGAS_EVALUATOR_MODEL` dan `RAGAS_EVALUATOR_EMBEDDING_MODEL` dapat menentukan model
evaluator; default mengikuti ID model ITS. Nilai key tidak dicetak atau disimpan
di notebook. Kedua notebook menampilkan konfigurasi, ID model, versi paket,
dan commit source untuk pencatatan eksperimen.

## Penggunaan setelah review

1. Periksa pertanyaan, reference, kutipan, dan halaman pada testset.
2. Pilih kernel **ITS RAGAS**. Pada pipeline, aktifkan `RUN_PIPELINE=True`, lalu
   jalankan cell berurutan. Tahap akhir menghasilkan `datasets/ragas_dataset.xlsx`.
3. Setelah hasil inferensi diperiksa, buka notebook evaluasi dengan kernel yang
   sama dan jalankan cell berurutan. Hasilnya `datasets/ragas_results.xlsx`.

Jika cell setelah pembukaan vector store gagal, jalankan `connection.close()`
atau restart kernel sebelum mengulang tahap Vector Store. Cell persiapan batch
menutup koneksi melalui `finally`. Kegagalan embedding/inferensi menghentikan
tahap terkait; dataset lengkap tidak diekspor jika jawaban belum mencakup 56 baris.

## Kondisi eksperimen

Semua pertanyaan memakai tujuh PDF, riwayat kosong, dan `user.id=None`, yaitu jalur
RAG dasar yang valid pada ITS. Tidak digunakan Student Profile buatan atau proses
adaptive learning. Retriever dan tutor hanya menerima pertanyaan; reference,
kutipan acuan, dan label materi/indikator tidak digunakan sebagai petunjuk.

Ekstraksi, cleaning, chunking, embedding, SQL retrieval, context formatting,
system prompt, dan generation berasal dari modul ITS. Chunk 2.400 karakter,
overlap 300, embedding 768 dimensi, top-8, similarity minimal 0,5, serta pemotongan
isi konteks 1.400 karakter mengikuti konfigurasi source. PCA hanya proyeksi visual;
ranking tetap dihitung pada embedding asli melalui pgvector.

`retrieved_contexts` adalah JSON array blok konteks aktual pada prompt, termasuk
metadata dan isi setelah pemotongan, dengan urutan dipertahankan. Evaluator
menambah tepat `context_precision`, `context_recall`, `faithfulness`, dan
`response_relevancy`. NaN tetap NaN, diekspor sebagai sel kosong, dan tidak dianggap
nol. Rerata disertai jumlah valid dan NaN. Tidak ada skor gabungan, manifest, hash,
snapshot, file embedding, atau log tambahan. Gambar ditampilkan langsung di notebook.

Keluaran model cloud dapat berubah meskipun parameter tetap. Simpan hasil cell
konfigurasi dan workbook hasil ketika eksperimen selesai. Jika tutor dan evaluator
memakai keluarga model yang sama, catat dalam batas metodologi penelitian.

API evaluator mengikuti [source RAGAS 0.3.9](https://github.com/vibrantlabsai/ragas/tree/v0.3.9/src/ragas)
dan [adapter Google 3.0.3](https://pypi.org/project/langchain-google-genai/3.0.3/).
