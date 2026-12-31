"""Filtros determinísticos de entrada e saída do agente (sem LLM).

- remover_raciocinio: o Amazon Nova (e outros modelos) às vezes escreve o raciocínio interno em
  <thinking>...</thinking> antes da resposta. Isso nunca pode chegar ao chat.
- contem_numero_de_cartao: dados de cartão não podem entrar no modelo, no histórico da sessão
  nem nos logs (PCI/LGPD). A mensagem é recusada antes de chegar ao Agent.
"""

from __future__ import annotations

import re

_BLOCO = re.compile(r"<(thinking|reasoning)\b[^>]*>.*?</\1\s*>", re.IGNORECASE | re.DOTALL)
_ABERTO = re.compile(r"<(thinking|reasoning)\b[^>]*>.*\Z", re.IGNORECASE | re.DOTALL)
_SOLTA = re.compile(r"</?(thinking|reasoning)\b[^>]*>", re.IGNORECASE)
_SEQ_DIGITOS = re.compile(r"(?:\d[ .-]?){12,22}\d")

MSG_CARTAO_BLOQUEADO = (
    "⚠️ Por segurança, não digite dados de cartão no chat. Sua mensagem não foi enviada ao Oráculo "
    "nem registrada. Escolha \"cartão\" como forma de pagamento: no fim eu mostro um link para você "
    "finalizar a compra na página de checkout da loja."
)


def remover_raciocinio(texto: str) -> str:
    if not isinstance(texto, str):
        return ""
    limpo = _BLOCO.sub("", texto)
    limpo = _ABERTO.sub("", limpo)  # tag aberta sem fechamento: descarta até o fim
    limpo = _SOLTA.sub("", limpo)
    return limpo.strip()


def contem_numero_de_cartao(texto: str) -> bool:
    """13 a 19 dígitos seguidos, aceitando um espaço, ponto ou hífen entre eles."""
    if not isinstance(texto, str):
        return False
    for m in _SEQ_DIGITOS.finditer(texto):
        digitos = sum(c.isdigit() for c in m.group(0))
        if 13 <= digitos <= 19:
            return True
    return False
