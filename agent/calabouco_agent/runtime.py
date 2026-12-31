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
from .guardrail import problemas_da_resposta
from .sanitize import MSG_CARTAO_BLOQUEADO, contem_numero_de_cartao, remover_instrucoes_internas, remover_raciocinio

logger = logging.getLogger("calabouco_agent")

MAX_PROMPT = 500
_CONTROLE = re.compile(r"[\x00-\x1F\x7F]")
_SESSION_ID = re.compile(r"^[A-Za-z0-9_-]{33,100}$")
_JWT = re.compile(r"^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$")

MSG_ERRO = "O Oráculo está meditando. Tente novamente em instantes."
MSG_SEM_FONTE = (
    "Não consegui confirmar essas sugestões no catálogo. Pode repetir o pedido? "
    "Vou buscar só entre os jogos que a loja realmente tem."
)
CORRECAO = (
    "[verificação automática da loja] Sua resposta anterior foi barrada: {itens}. Chame buscar_produtos "
    "agora e responda de novo à última mensagem do cliente, SEMPRE em português do Brasil, citando apenas "
    "produtos devolvidos pelas ferramentas, com o id e o nome exatos. Não mencione esta verificação."
)


LEMBRETE_IDIOMA = "[Lembrete da loja: responda em português do Brasil, citando só jogos devolvidos pelas ferramentas.]"


def _sem_catalogo() -> list[dict]:
    return []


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


def _carregar_catalogo(catalogo: Callable[[], list[dict]]) -> list[dict]:
    try:
        itens = catalogo()
        return itens if isinstance(itens, list) else []
    except Exception as err:  # noqa: BLE001 — sem catálogo, as demais regras continuam valendo
        logger.warning("Catálogo indisponível para a conferência: %s", type(err).__name__)
        return []


def handle_invocation(
    payload: Any, sessions: AgentSessions, catalogo: Callable[[], list[dict]] = _sem_catalogo
) -> dict:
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

    # Segunda barreira (a primeira é o agentProxy): cartão nunca entra no modelo nem no histórico.
    if contem_numero_de_cartao(prompt):
        return {"response": MSG_CARTAO_BLOQUEADO, "order": None, "sources": [], "blocked": True}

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
            # O Nova tende a responder no idioma da mensagem; o lembrete vai junto de cada turno.
            resultado = sessao.agent(f"{prompt}\n\n{LEMBRETE_IDIOMA}")
            texto = remover_raciocinio(str(resultado)) or "Não consegui responder agora. Pode reformular?"
            cat = _carregar_catalogo(catalogo)
            problemas = problemas_da_resposta(
                texto, conhecidos=sessao.checkout.produtos_conhecidos, catalogo=cat, pergunta=prompt
            )
            if problemas:
                # Uma única nova tentativa; se o modelo insistir, a resposta reprovada não chega ao cliente.
                # Só nomes de jogos/regras (vindos da resposta do modelo); nunca a mensagem do cliente.
                logger.warning("Resposta reprovada: %s; pedindo correção", " | ".join(problemas)[:400])
                resultado = sessao.agent(CORRECAO.format(itens="; ".join(problemas)[:600]))
                texto = remover_raciocinio(str(resultado)) or MSG_SEM_FONTE
                de_novo = problemas_da_resposta(
                    texto, conhecidos=sessao.checkout.produtos_conhecidos, catalogo=cat, pergunta=prompt
                )
                if de_novo:
                    logger.warning("Resposta reprovada de novo: %s; enviando aviso seguro", " | ".join(de_novo)[:400])
                    texto = MSG_SEM_FONTE
            logger.info("Turno concluído; ferramentas=%s", ",".join(sessao.checkout.ferramentas_do_turno) or "nenhuma")
        except Exception as err:  # noqa: BLE001 — o cliente recebe mensagem amigável; o log leva só o tipo
            logger.error("Falha no agente: %s", type(err).__name__)
            return _erro(MSG_ERRO)
        # Rede de segurança: instrução interna repetida pelo modelo não chega ao cliente.
        texto = remover_instrucoes_internas(texto) or (
            "Pedido criado! O próximo passo aparece logo abaixo." if sessao.checkout.pedido_do_turno else MSG_SEM_FONTE
        )
        return {
            "response": texto,
            "order": sessao.checkout.pedido_do_turno,
            "sources": sessao.checkout.produtos_do_turno[:5],
        }
    finally:
        sessao.checkout.token = None  # não guarda o token entre turnos
        sessao.lock.release()
