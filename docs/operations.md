# Setup, konfigurasi, dan operasional

[Indeks](README.md) · [Arsitektur](architecture.md) · [API](api.md) · [Evaluasi](evaluation.md)

Semua contoh perintah dijalankan dari root repository menggunakan PowerShell kecuali disebutkan berbeda. Perintah setup/migrasi di bawah adalah panduan untuk operator; pembaruan dokumentasi ini tidak menjalankan migrasi, seed, atau panggilan provider cloud.

## 1. Prasyarat

| Kebutuhan | Pemakaian |
| --- | --- |
| Node.js dan pnpm | Aplikasi Next.js, Prisma CLI, launcher TypeScript |
| Python `>=3.12,<3.14` | Rentang yang dinyatakan `services/rag/pyproject.toml` |
| uv | Sinkronisasi environment Python berdasarkan `uv.lock` |
| PostgreSQL + pgvector | Seluruh data aplikasi dan indeks 768 dimensi |
| Supabase Storage | Bucket PDF dan kredensial server |
| Gemini API key | Embedding, klasifikasi intent, jawaban, hint |
| Tesseract dan data `eng`/`ind` | Pembacaan OCR PDF; runtime Tesseract 5 digunakan oleh panduan proyek |
| Groq API key | Opsional untuk input suara |

Repository tidak menetapkan Node engine/package manager pada `package.json`; gunakan runtime yang kompatibel dengan dependency terkunci dan lingkungan deployment. Python dipatok eksplisit oleh pyproject. Runtime lokal `.tools/uv/uv.exe` atau `.tools/tesseract/tesseract.exe` dapat ada di workspace, tetapi direktori `.tools/` diabaikan Git dan tidak dijamin tersedia pada checkout baru.

## 2. Menyiapkan konfigurasi

Buat `.env` dari contoh jika belum ada, lalu isi nilai sesuai environment:

```powershell
if (-not (Test-Path -LiteralPath .env)) {
  Copy-Item -LiteralPath .env.example -Destination .env
}
```

Gunakan token internal acak yang sama pada Next.js dan Python. Contoh konfigurasi minimum:

```dotenv
BETTER_AUTH_SECRET=<secret-autentikasi>
BETTER_AUTH_URL=http://localhost:3000
DATABASE_URL=<koneksi-runtime-postgresql>
DIRECT_URL=<koneksi-migrasi-postgresql>
GEMINI_API_KEY=<key-gemini>
GEMINI_CHAT_MODEL=gemini-3.5-flash
RAG_SERVICE_URL=http://127.0.0.1:8001
RAG_SERVICE_PORT=8001
RAG_SERVICE_TOKEN=<token-internal-yang-sama>
SUPABASE_URL=<url-project-supabase>
SUPABASE_SERVICE_ROLE_KEY=<key-storage-server>
```

Nilai `<...>` adalah placeholder yang harus diganti, bukan nilai yang dapat dipakai menjalankan aplikasi. Jangan menambahkan tanda kutip literal ke executable/path environment kecuali format dotenv memang membutuhkannya.

### 2.1 Daftar environment

| Variabel | Default / kebutuhan | Pembaca dan fungsi |
| --- | --- | --- |
| `BETTER_AUTH_SECRET` | Isi untuk deployment | Better Auth, secret autentikasi |
| `BETTER_AUTH_URL` | Isi origin aplikasi | Better Auth dan konfigurasi client auth |
| `DATABASE_URL` | Wajib untuk fungsi data | Prisma runtime, Better Auth, Python, dan importer |
| `DIRECT_URL` | Wajib untuk Prisma CLI sesuai config | Koneksi migrasi dari `prisma.config.ts` |
| `GEMINI_API_KEY` | Wajib untuk operasi AI | Provider Python |
| `GEMINI_CHAT_MODEL` | `gemini-3.5-flash` pada Settings | Model generasi dan klasifikasi Python |
| `RAG_SERVICE_URL` | `http://127.0.0.1:8001` | Server Next.js menuju API Python |
| `RAG_SERVICE_PORT` | 8001 | Port launcher Uvicorn; mengubah URL saja tidak mengubah listener |
| `RAG_SERVICE_TOKEN` | Wajib dan nonkosong | Bearer token antarlayanan; FastAPI menolak startup bila kosong |
| `RAG_PYTHON_EXECUTABLE` | Otomatis memilih venv layanan | Override interpreter pada launcher TypeScript |
| `RAG_WORKER_ENABLED` | true | Mengaktifkan thread ingestion pada proses Python |
| `RAG_WORKER_POLL_SECONDS` | 5; harus > 0 | Jeda loop worker setelah iterasi |
| `SUPABASE_URL` | Wajib untuk PDF Storage | Upload/download/delete file |
| `SUPABASE_SERVICE_ROLE_KEY` | Wajib untuk PDF Storage | Autentikasi REST Storage pada server |
| `SUPABASE_STORAGE_BUCKET` | `course-materials` | Nama bucket pada Next.js dan Python |
| `TESSERACT_CMD` | Pencarian executable otomatis | Path executable OCR eksplisit |
| `TESSDATA_PREFIX` | Root repository | Direktori data bahasa OCR |
| `GROQ_API_KEY` | Opsional | Transkripsi input audio pada Next.js |
| `ELEVENLABS_API_KEY` | Ada pada `.env.example`, tidak dibaca alur aktif | Konfigurasi lama |
| `ELEVENLABS_VOICE_ID` | Ada pada `.env.example`, tidak dibaca alur aktif | Konfigurasi lama |
| `ELEVENLABS_TTS_MODEL` | Ada pada `.env.example`, tidak dibaca alur aktif | Konfigurasi lama |
| `ELEVENLABS_OUTPUT_FORMAT` | Ada pada `.env.example`, tidak dibaca alur aktif | Konfigurasi lama |

Variabel evaluator `RAGAS_EVALUATOR_API_KEY`, `RAGAS_EVALUATOR_MODEL`, dan `RAGAS_EVALUATOR_EMBEDDING_MODEL` dijelaskan di [evaluasi](evaluation.md); bukan kebutuhan runtime LMS.

Python membaca `.env` root melalui Pydantic Settings meskipun working directory layanan berada di `services/rag`. Launcher memakai `dotenv/config` dari root. Settings Python dicache selama proses; restart setelah mengubah environment. ID model embedding/dimensi dan parameter chunk/retrieval adalah konstanta source, bukan semua dapat diubah melalui `.env`.

Default Settings berlaku ketika variabel tidak diberikan. Baris seperti `GEMINI_CHAT_MODEL=` pada contoh environment dapat menimpa default dengan string kosong; isi ID model secara eksplisit atau hapus baris override agar klasifikasi terstruktur juga menerima ID model yang valid. Jalur generasi biasa mempunyai fallback model tersendiri, sedangkan klasifikasi memakai nilai Settings langsung.

## 3. Instalasi dependency

```powershell
pnpm install --frozen-lockfile
uv sync --project services/rag --locked
```

Jika uv lokal tersedia:

```powershell
.tools/uv/uv.exe sync --project services/rag --locked
```

`pnpm install` menjalankan postinstall `prisma generate`. `uv sync` membuat environment layanan di `services/rag/.venv`. Launcher memilih `RAG_PYTHON_EXECUTABLE`, kemudian Python venv layanan jika ada, lalu `python` dari PATH. Venv root atau venv RAGAS tidak dipilih otomatis oleh launcher.

## 4. Menyiapkan database dan Storage

1. Siapkan PostgreSQL dengan pgvector dan akses migrasi. Migrasi proyek mengacu pada role Supabase; pada PostgreSQL lain periksa keberadaan/privilege role sebelum penerapan.
2. Terapkan seluruh migrasi dan generate client:

```powershell
pnpm exec prisma migrate deploy
pnpm exec prisma generate
```

3. Siapkan bucket `course-materials` atau nama pada konfigurasi. Aplikasi memakai akses Storage dari server dan tidak memerlukan PDF dibuat publik.
4. Untuk data demo lokal, jalankan seed utama bila memang diinginkan:

```powershell
pnpm exec prisma db seed
```

Seed utama membuat akun demo admin/dosen/mahasiswa dengan password contoh yang ada di [seed.ts](../prisma/seed.ts). Seed ini untuk pengembangan; ganti kredensial demo sebelum memakai environment dengan pengguna nyata. Script `seed-mahasiswa-2025.ts` dan `seed-prompts.ts` adalah seed terpisah; tidak otomatis dijalankan oleh command seed utama. Tabel prompt lama tidak menjadi sumber prompt tutor aktif.

5. Buat course tujuan melalui LMS, siapkan pengampu/enrollment, lalu impor domain jika dibutuhkan:

```powershell
pnpm seed:domain:rpl COURSE_ID_TUJUAN
```

Impor memodifikasi domain/bank course tujuan dan tidak mengunggah PDF. Unggah PDF sesuai topik/sesi. Jika PDF sudah ada, importer mencoba mencocokkan nama file untuk pemetaan sesi; periksa relasi bila susunan sesi berubah. Rincian ada di [assessment](domain-assessment.md).

Migrasi SQL menyediakan trigger, constraint, privilege, dan indeks HNSW yang tidak seluruhnya direpresentasikan `prisma db push`. Gunakan migrasi sebagai acuan setup.

## 5. Menyiapkan OCR

Pastikan executable Tesseract dapat ditemukan melalui `TESSERACT_CMD`, PATH, runtime lokal, atau instalasi Windows standar. Root repository memuat `eng.traineddata` dan `ind.traineddata`. Atur `TESSDATA_PREFIX` jika data bahasa berada di lokasi lain.

Contoh path dotenv pada Windows:

```dotenv
TESSERACT_CMD=C:/Program Files/Tesseract-OCR/tesseract.exe
TESSDATA_PREFIX=C:/Skripsi/tutor-ai-skripsi
```

PDF digital dengan embedded text dapat tetap siap ketika OCR gagal. PDF scan bergantung pada OCR; selalu periksa metadata `ocrError` dan teks halaman jika hasil pencarian lemah. Binary OCR lokal tidak ikut Git.

## 6. Menjalankan development

```powershell
pnpm dev
```

Command menjalankan `dev:next` dan `dev:ai` melalui concurrently. Next.js memakai Turbopack; Python memakai launcher `scripts/services/start-ai.ts --reload`, dengan reload pada direktori `services/rag/src`. Worker ingestion aktif secara default.

| Command | Fungsi |
| --- | --- |
| `pnpm dev` | Next.js + API Python dengan reload |
| `pnpm dev:next` | Next.js saja |
| `pnpm dev:ai` | API Python dengan reload dan worker sesuai config |
| `pnpm rag:api` | API Python tanpa reload |
| `pnpm build` | Build Next.js |
| `pnpm start` | Next.js produksi + API Python tanpa reload |
| `pnpm start:next` | Next.js produksi saja |
| `pnpm lint` | ESLint |
| `pnpm seed:domain:rpl ID` | Impor domain RPL ke course eksplisit |

API default bind `127.0.0.1:8001`. `RAG_SERVICE_URL` harus cocok dengan listener dan dapat dijangkau dari proses Next.js. Reload source tidak menggantikan restart environment. Jangan menjalankan dua launcher pada port sama.

## 7. Pemeriksaan awal dan smoke test

Pemeriksaan proses Python:

```powershell
Invoke-RestMethod -Uri http://127.0.0.1:8001/health
```

Respons `status=ok` hanya berarti proses API hidup. Lakukan pemeriksaan alur berikut untuk mengetahui fungsi lain:

1. Login dengan role yang sesuai dan buka course/enrollment.
2. Upload PDF, amati `queued` → tahap worker → `ready`, lalu buka PDF melalui API file.
3. Periksa `pageCount`/`chunkCount` dan teks halaman; ready tidak menjamin OCR sempurna.
4. Untuk course ber-domain, selesaikan PRE dan lihat profil/welcome.
5. Tanyakan konsep dari PDF, periksa progres persiapan, teks stream, serta sumber/halaman.
6. Terima latihan, uji penguncian chat sebelum jawaban pertama, jawab/hint, dan lihat follow-up.
7. Periksa progres indikator dan gate POST, kemudian perbandingan setelah POST final.
8. Jika memakai suara, uji transkripsi serta speech synthesis browser secara terpisah.

Pemeriksaan ini memakai database/provider aktual. Jalankan pada data uji yang sesuai dan jangan menyamakan respons health dengan smoke test lengkap.

## 8. Pemeriksaan kode dan test yang tersedia

Dari root:

```powershell
pnpm exec tsc --noEmit
pnpm lint
pnpm build
pnpm exec tsx --test src/lib/tutor-ai/practice-access.test.ts
uv run --project services/rag --locked python -m unittest discover -s services/rag/tests
```

Dari direktori `services/rag`:

```powershell
uv run --locked ruff check src tests
uv run --locked ruff format --check src tests
uv run --locked mypy src/tutor_rag
```

Test Python mencakup riwayat percakapan, bobot skor latihan, progres belajar, prioritas tutor, dan progress event persiapan. Test TypeScript memeriksa pembatasan chat berdasarkan kartu aktif di chat yang relevan. Test dengan fake/mock tersebut tidak membuktikan koneksi database, Storage, OCR, atau provider cloud bekerja.

Repository belum menyediakan script `pnpm test`; gunakan command langsung di atas. Untuk perubahan dokumentasi saja, pemeriksaan tautan lokal, inventaris route/model, dan konsistensi parameter biasanya lebih relevan daripada menjalankan build atau migrasi.

## 9. Produksi dan deployment terpisah

Deployment pada satu host:

```powershell
pnpm build
pnpm start
```

Jika Next.js dan Python dikelola terpisah, jalankan `pnpm start:next` dan gunakan process manager untuk Uvicorn. Contoh dari `services/rag` dengan environment yang sudah tersiap:

```powershell
.venv/Scripts/python.exe -m uvicorn tutor_rag.api.application:app --app-dir src --host 0.0.0.0 --port 8001
```

Bind `0.0.0.0` hanya diperlukan jika memang ingin diakses dari host/container lain; batasi akses API internal melalui jaringan deployment. Atur URL/token yang sesuai dan samakan bucket/database kedua proses. Linux memakai executable venv `bin/python`.

Worker hidup selama proses API hidup. Pemisahan API yang tidak mengerjakan ingestion dapat memakai `RAG_WORKER_ENABLED=false`; tetap harus ada proses dengan worker aktif untuk memproses upload. Setiap proses dengan worker aktif mengambil job lewat PostgreSQL; pertimbangkan kapasitas OCR, memori, koneksi DB, dan kuota Gemini saat menambah proses.

Reverse proxy harus meneruskan streaming tanpa buffering yang menghambat SSE dan memberi waktu cukup untuk persiapan/generasi. Infrastruktur yang menghentikan proses setelah request tidak setara dengan proses Python/worker persisten. Welcome/follow-up memakai `after()` dan Map lokal, sehingga deployment multi-instance tidak memperoleh antrean durable tambahan secara otomatis.

## 10. Observabilitas dan pemulihan

| Lapisan | Bukti yang diperiksa |
| --- | --- |
| Proses | Log concurrently/Uvicorn dan `/health` |
| Ingestion | Status/progres/error/lease/waktu material dan log processing |
| OCR | `material_page.metadata.ocrError`, panjang embedded/OCR/final text |
| Retrieval | ID material/sesi/course, chunk content, similarity dan sumber yang disimpan |
| Chat | Pesan user/AI, placeholder pending, sumber/adaptif, `responseTimeMs`, done/error |
| Latihan | Counter/status sesi, request ID/event, skor sebelum/sesudah, snapshot progres |
| Assessment | Attempt/item snapshot, draf server, waktu mulai, status final |

`responseTimeMs` pada jawaban menyatakan latensi alur tutor yang dicatat aplikasi, bukan hanya waktu inferensi model. Log transkripsi saat ini mencatat potongan teks audio; pertimbangkan isi log tersebut ketika mengelola akses log operasional.

Retry admin pada PDF menandai `queued`, menghapus error/lease, dan menonaktifkan `isProcessed`. Worker lama tidak boleh publish setelah lease berubah. Job tahap aktif yang berhenti lebih dari dua jam bisa diklaim ulang; job failed memerlukan retry. Pengindeksan ulang menimbulkan panggilan embedding baru.

Backup harus mencakup PostgreSQL dan PDF Storage. Snapshot attempt/kartu bergantung pada domain dan bukti yang direferensikannya. Tidak ada command reset histori massal yang menjadi langkah perbaikan standar; periksa penyebab sebelum menyentuh data penilaian.

## 11. Troubleshooting

| Gejala | Pemeriksaan/tindakan |
| --- | --- |
| Launcher tidak menemukan Python | Jalankan uv sync; periksa venv layanan atau atur `RAG_PYTHON_EXECUTABLE` |
| `uv` tidak dikenali | Pakai `.tools/uv/uv.exe` bila tersedia atau sediakan uv di PATH |
| API berhenti saat startup | Pastikan `RAG_SERVICE_TOKEN` nonkosong dan Settings valid |
| Port sudah digunakan | Hentikan proses duplikat atau samakan port baru dengan URL client |
| 401 dari API internal | Cocokkan token dan restart kedua proses setelah perubahan |
| `/health` ok tetapi chat gagal | Periksa koneksi DB, API key/model Gemini, token, intent, serta timeout |
| Upload gagal | Periksa URL/key/bucket Storage dan izin pengunggah/course |
| Materi terus queued | Pastikan worker enabled dan log DB tidak gagal |
| Materi failed saat ekstraksi | Periksa file PDF, OCR executable/data bahasa, dan tahap error |
| Ready tetapi jawaban minim sumber | Periksa teks OCR, mapping topik/sesi, pilihan materi, dan ambang similarity |
| Error `vector` atau dimensi | Terapkan migrasi pgvector dan samakan dimensi/model indeks dengan query |
| Pretest tidak tersedia | Periksa config dan bank PRE_POST course; impor ke ID yang benar |
| Snapshot opsi lama ditolak | Periksa dataset dan attempt/kartu lama; seed baru tidak otomatis mengganti snapshot |
| Chat 409 saat latihan | Kirim jawaban pertama kartu aktif pada chat yang sama |
| Hint kedua 409 | Batas satu hint per sesi; jawab atau lanjutkan materi |
| Follow-up tetap pending | Periksa backend AI/log `after()`; muat ulang chat agar jalur pemulihan berjalan |
| POST terkunci | Periksa stage per indikator, dua kartu, pelajaran bersumber, dan review; bukan durasi kalender |
| Transkripsi gagal | Periksa Groq key, ukuran/nonkosong audio, format dan izin mikrofon |
| Tidak ada suara TTS | Periksa Web Speech API dan voice browser/OS; key ElevenLabs tidak dipakai |
| Migrasi privilege gagal di PostgreSQL mandiri | Periksa role Supabase yang dirujuk SQL serta akun migrasi |

Lihat [batas transaksi](architecture.md), [state adaptif](adaptive-engine-states.md), dan [pipeline RAG](rag.md) untuk menilai apakah operasi sudah commit sebelum mencoba ulang.
