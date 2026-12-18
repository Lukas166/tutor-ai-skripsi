# Referensi API

[Indeks](README.md) · [Arsitektur](architecture.md) · [RAG](rag.md) · [Assessment](domain-assessment.md)

Inventaris ini mengikuti Route Handlers dan router Python pada 9 Desember 2026. Path `{id}` adalah parameter, bukan teks literal URL. Contoh ID/payload bersifat ilustratif. Acuan validasi terakhir tetap source route, schema Zod, dan kontrak Pydantic.

## 1. Konvensi

Browser memakai API Next.js pada origin aplikasi dengan cookie session Better Auth. Endpoint Python adalah API internal server ke server dan memerlukan Bearer token. Identitas mahasiswa pada permintaan latihan dibentuk dari session server; browser tidak menentukan `studentId` pengguna lain.

Sebagian besar respons Next.js berupa JSON, error berupa `{ "error": ... }`; error validasi tertentu berisi array issue. Python memakai format `detail` FastAPI untuk error HTTP dan field `error` di event stream. Tidak ada satu envelope respons sukses universal untuk seluruh modul LMS.

| Status | Pemakaian umum |
| --- | --- |
| 200 / 201 | Baca/perubahan berhasil atau resource dibuat |
| 400 | Payload/parameter tidak valid pada route Next.js |
| 401 | Tidak ada session atau token internal salah |
| 403 | Role/akses tidak diizinkan; termasuk review PRE |
| 404 | Resource tidak ditemukan atau disembunyikan dari pengguna tanpa akses |
| 409 | Konflik state: pretest belum selesai, tes final/kedaluwarsa, latihan tidak aktif, dataset lama |
| 422 | Validasi Pydantic atau operasi domain Python tidak valid |
| 500 | Error internal pada sebagian route LMS |
| 502 | Persiapan/generasi RAG gagal atau download PDF gagal pada proxy file |
| 503 | Konfigurasi/layanan pembelajaran tidak tersedia atau operasi LMS gagal |

Streaming dapat mulai dengan HTTP 200 lalu melaporkan error melalui event. Klien harus memeriksa event terminal, bukan hanya status HTTP awal.

## 2. Autentikasi dan file

| Method | Path | Fungsi |
| --- | --- | --- |
| GET, POST | `/api/auth/{...all}` | Handler Better Auth dari catch-all route |
| GET | `/api/materials/{materialId}/file` | PDF inline setelah pemeriksaan izin admin/pengampu/enrollment |

API file mengembalikan bytes PDF dengan `Cache-Control: private, no-store`. Detail policy akses ada di [arsitektur](architecture.md).

## 3. API admin

Semua path pada bagian ini membutuhkan role admin.

| Method | Path | Fungsi |
| --- | --- | --- |
| GET | `/api/admin/stats` | Statistik dashboard |
| GET | `/api/admin/users` | Daftar/filter pengguna |
| POST | `/api/admin/users` | Membuat pengguna |
| GET, PATCH, DELETE | `/api/admin/users/{id}` | Detail, perubahan, penghapusan pengguna |
| GET | `/api/admin/dosen` | Pilihan/daftar dosen |
| GET | `/api/admin/mahasiswa` | Pilihan/daftar mahasiswa |
| GET, POST | `/api/admin/courses` | Daftar dan pembuatan course |
| GET, PATCH, DELETE | `/api/admin/courses/{id}` | Detail dan pengelolaan course |
| POST, DELETE | `/api/admin/courses/{id}/instructors` | Penugasan/penghapusan pengampu |
| GET, POST, DELETE | `/api/admin/courses/{id}/enrollments` | Pengelolaan enrollment |
| GET, POST | `/api/admin/courses/{id}/sessions` | Daftar dan pembuatan sesi |
| PATCH, DELETE | `/api/admin/courses/{id}/sessions/{sessionId}` | Perubahan/penghapusan sesi |
| POST | `/api/admin/courses/{id}/sessions/{sessionId}/materials` | Upload PDF atau tambah materi link/text |
| PATCH, DELETE | `/api/admin/courses/{id}/sessions/{sessionId}/materials/{materialId}` | Perubahan/penghapusan materi |
| POST | `/api/admin/courses/{id}/sessions/{sessionId}/materials/{materialId}/retry` | Antrekan ulang pemrosesan PDF |
| GET | `/api/admin/assessments` | Ringkasan nilai PRE/POST; query `courseId` opsional |

`/admin/assessments` default memilih course pertama dari daftar course yang memiliki config/attempt jika `courseId` tidak diberikan. ID eksplisit yang tidak cocok dikembalikan 404. Respons berisi `courses`, `course`, dan `rows` hasil mahasiswa.

Schema pengguna ada pada [user.schema.ts](../src/lib/schemas/user.schema.ts): nama/email/password/role dan field akademik. Mahasiswa wajib NPM serta jenjang; role admin/dosen tidak memakai NPM/jenjang. Schema course pada [course.schema.ts](../src/lib/schemas/course.schema.ts) menerima judul minimal tiga karakter, deskripsi opsional, dan `isActive`.

## 4. API dosen

Memerlukan role dosen serta pemeriksaan hubungan course oleh layanan terkait.

| Method | Path | Fungsi |
| --- | --- | --- |
| GET | `/api/dosen/stats` | Statistik dosen |
| GET | `/api/dosen/activities` | Aktivitas dashboard |
| GET, POST | `/api/dosen/courses` | Daftar dan membuat course |
| GET, PATCH, DELETE | `/api/dosen/courses/{id}` | Detail/pengelolaan course sesuai izin |
| GET, POST | `/api/dosen/courses/{id}/sessions` | Daftar dan membuat sesi |
| PATCH, DELETE | `/api/dosen/courses/{id}/sessions/{sessionId}` | Mengubah/menghapus sesi |
| POST | `/api/dosen/courses/{id}/sessions/{sessionId}/materials` | Menambahkan PDF/link/text |
| PATCH, DELETE | `/api/dosen/courses/{id}/sessions/{sessionId}/materials/{materialId}` | Mengelola materi |
| GET, DELETE | `/api/dosen/courses/{id}/students` | Melihat/mengelola peserta |

Route retry PDF khusus yang tersedia pada inventaris saat ini berada di API admin; tidak ada route `/api/dosen/.../retry` yang setara.

## 5. API mahasiswa dan assessment

| Method | Path | Fungsi |
| --- | --- | --- |
| GET | `/api/mahasiswa/activities` | Aktivitas mahasiswa |
| PATCH | `/api/mahasiswa/profile` | Memperbarui profil pengguna |
| GET | `/api/mahasiswa/courses` | Course mahasiswa |
| GET | `/api/mahasiswa/courses/available` | Course untuk pendaftaran |
| POST | `/api/mahasiswa/courses/enroll` | Enrollment menggunakan kunci |
| GET | `/api/mahasiswa/courses/{id}` | Detail course |
| GET | `/api/mahasiswa/courses/{id}/sessions` | Sesi/materi course |
| GET | `/api/mahasiswa/courses/{id}/assessment` | Overview PRE dan kesiapan POST |
| GET | `/api/mahasiswa/courses/{id}/student-profile` | Profil indikator dan progres |
| GET, POST, PATCH | `/api/mahasiswa/courses/{id}/pretest` | Baca/mulai/simpan jawaban PRE |
| POST | `/api/mahasiswa/courses/{id}/pretest/submit` | Finalisasi PRE |
| GET | `/api/mahasiswa/courses/{id}/pretest/review` | Ditolak 403 oleh layanan review PRE |
| GET, POST, PATCH | `/api/mahasiswa/courses/{id}/posttest` | Baca/mulai/simpan jawaban POST |
| POST | `/api/mahasiswa/courses/{id}/posttest/submit` | Finalisasi POST |
| GET | `/api/mahasiswa/courses/{id}/posttest/review` | Review POST final |
| GET | `/api/mahasiswa/courses/{id}/learning` | Perbandingan PRE–POST |
| POST | `/api/mahasiswa/courses/{id}/learning` | Operasi kartu latihan |

### 5.1 Simpan dan submit tes

PATCH ke `pretest`/`posttest`:

```json
{
  "attemptId": "11111111-1111-4111-8111-111111111111",
  "questionId": "id-soal-dari-api",
  "selectedOption": "B"
}
```

`selectedOption` menerima A–D atau null. `attemptId` harus UUID. Submit mengirim `{ "attemptId": "..." }`. Identitas/kunci/correctness tidak dikirim browser sebagai bahan penilaian. GET attempt aktif menyertakan `remainingSeconds`; setelah final daftar soal aktif kosong.

### 5.2 Operasi latihan

```json
{
  "operation": "practice-answer",
  "practiceId": "22222222-2222-4222-8222-222222222222",
  "requestId": "33333333-3333-4333-8333-333333333333",
  "selectedOption": "A"
}
```

| Operation | Pemroses browser route | Field tambahan |
| --- | --- | --- |
| `practice-current` | Next.js membaca sesi/event | `practiceId` |
| `practice-accept` | Next.js mengubah status yang diizinkan | `practiceId` |
| `practice-dismiss` | Next.js mengubah status yang diizinkan | `practiceId` |
| `practice-answer` | Proxy ke Python, lalu jadwalkan follow-up | `practiceId`, `requestId`, `selectedOption` |
| `practice-hint` | Proxy ke Python | `practiceId`, `requestId` |

Route Zod bersifat strict; `practiceId` dan `requestId` bila ada harus UUID. Python mensyaratkan request ID untuk jawaban/hint. Respons kartu Next.js dapat menyertakan `answerKey` pada ACTIVE/COMPLETED, sedangkan respons Python tidak menyertakan kunci publik tersebut. Detail ini relevan bila membuat client baru.

## 6. API tutor

Semua endpoint memerlukan session; service membatasi tutor pada mahasiswa dengan akses course aktif. `sessionId` di path ini adalah ID **chat**, bukan CourseSession.

| Method | Path | Fungsi |
| --- | --- | --- |
| GET | `/api/courses/{courseId}/tutor` | Overview, PDF siap, chat, pretest gate, welcome, status POST |
| GET, POST | `/api/courses/{courseId}/tutor/sessions` | Daftar/membuat chat |
| GET | `/api/courses/{courseId}/tutor/sessions/{sessionId}` | Memuat chat/pesan dan memulihkan follow-up pending pada jalur yang disediakan |
| PATCH | Path sesi yang sama | Rename atau mengubah pilihan konteks |
| DELETE | Path sesi yang sama | Hapus chat; bukti latihan dipertahankan melalui SET NULL |
| POST | `/api/courses/{courseId}/tutor/sessions/{sessionId}/messages` | Jawaban chat melalui SSE |
| POST | `/api/courses/{courseId}/tutor/transcribe` | Audio multipart menjadi teks |

PATCH sesi dapat mengirim `title` sepanjang 1–120 karakter dan/atau `selectedMaterialIds` array maksimum 100 ID. Service menyaring pilihan material terhadap daftar PDF siap course.

POST pesan:

```json
{
  "content": "Jelaskan perbedaan pendekatan pengumpulan kebutuhan pada materi ini.",
  "responseMode": "chat"
}
```

Content dipangkas, wajib nonkosong, maksimal 8000 karakter. `responseMode` hanya `chat` dan menjadi default bila dihilangkan. Input ditolak 409 ketika chat yang sama memiliki latihan ACTIVE belum dijawab.

### 6.1 SSE browser

Header: `Content-Type: text/event-stream`, `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`.

```text
event: progress
data: {"label":"Sedang mencari konteks dari materi PDF"}

event: text
data: {"text":"Potongan jawaban"}

event: metadata
data: {"ragSources":{"sources":[],"adaptive":null},"responseTimeMs":1200,"aiMessageId":"id-ai","userMessageId":"id-user","posttest":null}

event: done
data: {"sessionId":"id-chat"}

```

| Event | Makna |
| --- | --- |
| `progress` | Label tahap; bukan persentase penyelesaian provider |
| `text` | Delta teks; append pada jawaban yang sedang tampil |
| `metadata` | ID tersimpan, sumber/adaptif, latensi, dan status POST |
| `done` | Alur sukses lengkap setelah penyimpanan |
| `error` | `{ "error": "..." }`; stream ditutup melalui jalur error |

Contoh metadata di atas menunjukkan bentuk, bukan jaminan nilai `posttest` null untuk semua permintaan. Klien perlu mendukung pemecahan chunk jaringan di tengah baris/event.

### 6.2 Transkripsi

Body multipart memakai field `file`. File harus ada, tidak kosong, dan maksimal 25 MiB (`25*1024*1024` byte). Next.js memeriksa akses tutor course dan memanggil Groq `whisper-large-v3-turbo`, temperature 0, format JSON, dengan instruksi transkripsi tanpa terjemahan. Respons `{ "text": "..." }`.

## 7. Kontrak internal Python

Base URL dari `RAG_SERVICE_URL`, default `http://127.0.0.1:8001`. Semua `/v1/*` memerlukan:

```text
Authorization: Bearer <RAG_SERVICE_TOKEN>
Content-Type: application/json
```

| Method | Endpoint | Respons |
| --- | --- | --- |
| GET | `/health` | `{ "status": "ok", "service": "tutor-rag" }`, tanpa token |
| POST | `/v1/prepare` | PreparedAnswer JSON |
| POST | `/v1/prepare/stream` | Progress dan hasil prepared dalam NDJSON |
| POST | `/v1/generate` | `{ "text": "..." }` |
| POST | `/v1/generate/stream` | Delta text, done/error dalam NDJSON |
| POST | `/v1/assessment/{operation}` | Operasi latihan atau pencatatan study |

Tidak ada endpoint `/v1/avatar-expression` pada router aktif. Tidak ada endpoint Python untuk mulai/save/submit PRE atau POST pada kontrak HTTP sekarang.

### 7.1 PrepareRequest dan PreparedAnswer

```json
{
  "course": {"id":"course-id","title":"Rekayasa Perangkat Lunak","description":null},
  "user": {"id":"student-id","name":"Mahasiswa","role":"mahasiswa","academicLevel":"S1"},
  "chatSessionId":"chat-id",
  "question":"Jelaskan konsep yang sedang menjadi prioritas.",
  "selectedMaterialIds":["material-id"],
  "activeMaterials":[{"id":"material-id","title":"Materi","fileName":"materi.pdf"}],
  "history":[{"id":"message-id","senderType":"ai","content":"Pesan sebelumnya","indicatorId":null}],
  "responseMode":"chat",
  "purpose":"answer"
}
```

| Field | Batas/fungsi |
| --- | --- |
| `question` | 1–8000 karakter |
| `selectedMaterialIds`, `activeMaterials` | Maksimum 1000 elemen masing-masing |
| `history` | Maksimum 8 pesan, sender `user`/`ai` |
| `purpose` | `answer`, `welcome`, atau `practice_followup`; default answer |
| `practiceEventId` | Diperlukan secara domain untuk follow-up |
| `user.id` | Dapat null untuk RAG dasar pada eksperimen; request aplikasi membawa identitas server |

PreparedAnswer berisi `chunks`, `systemInstruction`, `prompt`, dan `adaptive` opsional/null. Chunk memuat ID, material/sesi/halaman/indeks, content, similarity, dan nama sumber. API internal dapat membawa data profil lebih lengkap dalam adaptive; schema Zod Next.js mempertahankan subset yang digunakan UI dan membuang field tidak dideklarasikan. Jangan menganggap seluruh konteks prompt tersimpan pada metadata pesan.

GenerateRequest mengirim `systemInstruction` dan `prompt` nonkosong yang dihasilkan persiapan. Python memakai snake_case secara internal dan alias JSON camelCase melalui ContractModel.

### 7.2 NDJSON internal

Setiap baris adalah satu objek JSON, berbeda dari SSE browser:

```json
{"type":"progress","label":"Sedang menyusun konteks jawaban"}
{"type":"prepared","data":{"chunks":[],"systemInstruction":"...","prompt":"...","adaptive":null}}
```

Generasi:

```json
{"type":"text","text":"Potongan jawaban"}
{"type":"done"}
```

Kegagalan menghasilkan `{ "type": "error", "error": "..." }`. Prepare berakhir pada `prepared`/`error`; generasi berakhir pada `done`/`error`. Client internal menolak stream yang berakhir tanpa hasil terminal yang semestinya.

### 7.3 Assessment internal

Operation yang diterima: `practice-current`, `practice-accept`, `practice-dismiss`, `practice-answer`, `practice-hint`, dan `study`. Kontrak `StudentContext` membawa `studentId`, `courseId`, serta field operasi seperti practice/request/option/chat/message ID.

`study` menerima `chatSessionId` dan `messageId`, memverifikasi pesan AI tersimpan dengan sumber dan metadata adaptif pada chat milik mahasiswa/course, lalu memperbarui progres. Respons `{ "recorded": true/false }`. Timestamp datetime pada respons Python diserialisasi sebagai ISO dengan offset UTC agar tidak dibaca sebagai waktu lokal browser.

## 8. Referensi implementasi

- [Route Handlers](../src/app/api/), [schema validasi](../src/lib/schemas/).
- [Assessment request LMS](../src/lib/assessment/lms-request.ts), [proxy latihan](../src/lib/assessment/python-client.ts).
- [Tutor service](../src/lib/tutor-ai/service.ts), [client RAG](../src/lib/rag/python-client.ts).
- [Kontrak Pydantic](../services/rag/src/tutor_rag/contracts/rag.py), [router RAG](../services/rag/src/tutor_rag/api/routes.py), [router latihan](../services/rag/src/tutor_rag/api/assessment.py).
