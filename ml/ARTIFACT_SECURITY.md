# ML Artifact Security

ML model artifacts are pickle/joblib files and must be treated as executable
data. Deployment environments should provide `ML_ARTIFACT_SIGNING_KEY`.

When that key is set, `ml/server.py` refuses to load an artifact unless:

1. A sibling `<artifact>.pkl.hmac` file exists.
2. The HMAC-SHA256 signature matches the artifact bytes.

Generate a signature after producing an artifact:

```powershell
$bytes = [IO.File]::ReadAllBytes("ml\models\model.pkl")
$key = [Text.Encoding]::UTF8.GetBytes($env:ML_ARTIFACT_SIGNING_KEY)
$hmac = [Security.Cryptography.HMACSHA256]::new($key)
[Convert]::ToHexString($hmac.ComputeHash($bytes)).ToLowerInvariant()
```

The long-term replacement is an ONNX or JSON/native model format that has no
Python object deserialization path. Artifact directories must be writable only
by the trusted training/deployment service.
