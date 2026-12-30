"""Contrato HTTP do AgentCore Runtime (GET /ping, POST /invocations) com o SDK real.

Pula se bedrock-agentcore não estiver instalado. Não chama o Bedrock: só payloads que o
handle_invocation rejeita antes de chegar ao modelo.
"""

import importlib
import os
import sys
import unittest
from unittest import mock

ENV = {"STORE_API_URL": "https://api.test", "STORE_URL": "https://loja.test", "AWS_REGION": "us-east-1"}


class MainTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        try:
            import bedrock_agentcore  # noqa: F401
            from starlette.testclient import TestClient
        except ImportError:
            raise unittest.SkipTest("bedrock-agentcore não instalado")
        with mock.patch.dict(os.environ, ENV):
            sys.modules.pop("main", None)
            cls.main = importlib.import_module("main")
        cls.client = TestClient(cls.main.app)

    def test_ping(self):
        r = self.client.get("/ping")
        self.assertEqual(r.status_code, 200)

    def test_invocations_valida_payload_sem_chamar_o_modelo(self):
        r = self.client.post("/invocations", json={"prompt": "oi", "sessionId": "curta"})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["response"], "Sessão inválida.")
        self.assertEqual(len(self.main.sessions), 0)


if __name__ == "__main__":
    unittest.main()
