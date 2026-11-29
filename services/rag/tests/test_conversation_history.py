from unittest import TestCase

from tutor_rag.contracts.rag import HistoryMessage, PrepareRequest
from tutor_rag.learning.history import conversation_history, history_excerpt
from tutor_rag.rag.prompting import build_prompt


class ConversationHistoryTests(TestCase):
    def test_older_excerpt_preserves_start_and_closing_question_within_budget(self):
        content = "Pengantar materi. " + "Detail materi. " * 200 + "Menurut kamu bagaimana?"
        excerpt = history_excerpt(content, 1200)
        self.assertEqual(len(excerpt), 1200)
        self.assertTrue(excerpt.startswith("Pengantar materi."))
        self.assertTrue(excerpt.endswith("Menurut kamu bagaimana?"))

    def test_answer_generator_receives_entire_latest_tutor_turn(self):
        tutor = HistoryMessage(
            id="tutor", sender_type="ai", indicator_id="indicator",
            content="Penjelasan panjang. " * 200 + "Menurut kamu, pendekatan apa yang cocok?",
        )
        request = PrepareRequest.model_validate({
            "course": {"id": "course", "title": "RPL"},
            "user": {"id": "student", "role": "mahasiswa"},
            "question": "Agile dong", "selectedMaterialIds": [], "activeMaterials": [],
            "history": [tutor],
        })
        prompt = build_prompt(request, [])
        self.assertIn(tutor.content, prompt)
        self.assertIn("Agile dong", prompt)

    def test_history_window_keeps_latest_tutor_and_skips_empty_pending_messages(self):
        tutor = HistoryMessage(id="tutor", sender_type="ai", content="Mengapa memilih model itu?")
        messages = [tutor] + [
            HistoryMessage(id=f"user-{index}", sender_type="user", content=f"Pesan {index}")
            for index in range(5)
        ] + [HistoryMessage(id="pending", sender_type="ai", content="")]
        history = conversation_history(messages, count=4, content_limit=1200)
        self.assertEqual(len(history), 4)
        self.assertEqual([message["id"] for message in history], [
            "tutor", "user-2", "user-3", "user-4",
        ])
