import unittest

from calabouco_agent.guardrail import apelidos, parece_ingles, problemas_da_resposta

CATALOGO = [
    {"id": 1, "nome": "Baldur's Gate: Enhanced Edition"},
    {"id": 2, "nome": "Baldur's Gate II: Enhanced Edition"},
    {"id": 3, "nome": "Baldur's Gate 3"},
    {"id": 4, "nome": "Divinity: Original Sin - Enhanced Edition"},
    {"id": 5, "nome": "Divinity: Original Sin 2 - Definitive Edition"},
    {"id": 7, "nome": "The Elder Scrolls V: Skyrim"},
    {"id": 15, "nome": "Dark Souls Remastered"},
    {"id": 17, "nome": "Dark Souls III"},
]
URL = "https://loja.test/produto.html?id="


def conhecidos(*ids):
    return {str(p["id"]): p["nome"] for p in CATALOGO if p["id"] in ids}


def checar(texto, ids=(), pergunta="Quero um RPG por turnos"):
    return problemas_da_resposta(texto, conhecidos=conhecidos(*ids), catalogo=CATALOGO, pergunta=pergunta)


class GuardrailTest(unittest.TestCase):
    def test_resposta_real_que_vazou_no_ar_e_reprovada(self):
        texto = (
            "Dark Souls III is not a turn-based RPG. However, I found some turn-based RPGs for you: "
            f"[Divinity: Original Sin 2]({URL}1), [Disgaea 6: Defiance of Destiny]({URL}2), and "
            f"[Persona 5 Royal]({URL}3). Would you like more information about any of these games?"
        )
        p = "; ".join(checar(texto, pergunta="I want a turn-based RPG. Do you also have Dark Souls III as turn-based?"))
        self.assertIn("\"Divinity: Original Sin 2\" (id 1)", p)  # id trocado
        self.assertIn("\"Disgaea 6: Defiance of Destiny\" (id 2)", p)
        self.assertIn("\"Persona 5 Royal\" (id 3)", p)
        self.assertIn("não existe no catálogo", p)
        self.assertIn("sem consultá-lo", p)  # Dark Souls III citado sem buscar
        self.assertIn("inglês", p)

    def test_resposta_correta_em_pt_br_passa(self):
        texto = (
            "Não: **Dark Souls III** é ação em tempo real. Para jogar por turnos, temos "
            f"[**Baldur's Gate 3**]({URL}3) por **R$ 199,99** e [Divinity: Original Sin 2]({URL}5). "
            "Pague com **PIX** e ganhe **5% de desconto**. **Mídia digital** ou **mídia física**?"
        )
        self.assertEqual(checar(texto, ids=(3, 5, 17)), [])

    def test_nome_inventado_sem_link(self):
        p = checar("Recomendo **Octopath Traveler II**, ótimo por turnos.")
        self.assertEqual(len(p), 2)  # negrito sem fonte + título fora do catálogo
        self.assertIn("Octopath", p[0])

    def test_titulo_fora_do_catalogo_em_texto_corrido(self):
        self.assertTrue(checar("Se gosta de táticos, Final Fantasy Tactics é uma boa pedida."))

    def test_cliente_pergunta_de_jogo_que_a_loja_nao_tem(self):
        p = checar("Não temos **Persona 5** no catálogo, mas posso buscar algo parecido.", pergunta="Vocês têm Persona 5?")
        self.assertEqual(p, [])

    def test_jogo_do_catalogo_citado_sem_consulta_exige_busca(self):
        p = checar("Não, Skyrim é single-player.", pergunta="Skyrim tem multiplayer?")
        self.assertEqual(p, ["citou \"The Elder Scrolls V: Skyrim\" sem consultá-lo antes com buscar_produtos"])
        self.assertEqual(checar("Não, **Skyrim** é single-player.", ids=(7,), pergunta="Skyrim tem multiplayer?"), [])

    def test_nao_confunde_produtos_de_nome_parecido(self):
        self.assertEqual(checar("Temos Divinity: Original Sin 2 e Baldur's Gate 3.", ids=(3, 5)), [])
        self.assertEqual(checar("A série Baldur's Gate e a série Dark Souls são clássicas."), [])

    def test_link_com_id_trocado(self):
        p = checar(f"[Baldur's Gate 3]({URL}5)", ids=(3, 5))
        self.assertEqual(p, ["link \"Baldur's Gate 3\" (id 5) não corresponde a um produto devolvido pelas ferramentas"])

    def test_rotulos_do_checkout_em_negrito_nao_sao_jogos(self):
        texto = (
            "**Resumo do pedido:** **Total:** **R$ 54,90**. **Clique aqui para finalizar a sua compra** "
            "aparece abaixo. **Chave PIX (fictícia)** no card. Veja em **Meu Perfil > Meus pedidos**."
        )
        self.assertEqual(checar(texto), [])

    def test_enfase_comum_em_negrito_nao_e_jogo(self):
        texto = (
            f"Temos **três opções** de RPG **por turnos** com **co-op**: **[Baldur's Gate 3]({URL}3)**, "
            f"**[Divinity: Original Sin - Enhanced Edition]({URL}4)** e **[Divinity: Original Sin 2]({URL}5)**. "
            "**Temos três opções** e **não** há PvP."
        )
        ids = (3, 4, 5)
        catalogo_dos1 = {4: "Divinity: Original Sin - Enhanced Edition"}
        conhecidos_ = {**conhecidos(*ids), **{str(k): v for k, v in catalogo_dos1.items()}}
        self.assertEqual(
            problemas_da_resposta(texto, conhecidos=conhecidos_, catalogo=CATALOGO, pergunta="co-op por turnos"), []
        )

    def test_numeral_romano_e_arabico_sao_o_mesmo_jogo(self):
        self.assertEqual(checar(f"[Divinity: Original Sin II]({URL}5) e **Baldur's Gate III**", ids=(3, 5)), [])

    def test_resposta_em_espanhol_e_reprovada(self):
        p = checar(f"Te recomiendo [Baldur's Gate 3]({URL}3): es un juego por turnos y puedes jugar con amigos.", ids=(3,))
        self.assertEqual(p, ["a resposta está em espanhol; responda em português do Brasil"])

    def test_idioma(self):
        self.assertTrue(parece_ingles("This game is not turn-based. Would you like more information about it?"))
        self.assertFalse(parece_ingles("Não temos esse jogo, mas Pathfinder: Wrath of the Righteous é por turnos."))
        self.assertFalse(parece_ingles(f"Veja [Dark Souls II: Scholar of the First Sin]({URL}16)."))

    def test_apelidos(self):
        self.assertIn("skyrim", apelidos("The Elder Scrolls V: Skyrim"))
        self.assertIn("divinity original sin 2", apelidos("Divinity: Original Sin 2 - Definitive Edition"))
        self.assertIn("baldur s gate 2", apelidos("Baldur's Gate II: Enhanced Edition"))  # romano vira dígito


if __name__ == "__main__":
    unittest.main()
