"""Sign (or verify) every model artifact in ml/models with ML_ARTIFACT_SIGNING_KEY.

Usage (from ml/, same on macOS, Linux and Windows):
    python sign_artifacts.py            # writes <artifact>.pkl.hmac next to each models/*.pkl
    python sign_artifacts.py --verify   # exits 1 if any signature is missing or wrong
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

from artifact_security import verify_artifact_signature, write_artifact_signature

MODELS = Path(__file__).resolve().parent / 'models'


def main(argv: list[str]) -> int:
    key = os.getenv('ML_ARTIFACT_SIGNING_KEY', '')
    if not key:
        print('ML_ARTIFACT_SIGNING_KEY is not set; nothing to sign or verify.', file=sys.stderr)
        return 2
    artifacts = sorted(MODELS.glob('*.pkl'))
    if not artifacts:
        print(f'No .pkl artifacts in {MODELS}', file=sys.stderr)
        return 2
    verify = '--verify' in argv
    failures = 0
    for artifact in artifacts:
        if verify:
            try:
                verify_artifact_signature(artifact, key)
                print(f'OK       {artifact.name}')
            except RuntimeError as error:
                failures += 1
                print(f'FAILED   {artifact.name}: {error}')
        else:
            write_artifact_signature(artifact, key)
            print(f'signed   {artifact.name} -> {artifact.name}.hmac')
    return 1 if failures else 0


if __name__ == '__main__':
    raise SystemExit(main(sys.argv[1:]))
