from __future__ import annotations

import hashlib
import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import app


class ModelCachePersistenceTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / "voice.onnx"
        self.payload = b"zero-ci-piper-model-fixture"
        self.expected = hashlib.md5(self.payload).hexdigest()
        self.url = "https://models.invalid/pinned/voice.onnx"
        self.calls = []

    def _response(self):
        return io.BytesIO(self.payload)

    def test_verified_model_is_cached_and_reused_without_network(self):
        with patch.dict(app.MD5, {"model": self.expected}), patch.dict(app.EXPECTED_SIZES, {"model": len(self.payload)}), patch.dict(app.SHA256, {"model": hashlib.sha256(self.payload).hexdigest()}), patch.dict(app.URLS, {"model": self.url}), patch(
            "app.urllib.request.urlopen", side_effect=lambda *a, **k: (self.calls.append(a[0].full_url) or self._response())
        ):
            app.download("model", self.path, 1024)
            app.download("model", self.path, 1024)

        self.assertEqual(self.path.read_bytes(), self.payload)
        self.assertEqual(self.calls, [self.url])
        self.assertFalse(self.path.with_suffix(".onnx.part").exists())

    def test_corrupt_cached_model_is_replaced_after_integrity_check(self):
        self.path.write_bytes(b"corrupt")
        with patch.dict(app.MD5, {"model": self.expected}), patch.dict(app.EXPECTED_SIZES, {"model": len(self.payload)}), patch.dict(app.SHA256, {"model": hashlib.sha256(self.payload).hexdigest()}), patch.dict(app.URLS, {"model": self.url}), patch(
            "app.urllib.request.urlopen", side_effect=lambda *a, **k: self._response()
        ):
            app.download("model", self.path, 1024)

        self.assertEqual(self.path.read_bytes(), self.payload)
        self.assertFalse(self.path.with_suffix(".onnx.part").exists())

    def test_interrupted_download_leaves_no_partial_model(self):
        class InterruptedResponse:
            def __enter__(self):
                return self
            def __exit__(self, *_):
                return False
            def read(self, _size):
                if not hasattr(self, "sent"):
                    self.sent = True
                    return b"partial"
                raise OSError("simulated interrupted download")

        with patch.dict(app.MD5, {"model": self.expected}), patch.dict(app.EXPECTED_SIZES, {"model": len(self.payload)}), patch.dict(app.SHA256, {"model": hashlib.sha256(self.payload).hexdigest()}), patch.dict(app.URLS, {"model": self.url}), patch(
            "app.urllib.request.urlopen", return_value=InterruptedResponse()
        ):
            with self.assertRaises(OSError):
                app.download("model", self.path, 1024)

        self.assertFalse(self.path.exists())
        self.assertFalse(self.path.with_suffix(".onnx.part").exists())


    def test_pinned_voice_revision_and_metadata_are_exact(self):
        self.assertEqual(app.REV, "9beb8542b91ec176ad58adbf9f6085f96b6caa17")
        self.assertEqual(app.EXPECTED_SIZES, {"model": 63516051, "config": 5033})
        self.assertEqual(app.MD5["model"], "5f91968576122d8e7e149161fc435e43")
        self.assertEqual(app.MD5["config"], "702a1290eafb8a9d92c30e25292809d3")
        self.assertEqual(app.SHA256["model"], "3fb6d89734bba7b995e398955722a1aae8ccd237bf64ed67f5256f79300fb62f")
        self.assertEqual((app.NOISE_SCALE, app.NOISE_W_SCALE), (0.667, 0.8))

    def test_download_rejects_wrong_pinned_size(self):
        with patch.dict(app.MD5, {"model": self.expected}), patch.dict(
            app.EXPECTED_SIZES, {"model": len(self.payload) + 1}
        ), patch.dict(app.SHA256, {"model": hashlib.sha256(self.payload).hexdigest()}), patch.dict(
            app.URLS, {"model": self.url}
        ), patch("app.urllib.request.urlopen", return_value=self._response()):
            with self.assertRaisesRegex(RuntimeError, "size does not match"):
                app.download("model", self.path, 1024)

        self.assertFalse(self.path.exists())
        self.assertFalse(self.path.with_suffix(".onnx.part").exists())

    def test_synthesize_preserves_voice_load_failure_without_wave_error_masking(self):
        with patch("app.get_voice", side_effect=RuntimeError("pinned voice config mismatch")):
            with self.assertRaisesRegex(RuntimeError, "pinned voice config mismatch"):
                app.synthesize("ZERO lokaler Regressionstest.", 1.0)



    def test_voice_loader_rejects_non_cpu_execution_provider(self):
        class FakeSession:
            def get_providers(self):
                return ["AzureExecutionProvider", "CPUExecutionProvider"]

        fake_voice = type("FakeVoice", (), {"session": FakeSession()})()
        with patch.object(app, "voice", None), patch("app.require_cached_voice_assets"), patch(
            "app.PiperVoice.load", return_value=fake_voice
        ) as load_voice:
            with self.assertRaisesRegex(RuntimeError, "CPU-only policy violation"):
                app.get_voice()
            load_voice.assert_called_once_with(str(app.MODEL), use_cuda=False)
            self.assertIsNone(app.voice)

    def test_health_reports_active_cpu_provider_after_load(self):
        class FakeSession:
            def get_providers(self):
                return ["CPUExecutionProvider"]

        fake_voice = type("FakeVoice", (), {"session": FakeSession()})()
        with patch.object(app, "APP_TOKEN", "zero-ci-worker-token-with-at-least-32-characters"), patch.object(app, "voice", fake_voice):
            payload = app.health()

        self.assertEqual(payload["execution_providers"], ["CPUExecutionProvider"])
        self.assertEqual(payload["active_execution_providers"], ["CPUExecutionProvider"])
        self.assertEqual(payload["execution_provider_policy"], "CPU_ONLY")

    def test_health_payload_matches_server_readiness_contract(self):
        with patch.object(app, "APP_TOKEN", "zero-ci-worker-token-with-at-least-32-characters"), patch.object(app, "voice", None):
            payload = app.health()

        self.assertEqual(payload["ok"], True)
        self.assertEqual(payload["auth_configured"], True)
        self.assertEqual(payload["engine"], "Piper ONNX CPU")
        self.assertEqual(payload["execution_providers"], ["CPUExecutionProvider"])
        self.assertEqual(payload["active_execution_providers"], [])
        self.assertEqual(payload["execution_provider_policy"], "CPU_ONLY")
        self.assertEqual(payload["model_id"], "de_DE-thorsten_cc0-medium")
        self.assertEqual(payload["voice"], "de_DE-thorsten_cc0-medium")
        self.assertEqual(payload["engine_version"], "1.8.0")
        self.assertEqual(payload["model_revision"], app.REV)
        self.assertEqual(payload["voice_revision"], app.REV)
        self.assertEqual(payload["engine_license"], "GPL-3.0-or-later")
        self.assertEqual(payload["voice_dataset_license"], "CC0")
        self.assertEqual(payload["voice_training_base"], "Thorsten-Voice/Piper-Base (Thorsten-Voice CC0 recordings only)")
        self.assertEqual(payload["model_sha256"], app.MODEL_SHA256)
        self.assertEqual(payload["cost_eur"], 0)
        self.assertEqual(payload["paid_fallback"], False)
        self.assertEqual(payload["voice_artifact_license"], "CC0-1.0")
        self.assertEqual(payload["commercial_use_confirmed"], True)


    def test_runtime_cache_check_is_read_only_and_never_downloads(self):
        with patch.object(app, "MODEL", self.path), patch.object(app, "voice", None), patch("app.urllib.request.urlopen", side_effect=AssertionError("network forbidden")) as network:
            self.assertFalse(app.cached_voice_ready())
            with self.assertRaises(RuntimeError):
                app.get_voice()
            self.path.write_bytes(b"corrupt")
            self.assertFalse(app.cached_voice_ready())
            self.assertEqual(self.path.read_bytes(), b"corrupt")
            network.assert_not_called()

    def test_cache_verification_requires_authentication(self):
        from fastapi import HTTPException
        token = "zero-ci-worker-token-with-at-least-32-characters"
        with patch.object(app, "APP_TOKEN", token), patch("app.cached_voice_ready", return_value=True) as ready:
            self.assertIsNone(app.health()["voice_cache_verified"])
            with self.assertRaises(HTTPException) as error:
                app.health(True, "Bearer wrong-token")
            self.assertEqual(error.exception.status_code, 401)
            ready.assert_not_called()
            self.assertTrue(app.health(True, "Bearer "+token)["voice_cache_verified"])
            ready.assert_called_once()

    def test_verified_cold_cache_can_load_without_download(self):
        config = Path(self.temp.name) / "voice.json"
        config.write_bytes(b"config fixture")
        self.path.write_bytes(self.payload)
        model, cfg = self.payload, config.read_bytes()
        with patch.object(app, "MODEL", self.path), patch.object(app, "CONFIG", config), patch.object(app, "voice", None), patch.dict(app.EXPECTED_SIZES, {"model":len(model),"config":len(cfg)}), patch.dict(app.MD5, {"model":hashlib.md5(model).hexdigest(),"config":hashlib.md5(cfg).hexdigest()}), patch.dict(app.SHA256, {"model":hashlib.sha256(model).hexdigest(),"config":hashlib.sha256(cfg).hexdigest()}), patch("app.validate_voice_config"), patch("app.urllib.request.urlopen", side_effect=AssertionError("network forbidden")) as network:
            self.assertTrue(app.cached_voice_ready())
            config.write_bytes(b"broken fixture")
            self.assertFalse(app.cached_voice_ready())
            network.assert_not_called()

if __name__ == "__main__":
    unittest.main()
