"""Regras determinísticas do checkout conversacional (sem LLM, sem rede).

O modelo conversa; estas funções decidem. Valores (preço, total, desconto) vêm sempre do
catálogo, e o backend (createOrder) recalcula tudo de novo: o resumo daqui é só estimativa.
As validações espelham backend/delivery.mjs para o cliente receber o erro na conversa, antes
de o pedido chegar ao API Gateway.
"""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass, field
from typing import Any

UFS = frozenset(
    "AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split()
)
METODOS_PAGAMENTO = ("pix", "cartao")
DESCONTO_PIX_PERCENT = 5

_CONTROLE = re.compile(r"[\x00-\x1F\x7F]")
_EMAIL = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]{2,}$")
_CEP = re.compile(r"(?<!\d)(\d{5})-?(\d{3})(?!\d)")
_ROTULO_CEP = re.compile(r"\bcep\b\s*[:.]?\s*$", re.IGNORECASE)
# UF depois de "/", "-", "," ou espaço e antes de fim/vírgula/ponto. A última ocorrência vence.
_UF = re.compile(r"(?:^|(?<=[\s,/\-]))([A-Za-z]{2})(?=\s*(?:$|[,.;]))")
_SO_NUMERO = re.compile(r"^(?:n[º°o.]?\s*|n[uú]mero\s*)?(\d{1,6}[A-Za-z]?|s/?n)$", re.IGNORECASE)


# ── E-mail, nome, pagamento ──────────────────────────────────────────────────

def normalizar_email(valor: Any) -> str | None:
    """Mesmas regras de normalizarEmail() em backend/delivery.mjs."""
    if not isinstance(valor, str):
        return None
    email = valor.strip().lower()
    if not email or len(email) > 254 or _CONTROLE.search(email) or re.search(r"\s", email):
        return None
    if not _EMAIL.match(email) or len(email.split("@", 1)[0]) > 64:
        return None
    return email


def normalizar_nome(valor: Any) -> str | None:
    if not isinstance(valor, str) or _CONTROLE.search(valor):
        return None
    nome = re.sub(r"\s+", " ", valor).strip()
    return nome if 2 <= len(nome) <= 80 else None


def normalizar_metodo(valor: Any) -> str | None:
    if not isinstance(valor, str):
        return None
    metodo = valor.strip().lower().replace("ã", "a")
    if metodo in ("cartão", "cartao", "credito", "crédito", "cartao de credito"):
        metodo = "cartao"
    return metodo if metodo in METODOS_PAGAMENTO else None


# ── Endereço em texto livre -> shippingAddress do backend ────────────────────

def _limpar(segmento: str) -> str:
    return re.sub(r"\s+", " ", segmento).strip(" ,;.-/")


def parse_endereco(texto: Any) -> tuple[dict | None, list[str]]:
    """Converte "Rua X, 123, Apto 4, Bairro, Cidade - UF, 00000-000" no shippingAddress do backend.

    Retorna (endereco, []) em sucesso ou (None, [campos que faltam]) para o agente pedir ao cliente.
    Formato esperado: rua e número, complemento (opcional), bairro, cidade, UF e CEP.
    """
    if not isinstance(texto, str) or _CONTROLE.search(texto.replace("\n", " ")):
        return None, ["endereço completo"]
    bruto = re.sub(r"\s+", " ", texto.replace("\n", ", ")).strip()
    if len(bruto) < 10 or len(bruto) > 300:
        return None, ["endereço completo"]

    faltando: list[str] = []

    ceps = list(_CEP.finditer(bruto))
    cep = None
    if ceps:
        m = ceps[-1]
        cep = f"{m.group(1)}-{m.group(2)}"
        antes = _ROTULO_CEP.sub("", bruto[: m.start()])
        bruto = antes + bruto[m.end():]
    else:
        faltando.append("CEP")

    ufs = [m for m in _UF.finditer(bruto) if m.group(1).upper() in UFS]
    uf = None
    if ufs:
        m = ufs[-1]
        uf = m.group(1).upper()
        bruto = bruto[: m.start()] + bruto[m.end():]
    else:
        faltando.append("estado (UF)")

    # O que sobrou: rua, número, complemento, bairro, cidade. "Cidade - " vira "Cidade".
    # "/" separa "Cidade/UF", mas não o "s/n" (sem número).
    segmentos = [s for s in (_limpar(p) for p in re.split(r",| - |(?<![sS])/|/(?![nN]\b)", bruto)) if s]

    # "Rua X" + "123" viram "Rua X, 123".
    if len(segmentos) >= 2 and _SO_NUMERO.match(segmentos[1]):
        segmentos = [f"{segmentos[0]}, {segmentos[1]}"] + segmentos[2:]

    if len(segmentos) < 3:
        nomes = ["rua e número", "bairro", "cidade"]
        faltando.extend(nomes[len(segmentos):])
        return None, faltando

    street, *meio, neighborhood, city = segmentos
    if not re.search(r"\d|s/?n", street, re.IGNORECASE):
        faltando.append("número da casa/prédio")
    complement = ", ".join(meio)

    if not (3 <= len(street) <= 120):
        faltando.append("rua e número")
    if len(complement) > 60:
        faltando.append("complemento (até 60 caracteres)")
    if not (2 <= len(neighborhood) <= 80):
        faltando.append("bairro")
    if not (2 <= len(city) <= 80):
        faltando.append("cidade")

    if faltando:
        return None, faltando
    return {
        "street": street,
        "complement": complement,
        "neighborhood": neighborhood,
        "city": city,
        "state": uf,
        "zipCode": cep,
    }, []


def formatar_endereco(addr: dict) -> str:
    rua = f"{addr['street']} - {addr['complement']}" if addr.get("complement") else addr["street"]
    return f"{rua}, {addr['neighborhood']}, {addr['city']}/{addr['state']}, CEP {addr['zipCode']}"


# ── Produto -> item do pedido e total estimado ───────────────────────────────

def montar_item(produto: dict, plano_id: str | None = None) -> tuple[dict | None, str, float | None, str | None]:
    """Retorna (item para POST /orders, nome exibido, preço unitário, erro)."""
    nome = str(produto.get("nome", "Produto"))
    if produto.get("tipo") == "assinatura":
        planos = produto.get("planos") or []
        if not plano_id:
            opcoes = ", ".join(f"{p.get('id')} ({p.get('label', '')} R$ {float(p.get('preco', 0)):.2f})" for p in planos)
            return None, nome, None, f"{nome} é uma assinatura: pergunte qual plano o cliente quer. Planos: {opcoes}."
        plano = next((p for p in planos if p.get("id") == plano_id), None)
        if not plano:
            return None, nome, None, f"Plano '{str(plano_id)[:40]}' não existe para {nome}."
        rotulo = f"{nome} ({plano.get('label', plano_id)})"
        return {"id": produto["id"], "planoId": plano["id"], "quantidade": 1}, rotulo, float(plano["preco"]), None
    preco = produto.get("preco")
    if not isinstance(preco, (int, float)):
        return None, nome, None, f"{nome} está sem preço no catálogo."
    return {"id": produto["id"], "quantidade": 1}, nome, float(preco), None


def calcular_total(preco_unitario: float, metodo: str) -> dict:
    """Mesma conta do createOrder: centavos inteiros, PIX com 5% de desconto."""
    centavos = round(preco_unitario * 100)
    desconto = round(centavos * DESCONTO_PIX_PERCENT / 100) if metodo == "pix" else 0
    return {
        "total_bruto": centavos / 100,
        "desconto": desconto / 100,
        "total_estimado": (centavos - desconto) / 100,
    }


# ── Estado da sessão: confirmação em duas etapas ─────────────────────────────

@dataclass
class PedidoPendente:
    assinatura: tuple
    turno: int
    corpo: dict
    resumo: dict
    idempotency_key: str = field(default_factory=lambda: str(uuid.uuid4()))


@dataclass
class CheckoutSession:
    """Estado de uma conversa (uma sessão do AgentCore = uma microVM = um cliente).

    A confirmação é imposta aqui, não no prompt: um pedido só é criado se o MESMO resumo
    (mesmos produto, entrega, e-mail, endereço e pagamento) foi apresentado num turno ANTERIOR.
    Assim o modelo não consegue pular a etapa "confira o resumo e responda confirmo".
    """

    user_email: str | None = None
    token: str | None = None
    turno: int = 0
    pendentes: dict = field(default_factory=dict)
    pedido_do_turno: dict | None = None
    produtos_do_turno: list = field(default_factory=list)
    # id -> nome de todo produto que as ferramentas devolveram nesta sessão (valida links da resposta).
    produtos_conhecidos: dict = field(default_factory=dict)
    # Nomes das ferramentas chamadas no turno atual (só para log/observabilidade).
    ferramentas_do_turno: list = field(default_factory=list)

    def iniciar_turno(self, *, token: str | None, user_email: str | None) -> None:
        self.turno += 1
        self.ferramentas_do_turno = []
        self.token = token
        if user_email:
            self.user_email = user_email
        self.pedido_do_turno = None
        self.produtos_do_turno = []

    def registrar_resumo(self, tipo: str, assinatura: tuple, corpo: dict, resumo: dict) -> PedidoPendente:
        atual = self.pendentes.get(tipo)
        if atual and atual.assinatura == assinatura:
            return atual  # mesmo pedido de novo: mantém o turno original e a chave de idempotência
        pendente = PedidoPendente(assinatura=assinatura, turno=self.turno, corpo=corpo, resumo=resumo)
        self.pendentes[tipo] = pendente
        return pendente

    def pendente_confirmavel(self, tipo: str, assinatura: tuple) -> PedidoPendente | None:
        pendente = self.pendentes.get(tipo)
        if pendente and pendente.assinatura == assinatura and pendente.turno < self.turno:
            return pendente
        return None

    def concluir(self, tipo: str) -> None:
        self.pendentes.pop(tipo, None)

    def conhecer(self, produtos: list[dict]) -> None:
        """Registra produtos reais devolvidos pelas ferramentas (sem virar card no chat)."""
        for p in produtos:
            if p.get("id") is not None and isinstance(p.get("nome"), str):
                self.produtos_conhecidos[str(p.get("id"))] = p["nome"]

    def anotar_produtos(self, produtos: list[dict], store_url: str) -> None:
        self.conhecer(produtos)
        for p in produtos:
            if any(x["id"] == p.get("id") for x in self.produtos_do_turno):
                continue
            if len(self.produtos_do_turno) >= 5:
                break
            self.produtos_do_turno.append({
                "id": p.get("id"),
                "nome": p.get("nome"),
                "preco": p.get("preco") if p.get("preco") is not None else ((p.get("planos") or [{}])[0].get("preco")),
                "imagem": p.get("imagem"),
                "url": f"{store_url}/produto.html?id={p.get('id')}",
            })
