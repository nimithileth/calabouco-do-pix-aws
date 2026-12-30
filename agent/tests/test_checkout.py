import unittest

from calabouco_agent.checkout import (
    CheckoutSession,
    calcular_total,
    formatar_endereco,
    montar_item,
    normalizar_email,
    normalizar_metodo,
    normalizar_nome,
    parse_endereco,
)
from tests.fakes import CATALOGO


class EmailNomeMetodoTest(unittest.TestCase):
    def test_email_normaliza_e_valida_como_o_backend(self):
        self.assertEqual(normalizar_email("  Aventureiro@Calabouco.COM "), "aventureiro@calabouco.com")
        for invalido in ["", "sem-arroba", "a@b", "a b@c.com", "x@y.c", None, 42, "a\x00@b.com", "a" * 65 + "@b.com"]:
            self.assertIsNone(normalizar_email(invalido), invalido)

    def test_nome(self):
        self.assertEqual(normalizar_nome("  Maria   da  Silva "), "Maria da Silva")
        self.assertIsNone(normalizar_nome("A"))
        self.assertIsNone(normalizar_nome("x" * 81))
        self.assertIsNone(normalizar_nome("Maria\x07"))

    def test_metodo(self):
        self.assertEqual(normalizar_metodo("PIX"), "pix")
        self.assertEqual(normalizar_metodo("Cartão"), "cartao")
        self.assertEqual(normalizar_metodo("crédito"), "cartao")
        self.assertIsNone(normalizar_metodo("boleto"))
        self.assertIsNone(normalizar_metodo(None))


class EnderecoTest(unittest.TestCase):
    def test_endereco_completo_com_complemento(self):
        addr, faltando = parse_endereco("Rua das Flores, 123, Apto 4, Centro, São Paulo - SP, CEP 01234-567")
        self.assertEqual(faltando, [])
        self.assertEqual(addr, {
            "street": "Rua das Flores, 123", "complement": "Apto 4", "neighborhood": "Centro",
            "city": "São Paulo", "state": "SP", "zipCode": "01234-567",
        })

    def test_cidade_barra_uf_e_cep_sem_hifen(self):
        addr, faltando = parse_endereco("Av. Brasil 500, Copacabana, Rio de Janeiro/RJ, 22041001")
        self.assertEqual(faltando, [])
        self.assertEqual(addr["street"], "Av. Brasil 500")
        self.assertEqual(addr["complement"], "")
        self.assertEqual(addr["neighborhood"], "Copacabana")
        self.assertEqual(addr["city"], "Rio de Janeiro")
        self.assertEqual(addr["state"], "RJ")
        self.assertEqual(addr["zipCode"], "22041-001")

    def test_uf_minuscula_e_numero_com_n(self):
        addr, faltando = parse_endereco("Rua do Sol, nº 45, Boa Viagem, Recife pe, 51020-000")
        self.assertEqual(faltando, [])
        self.assertEqual(addr["street"], "Rua do Sol, nº 45")
        self.assertEqual(addr["state"], "PE")

    def test_sem_numero_s_n(self):
        addr, faltando = parse_endereco("Estrada Velha, s/n, Zona Rural, Campinas - SP, 13000-000")
        self.assertEqual(faltando, [])
        self.assertEqual(addr["street"], "Estrada Velha, s/n")

    def test_lista_o_que_falta(self):
        addr, faltando = parse_endereco("Rua das Flores, 123, Centro, São Paulo")
        self.assertIsNone(addr)
        self.assertIn("CEP", faltando)
        self.assertIn("estado (UF)", faltando)

        addr, faltando = parse_endereco("Rua das Flores, Centro, São Paulo - SP, 01234-567")
        self.assertIsNone(addr)
        self.assertIn("número da casa/prédio", faltando)

        addr, faltando = parse_endereco("Rua das Flores 10, SP, 01234-567")
        self.assertIsNone(addr)
        self.assertEqual(faltando, ["bairro", "cidade"])

    def test_rejeita_entrada_invalida(self):
        for invalido in [None, 123, "curto", "x" * 301, "Rua A 1\x00, B, C - SP, 01234-567"]:
            addr, faltando = parse_endereco(invalido)
            self.assertIsNone(addr)
            self.assertTrue(faltando)

    def test_formatar(self):
        addr, _ = parse_endereco("Rua das Flores, 123, Apto 4, Centro, São Paulo - SP, 01234-567")
        self.assertEqual(formatar_endereco(addr), "Rua das Flores, 123 - Apto 4, Centro, São Paulo/SP, CEP 01234-567")


class ItemTotalTest(unittest.TestCase):
    def test_jogo(self):
        item, nome, preco, erro = montar_item(CATALOGO[0])
        self.assertIsNone(erro)
        self.assertEqual(item, {"id": 3, "quantidade": 1})
        self.assertEqual((nome, preco), ("Baldur's Gate 3", 199.99))

    def test_assinatura_exige_plano(self):
        item, _, _, erro = montar_item(CATALOGO[2])
        self.assertIsNone(item)
        self.assertIn("wow-1m", erro)
        item, nome, preco, erro = montar_item(CATALOGO[2], "wow-3m")
        self.assertIsNone(erro)
        self.assertEqual(item, {"id": 19, "planoId": "wow-3m", "quantidade": 1})
        self.assertEqual(preco, 153.71)
        self.assertIn("3 meses", nome)
        _, _, _, erro = montar_item(CATALOGO[2], "wow-99m")
        self.assertIn("não existe", erro)

    def test_total_igual_ao_create_order(self):
        # 199,99 no PIX: 19999 centavos, desconto round(999,95) = 1000 -> 189,99
        self.assertEqual(calcular_total(199.99, "pix"), {"total_bruto": 199.99, "desconto": 10.0, "total_estimado": 189.99})
        self.assertEqual(calcular_total(199.99, "cartao"), {"total_bruto": 199.99, "desconto": 0.0, "total_estimado": 199.99})


class SessaoTest(unittest.TestCase):
    def test_confirmacao_so_vale_em_turno_posterior(self):
        s = CheckoutSession()
        s.iniciar_turno(token="t", user_email="a@b.com")
        s.registrar_resumo("digital", ("x",), {"c": 1}, {"r": 1})
        self.assertIsNone(s.pendente_confirmavel("digital", ("x",)))  # mesmo turno
        s.iniciar_turno(token="t", user_email=None)
        self.assertIsNotNone(s.pendente_confirmavel("digital", ("x",)))
        self.assertIsNone(s.pendente_confirmavel("digital", ("y",)))  # dados diferentes
        self.assertEqual(s.user_email, "a@b.com")  # e-mail ausente no turno não apaga o da sessão

    def test_mesmo_resumo_mantem_turno_e_chave(self):
        s = CheckoutSession()
        s.iniciar_turno(token="t", user_email=None)
        p1 = s.registrar_resumo("digital", ("x",), {}, {})
        s.iniciar_turno(token="t", user_email=None)
        p2 = s.registrar_resumo("digital", ("x",), {}, {})
        self.assertIs(p1, p2)
        p3 = s.registrar_resumo("digital", ("z",), {}, {})
        self.assertNotEqual(p1.idempotency_key, p3.idempotency_key)

    def test_iniciar_turno_limpa_saidas(self):
        s = CheckoutSession()
        s.pedido_do_turno = {"x": 1}
        s.produtos_do_turno = [{"id": 1}]
        s.iniciar_turno(token=None, user_email=None)
        self.assertIsNone(s.pedido_do_turno)
        self.assertEqual(s.produtos_do_turno, [])

    def test_anotar_produtos_sem_duplicar_e_no_maximo_5(self):
        s = CheckoutSession()
        s.anotar_produtos([CATALOGO[0], CATALOGO[0], CATALOGO[2]], "https://loja.test")
        self.assertEqual([p["id"] for p in s.produtos_do_turno], [3, 19])
        self.assertEqual(s.produtos_do_turno[1]["preco"], 54.90)  # assinatura: preço do 1º plano
        s.anotar_produtos([{"id": i, "nome": str(i), "preco": 1} for i in range(100, 110)], "https://loja.test")
        self.assertEqual(len(s.produtos_do_turno), 5)


if __name__ == "__main__":
    unittest.main()
