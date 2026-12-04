#!/usr/bin/env python3
"""Unit tests for scripts/gemini/auth_client.py."""

import os
import stat
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import auth_client  # noqa: E402


class AuthClientTests(unittest.TestCase):
    def test_write_secure_json_enforces_0600_permissions(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "nested" / "token.json"
            auth_client._write_secure_json(target, '{"token": "redacted"}')
            self.assertTrue(target.exists())
            mode = stat.S_IMODE(target.stat().st_mode)
            self.assertEqual(mode, 0o600)

    def test_is_gcp_managed_runtime_detects_cloud_run(self):
        with mock.patch.dict(os.environ, {"K_SERVICE": "antigravity-llm-runtime"}, clear=False):
            self.assertTrue(auth_client._is_gcp_managed_runtime())

    def test_create_gemini_client_auto_prefers_vertex_in_cloud_run(self):
        fake_genai = mock.MagicMock()
        with mock.patch.dict(sys.modules, {"google": mock.MagicMock(genai=fake_genai), "google.genai": fake_genai}):
            with mock.patch.dict(os.environ, {"K_SERVICE": "antigravity-llm-runtime"}, clear=False):
                auth_client.create_gemini_client(mode="auto", project_id="fir-gemini-34ca8", location="global")
        fake_genai.Client.assert_called_once_with(
            vertexai=True,
            project="fir-gemini-34ca8",
            location="global",
        )

    def test_create_gemini_client_oauth_passes_credentials(self):
        fake_genai = mock.MagicMock()
        fake_creds = object()
        with mock.patch.dict(sys.modules, {"google": mock.MagicMock(genai=fake_genai), "google.genai": fake_genai}):
            with mock.patch.object(auth_client, "load_oauth_creds", return_value=fake_creds) as load_mock:
                auth_client.create_gemini_client(
                    mode="oauth",
                    client_secret_file="/tmp/client_secret.json",
                    project_id="fir-gemini-34ca8",
                    no_browser=True,
                )
        load_mock.assert_called_once_with(
            client_secret_file="/tmp/client_secret.json",
            project_id="fir-gemini-34ca8",
            no_browser=True,
        )
        fake_genai.Client.assert_called_once_with(credentials=fake_creds)

    def test_create_gemini_client_impersonate_falls_back_to_rest_client(self):
        with mock.patch.dict(sys.modules, {"google": None, "google.genai": None}):
            with mock.patch.object(auth_client, "get_gcloud_access_token", return_value="tok-123") as tok_mock:
                client = auth_client.create_gemini_client(mode="impersonate", project_id="fir-gemini-34ca8")
        tok_mock.assert_called_once_with(impersonate_sa="gemini-cli-operator@fir-gemini-34ca8.iam.gserviceaccount.com")
        self.assertIsInstance(client, auth_client.RestGeminiClient)
        self.assertEqual(client.access_token, "tok-123")

    def test_load_oauth_creds_non_interactive_without_token_raises(self):
        with tempfile.TemporaryDirectory() as tmp:
            missing_token = Path(tmp) / "missing.json"
            with self.assertRaises(RuntimeError):
                auth_client.load_oauth_creds(token_file=missing_token, no_browser=True)


if __name__ == "__main__":
    unittest.main()
