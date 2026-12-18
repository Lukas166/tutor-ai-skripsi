# Frontend, navigasi, dan interaksi

[Indeks](README.md) · [Arsitektur](architecture.md) · [API](api.md) · [Assessment](domain-assessment.md)

## 1. Teknologi dan susunan

Frontend memakai Next.js App Router, React, TypeScript, Tailwind CSS 4, serta komponen shadcn/Radix pada `src/components/ui`. Halaman berada di `src/app`, layanan database server pada `src/lib`, dan komponen interaktif menggunakan state/hook React. Tidak ada state manager global terpisah yang diwajibkan oleh alur tutor.

Layout utama ada pada [app/layout.tsx](../src/app/layout.tsx), stylesheet global pada [globals.css](../src/app/globals.css), dan sidebar panel pada [panel-sidebar.tsx](../src/components/panel-sidebar.tsx). Form memakai kombinasi React Hook Form, Zod, dan komponen UI; pesan status/toast menggunakan Sonner. Gambar cover course diatur melalui [course-cover.ts](../src/lib/course-cover.ts).

## 2. Navigasi berdasarkan role

| Halaman | Pengguna dan fungsi |
| --- | --- |
| `/` | Redirect ke `/login` melalui konfigurasi Next.js |
| `/login` | Form login email/password Better Auth |
| `/dashboard` | Pengarah dashboard sesuai role |
| `/admin` | Ringkasan administratif |
| `/admin/users` | Manajemen pengguna |
| `/admin/courses` dan `/admin/courses/{id}` | Course, pengampu, peserta, sesi, materi |
| `/admin/assessments` | Ringkasan nilai PRE/POST mahasiswa |
| `/dosen` | Dashboard dosen |
| `/dosen/courses`, `/dosen/courses/create`, `/dosen/courses/{id}` | Course pengampu, peserta, sesi dan materi |
| `/mahasiswa` | Dashboard mahasiswa |
| `/mahasiswa/profile` | Profil akun |
| `/mahasiswa/courses` dan `/mahasiswa/courses/{id}` | Course/enrollment, materi, serta CTA pembelajaran |
| `/mahasiswa/courses/{id}/student-profile` | Profil kemampuan dan progres belajar |
| `/mahasiswa/courses/{id}/pretest` | Pengerjaan PRE |
| `/mahasiswa/courses/{id}/posttest` | Pengerjaan POST |
| `/mahasiswa/courses/{id}/posttest/result` | Hasil/perbandingan |
| `/mahasiswa/courses/{id}/posttest/review` | Ulasan POST |
| `/courses/{courseId}/tutor` | Tutor layar penuh |
| `/courses/{courseId}/tutor/{sessionId}` | Tutor dengan chat tertentu |

Alias tutor di bawah `/mahasiswa/courses/{id}/tutor` diarahkan ke halaman layar penuh `/courses/...`. URL `pretest/result` dan halaman `pretest/review` mengarahkan ke profil belajar pada implementasi halaman sekarang. API review PRE sendiri tetap menolak 403.

Proxy role mengatur navigasi panel/login, sedangkan API memeriksa hak akses lagi. Komponen client dan tombol tersembunyi bukan mekanisme otorisasi; request langsung tetap harus lolos service server.

## 3. Halaman tutor

[TutorAiChatPage](../src/components/tutor/tutor-ai-chat-page.tsx) menyusun sidebar sesi, pesan, input, kontrol materi, panel progres, shortcut posttest, dan kartu latihan. Halaman ini berada di luar layout panel mahasiswa sehingga area percakapan dapat memakai layar penuh.

| Komponen/hook | Tugas |
| --- | --- |
| `hooks/use-tutor-chat.ts` | Overview, load/refresh chat, pembuatan sesi, stream pesan, rename/hapus, dan perubahan konteks |
| `tutor-chat-sidebar.tsx` | Daftar sesi percakapan dan tindakan sesi |
| `tutor-chat-messages.tsx` | Render pesan/Markdown, sumber, status pending, serta pembacaan suara |
| `tutor-chat-input.tsx` | Input teks dan kontrol kirim/rekam |
| `tutor-chat-context-dialog.tsx` | Pemilihan PDF siap yang menjadi konteks awal |
| `tutor-learning-progress-dialog.tsx` | Penjelasan tahap belajar per indikator |
| `tutor-practice-card.tsx` | Tawaran/soal, pilihan A–D, hint, hasil, dan retry |
| `tutor-posttest-shortcut.tsx` | Akses posttest berdasarkan status server |
| `hooks/use-tutor-speech.ts` | MediaRecorder, visualisasi input audio, transkripsi, dan cleanup |

### 3.1 Pemuatan dan sesi

Overview mengambil course/user, PDF siap, daftar chat, `pretestRequired`, welcome session/pending, dan status POST. Welcome otomatis dibuat setelah profil awal tersedia. Placeholder pesan dapat kosong sambil menyimpan `pending`/`progressLabel`; UI tidak boleh menganggapnya sebagai jawaban final.

Hook memisahkan state overview, chat aktif, status loading/sending, rename/delete, penyimpanan konteks, dan label progres. Ref request ID digunakan agar respons load chat lama tidak menimpa pilihan sesi yang lebih baru. Refresh polling pending menunggu request refresh sebelumnya selesai sehingga respons lambat tidak terus dibuang.

Saat mengirim pesan, UI memakai AbortController dan mencegah perpindahan chat tertentu selama proses berjalan. Teks stream muncul bertahap; metadata akhir menghubungkan tampilan dengan ID server/sumber. Jika stream gagal, refresh server diperlukan untuk melihat keadaan yang benar-benar tersimpan.

### 3.2 Materi dan sumber

Dialog konteks menampilkan PDF aktif/ready yang mempunyai chunk. Pilihan disimpan per chat. Untuk tindakan adaptif tertentu, Python memilih PDF sesi indikator di luar pilihan awal; UI pilihan konteks tidak boleh dijelaskan sebagai filter mutlak seluruh tindakan tutor. Detail ada di [RAG](rag.md).

Pesan dapat menampilkan sumber beserta file/halaman/snippet dan similarity. Link PDF memakai API file dengan pemeriksaan akses. Sumber menunjukkan konteks retrieval, bukan sertifikasi otomatis kebenaran semua kalimat model.

### 3.3 Render jawaban

Komponen pesan memakai `react-markdown`, GFM, math/KaTeX, line breaks, dan pengolahan konten yang tersedia dalam komponen. Tabel, blok kode, serta rumus dipertahankan untuk keterbacaan. Pengaturan rendering ada pada source komponen pesan; jangan menganggap teks LLM sebagai HTML tepercaya hanya karena sumber berasal dari aplikasi.

Kontrak tutor yang aktif hanya `responseMode=chat`. File model/avatar pada `public/modelavatar`, screenshot lama, dan paket React Three Fiber/Three.js/ElevenLabs masih ada, tetapi tidak membentuk mode avatar aktif sekarang. Gambar profil UI `Avatar` adalah komponen identitas pengguna, berbeda dari tutor avatar 3D.

## 4. Interaksi suara

### 4.1 Input audio

Hook suara meminta akses mikrofon, memilih format MediaRecorder yang didukung dari WebM/Opus, WebM, MP4, atau Ogg, merekam potongan audio, dan menampilkan level melalui AudioContext/AnalyserNode. Setelah berhenti, audio dikirim sebagai multipart ke `/api/courses/{courseId}/tutor/transcribe`.

Next.js memanggil Groq dan mengembalikan teks untuk input chat. API membatasi 25 MiB. Fitur bergantung pada izin mikrofon, dukungan MediaRecorder, format browser, akses API, dan `GROQ_API_KEY`. Hook menghentikan track dan melepaskan audio context saat cleanup.

### 4.2 Pembacaan jawaban

`tutor-chat-messages.tsx` menggunakan `window.speechSynthesis` dan `SpeechSynthesisUtterance`. Teks disiapkan untuk dibacakan, bahasa dideteksi, lalu voice dipilih dari daftar browser. Jika daftar voice belum siap, komponen menunggu event `voiceschanged` dengan batas tunggu.

Kualitas/tersedianya suara ditentukan browser/OS. Alur ini tidak memerlukan ElevenLabs API key dan tidak menyimpan file audio hasil TTS ke database. Variabel ElevenLabs di `.env.example` merupakan sisa konfigurasi yang tidak dibaca oleh alur tutor aktif.

## 5. Assessment dan profil

| Komponen | Fungsi |
| --- | --- |
| `assessment-page.tsx` | Panduan/mulai, satu soal aktif, navigasi, autosave, timer, finalisasi |
| `assessment-guide.tsx` | Instruksi sebelum tes |
| `student-profile-page.tsx` | Baseline/EMA indikator, ringkasan materi dan progres |
| `learning-results.tsx` | Perbandingan nilai PRE/POST |
| `assessment-review-page.tsx` | Ulasan sesuai izin API |
| `course-assessment-card.tsx` | CTA/status pada course |
| `status-labels.ts` dan `types.ts` | Label tampilan dan kontrak helper request |

Autosave diserialisasi dengan antrean Promise. Pilihan yang belum terkonfirmasi disimpan lokal menggunakan ID attempt dan dicoba simpan kembali saat pemuatan. Timer lokal membantu UX; server tetap menolak save sesudah 15 menit dari `startedAt`.

Submit menunggu alur penyimpanan yang ditangani komponen. Saat tenggat habis, jawaban kosong dinilai salah oleh server. Hasil PRE mengarah ke profil belajar, sedangkan hasil POST mengarah ke perbandingan. Tidak ada ulasan soal PRE yang dibuka dari API saat ini.

## 6. Kartu latihan dan feedback

Kartu memuat state melalui operasi `practice-current`, lalu menerima/melewati/menjawab/meminta hint melalui API learning. UI mengunci input chat ketika kartu ACTIVE belum memiliki jawaban pertama, termasuk setelah hint. Ada satu hint per sesi.

Next.js menyediakan `answerKey` ketika ACTIVE/COMPLETED sehingga UI dapat menampilkan hasil optimistis saat jawaban dikirim. Hasil lokal ditandai gagal bila request tidak terkonfirmasi; server Python tetap acuan hasil/EMA. Kunci latihan aktif dapat dilihat melalui payload browser dan bukan mekanisme penilaian tertutup.

Setelah jawaban sukses, kartu memicu pemuatan pembahasan tutor. Pembahasan LLM datang terpisah dari hasil penilaian. Request ID disimpan per operasi/pilihan dalam ref komponen untuk retry gagal; refresh membuat instance baru sehingga tidak menjamin ID retry tetap sama.

## 7. Pemeriksaan manual UI

| Area | Pemeriksaan yang relevan |
| --- | --- |
| Role | Login masing-masing role, redirect panel dan penolakan API role lain |
| LMS | Buat course/sesi, enrollment, aktif/nonaktif materi, lihat PDF |
| Tutor | Welcome, chat baru/rename/hapus, konteks, SSE, stop request, refresh pending |
| Sumber | File/halaman benar, PDF berizin terbuka, materi tidak siap tidak dipilih |
| Latihan | Terima/lewati, input terkunci, satu hint, salah/ulang/benar, follow-up |
| Assessment | Draf refresh, save gagal, timer, submit ulang, POST gate, perbandingan |
| Suara | Izin mikrofon ditolak/diterima, format recorder, transkripsi, voice browser |
| Layout | Sidebar/dialog pada mobile dan desktop, tabel/kode/rumus panjang |

Pemeriksaan ini merupakan panduan verifikasi, bukan klaim seluruh skenario sudah dijalankan dalam pembaruan dokumentasi ini.
