# Configured AI Data Flow

This document records the current API request shape so it can be reviewed when
AI features change.

## When a request is made

The API calls the configured AI provider only when `AI_PROVIDER`, `AI_API_KEY`,
`AI_MODEL`, and `AI_API_URL` are all present. Without those settings, the
application uses its rules-based fallback and does not make an AI request.
Analysis results may also be served from the configured analysis cache.

## Current request payload

The request is sent to `AI_API_URL` and contains:

- the configured model, temperature, output limit, and JSON response format;
- a system instruction describing Decisionate's analysis task and output
  schema; and
- a user message with exactly two application fields: `context` and `facts`.

`context` identifies the requested analysis. `facts` is the bounded object
prepared by the relevant dashboard, dataset, forecast, report, alert, or
decision workflow. It can include aggregate metric values, trend summaries,
relationship summaries, selected labels, and bounded decision outcomes or
lessons from the active workspace.

The AI service does not intentionally include the uploaded Parquet file, an
unbounded dataframe, or every raw source row. A caller that adds a new fact to
the `facts` object must review whether it contains personal information,
secrets, or raw records before shipping the change.

## Workspace and learning boundaries

The active workspace is used to scope the application-side data query and AI
cache key. The workspace identifier is used for internal accounting and cache
isolation; it is not included as a separate field in the OpenAI user payload.
Historical decision-learning context is selected from the same authorized
workspace and is bounded before being placed in `facts`.

## What comes back

The expected response is JSON containing a summary, up to five
recommendations, up to five risks, and a confidence value. The response is
stored or returned as application analysis. It does not automatically execute
a business action. A user can review a recommendation, create a decision,
record its outcome, and add a lesson for later bounded learning context.

## Review requirement

This is a current implementation description, not a promise about a provider's
retention or training policy. Review the configured provider terms and data
processing settings before production, and re-run the AI payload test whenever
the request builder changes.

## Help and Support guidance

Ask Decisionate starts with reviewed documentation bundled in the API. When no
direct answer matches, the current web chat requests AI reasoning automatically
after disclosing it before submission. The API can send
the current question, up to two recent user questions and bounded public guide
sections to the configured OpenAI Chat Completions endpoint. It strips email
addresses and blocks known credential patterns, but is not a comprehensive
personal-data filter. It does not send client-supplied assistant messages, query
live workspace records or consume analysis AI credits. The model returns IDs;
the API validates them and renders only the reviewed sections. When evidence
or AI reasoning is unavailable, the fallback is reviewed questions, not a guess.

Conversation state stays on the current page, not in a saved transcript.
Human support uses a separate form that the customer reviews and submits.
