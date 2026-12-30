"""Monta o Agent do Strands com o modelo do Bedrock e as 4 ferramentas da loja."""

from __future__ import annotations

from .checkout import CheckoutSession
from .config import Settings
from .prompt import build_system_prompt
from .store_api import StoreApi
from .tools import ShoppingTools, build_strands_tools


def build_agent(settings: Settings, session: CheckoutSession, api: StoreApi):
    # Imports tardios: os testes unitários rodam sem o SDK instalado.
    from strands import Agent
    from strands.models import BedrockModel

    tools = ShoppingTools(api, session, store_url=settings.store_url, poll_seconds=settings.order_poll_seconds)
    model = BedrockModel(
        model_id=settings.model_id,
        region_name=settings.region,
        temperature=0.2,
        max_tokens=1024,
    )
    return Agent(
        model=model,
        system_prompt=build_system_prompt(settings.store_url, session.user_email),
        tools=build_strands_tools(tools),
        # Gerenciamento de contexto padrão do Strands (janela deslizante do histórico da conversa).
        # None: não imprime o streaming no stdout (os logs do AgentCore ficariam com a conversa inteira).
        callback_handler=None,
    )
