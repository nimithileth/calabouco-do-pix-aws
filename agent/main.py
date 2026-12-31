"""Entrypoint do Amazon Bedrock AgentCore Runtime (agente de compras com Strands).

Local:   STORE_API_URL=... STORE_URL=... python main.py
         curl -X POST http://localhost:8080/invocations -H "Content-Type: application/json" \
              -d '{"prompt": "Quero um RPG de turnos", "sessionId": "<33+ caracteres>"}'
AgentCore: direct code deployment, sem Docker. `python agent/build_package.py` monta agent/dist
           (código + dependências Linux ARM64 / Python 3.12) e a stack CDK envia o .zip ao S3
           (infra/lib/infra-stack.ts, `cdk deploy CalaboucoDoPix-Desafio3 -c agentcore=on`).
"""

from __future__ import annotations

import logging

from bedrock_agentcore.runtime import BedrockAgentCoreApp

from calabouco_agent.agent_factory import build_agent
from calabouco_agent.config import load_settings
from calabouco_agent.runtime import AgentSessions, handle_invocation
from calabouco_agent.sanitize import remover_raciocinio
from calabouco_agent.store_api import StoreApi

logging.basicConfig(level=logging.INFO)

settings = load_settings()
api = StoreApi(settings.api_url, timeout=settings.http_timeout)
sessions = AgentSessions(lambda checkout: build_agent(settings, checkout, api))

app = BedrockAgentCoreApp()


@app.entrypoint
def invoke(payload):
    # O catálogo (GET /products, cache de 60 s) alimenta a conferência anti-alucinação da resposta.
    resposta = handle_invocation(payload, sessions, catalogo=api.list_products)
    # Última barreira antes de sair do Runtime: nada de <thinking>...</thinking> no chat.
    resposta["response"] = remover_raciocinio(resposta.get("response", ""))
    return resposta


if __name__ == "__main__":
    app.run()
