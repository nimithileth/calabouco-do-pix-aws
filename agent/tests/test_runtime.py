import unittest

from calabouco_agent.runtime import AgentSessions, handle_invocation

SESSAO = "s" * 40
JWT = "aaa.bbb.ccc"


class AgenteFalso:
    """Simula o Agent do Strands: registra prompts e opcionalmente "chama" uma ferramenta."""

    def __init__(self, checkout, efeito=None):
        self.checkout = checkout
        self.prompts = []
        self.efeito = efeito
        self.tokens_vistos = []

    def __call__(self, prompt):
        self.prompts.append(prompt)
        self.tokens_vistos.append(self.checkout.token)
        if self.efeito:
            self.efeito(self.checkout)
        return f"eco: {prompt}"


def sessoes(efeito=None, max_sessions=50):
    criados = []

    def fabrica(checkout):
        agente = AgenteFalso(checkout, efeito)
        criados.append(agente)
        return agente
    return AgentSessions(fabrica, max_sessions=max_sessions), criados


def payload(**extra):
    base = {"prompt": "Quero um RPG", "sessionId": SESSAO, "user": {"email": "a@b.com"}, "accessToken": JWT}
    base.update(extra)
    return base


class RuntimeTest(unittest.TestCase):
    def test_resposta_normal_e_token_so_durante_o_turno(self):
        s, criados = sessoes()
        r = handle_invocation(payload(), s)
        self.assertEqual(r, {"response": "eco: Quero um RPG", "order": None, "sources": []})
        self.assertEqual(criados[0].tokens_vistos, [JWT])
        self.assertIsNone(criados[0].checkout.token)  # descartado depois do turno
        self.assertEqual(criados[0].checkout.user_email, "a@b.com")

    def test_mesma_sessao_reaproveita_agente(self):
        s, criados = sessoes()
        handle_invocation(payload(prompt="oi"), s)
        handle_invocation(payload(prompt="quero comprar"), s)
        self.assertEqual(len(criados), 1)
        self.assertEqual(criados[0].prompts, ["oi", "quero comprar"])
        self.assertEqual(criados[0].checkout.turno, 2)

    def test_outro_usuario_na_mesma_sessao_ganha_agente_novo(self):
        s, criados = sessoes()
        handle_invocation(payload(), s)
        handle_invocation(payload(user={"email": "outro@b.com"}), s)
        self.assertEqual(len(criados), 2)
        self.assertEqual(criados[1].checkout.user_email, "outro@b.com")

    def test_devolve_pedido_e_produtos_do_turno(self):
        def efeito(checkout):
            checkout.pedido_do_turno = {"orderId": "x"}
            checkout.produtos_do_turno = [{"id": i} for i in range(7)]
        s, _ = sessoes(efeito)
        r = handle_invocation(payload(), s)
        self.assertEqual(r["order"], {"orderId": "x"})
        self.assertEqual(len(r["sources"]), 5)

    def test_validacoes(self):
        s, criados = sessoes()
        casos = [
            (None, "inválida"),
            (payload(prompt="   \x00 "), "Envie"),
            (payload(prompt="x" * 501), "muito longa"),
            (payload(sessionId="curta"), "Sessão"),
            (payload(sessionId="s" * 40 + "!"), "Sessão"),
        ]
        for p, trecho in casos:
            r = handle_invocation(p, s)
            self.assertTrue(r["error"])
            self.assertIn(trecho, r["response"])
        self.assertEqual(criados, [])

    def test_token_malformado_e_ignorado(self):
        s, criados = sessoes()
        handle_invocation(payload(accessToken="Bearer abc"), s)
        self.assertEqual(criados[0].tokens_vistos, [None])

    def test_excecao_do_modelo_vira_mensagem_amigavel(self):
        def explode(_):
            raise RuntimeError("ThrottlingException com detalhes internos")
        s, _ = sessoes(explode)
        with self.assertLogs("calabouco_agent", level="ERROR") as logs:
            r = handle_invocation(payload(), s)
        self.assertTrue(r["error"])
        self.assertIn("meditando", r["response"])
        self.assertNotIn("detalhes internos", "\n".join(logs.output))

    def test_lru_limita_sessoes(self):
        s, _ = sessoes(max_sessions=2)
        for i in range(3):
            handle_invocation(payload(sessionId=f"{i}" * 40), s)
        self.assertEqual(len(s), 2)


class StrandsIntegracaoTest(unittest.TestCase):
    """Valida as ferramentas e o Agent com o SDK real do Strands (pula se não estiver instalado)."""

    @classmethod
    def setUpClass(cls):
        try:
            import strands  # noqa: F401
        except ImportError:
            raise unittest.SkipTest("strands-agents não instalado")

    def test_ferramentas_expostas_ao_modelo(self):
        from calabouco_agent.checkout import CheckoutSession
        from calabouco_agent.tools import ShoppingTools, build_strands_tools
        from tests.fakes import FakeApi

        tools = build_strands_tools(ShoppingTools(FakeApi(), CheckoutSession(), store_url="https://loja.test"))
        specs = {t.tool_spec["name"]: t.tool_spec for t in tools}
        self.assertEqual(set(specs), {"buscar_produtos", "obter_detalhes_produto", "iniciar_checkout_digital", "iniciar_checkout_fisico"})
        fisico = specs["iniciar_checkout_fisico"]["inputSchema"]["json"]
        self.assertEqual(set(fisico["required"]), {"produto_id", "nome", "email", "endereco_completo"})
        self.assertIn("endereco_completo", fisico["properties"])
        digital = specs["iniciar_checkout_digital"]["inputSchema"]["json"]
        self.assertEqual(set(digital["required"]), {"produto_id", "email"})
        self.assertIn("MÍDIA DIGITAL", specs["iniciar_checkout_digital"]["description"])

    def test_build_agent_monta_agente_com_as_4_ferramentas(self):
        from calabouco_agent.agent_factory import build_agent
        from calabouco_agent.checkout import CheckoutSession
        from calabouco_agent.config import load_settings
        from tests.fakes import FakeApi

        settings = load_settings({"STORE_API_URL": "https://api.test", "STORE_URL": "https://loja.test", "AWS_REGION": "us-east-1"})
        agente = build_agent(settings, CheckoutSession(user_email="a@b.com"), FakeApi())
        self.assertEqual(sorted(agente.tool_names), ["buscar_produtos", "iniciar_checkout_digital", "iniciar_checkout_fisico", "obter_detalhes_produto"])
        self.assertIn("a@b.com", agente.system_prompt)
        self.assertEqual(agente.model.config["model_id"], "us.amazon.nova-pro-v1:0")


if __name__ == "__main__":
    unittest.main()
