# ML Artifact Security

Model artifacts (`ml/models/*.pkl`) are joblib/pickle files. Loading a pickle can run code, so
they are treated as executable data.

## How it works

`ml/artifact_security.py` is used by `ml/server.py` for every model it loads.

| `ML_ARTIFACT_SIGNING_KEY` | `NODE_ENV` | Behaviour |
|---|---|---|
| empty | not `production` | Loads without a signature check (local development only). |
| empty | `production` | Refuses to start: the key is required in production. |
| set | any | Loads `<name>.pkl` only if `<name>.pkl.hmac` exists and equals HMAC-SHA256(key, file bytes), hex. |

The shipped repository contains **no `.hmac` files**, because a signature is only valid for one key,
and keys are never committed. Whoever deploys generates a key and signs.

## Sign the artifacts (macOS, Linux and Windows)

```bash
# 1. Create a key once and keep it in your local .env / deployment secrets (never commit it)
python -c "import secrets; print(secrets.token_hex(32))"

# 2. Export it in the shell that runs the commands below
#    macOS/Linux:        export ML_ARTIFACT_SIGNING_KEY="<key>"
#    Windows PowerShell: $env:ML_ARTIFACT_SIGNING_KEY="<key>"

# 3. From ml/: sign every models/*.pkl, then check
python sign_artifacts.py
python sign_artifacts.py --verify
```

Re-run `python sign_artifacts.py` after every retraining; the old signature no longer matches the
new bytes and the service will refuse the file (`Invalid model artifact signature`).
The ML service must be started with the **same** key.

`tests/test_artifact_security.py` covers: valid signature loads, a missing or wrong signature is
refused, the production guard, and the `sign_artifacts.py` sign → verify → tamper cycle.

## Rules

- Artifact directories must be writable only by the trusted training/deployment user.
- Never load a `.pkl` from an upload or an untrusted download.
- The long-term replacement is a format with no Python object deserialisation (ONNX, or XGBoost's
  native JSON model format).
