from typing import Any
from uuid import uuid4

from fastapi import HTTPException
from psycopg import Connection
from psycopg.types.json import Jsonb

from tutor_rag.assessment.scoring import has_four_options
from tutor_rag.assessment.service import AssessmentService
from tutor_rag.contracts.rag import GenerateRequest
from tutor_rag.core.config import CHUNK_SIZE, Settings
from tutor_rag.infrastructure.gemini import GeminiProvider
from tutor_rag.learning.profile import operational_status
from tutor_rag.learning.progress import learner_progress
from tutor_rag.rag.prompting import build_context
from tutor_rag.repositories.chunks import ChunkRepository


def record_study(connection: Connection[dict[str, Any]], student_id: str, course_id: str) -> None:
    # Python tetap menghitung tahap adaptif; LMS hanya membaca snapshot hasilnya.
    with connection.transaction():
        # Kunci baris dahulu; dua respons serentak tidak saling menimpa snapshot.
        connection.execute(
            'INSERT INTO student_learning_progress ("studentId","courseId") '
            'VALUES (%s,%s) ON CONFLICT ("studentId","courseId") '
            'DO UPDATE SET "lastStudiedAt"=NOW()',
            (student_id, course_id),
        )
        config = connection.execute(
            'SELECT "developingThreshold" FROM course_learning_config WHERE "courseId"=%s',
            (course_id,),
        ).fetchone()
        snapshot = learner_progress(
            connection, student_id, course_id, config["developingThreshold"]
        ) if config else None
        connection.execute(
            'UPDATE student_learning_progress SET "progressSnapshot"=%s '
            'WHERE "studentId"=%s AND "courseId"=%s',
            (Jsonb(snapshot), student_id, course_id),
        )


def practice_result(correct: bool, hinted: bool) -> float:
    if not correct:
        return 0.0
    return 0.5 if hinted else 1.0


class PracticeService:
    def __init__(
        self,
        connection: Connection[dict[str, Any]],
        student_id: str,
        course_id: str,
        settings: Settings,
    ):
        self.connection = connection
        self.student_id = student_id
        self.course_id = course_id
        self.settings = settings
        self.assessment = AssessmentService(connection, student_id, course_id)
        self._pretest_checked = False

    def require_pretest(self) -> None:
        if self._pretest_checked:
            return
        self.assessment.require_access()
        pretest = self.assessment.attempt()
        if not pretest or pretest["status"] != "SUBMITTED":
            raise HTTPException(409, "Selesaikan pre-test sebelum belajar dan berlatih.")
        self._pretest_checked = True

    def offer(self, indicator_id: str, chat_session_id: str) -> str | None:
        self.require_pretest()
        with self.connection.transaction():
            # Serialisasi pemilihan soal lintas chat agar satu soal tidak ditawarkan ganda.
            self.connection.execute(
                "SELECT pg_advisory_xact_lock(hashtext(%s))",
                (f"practice:{self.student_id}:{self.course_id}",),
            )
            chat = self.connection.execute(
                'SELECT id FROM ai_chat_session WHERE id=%s AND "userId"=%s AND "courseId"=%s',
                (chat_session_id, self.student_id, self.course_id),
            ).fetchone()
            if not chat:
                raise HTTPException(404, "Chat tidak ditemukan.")
            existing = self.connection.execute(
                'SELECT id FROM practice_session WHERE "studentId"=%s AND "courseId"=%s '
                "AND \"indicatorId\"=%s AND status IN ('OFFERED','ACTIVE') "
                'ORDER BY "createdAt" LIMIT 1',
                (self.student_id, self.course_id, indicator_id),
            ).fetchone()
            if existing:
                return existing["id"]
            question = self.connection.execute(
                'SELECT q.* FROM question_bank_item q WHERE q."courseId"=%s '
                "AND q.\"indicatorId\"=%s AND q.kind='PRACTICE' AND NOT EXISTS "
                '(SELECT 1 FROM practice_session p WHERE p."studentId"=%s '
                'AND p."courseId"=%s AND p."questionId"=q.id) '
                'ORDER BY q."practiceNumber",q.code LIMIT 1',
                (self.course_id, indicator_id, self.student_id, self.course_id),
            ).fetchone()
            if not question:
                # Kartu lama yang dihentikan dapat dilanjutkan tanpa soal baru.
                # Jawaban ulang tetap tidak dihitung sebagai bukti mandiri.
                ignored = self.connection.execute(
                    'SELECT id,"answerCount","hintCount" FROM practice_session '
                    'WHERE "studentId"=%s AND "courseId"=%s '
                    'AND "indicatorId"=%s AND status=\'DISMISSED\' '
                    'ORDER BY CASE WHEN "firstAnsweredAt" IS NULL THEN 0 ELSE 1 END,'
                    '"createdAt" LIMIT 1 FOR UPDATE',
                    (self.student_id, self.course_id, indicator_id),
                ).fetchone()
                if not ignored:
                    return None
                self.connection.execute(
                    'UPDATE practice_session SET status=%s,"chatSessionId"=%s,'
                    '"updatedAt"=NOW() WHERE id=%s',
                    (
                        "ACTIVE" if ignored["answerCount"] or ignored["hintCount"] else "OFFERED",
                        chat_session_id, ignored["id"],
                    ),
                )
                return ignored["id"]
            if not has_four_options(question):
                raise HTTPException(
                    409, "Paket soal lama perlu diperbarui menjadi empat opsi A-D."
                )
            practice_id = str(uuid4())
            # Snapshot privat menjaga soal/kunci stabil jika dataset diimpor kembali.
            self.connection.execute(
                'INSERT INTO practice_session (id,"studentId","courseId","chatSessionId",'
                '"indicatorId","questionId","questionSnapshot") VALUES (%s,%s,%s,%s,%s,%s,%s)',
                (
                    practice_id,
                    self.student_id,
                    self.course_id,
                    chat_session_id,
                    indicator_id,
                    question["id"],
                    Jsonb(question),
                ),
            )
            return practice_id

    def owned(self, practice_id: str, *, locked: bool = False) -> dict:
        self.require_pretest()
        row = self.connection.execute(
            'SELECT p.*,i.code AS "indicatorCode",c.name AS concept FROM practice_session p '
            'JOIN domain_indicator i ON i.id=p."indicatorId" '
            'JOIN domain_concept c ON c.id=i."conceptId" '
            'WHERE p.id=%s AND p."studentId"=%s AND p."courseId"=%s'
            + (" FOR UPDATE OF p" if locked else ""),
            (practice_id, self.student_id, self.course_id),
        ).fetchone()
        if not row:
            raise HTTPException(404, "Latihan tidak ditemukan.")
        return row

    def current(self, practice_id: str, row: dict | None = None) -> dict:
        row = row if row is not None else self.owned(practice_id)
        snapshot = row["questionSnapshot"]
        if not has_four_options(snapshot):
            raise HTTPException(
                409, "Paket soal lama perlu diperbarui menjadi empat opsi A-D."
            )
        # Field publik disusun eksplisit; snapshot, kunci, dan penjelasan salah tidak bocor.
        result = {
            key: row[key]
            for key in ["id", "status", "hintCount", "answerCount", "indicatorCode", "concept"]
        }
        result["code"] = snapshot["code"]
        opened = row["status"] in ("ACTIVE", "COMPLETED") or row["answerCount"] or row["hintCount"]
        result["question"] = snapshot["question"] if opened else None
        result["options"] = snapshot["options"] if opened else None
        result["events"] = self.connection.execute(
            'SELECT id,kind,"selectedOption","isCorrect",independent,"hintCount",'
            '"scoreBefore","scoreAfter",feedback,sources,"createdAt" '
            'FROM practice_event WHERE "practiceSessionId"=%s ORDER BY "createdAt",id',
            (practice_id,),
        ).fetchall()
        return result

    def change_status(self, practice_id: str, status: str) -> dict:
        with self.connection.transaction():
            row = self.owned(practice_id, locked=True)
            may_finish = (
                status == "DISMISSED"
                and row["status"] == "ACTIVE"
                and (row["answerCount"] > 0 or row["hintCount"] > 0)
            )
            if row["status"] == "OFFERED" or may_finish:
                self.connection.execute(
                    'UPDATE practice_session SET status=%s,"updatedAt"=NOW() WHERE id=%s',
                    (status, practice_id),
                )
                row["status"] = status
        return self.current(practice_id, row)

    def guidance(self, row: dict) -> tuple[str, list[dict]]:
        context = self.connection.execute(
            'SELECT i.description,t."courseSessionId" FROM domain_indicator i '
            'JOIN domain_topic t ON t.id=i."topicId" WHERE i.id=%s AND i."courseId"=%s',
            (row["indicatorId"], self.course_id),
        ).fetchone()
        if not context:
            raise HTTPException(409, "Indikator latihan tidak ditemukan.")
        materials = self.connection.execute(
            'SELECT id FROM material WHERE "courseSessionId"=%s AND "isActive"=true '
            'AND "processingStatus"=\'ready\' AND "isProcessed"=true',
            (context["courseSessionId"],),
        ).fetchall()
        snapshot = row["questionSnapshot"]
        options = snapshot["options"]
        option_context = "\n".join(f"{letter}. {text}" for letter, text in options.items())
        provider = GeminiProvider(self.settings)
        chunks = (
            ChunkRepository(self.settings).retrieve(
                self.course_id,
                [material["id"] for material in materials],
                provider.embed_question(
                    f"{snapshot['question']}\nPilihan:\n{option_context}\n"
                    f"{row['concept']}: {context['description']}"
                ),
            )
            if materials else []
        )
        source_context = build_context(chunks, max_content_chars=CHUNK_SIZE) if chunks else ""
        instruction = (
            "Anda tutor yang memberi satu petunjuk singkat untuk soal pilihan ganda. "
            "Soal, opsi, kunci, pembahasan, dan potongan materi hasil pencarian "
            "disediakan sebagai konteks internal. Kunci dan pembahasan membantu Anda "
            "mengetahui jawaban yang harus disembunyikan; jangan merangkum pembahasan "
            "menjadi definisi jawaban. Beri kerangka konsep atau kriteria perbandingan "
            "yang berlaku untuk beberapa pilihan secara setara. Jangan menamai, "
            "mendefinisikan, atau menjelaskan ciri khas hanya satu pilihan, terutama "
            "pilihan benar. Jangan menyebut huruf opsi, sinonim jawaban, atau "
            "menyingkirkan pilihan tertentu. Jika potongan materi kosong, gunakan "
            "pembahasan bank soal hanya untuk memahami topiknya. Jangan meminta "
            "mahasiswa membaca atau mengingat materi. Tulis satu paragraf alami "
            "berisi 2-3 kalimat, tanpa daftar, judul, atau label, maksimal 60 kata. "
            "Contoh gaya untuk soal tentang model pengembangan: Beberapa model "
            "sama-sama melibatkan pengguna, tetapi berbeda dalam tujuan artefak "
            "yang dibuat dan waktu memperoleh umpan balik. Bandingkan aspek tersebut "
            "pada setiap pilihan dengan situasi dalam soal. Jangan menyalin contoh."
        )
        feedback = provider.generate(GenerateRequest(
            system_instruction=instruction,
            prompt=f"Soal latihan: {snapshot['question']}\n"
            f"Pilihan:\n{option_context}\n"
            f"Indikator: {context['description']}\n"
            f"Konsep: {row['concept']}\n"
            f"Kunci internal: {snapshot['correctOption']}. "
            f"{options[snapshot['correctOption']]}\n"
            f"Pembahasan bank soal: {snapshot.get('explanation', '')}\n"
            f"Potongan materi hasil pencarian:\n{source_context or 'Tidak tersedia.'}",
        ))
        sources = [chunk.model_dump(by_alias=True, exclude={"content"}) for chunk in chunks]
        return feedback, sources

    def interact(
        self, practice_id: str, request_id: str, kind: str, selected_option: str | None = None
    ) -> dict:
        with self.connection.transaction():
            row = self.owned(practice_id, locked=True)
            if not has_four_options(row["questionSnapshot"]):
                raise HTTPException(
                    409, "Paket soal lama perlu diperbarui menjadi empat opsi A-D."
                )
            duplicate = self.connection.execute(
                'SELECT id FROM practice_event WHERE "practiceSessionId"=%s AND "requestId"=%s',
                (practice_id, request_id),
            ).fetchone()
            if duplicate:
                return self.current(practice_id, row)
            if row["status"] != "ACTIVE":
                raise HTTPException(
                    409,
                    "Terima tawaran latihan terlebih dahulu; latihan selesai tidak dapat diubah.",
                )
            independent = False
            correct = None
            before = after = alpha = None
            hints = row["hintCount"]
            sources: list[dict] = []
            if kind == "HINT":
                if hints >= 1:
                    raise HTTPException(
                        409, "Satu petunjuk sudah digunakan. Coba jawab atau lanjut ke materi."
                    )
                hints += 1
                feedback, sources = self.guidance(row)
                self.connection.execute(
                    'UPDATE practice_session SET "hintCount"=%s,"updatedAt"=NOW() WHERE id=%s',
                    (hints, practice_id),
                )
                row["hintCount"] = hints
            else:
                if selected_option not in row["questionSnapshot"]["options"]:
                    raise HTTPException(422, "Pilihan tidak tersedia pada soal ini.")
                # Satu soal memberi satu bukti: benar dengan petunjuk bernilai setengah.
                independent = row["answerCount"] == 0 and hints == 0
                correct = selected_option == row["questionSnapshot"]["correctOption"]
                if row["answerCount"] == 0:
                    config = self.assessment.configuration()
                    assert config is not None
                    profile = self.connection.execute(
                        'SELECT * FROM student_indicator_profile WHERE "studentId"=%s '
                        'AND "courseId"=%s AND "indicatorId"=%s FOR UPDATE',
                        (self.student_id, self.course_id, row["indicatorId"]),
                    ).fetchone()
                    if not profile:
                        raise HTTPException(409, "Profil awal belum terbentuk.")
                    before, alpha = profile["currentScore"], config["emaAlpha"]
                    result = practice_result(correct, hints > 0)
                    after = (1 - alpha) * before + alpha * result
                    status = operational_status(
                        {
                            **profile,
                            "currentScore": after,
                            "evidenceCount": profile["evidenceCount"] + 1,
                        },
                        config,
                    )
                    self.connection.execute(
                        'UPDATE student_indicator_profile SET "currentScore"=%s,'
                        '"currentStatus"=%s,"evidenceCount"="evidenceCount"+1,'
                        '"updatedAt"=NOW() WHERE id=%s',
                        (after, status, profile["id"]),
                    )
                self.connection.execute(
                    'UPDATE practice_session SET "answerCount"="answerCount"+1,'
                    '"firstAnsweredAt"=COALESCE("firstAnsweredAt",NOW()),'
                    'status=%s,"updatedAt"=NOW() WHERE id=%s',
                    ("COMPLETED" if correct else "ACTIVE", practice_id),
                )
                row["answerCount"] += 1
                row["status"] = "COMPLETED" if correct else "ACTIVE"
                # Penilaian kartu selesai tanpa menunggu LLM. Pembahasan jawaban
                # diberikan oleh balasan Tutor AI berikutnya di luar transaksi ini.
                feedback = "Jawaban tepat." if correct else "Jawaban belum tepat."
            self.connection.execute(
                'INSERT INTO practice_event (id,"practiceSessionId","requestId",kind,'
                '"selectedOption","isCorrect",independent,"hintCount","scoreBefore",'
                '"scoreAfter","emaAlpha",feedback,sources) '
                "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                (
                    str(uuid4()),
                    practice_id,
                    request_id,
                    kind,
                    selected_option,
                    correct,
                    independent,
                    hints,
                    before,
                    after,
                    alpha,
                    feedback,
                    Jsonb(sources),
                ),
            )
            record_study(self.connection, self.student_id, self.course_id)
        return self.current(practice_id, row)
