from __future__ import annotations

import hashlib
import hmac
import os
from pathlib import Path
from typing import Any

import joblib


def verify_artifact_signature(path: Path, signing_key: str | None = None) -> None:
    key = signing_key if signing_key is not None else os.getenv('ML_ARTIFACT_SIGNING_KEY', '')
    if not key:
        if os.getenv('NODE_ENV') == 'production':
            raise RuntimeError('ML_ARTIFACT_SIGNING_KEY is required in production')
        return

    signature_path = path.with_suffix(path.suffix + '.hmac')
    if not signature_path.is_file():
        raise RuntimeError(f'Missing model artifact signature: {signature_path.name}')
    expected = hmac.new(key.encode('utf-8'), path.read_bytes(), hashlib.sha256).hexdigest()
    actual = signature_path.read_text(encoding='ascii').strip()
    if not hmac.compare_digest(expected, actual):
        raise RuntimeError(f'Invalid model artifact signature: {path.name}')


def write_artifact_signature(path: Path, signing_key: str | None = None) -> None:
    key = signing_key if signing_key is not None else os.getenv('ML_ARTIFACT_SIGNING_KEY', '')
    if not key:
        return
    digest = hmac.new(key.encode('utf-8'), path.read_bytes(), hashlib.sha256).hexdigest()
    path.with_suffix(path.suffix + '.hmac').write_text(digest, encoding='ascii')


def load_trusted_artifact(path: str | Path) -> Any:
    artifact_path = Path(path)
    verify_artifact_signature(artifact_path)
    return joblib.load(artifact_path)
