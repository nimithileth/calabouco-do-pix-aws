"""Configuração do agente, lida das variáveis de ambiente do AgentCore Runtime.

A stack CDK (infra/lib/infra-stack.ts, prop `shoppingAgent`) preenche estas variáveis:
  STORE_API_URL   URL do HTTP API da loja (Desafio 1/2): /search, /products, /orders
  STORE_URL       URL pública do site (CloudFront), usada nos links de produto
  AGENT_MODEL_ID  modelo do Bedrock usado pelo Strands (perfil de inferência)
  AWS_REGION      região (o AgentCore Runtime já define)
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Mapping
from urllib.parse import urlparse

DEFAULT_MODEL_ID = "us.amazon.nova-pro-v1:0"
DEFAULT_REGION = "us-east-1"


class ConfigError(ValueError):
    """Variável de ambiente ausente ou inválida."""


def _url_https(nome: str, valor: str | None, *, permitir_http_local: bool = False) -> str:
    bruto = (valor or "").strip().rstrip("/")
    if not bruto:
        raise ConfigError(f"{nome} não definido.")
    partes = urlparse(bruto)
    local = partes.hostname in ("localhost", "127.0.0.1")
    if partes.scheme != "https" and not (permitir_http_local and local and partes.scheme == "http"):
        raise ConfigError(f"{nome} precisa ser uma URL https.")
    if not partes.netloc:
        raise ConfigError(f"{nome} inválido.")
    return bruto


@dataclass(frozen=True)
class Settings:
    api_url: str
    store_url: str
    model_id: str
    region: str
    http_timeout: float = 10.0
    # Tempo máximo esperando o processOrder (SQS) confirmar o pedido e gerar as chaves.
    order_poll_seconds: float = 8.0


def load_settings(env: Mapping[str, str] | None = None) -> Settings:
    env = os.environ if env is None else env
    # http://localhost só para testes locais (python main.py contra uma API simulada).
    api_url = _url_https("STORE_API_URL", env.get("STORE_API_URL"), permitir_http_local=True)
    store_url = _url_https("STORE_URL", env.get("STORE_URL"), permitir_http_local=True)
    model_id = (env.get("AGENT_MODEL_ID") or DEFAULT_MODEL_ID).strip()
    region = (env.get("AWS_REGION") or env.get("AWS_DEFAULT_REGION") or DEFAULT_REGION).strip()
    try:
        poll = float(env.get("ORDER_POLL_SECONDS", "8"))
    except ValueError as exc:
        raise ConfigError("ORDER_POLL_SECONDS inválido.") from exc
    return Settings(
        api_url=api_url,
        store_url=store_url,
        model_id=model_id,
        region=region,
        order_poll_seconds=max(0.0, min(poll, 20.0)),
    )
