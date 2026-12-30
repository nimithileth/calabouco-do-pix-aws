"""Cliente HTTP da loja serverless (Desafios 1 e 2). Só biblioteca padrão.

O agente não acessa DynamoDB/EventBridge diretamente: reaproveita as mesmas rotas do site.
  GET  /search?q=...        busca semântica (Lambda semanticSearch, Titan Embeddings)
  GET  /products            catálogo (Lambda getProducts)
  POST /orders              cria pedido (Lambda createOrder -> EventBridge -> SQS -> processOrder)
  GET  /orders/{orderId}    acompanha o pedido (Lambda getOrders)
As rotas de pedido exigem o ID token do Cognito do próprio cliente: o API Gateway valida o JWT,
então o agente nunca compra em nome de outra pessoa e não precisa de permissão IAM no DynamoDB.
"""

from __future__ import annotations

import json
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Callable

CATALOGO_TTL_SEGUNDOS = 60.0


class StoreApiError(Exception):
    """Erro de uma rota da loja. `status` 0 = falha de rede/timeout."""

    def __init__(self, status: int, message: str, body: dict | None = None):
        super().__init__(message)
        self.status = status
        self.message = message
        self.body = body or {}


Opener = Callable[[urllib.request.Request, float], Any]


def _abrir_padrao(req: urllib.request.Request, timeout: float):
    return urllib.request.urlopen(req, timeout=timeout)  # noqa: S310 (URL validada em config)


class StoreApi:
    def __init__(
        self,
        base_url: str,
        *,
        timeout: float = 10.0,
        opener: Opener | None = None,
        clock: Callable[[], float] = time.monotonic,
    ):
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        self._abrir = opener or _abrir_padrao
        self._clock = clock
        self._catalogo: list[dict] | None = None
        self._catalogo_em = 0.0

    # ── HTTP ────────────────────────────────────────────────────────────────

    def _request(self, method: str, path: str, *, token: str | None = None, body: dict | None = None) -> tuple[int, Any]:
        headers = {"Accept": "application/json", "User-Agent": "calabouco-shopping-agent/1.0"}
        data = None
        if body is not None:
            data = json.dumps(body, ensure_ascii=False).encode("utf-8")
            headers["Content-Type"] = "application/json; charset=utf-8"
        if token:
            headers["Authorization"] = f"Bearer {token}"
        req = urllib.request.Request(f"{self.base_url}{path}", data=data, method=method, headers=headers)
        try:
            with self._abrir(req, self.timeout) as resp:
                status = getattr(resp, "status", None) or resp.getcode()
                return status, _json_ou_vazio(resp.read())
        except urllib.error.HTTPError as err:
            payload = _json_ou_vazio(err.read())
            mensagem = payload.get("message") if isinstance(payload, dict) else None
            raise StoreApiError(err.code, mensagem or f"HTTP {err.code}", payload if isinstance(payload, dict) else None) from None
        except (urllib.error.URLError, TimeoutError, OSError) as err:
            # Não repassa o texto do erro (pode conter a URL interna); só o tipo.
            raise StoreApiError(0, f"Loja indisponível ({type(err).__name__}).") from None

    # ── Rotas ───────────────────────────────────────────────────────────────

    def search(self, query: str) -> dict:
        _, payload = self._request("GET", "/search?" + urllib.parse.urlencode({"q": query}))
        return payload if isinstance(payload, dict) else {"results": []}

    def list_products(self) -> list[dict]:
        agora = self._clock()
        if self._catalogo is not None and agora - self._catalogo_em < CATALOGO_TTL_SEGUNDOS:
            return self._catalogo
        _, payload = self._request("GET", "/products")
        self._catalogo = payload if isinstance(payload, list) else []
        self._catalogo_em = agora
        return self._catalogo

    def get_product(self, produto_id: int) -> dict | None:
        return next((p for p in self.list_products() if p.get("id") == produto_id), None)

    def create_order(self, token: str, body: dict) -> dict:
        _, payload = self._request("POST", "/orders", token=token, body=body)
        return payload if isinstance(payload, dict) else {}

    def get_order(self, token: str, order_id: str) -> dict:
        _, payload = self._request("GET", "/orders/" + urllib.parse.quote(order_id, safe=""), token=token)
        return payload if isinstance(payload, dict) else {}


def _json_ou_vazio(raw: bytes | None) -> Any:
    if not raw:
        return {}
    try:
        return json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return {}
