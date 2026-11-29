from contextlib import nullcontext
from unittest import TestCase
from unittest.mock import Mock, patch

from tutor_rag.learning.practice import PracticeService


class Result:
    def __init__(self, row=None):
        self.row = row

    def fetchone(self):
        return self.row


class Connection:
    def __init__(self):
        self.calls = []

    def transaction(self):
        return nullcontext()

    def execute(self, query, params):
        self.calls.append((query, params))
        if "FROM practice_event" in query:
            return Result()
        if "FROM student_indicator_profile" in query:
            return Result({
                "id": "profile", "initialScore": 0, "initialStatus": "NEEDS_REINFORCEMENT",
                "currentScore": 0.0, "evidenceCount": 1,
            })
        return Result()


class PracticeScoringTests(TestCase):
    def test_pretest_check_is_reused_only_within_one_request_service(self):
        connection = Mock()
        first = PracticeService(connection, "student", "course", Mock())
        first.assessment.require_access = Mock()
        first.assessment.attempt = Mock(return_value={"status": "SUBMITTED"})
        first.require_pretest()
        first.require_pretest()
        first.assessment.require_access.assert_called_once()
        first.assessment.attempt.assert_called_once()
        second = PracticeService(connection, "student", "course", Mock())
        self.assertFalse(second._pretest_checked)

    def test_current_can_reuse_owned_row_without_exposing_answer_key(self):
        connection = Mock()
        connection.execute.return_value.fetchall.return_value = []
        service = PracticeService(connection, "student", "course", Mock())
        service.owned = Mock()
        result = service.current("practice", {
            "id": "practice", "status": "ACTIVE", "hintCount": 0, "answerCount": 0,
            "indicatorCode": "RPL-I01", "concept": "RPL", "questionSnapshot": {
                "code": "Q1", "question": "Soal", "correctOption": "A",
                "explanation": "Private", "options": {
                    "A": "benar", "B": "salah", "C": "lain", "D": "lainnya",
                },
            },
        })
        service.owned.assert_not_called()
        self.assertEqual(result["question"], "Soal")
        self.assertNotIn("questionSnapshot", result)
        self.assertNotIn("correctOption", result)
        self.assertNotIn("explanation", result)

    def score_answer(self, hint_count, answer_count=0, selected_option="A"):
        connection = Connection()
        service = PracticeService(connection, "student", "course", Mock())
        service.owned = Mock(return_value={
            "status": "ACTIVE", "hintCount": hint_count, "answerCount": answer_count,
            "indicatorId": "indicator", "questionSnapshot": {
                "options": {"A": "benar", "B": "salah", "C": "lain", "D": "lainnya"},
                "correctOption": "A",
            },
        })
        service.current = Mock(return_value={})
        service.assessment.configuration = Mock(return_value={
            "emaAlpha": 0.3, "developingThreshold": 0.5, "readyThreshold": 0.8,
        })
        with patch("tutor_rag.learning.practice.record_study"):
            service.interact("practice", "request", "ANSWER", selected_option)
        return connection.calls

    def test_first_correct_answer_with_hint_updates_ema_by_half_credit(self):
        calls = self.score_answer(hint_count=1)
        profile_update = next(params for query, params in calls
                              if "UPDATE student_indicator_profile" in query)
        event = next(params for query, params in calls
                     if "INSERT INTO practice_event" in query)

        self.assertAlmostEqual(profile_update[0], 0.15)
        self.assertFalse(event[6])  # Dibantu, walaupun skor diperbarui.
        self.assertEqual(event[8], 0.0)
        self.assertAlmostEqual(event[9], 0.15)

    def test_first_correct_answer_without_hint_gets_full_credit(self):
        calls = self.score_answer(hint_count=0)
        profile_update = next(params for query, params in calls
                              if "UPDATE student_indicator_profile" in query)
        event = next(params for query, params in calls
                     if "INSERT INTO practice_event" in query)

        self.assertAlmostEqual(profile_update[0], 0.3)
        self.assertTrue(event[6])

    def test_first_wrong_answer_with_hint_gets_zero(self):
        calls = self.score_answer(hint_count=1, selected_option="B")
        profile_update = next(params for query, params in calls
                              if "UPDATE student_indicator_profile" in query)
        event = next(params for query, params in calls
                     if "INSERT INTO practice_event" in query)

        self.assertEqual(profile_update[0], 0.0)
        self.assertFalse(event[6])
        self.assertEqual(event[9], 0.0)

    def test_retry_on_same_question_does_not_update_ema_again(self):
        calls = self.score_answer(hint_count=1, answer_count=1)

        self.assertFalse(any("UPDATE student_indicator_profile" in query
                             for query, _ in calls))

    def test_offer_uses_unused_question_without_two_card_cap(self):
        connection = Connection()
        service = PracticeService(connection, "student", "course", Mock())
        service.require_pretest = Mock()
        original_execute = connection.execute
        question_queries = []

        def execute(query, params):
            if "FROM ai_chat_session" in query:
                return Result({"id": "chat"})
            if "status IN ('OFFERED','ACTIVE')" in query:
                return Result()
            if "FROM question_bank_item" in query:
                question_queries.append(query)
                return Result({
                    "id": "extra-question", "options": {
                        "A": "a", "B": "b", "C": "c", "D": "d",
                    }, "correctOption": "A",
                })
            return original_execute(query, params)

        connection.execute = execute
        practice_id = service.offer("indicator", "chat")
        self.assertIsNotNone(practice_id)
        self.assertIn("NOT EXISTS", question_queries[0])
        self.assertIn('ORDER BY q."practiceNumber",q.code', question_queries[0])


class HintGuidanceTests(TestCase):
    def generate_hint(self, generated, *, has_material=True):
        connection = Mock()
        connection.execute.side_effect = [
            Mock(fetchone=Mock(return_value={
                "description": "Mengenali proses pengembangan",
                "courseSessionId": "session",
            })),
            Mock(fetchall=Mock(return_value=[{"id": "material"}] if has_material else [])),
        ]
        service = PracticeService(connection, "student", "course", Mock())
        row = {
            "indicatorId": "indicator",
            "concept": "Pengembangan perangkat lunak",
            "questionSnapshot": {
                "question": "Pendekatan mana yang digunakan?",
                "options": {"A": "Incremental", "B": "Waterfall"},
                "correctOption": "A",
                "explanation": "Pekerjaan dibagi menjadi bagian kecil dan dievaluasi bertahap.",
            },
        }
        chunk = Mock()
        chunk.material_title = "Materi RPL"
        chunk.file_name = "materi.pdf"
        chunk.session_title = "Minggu 2"
        chunk.page_number = 2
        chunk.content = "Pekerjaan dapat dibagi menjadi bagian kecil untuk evaluasi bertahap."
        chunk.model_dump.return_value = {"fileName": "materi.pdf", "pageNumber": 2}
        with (
            patch("tutor_rag.learning.practice.GeminiProvider") as provider_class,
            patch("tutor_rag.learning.practice.ChunkRepository") as repository_class,
        ):
            provider = provider_class.return_value
            provider.generate.return_value = generated
            repository_class.return_value.retrieve.return_value = [chunk]
            hint, sources = service.guidance(row)
            provider.generate.assert_called_once()
            provider.generate_structured.assert_not_called()
            if has_material:
                provider.embed_question.assert_called_once()
                self.embedding_query = provider.embed_question.call_args.args[0]
                repository_class.return_value.retrieve.assert_called_once()
            else:
                provider.embed_question.assert_not_called()
                repository_class.return_value.retrieve.assert_not_called()
            request = provider.generate.call_args.args[0]
        return hint, sources, request

    def test_hint_uses_one_llm_response_with_question_answer_and_explanation(self):
        response = (
            "Beberapa pendekatan membagi pekerjaan dan melibatkan pengguna pada waktu "
            "berbeda. Bandingkan tujuan hasil sementara serta cara evaluasinya."
        )
        hint, sources, request = self.generate_hint(response)
        self.assertEqual(hint, response)
        self.assertEqual(sources, [{"fileName": "materi.pdf", "pageNumber": 2}])
        self.assertIn("Pendekatan mana yang digunakan?", request.prompt)
        self.assertIn("A. Incremental", request.prompt)
        self.assertIn("Kunci internal: A. Incremental", request.prompt)
        self.assertIn("Pembahasan bank soal:", request.prompt)
        self.assertIn("Pekerjaan dapat dibagi menjadi bagian kecil", request.prompt)
        self.assertIn("A. Incremental", self.embedding_query)
        self.assertIn("B. Waterfall", self.embedding_query)
        self.assertIn("satu paragraf alami", request.system_instruction)
        self.assertIn("beberapa pilihan secara setara", request.system_instruction)
        self.assertNotIn("Tulis tepat dua butir", request.system_instruction)
        self.assertIn(
            "Contoh gaya untuk soal tentang model pengembangan", request.system_instruction
        )

    def test_hint_response_is_returned_without_filtering(self):
        response = "Incremental adalah jawabannya."
        hint, _, _ = self.generate_hint(response)
        self.assertEqual(hint, response)

    def test_without_material_uses_bank_explanation_in_one_generation(self):
        hint, sources, request = self.generate_hint("Petunjuk singkat.", has_material=False)
        self.assertEqual(hint, "Petunjuk singkat.")
        self.assertEqual(sources, [])
        self.assertIn("Pembahasan bank soal:", request.prompt)
        self.assertIn("Potongan materi hasil pencarian:\nTidak tersedia.", request.prompt)
