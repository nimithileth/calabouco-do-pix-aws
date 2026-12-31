"""Dublês de teste: catálogo e API da loja em memória."""

from __future__ import annotations

from calabouco_agent.checkout import calcular_total
from calabouco_agent.store_api import StoreApiError

CATALOGO = [
    {"id": 3, "nome": "Baldur's Gate 3", "categoria": "RPG", "preco": 199.99, "imagem": "bg3.jpg",
     "descricao": "RPG de turnos com co-op.", "dlcs": [{"id": "bg3-deluxe", "nome": "Deluxe", "preco": 59.9}],
     "modos": ["single-player", "co-op online (até 4 jogadores)", "co-op LAN"], "estiloDeCombate": "por turnos",
     "tags": ["rpg", "combate por turnos", "co-op online"]},
    {"id": 18, "nome": "Elden Ring", "categoria": "Soulslike", "preco": 274.50, "imagem": "er.jpg",
     "descricao": "Mundo aberto difícil.", "modos": ["single-player", "co-op online", "PvP online"],
     "estiloDeCombate": "tempo real (ação souls-like, baseado em stamina)", "tags": ["souls-like", "mundo aberto"]},
    {"id": 19, "nome": "World of Warcraft", "categoria": "MMORPG", "tipo": "assinatura", "imagem": "wow.jpg",
     "descricao": "MMO.", "planos": [{"id": "wow-1m", "label": "1 mês", "preco": 54.90},
                                     {"id": "wow-3m", "label": "3 meses", "preco": 153.71}],
     "modos": ["MMO (somente online)", "PvP online"], "estiloDeCombate": "tempo real (MMO)", "tags": ["mmorpg"]},
]


class FakeApi:
    def __init__(self, *, catalogo=None, erro_criar=None, resultados_busca=None):
        self.catalogo = catalogo if catalogo is not None else CATALOGO
        self.erro_criar = erro_criar
        self.resultados_busca = resultados_busca or [3]
        self.criados: list[tuple[str, dict]] = []
        self.buscas: list[str] = []

    def search(self, query):
        self.buscas.append(query)
        # Igual ao /search: subconjunto de campos (sem modos), o agente completa pelo catálogo.
        resultados = []
        for i, pid in enumerate(self.resultados_busca):
            p = self.get_product(pid)
            resultados.append({"id": pid, "nome": p["nome"], "preco": p.get("preco"), "imagem": p.get("imagem"),
                               "url": f"https://loja.test/produto.html?id={pid}", "score": 0.81234 - i / 10})
        return {"mode": "semantic", "results": resultados}

    def list_products(self):
        return self.catalogo

    def get_product(self, produto_id):
        return next((p for p in self.catalogo if p["id"] == produto_id), None)

    def create_order(self, token, body):
        if self.erro_criar:
            raise self.erro_criar
        self.criados.append((token, body))
        produto = self.get_product(body["itens"][0]["id"])
        preco = produto.get("preco")
        if preco is None:
            preco = next(p["preco"] for p in produto["planos"] if p["id"] == body["itens"][0].get("planoId"))
        total = calcular_total(preco, body["metodoPagamento"])["total_estimado"]
        status = "AGUARDANDO_PAGAMENTO" if body.get("pagamentoPosterior") else "PENDING"
        return {"orderId": body["idempotencyKey"], "status": status, "totalFinal": total,
                "metodoPagamento": body["metodoPagamento"]}

    def get_order(self, token, order_id):
        return {"orderId": order_id}


def erro(status, msg="falhou"):
    return StoreApiError(status, msg)
