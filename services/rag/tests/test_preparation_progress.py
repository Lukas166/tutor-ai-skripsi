import json
from threading import Event
from unittest import TestCase
from unittest.mock import Mock, patch

from tutor_rag.api.routes import preparation_events
from tutor_rag.contracts.rag import PreparedAnswer, PrepareRequest
from tutor_rag.rag.pipeline import RagPipeline


class PreparationProgressTests(TestCase):
    def test_embedding_includes_selected_indicator_and_student_search_intent(self):
        request = PrepareRequest.model_validate({
            "course": {"id": "course", "title": "RPL"},
            "user": {"id": "student", "role": "mahasiswa"},
            "question": "Berikan contoh penggunaannya", "selectedMaterialIds": ["material"],
            "activeMaterials": [],
        })
        provider, repository = Mock(), Mock()
        repository.retrieve.return_value = []
        context = {
            "action": "LEARN", "indicatorId": "uml", "indicatorCode": "RPL-I11",
            "retrievalQuery": "contoh pemodelan interaksi", "offerPractice": False,
            "profile": [{"id": "uml", "concept": "Diagram UML",
                         "description": "Memilih diagram sesuai kebutuhan pemodelan"}],
            "priorityPlan": [], "instruction": "", "posttest": {},
            "learningProgress": {"totalIndicators": 1, "completedIndicators": 0,
                                 "reviewPendingCount": 0, "nextIndicatorCode": "RPL-I11"},
        }
        with patch("tutor_rag.rag.pipeline.AdaptiveTutoring") as adaptive:
            adaptive.return_value.context.return_value = context
            pipeline = RagPipeline(provider, repository)
            pipeline.prepare(request)
            query = provider.embed_question.call_args.args[0]
            self.assertIn("contoh pemodelan interaksi", query)
            self.assertIn("Diagram UML", query)
            self.assertIn("Memilih diagram sesuai kebutuhan pemodelan", query)
            self.assertNotIn("RPL-I11", query)
            self.assertNotIn("currentScore", query)
            provider.embed_question.assert_called_once()

            provider.embed_question.reset_mock()
            context["indicatorId"] = None
            pipeline.prepare(request)
            provider.embed_question.assert_called_once_with("contoh pemodelan interaksi")

            provider.embed_question.reset_mock()
            context["indicatorId"] = "uml"
            context["offerPractice"] = True
            case_question = "Tim X memiliki kebutuhan berubah. Pendekatan mana yang tepat?"
            adaptive.return_value.practice_retrieval_question.return_value = case_question
            prepared = pipeline.prepare(request)
            self.assertIn(case_question, provider.embed_question.call_args.args[0])
            self.assertNotIn(case_question, prepared.prompt)
            self.assertNotIn(case_question, prepared.system_instruction)
            self.assertNotIn(case_question, json.dumps(prepared.adaptive))
            provider.embed_question.assert_called_once()

    def test_progress_arrives_before_preparation_finishes(self):
        release = Event()
        pipeline = Mock()

        def prepare(_request, report):
            report("Sedang mencari konteks dari materi PDF")
            if not release.wait(timeout=5):
                raise TimeoutError("Test did not release preparation")
            return PreparedAnswer(chunks=[], system_instruction="Tutor", prompt="Materi")

        pipeline.prepare.side_effect = prepare
        events = preparation_events(pipeline, Mock())
        try:
            self.assertEqual(json.loads(next(events)), {
                "type": "progress", "label": "Sedang mencari konteks dari materi PDF",
            })
        finally:
            release.set()
        result = json.loads(next(events))
        self.assertEqual(result["type"], "prepared")
        self.assertEqual(result["data"]["systemInstruction"], "Tutor")
        self.assertEqual(list(events), [])

    def test_failed_preparation_sends_safe_terminal_error(self):
        pipeline = Mock()
        pipeline.prepare.side_effect = RuntimeError("private upstream details")
        with self.assertLogs("tutor_rag.api.routes", level="ERROR"):
            events = list(preparation_events(pipeline, Mock()))
        self.assertEqual([json.loads(event) for event in events], [{
            "type": "error", "error": "Persiapan konteks RAG gagal.",
        }])

    def test_retrieval_progress_matches_work_and_skips_search_without_material(self):
        request = PrepareRequest.model_validate({
            "course": {"id": "course", "title": "RPL"},
            "user": {"id": "student", "role": "mahasiswa"},
            "question": "Apa itu RPL?", "selectedMaterialIds": ["material"],
            "activeMaterials": [],
        })
        provider, repository = Mock(), Mock()
        progress = []
        provider.embed_question.side_effect = lambda _query: (
            self.assertIn("mencocokkan", progress[-1]) or [0.1]
        )
        repository.retrieve.side_effect = lambda *_args: (
            self.assertIn("mencari konteks", progress[-1]) or []
        )
        pipeline = RagPipeline(provider, repository)
        with patch("tutor_rag.rag.pipeline.AdaptiveTutoring") as adaptive:
            adaptive.return_value.context.return_value = None
            pipeline.prepare(request, progress.append)
            provider.embed_question.assert_called_once()
            repository.retrieve.assert_called_once()
            progress.clear()
            request.selected_material_ids = []
            pipeline.prepare(request, progress.append)
        self.assertFalse(any("mencari konteks" in label for label in progress))
        self.assertIn("menyusun konteks", progress[-1])
