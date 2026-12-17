"""Carry an authentic, bounded forecast preview to Save without writing on every edit."""

import base64
import hmac
import json
import os

from cryptography.fernet import Fernet, InvalidToken
from fastapi import HTTPException

from app.modules.correlation.service import encode

MAX_PREVIEW_TOKEN = 512 * 1024
LOCAL_KEY = Fernet.generate_key()


def _cipher():
    # Production already requires the encryption key. Derive a separate key
    # so preview tokens cannot be confused with any other encrypted input.
    secret = os.getenv("OAUTH_TOKEN_ENCRYPTION_KEY", "").strip()
    if secret:
        return Fernet(base64.urlsafe_b64encode(hmac.digest(secret.encode(), b"decisionate:forecast-preview:v1", "sha256")))
    return Fernet(LOCAL_KEY)


def issue_preview_token(forecast, setup, user, workspace):
    token = _cipher().encrypt(encode({"forecast": forecast, "setup": setup, "scope": [user, workspace]}).encode()).decode()
    return token if len(token) <= MAX_PREVIEW_TOKEN else None


def read_preview_token(token, user, workspace):
    try:
        preview = json.loads(_cipher().decrypt(token.encode(), ttl=86400))
    except (InvalidToken, ValueError):
        raise HTTPException(409, "This forecast preview is no longer available to save. Refresh the forecast and try again.") from None
    if preview.pop("scope") != [user, workspace]:
        raise HTTPException(404, "Forecast preview not found")
    return preview
