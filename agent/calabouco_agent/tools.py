"""As 4 ferramentas do agente de compras.

`ShoppingTools` tem a lógica (testável sem Strands e sem rede). `build_strands_tools` embrulha
cada método com o decorator `@tool` do Strands Agents SDK; a docstring de cada função vira a
descrição da ferramenta que o modelo enxerga.

Cada ferramenta devolve uma string JSON. Um dict com as chaves "status" e "content" seria
interpretado pelo Strands como ToolResult pronto, por isso o retorno é sempre serializado.
"""

from __future__ import annotations

import json
import re

from .checkout import (
    CheckoutSession,
    calcular_total,
    formatar_endereco,
    montar_item,
    normalizar_email,
    normalizar_metodo,
    normalizar_nome,
    parse_endereco,
)
from .store_api import StoreApi, StoreApiError

MSG_LOGIN = (
    "O cliente não está logado ou a sessão expirou. Peça para ele entrar na conta "
    "(botão Entrar / Criar Conta) e repetir o pedido."
)
INSTRUCAO_CONFIRMAR = (
    "Mostre este resumo ao cliente e pergunte se pode confirmar. Só depois que ele responder "
    "que confirma, chame esta ferramenta de novo com os MESMOS dados e confirmado=true."
)
STATUS_AGUARDANDO_PAGAMENTO = "AGUARDANDO_PAGAMENTO"
INSTRUCAO_CARTAO = (
    "Pedido criado aguardando pagamento. NÃO peça dados do cartão. Diga ao cliente para clicar no "
    "botão \"Clique aqui para finalizar a sua compra\" que aparece abaixo da mensagem: ele abre a "
    "página de checkout da loja, onde o pagamento é feito com segurança. Não escreva links."
)
INSTRUCAO_PIX = (
    "Pedido criado aguardando pagamento via PIX (5% de desconto já aplicado). Diga ao cliente que o "
    "card do PIX aparece abaixo da mensagem, com o QR Code e a chave, e que ele deve tocar em "
    "\"Confirmar pagamento via PIX\" depois de pagar. Não escreva links."
)


def _json(dados: dict) -> str:
    return json.dumps(dados, ensure_ascii=False)


def _resumo_produto(p: dict, store_url: str) -> dict:
    resumo = {
        "id": p.get("id"),
        "nome": p.get("nome"),
        "categoria": p.get("categoria"),
        "tipo": p.get("tipo") or "jogo",
        "preco": p.get("preco"),
        "url": f"{store_url}/produto.html?id={p.get('id')}",
    }
    if p.get("planos"):
        resumo["planos"] = [{"id": x.get("id"), "label": x.get("label"), "preco": x.get("preco")} for x in p["planos"]]
    if p.get("dlcs"):
        resumo["dlcs"] = [{"nome": x.get("nome"), "preco": x.get("preco")} for x in p["dlcs"]]
    for campo in ("modos", "estiloDeCombate", "tags"):
        if p.get(campo):
            resumo[campo] = p[campo]
    return resumo


# Restrições explícitas do pedido do cliente, conferidas contra os metadados auditados do catálogo
# (scripts/catalog-metadata.mjs). A busca semântica traz o que é "parecido"; isto separa o que de
# fato atende (ex.: Dark Souls III não é por turnos, Skyrim não tem multiplayer).
_RESTRICOES = [
    ("por turnos", re.compile(r"\bturno|turn[- ]based", re.I),
     lambda p: "turnos" in str(p.get("estiloDeCombate") or "").lower()),
    ("PvP", re.compile(r"\bpvp\b|jogador contra jogador", re.I),
     lambda p: any("pvp" in m.lower() for m in p.get("modos") or [])),
    ("co-op / multiplayer", re.compile(r"co-?op|cooperativ|multiplayer|multijogador|com (meus |uns )?amigos|jogar junto|online com", re.I),
     lambda p: any(m.lower() != "single-player" for m in p.get("modos") or [])),
    ("single-player", re.compile(r"single|singleplayer|sozinho|offline|\bsolo\b", re.I),
     lambda p: "single-player" in [m.lower() for m in p.get("modos") or []]),
    ("mundo aberto", re.compile(r"mundo aberto|open world", re.I),
     lambda p: "mundo aberto" in [t.lower() for t in p.get("tags") or []]),
]


def avaliar_aderencia(query: str, produto: dict) -> tuple[bool | None, list[str]]:
    """(atende?, restrições não atendidas). None = sem metadados para avaliar."""
    if not produto.get("modos") and not produto.get("estiloDeCombate"):
        return None, []
    falhas = [nome for nome, padrao, ok in _RESTRICOES if padrao.search(query or "") and not ok(produto)]
    return not falhas, falhas


class ShoppingTools:
    def __init__(self, api: StoreApi, session: CheckoutSession, *, store_url: str):
        self.api = api
        self.session = session
        self.store_url = store_url.rstrip("/")

    # ── 1. Busca semântica (Desafio 2) ──────────────────────────────────────

    def _catalogo(self, produto_id) -> dict:
        try:
            return self.api.get_product(int(produto_id)) or {}
        except (StoreApiError, TypeError, ValueError):
            return {}

    def buscar_produtos(self, query: str) -> str:
        self.session.ferramentas_do_turno.append("buscar_produtos")
        q = (query or "").strip()
        if len(q) < 2:
            return _json({"erro": "Informe pelo menos 2 caracteres para a busca."})
        try:
            dados = self.api.search(q[:200])
        except StoreApiError as err:
            return _json({"erro": f"Busca indisponível agora ({err.status})."})
        resultados, aderentes = [], []
        for r in (dados.get("results") or [])[:5]:
            meta = {**r, **self._catalogo(r.get("id"))}  # catálogo (DynamoDB) tem os metadados auditados
            atende, falhas = avaliar_aderencia(q, meta)
            item = {
                "id": r.get("id"),
                "nome": r.get("nome"),
                "preco": r.get("preco") if r.get("preco") is not None else meta.get("preco"),
                "categoria": meta.get("categoria"),
                "modos": meta.get("modos") or [],
                "estiloDeCombate": meta.get("estiloDeCombate"),
                "tags": (meta.get("tags") or [])[:8],
                "url": r.get("url") or f"{self.store_url}/produto.html?id={r.get('id')}",
                "relevancia": round(float(r.get("score") or 0), 3),
                "atende_ao_pedido": atende,
            }
            if falhas:
                item["nao_atende"] = falhas
            resultados.append(item)
            if atende is not False:
                aderentes.append(r)
        # Cards no chat só para o que atende ao pedido; todos os resultados reais podem ser citados.
        self.session.conhecer(resultados)
        self.session.anotar_produtos(aderentes, self.store_url)
        resposta = {"modo": dados.get("mode", "semantic"), "resultados": resultados}
        if resultados and not aderentes:
            resposta["aviso"] = (
                "Nenhum resultado atende a todas as restrições do cliente. Diga isso com transparência "
                "e ofereça as alternativas mais próximas explicando a diferença."
            )
        return _json(resposta)

    # ── 2. Catálogo (Desafio 1) ─────────────────────────────────────────────

    def obter_detalhes_produto(self, produto_id: int) -> str:
        self.session.ferramentas_do_turno.append("obter_detalhes_produto")
        try:
            produto = self.api.get_product(int(produto_id))
        except (TypeError, ValueError):
            return _json({"erro": "produto_id precisa ser um número inteiro."})
        except StoreApiError as err:
            return _json({"erro": f"Catálogo indisponível agora ({err.status})."})
        if not produto:
            return _json({"erro": f"Produto {produto_id} não existe no catálogo."})
        self.session.anotar_produtos([produto], self.store_url)
        detalhes = _resumo_produto(produto, self.store_url)
        detalhes["descricao"] = str(produto.get("descricao") or "")[:600]
        detalhes["entrega"] = (
            "somente digital (assinatura)" if produto.get("tipo") == "assinatura" else "digital ou física"
        )
        return _json(detalhes)

    # ── 3 e 4. Checkout ─────────────────────────────────────────────────────

    def iniciar_checkout_digital(
        self,
        produto_id: int,
        email: str,
        metodo_pagamento: str = "pix",
        plano_id: str | None = None,
        confirmado: bool = False,
    ) -> str:
        email_ok = normalizar_email(email)
        if not email_ok:
            return _json({"erro": "E-mail inválido. Peça ao cliente um e-mail válido para receber a chave."})
        preparo = self._preparar(produto_id, metodo_pagamento, plano_id)
        if "erro" in preparo:
            return _json(preparo)
        item, nome, metodo, totais = preparo["item"], preparo["nome"], preparo["metodo"], preparo["totais"]

        corpo = {"itens": [item], "metodoPagamento": metodo, "deliveryType": "digital", "deliveryEmail": email_ok}
        resumo = {
            "produto": nome,
            "entrega": "Mídia digital: chave de ativação enviada por e-mail",
            "email": email_ok,
            "metodo_pagamento": "PIX (5% de desconto)" if metodo == "pix" else "Cartão",
            **totais,
        }
        assinatura = ("digital", item.get("id"), item.get("planoId"), metodo, email_ok)
        return self._confirmar_ou_resumir("digital", assinatura, corpo, resumo, confirmado)

    def iniciar_checkout_fisico(
        self,
        produto_id: int,
        nome: str,
        email: str,
        endereco_completo: str,
        metodo_pagamento: str = "pix",
        confirmado: bool = False,
    ) -> str:
        nome_ok = normalizar_nome(nome)
        if not nome_ok:
            return _json({"erro": "Nome do destinatário inválido (2 a 80 caracteres)."})
        email_ok = normalizar_email(email)
        if not email_ok:
            return _json({"erro": "E-mail inválido. Peça ao cliente um e-mail válido para a confirmação."})
        endereco, faltando = parse_endereco(endereco_completo)
        if not endereco:
            return _json({
                "erro": "Endereço incompleto.",
                "faltando": faltando,
                "formato": "Rua e número, complemento (opcional), bairro, cidade - UF, CEP 00000-000",
            })
        preparo = self._preparar(produto_id, metodo_pagamento, None, fisico=True)
        if "erro" in preparo:
            return _json(preparo)
        item, nome_produto, metodo, totais = preparo["item"], preparo["nome"], preparo["metodo"], preparo["totais"]

        endereco = {**endereco, "recipientName": nome_ok}
        corpo = {
            "itens": [item],
            "metodoPagamento": metodo,
            "deliveryType": "physical",
            # deliveryEmail é exclusivo do digital no backend; no físico o contato vai em contactEmail.
            "contactEmail": email_ok,
            "shippingAddress": endereco,
        }
        resumo = {
            "produto": nome_produto,
            "entrega": "Mídia física: envio para o endereço abaixo",
            "destinatario": nome_ok,
            "email": email_ok,
            "endereco": formatar_endereco(endereco),
            "metodo_pagamento": "PIX (5% de desconto)" if metodo == "pix" else "Cartão",
            **totais,
        }
        assinatura = ("physical", item.get("id"), metodo, nome_ok, email_ok, tuple(sorted(endereco.items())))
        return self._confirmar_ou_resumir("physical", assinatura, corpo, resumo, confirmado)

    # ── Internos ────────────────────────────────────────────────────────────

    def _preparar(self, produto_id, metodo_pagamento, plano_id, *, fisico: bool = False) -> dict:
        if not self.session.token:
            return {"erro": MSG_LOGIN}
        metodo = normalizar_metodo(metodo_pagamento)
        if not metodo:
            return {"erro": "Forma de pagamento inválida: use 'pix' (5% de desconto) ou 'cartao'."}
        try:
            produto = self.api.get_product(int(produto_id))
        except (TypeError, ValueError):
            return {"erro": "produto_id precisa ser um número inteiro. Use buscar_produtos para achar o id."}
        except StoreApiError as err:
            return {"erro": f"Catálogo indisponível agora ({err.status})."}
        if not produto:
            return {"erro": f"Produto {produto_id} não existe no catálogo. Use buscar_produtos."}
        if fisico and produto.get("tipo") == "assinatura":
            return {"erro": f"{produto.get('nome')} é assinatura e só tem entrega digital."}
        item, nome, preco, erro = montar_item(produto, plano_id)
        if erro:
            return {"erro": erro}
        self.session.anotar_produtos([produto], self.store_url)
        return {"item": item, "nome": nome, "metodo": metodo, "totais": calcular_total(preco, metodo)}

    def _confirmar_ou_resumir(self, tipo: str, assinatura: tuple, corpo: dict, resumo: dict, confirmado: bool) -> str:
        pendente = self.session.pendente_confirmavel(tipo, assinatura) if confirmado else None
        if not pendente:
            registrado = self.session.registrar_resumo(tipo, assinatura, corpo, resumo)
            aviso = {}
            if confirmado:
                aviso["aviso"] = (
                    "Pedido NÃO criado: o cliente ainda não viu e confirmou este resumo. "
                    "Apresente o resumo e aguarde a confirmação dele."
                )
            return _json({"status": "aguardando_confirmacao", "resumo": registrado.resumo, "instrucao": INSTRUCAO_CONFIRMAR, **aviso})

        # pagamentoPosterior: o pedido nasce AGUARDANDO_PAGAMENTO; o pagamento é fora do modelo
        # (página de checkout no cartão, card do PIX no chat) via POST /orders/{id}/pagamento.
        corpo_final = {**pendente.corpo, "idempotencyKey": pendente.idempotency_key, "pagamentoPosterior": True}
        try:
            criado = self.api.create_order(self.session.token, corpo_final)
        except StoreApiError as err:
            if err.status == 401:
                return _json({"erro": MSG_LOGIN})
            if err.status == 503:
                # Pedido gravado, evento não publicado: repetir com a mesma chave é seguro.
                return _json({"erro": "Pedido registrado, mas o processamento atrasou. Peça para o cliente confirmar de novo em instantes."})
            if err.status == 400:
                self.session.concluir(tipo)
                return _json({"erro": f"A loja recusou o pedido: {err.message}"})
            return _json({"erro": f"Não foi possível criar o pedido agora ({err.status}). Tente de novo em instantes."})

        order_id = str(criado.get("orderId") or pendente.idempotency_key)
        self.session.concluir(tipo)
        metodo = pendente.corpo["metodoPagamento"]
        total_final = criado.get("totalFinal")
        pedido = {
            "orderId": order_id,
            "numero": order_id[:8].upper(),
            "status": str(criado.get("status") or STATUS_AGUARDANDO_PAGAMENTO),
            "metodo": metodo,
            "tipo": "digital" if tipo == "digital" else "fisica",
            "produto": resumo["produto"],
            "email": resumo.get("email"),
            "metodo_pagamento": resumo["metodo_pagamento"],
            "totalBruto": resumo["total_bruto"],
            "desconto": resumo["desconto"],
            "totalFinal": total_final if isinstance(total_final, (int, float)) else resumo["total_estimado"],
        }
        if tipo != "digital":
            pedido["endereco"] = resumo["endereco"]
            pedido["destinatario"] = resumo["destinatario"]
        self.session.pedido_do_turno = pedido
        proximo_passo = INSTRUCAO_PIX if metodo == "pix" else INSTRUCAO_CARTAO
        return _json({"status": "pedido_aguardando_pagamento", "pedido": pedido, "proximo_passo": proximo_passo})


def build_strands_tools(t: ShoppingTools) -> list:
    """Embrulha os métodos de ShoppingTools com @tool do Strands (import tardio)."""
    from strands import tool

    @tool
    def buscar_produtos(query: str) -> str:
        """Busca semântica no catálogo da loja Calabouço do Pix (Amazon Bedrock Titan Embeddings).

        Use para achar jogos a partir do que o cliente descreve (gênero, estilo, nome aproximado).
        Retorna até 5 produtos com id, nome, preço, modos (single-player, co-op, PvP), estilo de
        combate e "atende_ao_pedido". Nunca recomende um resultado com atende_ao_pedido=false.

        Args:
            query: O que o cliente procura, em português (ex.: "RPG de turnos com co-op").
        """
        return t.buscar_produtos(query)

    @tool
    def obter_detalhes_produto(produto_id: int) -> str:
        """Consulta um produto do catálogo pelo id: preço oficial, descrição, planos e DLCs.

        Use antes de qualquer checkout para confirmar o produto e o preço.

        Args:
            produto_id: Id numérico do produto (vem de buscar_produtos).
        """
        return t.obter_detalhes_produto(produto_id)

    @tool
    def iniciar_checkout_digital(
        produto_id: int,
        email: str,
        metodo_pagamento: str = "pix",
        plano_id: str | None = None,
        confirmado: bool = False,
    ) -> str:
        """Compra com entrega em MÍDIA DIGITAL: gera a chave de ativação e envia por e-mail.

        Etapa 1 (confirmado=false): valida os dados e devolve o resumo com o total. Nada é cobrado.
        Etapa 2 (confirmado=true): só depois que o cliente disser que confirma o resumo; cria o
        pedido AGUARDANDO_PAGAMENTO. O pagamento acontece fora do chat (link do checkout no
        cartão, card do PIX no PIX); a chave de ativação sai depois do pagamento.

        Args:
            produto_id: Id numérico do produto.
            email: E-mail que vai receber a chave de ativação.
            metodo_pagamento: "pix" (5% de desconto) ou "cartao".
            plano_id: Só para assinaturas (ex.: "wow-1m"); omita para jogos.
            confirmado: true apenas depois da confirmação explícita do cliente.
        """
        return t.iniciar_checkout_digital(produto_id, email, metodo_pagamento, plano_id, confirmado)

    @tool
    def iniciar_checkout_fisico(
        produto_id: int,
        nome: str,
        email: str,
        endereco_completo: str,
        metodo_pagamento: str = "pix",
        confirmado: bool = False,
    ) -> str:
        """Compra com entrega em MÍDIA FÍSICA: cria o pedido de envio para o endereço do cliente.

        Etapa 1 (confirmado=false): valida nome, e-mail e endereço e devolve o resumo com o total.
        Etapa 2 (confirmado=true): só depois que o cliente disser que confirma; cria o pedido
        AGUARDANDO_PAGAMENTO. O pagamento acontece fora do chat (link do checkout ou card do PIX).
        Se faltar algum campo do endereço, a resposta lista o que falta: pergunte ao cliente.

        Args:
            produto_id: Id numérico do produto (assinaturas não têm mídia física).
            nome: Nome completo de quem vai receber.
            email: E-mail para a confirmação do pedido.
            endereco_completo: Endereço em uma linha: rua e número, complemento (opcional), bairro, cidade - UF, CEP.
            metodo_pagamento: "pix" (5% de desconto) ou "cartao".
            confirmado: true apenas depois da confirmação explícita do cliente.
        """
        return t.iniciar_checkout_fisico(produto_id, nome, email, endereco_completo, metodo_pagamento, confirmado)

    return [buscar_produtos, obter_detalhes_produto, iniciar_checkout_digital, iniciar_checkout_fisico]
