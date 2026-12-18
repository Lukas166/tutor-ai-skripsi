import json
from contextlib import nullcontext
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch

from tutor_rag.contracts.rag import HistoryMessage
from tutor_rag.learning.tutoring import AdaptiveTutoring


class Result:
    def __init__(self, value):
        self.value = value

    def fetchone(self):
        return self.value

    def fetchall(self):
        return self.value


class Connection:
    def __init__(self, active_practice=None):
        self.active_practice = active_practice

    indicators = [
        {"id": "old", "code": "RPL-I01", "description": "Dasar RPL",
         "concept": "Dasar RPL", "topic": "Pengantar", "courseSessionId": "first",
         "orderNumber": 1, "initialScore": 1, "currentScore": 1,
         "evidenceCount": 1, "initialStatus": "INITIAL_POSITIVE_EVIDENCE"},
        {"id": "active", "code": "RPL-I11", "description": "Kategori diagram UML",
         "concept": "Kategori diagram UML", "topic": "Unified Modeling Language",
         "courseSessionId": "sixth", "orderNumber": 6, "initialScore": 0,
         "currentScore": 0, "evidenceCount": 1,
         "initialStatus": "NEEDS_REINFORCEMENT"},
    ]

    def execute(self, query, _params):
        if "FROM domain_indicator" in query:
            return Result(self.indicators)
        if "FROM ai_chat_session" in query:
            return Result({"id": "chat"})
        if "FROM practice_session" in query:
            return Result(self.active_practice)
        raise AssertionError(query)


class TutoringPriorityTests(TestCase):
    def context(self, question, *, history=None, responds_to_tutor=False,
                intent="LEARN", active_practice=None):
        connection = Connection(active_practice)
        assessment = Mock()
        assessment.configuration.return_value = {
            "developingThreshold": 0.5, "readyThreshold": 0.8,
        }
        assessment.posttest_availability.return_value = {"available": False}
        provider = Mock()
        provider.generate_structured.return_value = json.dumps({
            "intent": intent, "indicator_id": "old",
            "retrieval_query": "Dasar RPL", "offer_practice": False,
            "responds_to_tutor_question": responds_to_tutor,
        })
        progress = {
            "nextIndicatorId": "active", "nextIndicatorCode": "RPL-I11",
            "indicators": [
                {"indicatorId": "old", "stage": "PRETEST_MET"},
                {"indicatorId": "active", "stage": "PRACTICING"},
            ],
        }
        request = SimpleNamespace(
            user=SimpleNamespace(id="student"), course=SimpleNamespace(id="course"),
            chat_session_id="chat", purpose="answer", question=question, history=history or [],
        )
        with (
            patch("tutor_rag.learning.tutoring.connect_database",
                  return_value=nullcontext(connection)),
            patch("tutor_rag.learning.tutoring.AssessmentService", return_value=assessment),
            patch("tutor_rag.learning.tutoring.PracticeService"),
            patch("tutor_rag.learning.tutoring.learner_progress", return_value=progress),
        ):
            result = AdaptiveTutoring(None, provider).context(request)
            self.classification_payload = json.loads(provider.generate_structured.call_args.args[0])
            return result

    def test_generic_start_follows_active_indicator_even_if_model_suggests_old_one(self):
        result = self.context("Mulai dari prioritas sekarang")

        self.assertEqual(result["indicatorCode"], "RPL-I11")
        self.assertEqual(result["sessionId"], "sixth")
        self.assertEqual(result["retrievalQuery"], "Kategori diagram UML: Kategori diagram UML")

    def test_explicit_request_can_still_choose_completed_indicator(self):
        result = self.context("Mulai dari RPL-I01")

        self.assertEqual(result["indicatorCode"], "RPL-I01")

    def test_student_answer_keeps_previous_tutor_focus_and_closing_question(self):
        closing_question = "Menurut kamu, pendekatan apa yang cocok ketika kebutuhan berubah?"
        tutor = HistoryMessage(
            id="previous-tutor", sender_type="ai", indicator_id="active",
            content="Penjelasan materi. " * 200 + closing_question,
        )
        result = self.context("Agile dong", history=[tutor], responds_to_tutor=True)

        self.assertEqual(result["indicatorId"], "active")
        self.assertTrue(result["respondsToTutorQuestion"])
        self.assertEqual(result["replyToTutorMessageId"], "previous-tutor")
        self.assertFalse(result["offerPractice"])
        self.assertIn("Tanggapi jawaban itu dahulu", result["instruction"])
        self.assertIn(closing_question, result["retrievalQuery"])
        self.assertIn("Agile dong", result["retrievalQuery"])
        self.assertEqual(self.classification_payload["recentMessages"][0]["content"], tutor.content)

    def test_explicit_new_request_can_change_topic_after_tutor_question(self):
        tutor = HistoryMessage(
            id="previous-tutor", sender_type="ai", indicator_id="active",
            content="Menurut kamu, pendekatan mana yang cocok?",
        )
        result = self.context("Sekarang jelaskan Dasar RPL", history=[tutor])

        self.assertEqual(result["indicatorId"], "old")
        self.assertFalse(result["respondsToTutorQuestion"])
        self.assertIsNone(result["replyToTutorMessageId"])

    def test_answer_relation_requires_a_previous_tutor_turn(self):
        result = self.context("Agile dong", responds_to_tutor=True)
        self.assertFalse(result["respondsToTutorQuestion"])

    def test_practice_in_another_chat_keeps_that_location_without_hint_redirect(self):
        result = self.context("Saya mau latihan", intent="PRACTICE", active_practice={
            "id": "practice", "chatSessionId": "old-chat",
        })
        self.assertEqual(result["action"], "PRACTICE")
        self.assertEqual(result["practiceLocation"], "other_chat")
        self.assertEqual(result["practiceChatSessionId"], "old-chat")

    def test_practice_in_same_chat_retains_card_hint_guidance(self):
        result = self.context("Saya mau latihan", intent="PRACTICE", active_practice={
            "id": "practice", "chatSessionId": "chat",
        })
        self.assertEqual(result["action"], "PRACTICE_HINT")
        self.assertEqual(result["practiceLocation"], "current_chat")

    def test_card_from_deleted_chat_can_be_attached_without_creating_new_question(self):
        connection = Mock()
        connection.execute.side_effect = [
            Result({"id": "existing", "chatSessionId": None, "status": "ACTIVE"}),
            Result(None), Result({"chatSessionId": "chat"}), Result(None),
        ]
        request = SimpleNamespace(
            user=SimpleNamespace(id="student"), course=SimpleNamespace(id="course"),
            chat_session_id="chat",
        )
        context = {"offerPractice": True, "indicatorId": "indicator", "action": "LEARN",
                   "instruction": "", "practiceId": None}
        with (
            patch("tutor_rag.learning.tutoring.connect_database",
                  return_value=nullcontext(connection)),
            patch("tutor_rag.learning.tutoring.PracticeService") as practice,
        ):
            AdaptiveTutoring(None, Mock()).offer(request, context)
            practice.assert_not_called()
        self.assertEqual(context["practiceId"], "existing")
        self.assertEqual(context["practiceLocation"], "attached")
        self.assertEqual(context["practiceChatSessionId"], "chat")
