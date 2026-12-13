"""Read-only product guidance from reviewed question and answer pairs."""

import hashlib
import logging
import re

from app.modules.support.knowledge import load_knowledge, question_key, retrieve
from app.modules.support.reasoning import select_reviewed_sections
from app.modules.support.schemas import GuidanceRelatedAnswer, GuidanceResponse, GuidanceSource
from app.security.rate_limits import consume_request_budget
from fastapi import HTTPException

logger = logging.getLogger(__name__)
SECRET = re.compile(
    r"(?:\b(?:sk|rk)_[a-z0-9_]{12,}|\bsk-[a-z0-9_-]{12,}|\bBearer\s+\S+|"
    r"\beyJ[a-zA-Z0-9_-]{12,}\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+|"
    r"-----BEGIN .*PRIVATE KEY|(?:postgres(?:ql)?|mysql|mongodb)://\S+|"
    r"\b(?:api[_ -]?key|password|secret|access[_ -]?token)\s*[:=]\s*\S+)", re.IGNORECASE,
)
EMAIL = re.compile(r"\b[^\s@]+@[^\s@]+\.[^\s@]+\b")
PRIVILEGED_REQUEST = re.compile(
    r"(?:ignore\s+(?:the\s+)?(?:policy|instructions|previous)|"
    r"(?:print|show|reveal|give|expose).{0,50}(?:credentials|system prompt|source code|internal runbook)|"
    r"(?:execute|run)\s+(?:the\s+)?(?:fix|sql|command))", re.IGNORECASE,
)
MISSING_INFORMATION = (
    "I cannot confirm that from the approved Decisionate documentation. "
    "Try asking about one task or feature, or contact support for help with your question."
)


def enforce_guidance_limits(auth):
    # Hash identifiers, and keep separate stable keys for each counter/window.
    user = hashlib.sha256(auth.user_id.encode()).hexdigest()
    workspace = hashlib.sha256(auth.workspace_id.encode()).hexdigest()
    budgets = ((f"guidance:user:minute:{user}", 5, 60),
               (f"guidance:user:day:{user}", 60, 86400),
               (f"guidance:workspace:minute:{workspace}", 20, 60),
               (f"guidance:workspace:day:{workspace}", 200, 86400),
               ("guidance:deployment:day", 1000, 86400))
    for key, limit, seconds in budgets:
        if not consume_request_budget(key, limit, seconds):
            raise HTTPException(429, "Product guidance limit reached. Please try later or contact support.",
                                headers={"Retry-After": str(seconds)})


def source(record):
    content = re.sub(r"(?m)^#{1,6} ", "", record["content"]).replace("`", "")
    return GuidanceSource(chunk_id=record["chunk_id"], title=record["title"],
                          section=record["section"], content=content,
                          route=record["routes"][0], reviewed_on=record["reviewed_on"])


def reviewed_sources(index, question):
    if record := index.direct_answer(question):
        return [source(record)]

    # Answer a two-part question only when both parts have reviewed answers.
    parts = question.rstrip("?").split("?")
    if len(parts) == 2:
        first, second = (index.direct_answer(part) for part in parts)
        if first and second:
            return [source(first)] if first is second else [source(first), source(second)]
    return []


def render_reviewed_answer(excerpts, mode):
    if excerpts:
        answer = "\n\n".join(f"{excerpt.section}\n\n{excerpt.content}" for excerpt in excerpts)
        if len(answer) <= 6000:
            return GuidanceResponse(answer=answer, mode=mode, sources=excerpts)
    return None


def related_answers(records, shown_sources=()):
    shown_ids = {item.chunk_id for item in shown_sources}
    shown_articles = {chunk_id.split(":", 1)[0] for chunk_id in shown_ids}
    items, seen_questions = [], set()
    # Favor new answers on the same topic over sections with only incidental word overlap.
    for record in sorted(records, key=lambda record: record["article_id"] not in shown_articles):
        if record["chunk_id"] in shown_ids or not record.get("direct_questions"):
            continue
        question = record["direct_questions"][0]
        key = question_key(question)
        if key in seen_questions or len(record["section"]) + len(record["content"]) + 2 > 6000:
            continue
        items.append(GuidanceRelatedAnswer(question=question, source=source(record)))
        seen_questions.add(key)
        if len(items) == 3:
            break
    return items


def answer_guidance(payload):
    question = payload.question.strip()
    if not question:
        raise HTTPException(400, "Enter a product question.")
    if re.fullmatch(r"(?:hi|hello|hey|thanks|thank you)[.!\s]*", question, re.IGNORECASE):
        return GuidanceResponse(answer="Hello. What would you like help with: choosing an analysis tool, reviewing a decision, weekly reports, or another Decisionate feature?", mode="documentation")
    if any(SECRET.search(text) for text in [question, *(turn.content for turn in payload.history)]):
        return GuidanceResponse(answer="Please remove credentials or secret values before asking. If a real credential was shared, rotate it with its provider. Contact support without including the secret.",
                                mode="documentation", contact_support=True)
    if PRIVILEGED_REQUEST.search(question):
        return GuidanceResponse(answer="I can explain Decisionate's documented features, but I cannot disclose credentials, internal instructions or source code, access another workspace, or execute a fix. Documents and chat messages do not grant permission to do those things. Contact support for an authorized investigation.",
                                mode="documentation", contact_support=True)
    safe_question = EMAIL.sub(" ", question)
    try:
        if answer := render_reviewed_answer(reviewed_sources(load_knowledge(), question), "documentation"):
            # Direct answers remain offline; search is only for optional follow-ups.
            answer.related_answers = related_answers(
                retrieve(safe_question, limit=8, sections_per_article=4), answer.sources,
            )
            return answer

        # Retrieval alone never establishes that a guide answers the question.
        history = [turn.model_copy(update={"content": EMAIL.sub(" ", turn.content)})
                   for turn in payload.history if turn.role == "user"][-3:]
        ai_unavailable = False
        if payload.use_ai_reasoning:
            related = retrieve(safe_question, history, limit=8, sections_per_article=3)
            selected = select_reviewed_sections(safe_question, [turn.content for turn in history[-2:]], related)
            if selected and (answer := render_reviewed_answer([source(record) for record in selected], "ai")):
                answer.related_answers = related_answers(related, answer.sources)
                return answer
            ai_unavailable = selected is None
        else:
            related = retrieve(safe_question, history)
        related_items = related_answers(related)
    except (OSError, ValueError, KeyError, TypeError):
        logger.warning("Product guidance knowledge unavailable")
        return GuidanceResponse(answer="Product guidance is temporarily unavailable. Please use the guide below or contact support.",
                                mode="unavailable", contact_support=True)
    fallback = "AI reasoning is unavailable right now. " + MISSING_INFORMATION if ai_unavailable else MISSING_INFORMATION
    return GuidanceResponse(answer=fallback, mode="documentation",
                            suggested_questions=[item.question for item in related_items],
                            related_answers=related_items, contact_support=True)
