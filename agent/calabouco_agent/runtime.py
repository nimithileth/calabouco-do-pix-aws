"""Tratamento de uma invocação do AgentCore Runtime (POST /invocations).

Payload enviado pela Lambda agentProxy (backend/agentProxy.mjs):
  {
    "prompt":      "mensagem do cliente",
    "sessionId":   "id da sessão (o mesmo runtimeSessionId do AgentCore)",
    "user":        {"email": "e-mail do JWT, já validado pelo API Gateway"},
    "accessToken": "ID token do Cognito do cliente, repassado às rotas /orders"
  }
Resposta:
  {"response": "texto em Markdown", "order": {...} | null, "sources": [...]}

O token nunca é logado nem devolvido. Cada sessão tem o próprio Agent (histórico da conversa) e
o próprio CheckoutSession (resumos pendentes de confirmação).
"""

from __future__ import annotations

import logging
import re
import threading
from collections import OrderedDict
from dataclasses import dataclass
from typing import Any, Callable

from .checkout import CheckoutSession

logger = logging.getLogger("calabouco_agent")

MAX_PROMPT = 500
_CONTROLE = re.compile(r"[\x00-\x1F\x7F]")
_SESSION_ID = re.compile(r"^[A-Za-z0-9_-]{33,100}$")
_JWT = re.compile(r"^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$")

MSG_ERRO = "O Oráculo está meditando. Tente novamente em instantes."


@dataclass
class SessaoAgente:
    agent: Any
    checkout: CheckoutSession
    lock: threading.Lock


class AgentSessions:
    """Sessões em memória (LRU). No AgentCore cada sessão roda numa microVM própria."""

    def __init__(self, factory: Callable[[CheckoutSession], Any], max_sessions: int = 50):
        self._factory = factory
        self._max = max_sessions
        self._sessoes: OrderedDict[str, SessaoAgente] = OrderedDict()
        self._lock = threading.Lock()

    def obter(self, session_id: str, user_email: str | None) -> SessaoAgente:
        with self._lock:
            sessao = self._sessoes.get(session_id)
            if sessao and sessao.checkout.user_email and user_email and sessao.checkout.user_email != user_email:
                # Outro usuário com o mesmo id de sessão: nunca reaproveita conversa nem pedidos pendentes.
                sessao = None
                self._sessoes.pop(session_id, None)
            if sessao is None:
                checkout = CheckoutSession(user_email=user_email)
                sessao = SessaoAgente(agent=self._factory(checkout), checkout=checkout, lock=threading.Lock())
                self._sessoes[session_id] = sessao
            self._sessoes.move_to_end(session_id)
            while len(self._sessoes) > self._max:
                self._sessoes.popitem(last=False)
            return sessao

    def __len__(self) -> int:
        return len(self._sessoes)


def _erro(mensagem: str) -> dict:
    return {"response": mensagem, "order": None, "sources": [], "error": True}


def handle_invocation(payload: Any, sessions: AgentSessions) -> dict:
    if not isinstance(payload, dict):
        return _erro("Requisição inválida.")

    prompt = payload.get("prompt")
    prompt = _CONTROLE.sub("", prompt).strip() if isinstance(prompt, str) else ""
    if not prompt:
        return _erro("Envie uma mensagem para o Oráculo.")
    if len(prompt) > MAX_PROMPT:
        return _erro(f"Mensagem muito longa (máximo {MAX_PROMPT} caracteres).")

    session_id = payload.get("sessionId")
    if not isinstance(session_id, str) or not _SESSION_ID.match(session_id):
        return _erro("Sessão inválida.")

    user = payload.get("user") if isinstance(payload.get("user"), dict) else {}
    user_email = user.get("email") if isinstance(user.get("email"), str) else None
    token = payload.get("accessToken")
    token = token if isinstance(token, str) and _JWT.match(token) else None

    sessao = sessions.obter(session_id, user_email)
    if not sessao.lock.acquire(timeout=1):
        return _erro("Ainda estou respondendo a mensagem anterior. Aguarde um instante.")
    try:
        sessao.checkout.iniciar_turno(token=token, user_email=user_email)
        try:
            resultado = sessao.agent(prompt)
            texto = str(resultado).strip() or "Não consegui responder agora. Pode reformular?"
        except Exception as err:  # noqa: BLE001 — o cliente recebe mensagem amigável; o log leva só o tipo
            logger.error("Falha no agente: %s", type(err).__name__)
            return _erro(MSG_ERRO)
        return {
            "response": texto,
            "order": sessao.checkout.pedido_do_turno,
            "sources": sessao.checkout.produtos_do_turno[:5],
        }
    finally:
        sessao.checkout.token = None  # não guarda o token entre turnos
        sessao.lock.release()
