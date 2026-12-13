import io
import json
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from pydantic import ValidationError

from app.modules.support import guidance, reasoning
from app.modules.support.schemas import GuidanceRequest


QUESTION = (
    "Shopify only gives me total store revenue. Meta Ads and Google Ads show what I spent. "
    "Can I compare each channel's past revenue per dollar, and what tool helps me choose a future spending split?"
)
RUNTIME = SimpleNamespace(ai_provider="openai", ai_api_url=reasoning.OPENAI_CHAT_URL,
                          ai_api_key="not-a-real-key", ai_model="test-model")


def reply(selection, finish_reason="stop"):
    return io.BytesIO(json.dumps({"choices": [{"finish_reason": finish_reason, "message": {
        "content": json.dumps(selection),
    }}]}).encode())


class GuidanceReasoningTests(unittest.TestCase):
    def test_unknown_phrasing_uses_two_guides_in_the_order_selected(self):
        def select(request, *, timeout):
            body = json.loads(request.data)
            self.assertEqual(request.full_url, reasoning.OPENAI_CHAT_URL)
            self.assertLessEqual(timeout, 8)
            self.assertFalse(body["store"])
            prompt = json.loads(body["messages"][1]["content"])
            self.assertEqual(set(prompt), {"question", "recent_questions", "reviewed_sections"})
            self.assertEqual(prompt["recent_questions"], ["Second question", "What about the same period?"])
            self.assertNotIn("private@example.test", prompt["question"])
            self.assertIn("spending split", prompt["question"])
            by_heading = {section["heading"]: section["id"] for section in prompt["reviewed_sections"]}
            return reply({"ids": [by_heading[heading] for heading in (
                "Can I compare channels with only ad spend and total store revenue?",
                "How to compare advertising spend and get a budget recommendation",
            )]})

        payload = GuidanceRequest(question=f"{QUESTION} Contact: private@example.test", use_ai_reasoning=True, history=[
            {"role": "user", "content": "First question"},
            {"role": "assistant", "content": "Invented account results"},
            {"role": "user", "content": "Second question"},
            {"role": "user", "content": "What about the same period?"},
        ])
        with patch.object(reasoning, "get_runtime_configuration", return_value=RUNTIME), patch.object(reasoning, "open_ai_request", side_effect=select) as send:
            answer = guidance.answer_guidance(payload)
        send.assert_called_once()
        self.assertEqual(answer.mode, "ai")
        self.assertFalse(answer.contact_support)
        self.assertEqual([item.route for item in answer.sources], ["/business-analysis/returns", "/budget-planner"])
        self.assertEqual(answer.answer, "\n\n".join(f"{item.section}\n\n{item.content}" for item in answer.sources))
        self.assertIn("does not say", answer.answer)

    def test_no_provider_call_for_legacy_requests_without_reasoning_or_when_a_direct_guide_answers(self):
        with patch.object(reasoning, "open_ai_request") as send:
            unknown = guidance.answer_guidance(GuidanceRequest(question=QUESTION))
            direct = guidance.answer_guidance(GuidanceRequest(question="How do I use Return on spend?", use_ai_reasoning=True))
            credential = guidance.answer_guidance(GuidanceRequest(question="Explain reports. password=private", use_ai_reasoning=True))
        send.assert_not_called()
        self.assertEqual(unknown.answer, guidance.MISSING_INFORMATION)
        self.assertTrue(direct.sources)
        self.assertIn("remove credentials", credential.answer)

    def test_ai_cannot_add_text_invalid_or_duplicate_ids(self):
        for selection in ({"ids": [500]}, {"ids": [0, 0]}, {"ids": [True]}, {"ids": [0, 1, 2, 3]},
                          {"ids": ["0"]}, {"ids": [0], "answer": "Invented claim"}):
            with self.subTest(selection=selection), patch.object(reasoning, "get_runtime_configuration", return_value=RUNTIME), patch.object(reasoning, "open_ai_request", return_value=reply(selection)):
                answer = guidance.answer_guidance(GuidanceRequest(question=QUESTION, use_ai_reasoning=True))
                self.assertEqual(answer.mode, "documentation")
                self.assertFalse(answer.sources)
                self.assertTrue(answer.contact_support)
                self.assertNotIn("Invented claim", answer.answer)

    def test_model_abstention_and_provider_failure_remain_unconfirmed(self):
        payload = GuidanceRequest(question=QUESTION, use_ai_reasoning=True)
        with patch.object(reasoning, "get_runtime_configuration", return_value=RUNTIME):
            with patch.object(reasoning, "open_ai_request", return_value=reply({"ids": []})):
                self.assertEqual(guidance.answer_guidance(payload).answer, guidance.MISSING_INFORMATION)
            with patch.object(reasoning, "open_ai_request", side_effect=TimeoutError):
                answer = guidance.answer_guidance(payload)
                self.assertFalse(answer.sources)
                self.assertIn("AI reasoning is unavailable", answer.answer)

    def test_only_direct_openai_endpoint_can_receive_questions(self):
        config = SimpleNamespace(**(vars(RUNTIME) | {"ai_api_url": "https://proxy.example.test/v1/chat/completions"}))
        with patch.object(reasoning, "get_runtime_configuration", return_value=config), patch.object(reasoning, "open_ai_request") as send:
            answer = guidance.answer_guidance(GuidanceRequest(question=QUESTION, use_ai_reasoning=True))
        send.assert_not_called()
        self.assertFalse(answer.sources)

    def test_reasoning_flag_requires_a_real_boolean(self):
        with self.assertRaises(ValidationError):
            GuidanceRequest(question=QUESTION, use_ai_reasoning="false")
