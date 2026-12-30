import io
import json
import unittest
import urllib.error

from calabouco_agent.config import ConfigError, load_settings
from calabouco_agent.store_api import StoreApi, StoreApiError


class Resposta(io.BytesIO):
    def __init__(self, status, payload):
        super().__init__(json.dumps(payload).encode() if payload is not None else b"")
        self.status = status

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class Gravador:
    def __init__(self, *respostas):
        self.respostas = list(respostas)
        self.reqs = []

    def __call__(self, req, timeout):
        self.reqs.append((req, timeout))
        r = self.respostas.pop(0)
        if isinstance(r, Exception):
            raise r
        return r


def http_error(code, payload):
    return urllib.error.HTTPError("https://api.test/x", code, "erro", {}, io.BytesIO(json.dumps(payload).encode()))


class StoreApiTest(unittest.TestCase):
    def test_search_codifica_query(self):
        g = Gravador(Resposta(200, {"mode": "semantic", "results": [{"id": 1}]}))
        api = StoreApi("https://api.test/", opener=g, timeout=7)
        self.assertEqual(api.search("rpg & co-op")["results"], [{"id": 1}])
        req, timeout = g.reqs[0]
        self.assertEqual(req.full_url, "https://api.test/search?q=rpg+%26+co-op")
        self.assertEqual(req.get_method(), "GET")
        self.assertIsNone(req.get_header("Authorization"))
        self.assertEqual(timeout, 7)

    def test_catalogo_com_cache_de_60s(self):
        agora = [0.0]
        g = Gravador(Resposta(200, [{"id": 3}, {"id": 18}]), Resposta(200, [{"id": 3}]))
        api = StoreApi("https://api.test", opener=g, clock=lambda: agora[0])
        self.assertEqual(api.get_product(18), {"id": 18})
        agora[0] = 59
        self.assertIsNone(api.get_product(99))
        self.assertEqual(len(g.reqs), 1)
        agora[0] = 61
        self.assertIsNone(api.get_product(18))
        self.assertEqual(len(g.reqs), 2)

    def test_create_order_envia_bearer_e_json(self):
        g = Gravador(Resposta(202, {"orderId": "abc", "status": "PENDING"}))
        api = StoreApi("https://api.test", opener=g)
        self.assertEqual(api.create_order("jwt", {"itens": [{"id": 3}]})["orderId"], "abc")
        req, _ = g.reqs[0]
        self.assertEqual(req.get_method(), "POST")
        self.assertEqual(req.get_header("Authorization"), "Bearer jwt")
        self.assertEqual(json.loads(req.data), {"itens": [{"id": 3}]})

    def test_get_order_escapa_id(self):
        g = Gravador(Resposta(200, {"orderId": "a/b"}))
        StoreApi("https://api.test", opener=g).get_order("jwt", "a/b")
        self.assertEqual(g.reqs[0][0].full_url, "https://api.test/orders/a%2Fb")

    def test_http_error_vira_store_api_error_com_mensagem_da_api(self):
        g = Gravador(http_error(400, {"message": "deliveryEmail inválido."}))
        with self.assertRaises(StoreApiError) as ctx:
            StoreApi("https://api.test", opener=g).create_order("jwt", {})
        self.assertEqual(ctx.exception.status, 400)
        self.assertEqual(ctx.exception.message, "deliveryEmail inválido.")

    def test_falha_de_rede_nao_vaza_detalhes(self):
        g = Gravador(urllib.error.URLError("host interno 10.0.0.1"))
        with self.assertRaises(StoreApiError) as ctx:
            StoreApi("https://api.test", opener=g).search("x")
        self.assertEqual(ctx.exception.status, 0)
        self.assertNotIn("10.0.0.1", ctx.exception.message)

    def test_resposta_nao_json(self):
        class Crua(Resposta):
            def __init__(self):
                io.BytesIO.__init__(self, b"<html>")
                self.status = 200
        api = StoreApi("https://api.test", opener=Gravador(Crua()))
        self.assertEqual(api.list_products(), [])


class ConfigTest(unittest.TestCase):
    def test_carrega_com_padroes(self):
        s = load_settings({"STORE_API_URL": "https://abc.execute-api.us-east-1.amazonaws.com/", "STORE_URL": "https://d1.cloudfront.net"})
        self.assertEqual(s.api_url, "https://abc.execute-api.us-east-1.amazonaws.com")
        self.assertEqual(s.model_id, "us.amazon.nova-pro-v1:0")
        self.assertEqual(s.region, "us-east-1")
        self.assertEqual(s.order_poll_seconds, 8.0)

    def test_valida_urls(self):
        with self.assertRaises(ConfigError):
            load_settings({"STORE_URL": "https://d1.cloudfront.net"})
        with self.assertRaises(ConfigError):
            load_settings({"STORE_API_URL": "http://api.exemplo.com", "STORE_URL": "https://d1.cloudfront.net"})
        s = load_settings({"STORE_API_URL": "http://localhost:3000", "STORE_URL": "http://localhost:8000"})
        self.assertEqual(s.api_url, "http://localhost:3000")

    def test_poll_limitado(self):
        base = {"STORE_API_URL": "https://a.b", "STORE_URL": "https://c.d"}
        self.assertEqual(load_settings({**base, "ORDER_POLL_SECONDS": "999"}).order_poll_seconds, 20.0)
        with self.assertRaises(ConfigError):
            load_settings({**base, "ORDER_POLL_SECONDS": "x"})


if __name__ == "__main__":
    unittest.main()
