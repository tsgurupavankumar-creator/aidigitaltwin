import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import joblib

from artifact_security import load_trusted_artifact, verify_artifact_signature, write_artifact_signature


class ArtifactSignatureTests(unittest.TestCase):
    def test_signed_artifact_loads_and_tampering_is_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'fixture.pkl'
            joblib.dump({'trusted': True}, path)
            with patch.dict(os.environ, {'ML_ARTIFACT_SIGNING_KEY': 'test-signing-key'}, clear=False):
                write_artifact_signature(path)
                verify_artifact_signature(path)
                self.assertEqual(load_trusted_artifact(path), {'trusted': True})
                path.write_bytes(b'tampered')
                with self.assertRaisesRegex(RuntimeError, 'Invalid model artifact signature'):
                    load_trusted_artifact(path)

    def test_production_requires_signing_key(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'fixture.pkl'
            path.write_bytes(b'fixture')
            with patch.dict(os.environ, {'NODE_ENV': 'production'}, clear=False):
                os.environ.pop('ML_ARTIFACT_SIGNING_KEY', None)
                with self.assertRaisesRegex(RuntimeError, 'required in production'):
                    verify_artifact_signature(path)


if __name__ == '__main__':
    unittest.main()


class SignArtifactsScriptTests(unittest.TestCase):
    """The sign_artifacts.py CLI signs every models/*.pkl and --verify detects tampering."""

    def test_sign_then_verify_then_tamper(self):
        import importlib
        import tempfile
        from pathlib import Path
        from unittest import mock

        script = importlib.import_module('sign_artifacts')
        with tempfile.TemporaryDirectory() as directory:
            models = Path(directory)
            (models / 'a.pkl').write_bytes(b'artifact-a')
            (models / 'b.pkl').write_bytes(b'artifact-b')
            with mock.patch.object(script, 'MODELS', models), mock.patch.dict('os.environ', {'ML_ARTIFACT_SIGNING_KEY': 'k' * 40}):
                self.assertEqual(script.main([]), 0)
                self.assertTrue((models / 'a.pkl.hmac').is_file())
                self.assertEqual(script.main(['--verify']), 0)
                (models / 'b.pkl').write_bytes(b'tampered')
                self.assertEqual(script.main(['--verify']), 1)
            with mock.patch.dict('os.environ', {'ML_ARTIFACT_SIGNING_KEY': ''}):
                self.assertEqual(script.main([]), 2)
