import unittest

from calabouco_agent.runtime import AgentSessions, handle_invocation
from calabouco_agent.sanitize import MSG_CARTAO_BLOQUEADO, contem_numero_de_cartao, remover_raciocinio


class RemoverRaciocinioTest(unittest.TestCase):
    def test_bloco_simples(self):
        self.assertEqual(remover_raciocinio("<thinking>vou buscar</thinking>Temos **BG3**."), "Temos **BG3**.")

    def test_bloco_em_ingles_com_quebras_de_linha(self):
        texto = (
            "<thinking>\nThe user wants a turn-based RPG.\nI should call buscar_produtos\n"
            "and filter Dark Souls III out.\n</thinking>\n\nRecomendo **Baldur's Gate 3**."
        )
        self.assertEqual(remover_raciocinio(texto), "Recomendo **Baldur's Gate 3**.")

    def test_maiusculas_atributos_e_varios_blocos(self):
        texto = "<THINKING type='x'>a</THINKING>Olá<Thinking>\nb\n</thinking >, aventureiro!"
        self.assertEqual(remover_raciocinio(texto), "Olá, aventureiro!")

    def test_tag_aberta_sem_fechamento_descarta_ate_o_fim(self):
        self.assertEqual(remover_raciocinio("Resposta pronta.\n<thinking>I still need to"), "Resposta pronta.")

    def test_reasoning_e_tags_soltas(self):
        self.assertEqual(remover_raciocinio("<reasoning>x</reasoning>ok</thinking>"), "ok")

    def test_texto_normal_intacto(self):
        texto = "Pensando em co-op? **Divinity: Original Sin 2** é por turnos."
        self.assertEqual(remover_raciocinio(f"  {texto}  "), texto)
        self.assertEqual(remover_raciocinio(None), "")


class CartaoTest(unittest.TestCase):
    def test_detecta_formatos_de_cartao(self):
        for t in ["4111 1111 1111 1111", "meu cartão é 4111-1111-1111-1111 validade 12/30",
                  "5500.0000.0000.0004", "378282246310005", "0000 0000 0000 0000"]:
            self.assertTrue(contem_numero_de_cartao(t), t)

    def test_nao_confunde_cep_cpf_telefone_e_precos(self):
        for t in ["CEP 01234-567", "CPF 123.456.789-09", "(11) 98765-4321", "R$ 199,99 no PIX",
                  "Rua das Flores, 123, Centro", "pedido 2b7d4c1e", None]:
            self.assertFalse(contem_numero_de_cartao(t), t)


class RuntimeFiltrosTest(unittest.TestCase):
    def _sessoes(self, resposta):
        chamadas = []

        class Agente:
            def __call__(self, prompt):
                chamadas.append(prompt)
                return resposta

        return AgentSessions(lambda checkout: Agente()), chamadas

    def test_thinking_nunca_sai_do_runtime(self):
        s, _ = self._sessoes("<thinking>\nUser asks in Portuguese.\n</thinking>\nOlá! Posso ajudar?")
        r = handle_invocation({"prompt": "oi", "sessionId": "s" * 40}, s)
        self.assertEqual(r["response"], "Olá! Posso ajudar?")
        self.assertNotIn("thinking", r["response"].lower())

    def test_resposta_so_com_thinking_vira_mensagem_padrao(self):
        s, _ = self._sessoes("<thinking>só raciocínio</thinking>")
        r = handle_invocation({"prompt": "oi", "sessionId": "s" * 40}, s)
        self.assertIn("reformular", r["response"])

    def test_cartao_bloqueado_antes_do_modelo(self):
        s, chamadas = self._sessoes("não deveria ser chamado")
        r = handle_invocation({"prompt": "paga com 4111 1111 1111 1111 cvv 123", "sessionId": "s" * 40}, s)
        self.assertEqual(r["response"], MSG_CARTAO_BLOQUEADO)
        self.assertTrue(r["blocked"])
        self.assertEqual(chamadas, [])
        self.assertEqual(len(s), 0)  # nem cria sessão: nada fica no histórico


if __name__ == "__main__":
    unittest.main()
