import json
import unittest

from calabouco_agent.checkout import CheckoutSession
from calabouco_agent.tools import MSG_LOGIN, ShoppingTools
from tests.fakes import FakeApi, erro

ENDERECO = "Rua das Flores, 123, Apto 4, Centro, São Paulo - SP, 01234-567"


class Relogio:
    def __init__(self):
        self.t = 0.0

    def __call__(self):
        return self.t

    def dormir(self, s):
        self.t += s


def novo(api=None, *, logado=True, poll=3.0):
    sessao = CheckoutSession(user_email="cliente@calabouco.dev")
    sessao.iniciar_turno(token="tok" if logado else None, user_email=None)
    relogio = Relogio()
    tools = ShoppingTools(api or FakeApi(), sessao, store_url="https://loja.test/", poll_seconds=poll,
                          sleep=relogio.dormir, clock=relogio)
    return tools, sessao


def proximo_turno(sessao):
    sessao.iniciar_turno(token="tok", user_email=None)


class BuscaDetalhesTest(unittest.TestCase):
    def test_buscar_produtos_resume_resultados_e_anota_cards(self):
        api = FakeApi()
        tools, sessao = novo(api)
        r = json.loads(tools.buscar_produtos("  rpg de turnos  "))
        self.assertEqual(api.buscas, ["rpg de turnos"])
        self.assertEqual(r["modo"], "semantic")
        self.assertEqual(r["resultados"][0]["id"], 3)
        self.assertEqual(r["resultados"][0]["relevancia"], 0.812)
        self.assertNotIn("descricao", r["resultados"][0])
        self.assertEqual(sessao.produtos_do_turno[0]["url"], "https://loja.test/produto.html?id=3")

    def test_buscar_produtos_valida_e_trata_erro(self):
        tools, _ = novo()
        self.assertIn("erro", json.loads(tools.buscar_produtos(" a ")))

        class ApiFora(FakeApi):
            def search(self, q):
                raise erro(0)
        tools, _ = novo(ApiFora())
        self.assertIn("indisponível", json.loads(tools.buscar_produtos("elden"))["erro"])

    def test_detalhes(self):
        tools, _ = novo()
        d = json.loads(tools.obter_detalhes_produto(19))
        self.assertEqual(d["tipo"], "assinatura")
        self.assertEqual([p["id"] for p in d["planos"]], ["wow-1m", "wow-3m"])
        self.assertIn("somente digital", d["entrega"])
        d = json.loads(tools.obter_detalhes_produto(3))
        self.assertEqual(d["entrega"], "digital ou física")
        self.assertEqual(d["dlcs"], [{"nome": "Deluxe", "preco": 59.9}])
        self.assertIn("não existe", json.loads(tools.obter_detalhes_produto(999))["erro"])
        self.assertIn("inteiro", json.loads(tools.obter_detalhes_produto("abc"))["erro"])


class CheckoutDigitalTest(unittest.TestCase):
    def test_fluxo_resumo_confirmacao_e_chaves(self):
        api = FakeApi(pedido_status={"status": "CONFIRMED", "emailStatus": "simulated_or_failed", "totalFinal": 189.99,
                                     "chaves": [{"item": "Baldur's Gate 3", "chaveAtivacao": "ABCD-EFGH-IJKL"}]})
        tools, sessao = novo(api)

        r1 = json.loads(tools.iniciar_checkout_digital(3, "Cliente@Calabouco.dev", "pix"))
        self.assertEqual(r1["status"], "aguardando_confirmacao")
        self.assertEqual(r1["resumo"]["total_estimado"], 189.99)
        self.assertEqual(r1["resumo"]["email"], "cliente@calabouco.dev")
        self.assertEqual(api.criados, [])

        proximo_turno(sessao)
        r2 = json.loads(tools.iniciar_checkout_digital(3, "cliente@calabouco.dev", "PIX", confirmado=True))
        self.assertEqual(r2["status"], "pedido_criado")
        token, corpo = api.criados[0]
        self.assertEqual(token, "tok")
        self.assertEqual(corpo["itens"], [{"id": 3, "quantidade": 1}])
        self.assertEqual(corpo["deliveryType"], "digital")
        self.assertEqual(corpo["deliveryEmail"], "cliente@calabouco.dev")
        self.assertEqual(corpo["metodoPagamento"], "pix")
        self.assertRegex(corpo["idempotencyKey"], r"^[0-9a-f-]{36}$")
        self.assertNotIn("preco", json.dumps(corpo))  # preço nunca vai do agente para o backend
        pedido = r2["pedido"]
        self.assertEqual(pedido["chaves"], [{"item": "Baldur's Gate 3", "chave": "ABCD-EFGH-IJKL"}])
        self.assertEqual(pedido["numero"], corpo["idempotencyKey"][:8].upper())
        self.assertEqual(pedido["emailStatus"], "simulated_or_failed")
        self.assertEqual(sessao.pedido_do_turno, pedido)
        self.assertEqual(sessao.pendentes, {})

    def test_confirmado_no_mesmo_turno_nao_cria_pedido(self):
        api = FakeApi()
        tools, _ = novo(api)
        r = json.loads(tools.iniciar_checkout_digital(3, "a@b.com", confirmado=True))
        self.assertEqual(r["status"], "aguardando_confirmacao")
        self.assertIn("NÃO criado", r["aviso"])
        self.assertEqual(api.criados, [])

    def test_dados_mudaram_exige_novo_resumo(self):
        api = FakeApi()
        tools, sessao = novo(api)
        tools.iniciar_checkout_digital(3, "a@b.com", "pix")
        proximo_turno(sessao)
        r = json.loads(tools.iniciar_checkout_digital(3, "a@b.com", "cartao", confirmado=True))
        self.assertEqual(r["status"], "aguardando_confirmacao")
        self.assertEqual(r["resumo"]["desconto"], 0.0)
        self.assertEqual(api.criados, [])

    def test_validacoes(self):
        tools, _ = novo()
        self.assertIn("E-mail", json.loads(tools.iniciar_checkout_digital(3, "invalido"))["erro"])
        self.assertIn("pagamento", json.loads(tools.iniciar_checkout_digital(3, "a@b.com", "boleto"))["erro"])
        self.assertIn("não existe", json.loads(tools.iniciar_checkout_digital(77, "a@b.com"))["erro"])
        self.assertIn("plano", json.loads(tools.iniciar_checkout_digital(19, "a@b.com"))["erro"])
        r = json.loads(tools.iniciar_checkout_digital(19, "a@b.com", "cartao", "wow-1m"))
        self.assertEqual(r["resumo"]["total_estimado"], 54.90)

    def test_sem_login(self):
        tools, _ = novo(logado=False)
        self.assertEqual(json.loads(tools.iniciar_checkout_digital(3, "a@b.com"))["erro"], MSG_LOGIN)

    def test_erros_da_api(self):
        for status, trecho, mantem_pendente in [(401, "sessão expirou", True), (503, "confirmar de novo", True),
                                                 (400, "recusou", False), (500, "Não foi possível", True)]:
            api = FakeApi(erro_criar=erro(status, "motivo"))
            tools, sessao = novo(api)
            tools.iniciar_checkout_digital(3, "a@b.com")
            proximo_turno(sessao)
            r = json.loads(tools.iniciar_checkout_digital(3, "a@b.com", confirmado=True))
            self.assertIn(trecho, r["erro"], status)
            self.assertEqual("digital" in sessao.pendentes, mantem_pendente, status)
            self.assertIsNone(sessao.pedido_do_turno)

    def test_retentativa_apos_503_reusa_chave_de_idempotencia(self):
        api = FakeApi(erro_criar=erro(503))
        tools, sessao = novo(api)
        tools.iniciar_checkout_digital(3, "a@b.com")
        chave = sessao.pendentes["digital"].idempotency_key
        proximo_turno(sessao)
        tools.iniciar_checkout_digital(3, "a@b.com", confirmado=True)
        api.erro_criar = None
        proximo_turno(sessao)
        json.loads(tools.iniciar_checkout_digital(3, "a@b.com", confirmado=True))
        self.assertEqual(api.criados[0][1]["idempotencyKey"], chave)

    def test_polling_tem_limite(self):
        api = FakeApi(pedido_status={"status": "PENDING"})
        tools, sessao = novo(api, poll=3.0)
        tools.iniciar_checkout_digital(3, "a@b.com")
        proximo_turno(sessao)
        r = json.loads(tools.iniciar_checkout_digital(3, "a@b.com", confirmado=True))
        self.assertEqual(r["pedido"]["status"], "PENDING")
        self.assertEqual(r["pedido"]["chaves"], [])
        self.assertEqual(r["pedido"]["emailStatus"], "pendente")
        self.assertEqual(r["pedido"]["totalFinal"], 189.99)  # estimativa quando o pedido ainda não voltou
        self.assertLessEqual(api.consultas, 5)

    def test_falha_na_consulta_nao_derruba_o_pedido(self):
        api = FakeApi(pedido_status=erro(500))
        tools, sessao = novo(api, poll=1.0)
        tools.iniciar_checkout_digital(3, "a@b.com")
        proximo_turno(sessao)
        r = json.loads(tools.iniciar_checkout_digital(3, "a@b.com", confirmado=True))
        self.assertEqual(r["status"], "pedido_criado")


class CheckoutFisicoTest(unittest.TestCase):
    def test_fluxo_fisico(self):
        api = FakeApi(pedido_status={"status": "CONFIRMED", "totalFinal": 274.5})
        tools, sessao = novo(api)
        r1 = json.loads(tools.iniciar_checkout_fisico(18, "Maria Silva", "maria@x.com", ENDERECO, "cartao"))
        self.assertEqual(r1["status"], "aguardando_confirmacao")
        self.assertEqual(r1["resumo"]["endereco"], "Rua das Flores, 123 - Apto 4, Centro, São Paulo/SP, CEP 01234-567")
        self.assertEqual(r1["resumo"]["destinatario"], "Maria Silva")

        proximo_turno(sessao)
        r2 = json.loads(tools.iniciar_checkout_fisico(18, "Maria Silva", "maria@x.com", ENDERECO, "cartao", True))
        self.assertEqual(r2["status"], "pedido_criado")
        corpo = api.criados[0][1]
        self.assertEqual(corpo["deliveryType"], "physical")
        self.assertEqual(corpo["contactEmail"], "maria@x.com")
        self.assertNotIn("deliveryEmail", corpo)
        self.assertEqual(corpo["shippingAddress"], {
            "street": "Rua das Flores, 123", "complement": "Apto 4", "neighborhood": "Centro",
            "city": "São Paulo", "state": "SP", "zipCode": "01234-567", "recipientName": "Maria Silva",
        })
        self.assertEqual(r2["pedido"]["tipo"], "fisica")
        self.assertNotIn("chaves", r2["pedido"])
        self.assertEqual(r2["pedido"]["totalFinal"], 274.5)

    def test_endereco_incompleto_lista_faltantes(self):
        tools, _ = novo()
        r = json.loads(tools.iniciar_checkout_fisico(18, "Maria", "m@x.com", "Rua das Flores, 123, Centro, São Paulo"))
        self.assertEqual(r["erro"], "Endereço incompleto.")
        self.assertIn("CEP", r["faltando"])

    def test_assinatura_nao_tem_midia_fisica(self):
        tools, _ = novo()
        r = json.loads(tools.iniciar_checkout_fisico(19, "Maria", "m@x.com", ENDERECO))
        self.assertIn("só tem entrega digital", r["erro"])

    def test_nome_e_email(self):
        tools, _ = novo()
        self.assertIn("Nome", json.loads(tools.iniciar_checkout_fisico(18, "M", "m@x.com", ENDERECO))["erro"])
        self.assertIn("E-mail", json.loads(tools.iniciar_checkout_fisico(18, "Maria", "m", ENDERECO))["erro"])

    def test_endereco_diferente_exige_novo_resumo(self):
        api = FakeApi()
        tools, sessao = novo(api)
        tools.iniciar_checkout_fisico(18, "Maria", "m@x.com", ENDERECO)
        proximo_turno(sessao)
        outro = ENDERECO.replace("123", "124")
        r = json.loads(tools.iniciar_checkout_fisico(18, "Maria", "m@x.com", outro, confirmado=True))
        self.assertEqual(r["status"], "aguardando_confirmacao")
        self.assertEqual(api.criados, [])


if __name__ == "__main__":
    unittest.main()
