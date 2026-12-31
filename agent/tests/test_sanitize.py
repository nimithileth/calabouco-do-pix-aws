import unittest

from calabouco_agent.runtime import AgentSessions, handle_invocation
from calabouco_agent.sanitize import (
    MSG_CARTAO_BLOQUEADO,
    contem_numero_de_cartao,
    remover_instrucoes_internas,
    remover_raciocinio,
)
from calabouco_agent.tools import MENSAGEM_CARTAO, MENSAGEM_PIX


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


class InstrucoesInternasTest(unittest.TestCase):
    def test_remove_so_as_frases_de_instrucao(self):
        texto = (
            "Pedido #2B7D4C1E criado! NÃO peça dados do cartão. Clique no botão abaixo.\n"
            "Chame esta ferramenta de novo com confirmado=true. [Lembrete da loja: responda em pt-BR.]"
        )
        self.assertEqual(remover_instrucoes_internas(texto), "Pedido #2B7D4C1E criado! Clique no botão abaixo.")

    def test_mensagens_do_checkout_sao_para_o_cliente(self):
        for msg in (MENSAGEM_CARTAO, MENSAGEM_PIX):
            self.assertEqual(remover_instrucoes_internas(msg), msg)  # nada de instrução interna
            self.assertNotRegex(msg, r"(?i)n[ãa]o (pe[çc]a|escreva)|diga ao cliente|link")
        self.assertIn("Clique aqui para finalizar a sua compra", MENSAGEM_CARTAO)
        self.assertIn("Confirmar pagamento via PIX", MENSAGEM_PIX)

    def test_texto_normal_intacto(self):
        texto = "Temos **Baldur's Gate 3** por **R$ 199,99**.\n\nQuer mídia digital ou física?"
        self.assertEqual(remover_instrucoes_internas(texto), texto)
        self.assertEqual(remover_instrucoes_internas(None), "")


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

    def test_instrucao_interna_vazada_nao_chega_ao_cliente(self):
        vazada = (
            "Pedido criado aguardando pagamento. NÃO peça dados do cartão. Diga ao cliente para clicar no botão "
            "\"Clique aqui para finalizar a sua compra\" que aparece abaixo da mensagem. Não escreva links."
        )
        s, _ = self._sessoes(vazada)
        r = handle_invocation({"prompt": "confirmo", "sessionId": "s" * 40}, s)
        self.assertNotIn("NÃO peça", r["response"])
        self.assertNotIn("Não escreva links", r["response"])
        self.assertIn("Pedido criado aguardando pagamento.", r["response"])

    def test_cartao_bloqueado_antes_do_modelo(self):
        s, chamadas = self._sessoes("não deveria ser chamado")
        r = handle_invocation({"prompt": "paga com 4111 1111 1111 1111 cvv 123", "sessionId": "s" * 40}, s)
        self.assertEqual(r["response"], MSG_CARTAO_BLOQUEADO)
        self.assertTrue(r["blocked"])
        self.assertEqual(chamadas, [])
        self.assertEqual(len(s), 0)  # nem cria sessão: nada fica no histórico


if __name__ == "__main__":
    unittest.main()
