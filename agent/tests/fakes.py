"""Dublês de teste: catálogo e API da loja em memória."""

from __future__ import annotations

from calabouco_agent.store_api import StoreApiError

CATALOGO = [
    {"id": 3, "nome": "Baldur's Gate 3", "categoria": "RPG", "preco": 199.99, "imagem": "bg3.jpg",
     "descricao": "RPG de turnos com co-op.", "dlcs": [{"id": "bg3-deluxe", "nome": "Deluxe", "preco": 59.9}]},
    {"id": 18, "nome": "Elden Ring", "categoria": "Soulslike", "preco": 274.50, "imagem": "er.jpg",
     "descricao": "Mundo aberto difícil."},
    {"id": 19, "nome": "World of Warcraft", "categoria": "MMORPG", "tipo": "assinatura", "imagem": "wow.jpg",
     "descricao": "MMO.", "planos": [{"id": "wow-1m", "label": "1 mês", "preco": 54.90},
                                     {"id": "wow-3m", "label": "3 meses", "preco": 153.71}]},
]


class FakeApi:
    def __init__(self, *, catalogo=None, erro_criar=None, pedido_status=None):
        self.catalogo = catalogo if catalogo is not None else CATALOGO
        self.erro_criar = erro_criar
        self.pedido_status = pedido_status or {}
        self.criados: list[tuple[str, dict]] = []
        self.consultas = 0
        self.buscas: list[str] = []

    def search(self, query):
        self.buscas.append(query)
        return {"mode": "semantic", "results": [
            {**self.catalogo[0], "url": "https://loja.test/produto.html?id=3", "score": 0.81234},
        ]}

    def list_products(self):
        return self.catalogo

    def get_product(self, produto_id):
        return next((p for p in self.catalogo if p["id"] == produto_id), None)

    def create_order(self, token, body):
        if self.erro_criar:
            raise self.erro_criar
        self.criados.append((token, body))
        return {"orderId": body["idempotencyKey"], "status": "PENDING"}

    def get_order(self, token, order_id):
        self.consultas += 1
        if isinstance(self.pedido_status, Exception):
            raise self.pedido_status
        return {"orderId": order_id, **self.pedido_status}


def erro(status, msg="falhou"):
    return StoreApiError(status, msg)
