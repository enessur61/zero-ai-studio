# ZERO German Piper TTS worker

Optional CPU-only German WAV voiceovers using Piper ONNX and the pinned `de_DE-thorsten_cc0-medium` voice. No Gemini key, NVIDIA GPU, third-party speech API, paid provider fallback, or public worker port is required.

## Engine, voice provenance and integrity

- **Piper engine:** `piper-tts==1.8.0`, GPL-3.0-or-later.
- **Voice:** immutable upstream revision `9beb8542b91ec176ad58adbf9f6085f96b6caa17`.
- **Training provenance:** Thorsten Müller trained this model exclusively on his CC0 Thorsten-Voice recordings, starting from the CC0 Piper-Base checkpoint.
- **Compatibility:** the pinned voice model card requires Piper 1.5 or higher; ZERO pins Piper 1.8.0.
- **Integrity:** the ONNX file is checked against exact size, pinned MD5 and SHA-256. The JSON config is checked structurally against the pinned language, sample rate, model metadata and inference defaults. The upstream model card is bundled at `voice/MODEL_CARD.md`.

The publisher explicitly permits commercial use of these CC0-1.0 model artifacts. Keep the engine license and voice model card with redistributed Piper software.

## Default-deny cost gate

ZERO will not contact this worker unless both operator-controlled flags are explicitly true:

```env
ZERO_PIPER_WORKER_ENABLED=false
ZERO_PIPER_WORKER_COSTS_CONFIRMED=false
ZERO_TTS_WORKER_URL=
ZERO_TTS_WORKER_TOKEN=
```

Set both flags to true only after independently confirming that the worker is self-hosted on resources you control and that the hosting plan has no unexpected billing. The flags are operator attestations, not an automatic billing guarantee. ZERO never switches to a paid TTS provider if the worker is disabled, sleeping, unavailable, or fails.

## Optional Docker Compose deployment

The repository's `docker-compose.workers.yml` runs the service as `zero-worker` on the private Compose network only. It has no published host port, runs read-only as an unprivileged user, and stores the downloaded voice in the named `piper-voice-cache` volume.

1. Copy `production.env.example` to `production.env` and `workers.env.example` to `.env.workers`.
2. Generate a long random `ZERO_TTS_WORKER_TOKEN`; use the same value in both files.
3. Keep both Piper cost flags false until the hosting-cost review is complete.
4. Start with `docker compose -f docker-compose.workers.yml up -d --build`.
5. Do not expose port 8000 publicly. ZERO reaches the worker internally at `http://zero-worker:8000`.

A local Docker host is not automatically free: verify hardware, electricity, bandwidth and hosting terms yourself. Never enable a paid worker or fallback implicitly.

## API

- `GET /health` is public and reports engine, exact model revision, integrity metadata and loaded state without downloading voice weights. Authenticated `GET /health?verify_cache=true` additionally checks the local pinned cache (or the already-loaded CPU session). A compatible identity alone is not readiness. Production synthesis is cache-only; missing or invalid assets are not deleted or fetched. The existing separately authorized model-preload test is the only explicit download path in the worker tests. A legacy worker without `cache-only-v1` is not eligible for new studio synthesis.
- `POST /tts` requires the shared bearer token and accepts JSON with `text` and `speed`; it returns WAV audio.
- `GET /search` is authenticated and proxies only to the configured private SearXNG instance.
- Text is limited to 5,000 characters, speed to 0.75–1.25, and WAV output to 20 MB.
