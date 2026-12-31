"""Conferência determinística da resposta do agente antes de ela chegar ao cliente (sem LLM).

O modelo pode responder de memória e inventar jogos ou trocar ids. Cada regra aqui aponta um
problema concreto; o runtime devolve a lista ao agente para uma nova tentativa e, se ele insistir,
troca a resposta por um aviso seguro. Regras:

1. Link `produto.html?id=N`: o id precisa ter vindo das ferramentas na sessão e o texto do link
   precisa bater com o nome real desse id (pega id trocado e jogo inventado com link).
2. Nome em **negrito** (o prompt reserva negrito para nomes de jogos e preços): precisa ser um
   produto devolvido pelas ferramentas ou um termo que o próprio cliente escreveu.
3. Jogo do catálogo citado pelo nome (com ou sem link/negrito) sem ter sido consultado na sessão:
   obriga o agente a chamar buscar_produtos/obter_detalhes_produto antes de falar dele.
4. Títulos conhecidos que a loja NÃO vende, citados sem o cliente ter perguntado deles.
5. Resposta em inglês: a loja responde sempre em português do Brasil.

Limite honesto: um jogo inventado citado em texto corrido, sem negrito e fora da lista da regra 4,
não é detectável sem LLM; para ele vale o prompt.
"""

from __future__ import annotations

import re
import unicodedata

_LINK_PRODUTO = re.compile(r"\[([^\]]+)\]\([^)\s]*produto\.html\?id=([^)&\s]+)[^)]*\)")
_NEGRITO = re.compile(r"\*\*([^*\n]{2,90})\*\*")
_PRECO = re.compile(r"r\$|\d+[.,]\d{2}\b|%|^\d+$", re.I)

# Palavras de negrito que não são nome de jogo (rótulos do checkout, filtros, pagamento).
_GENERICAS = {
    "rpg", "rpgs", "jogo", "jogos", "turno", "turnos", "turn", "based", "coop", "co", "op", "multiplayer",
    "multijogador", "pvp", "pve", "single", "player", "online", "offline", "mundo", "aberto", "tempo", "real",
    "pausa", "acao", "tatico", "estrategia", "digital", "fisica", "midia", "pix", "cartao", "credito",
    "total", "subtotal", "preco", "desconto", "frete", "gratis", "entrega", "email", "mail", "endereco",
    "pedido", "resumo", "pagamento", "plano", "planos", "mensal", "trimestral", "semestral", "anual",
    "assinatura", "chave", "confirmo", "confirmar", "sim", "nao", "perfil", "importante", "atencao",
    "aguardando", "status", "cep", "cidade", "nome", "souls", "like", "dlc", "dlcs", "oraculo",
    "clique", "aqui", "botao", "card", "qr", "code", "link", "finalizar", "compra", "seguranca", "dica",
    "nota", "obs", "observacao", "meu", "meus", "minha", "calabouco", "copiar", "escaneie", "valor",
    "prazo", "envio", "rastreio", "modo", "modos", "combate", "estilo", "dificuldade", "categoria",
}

# Títulos/franquias populares que NÃO estão no catálogo (ver scripts/products.json).
_FORA_DO_CATALOGO = re.compile(
    r"\b(persona\s*\d|persona|disgaea|final fantasy|dragon quest|octopath|fire emblem|xcom|wasteland|"
    r"shin megami|chrono trigger|triangle strategy|darkest dungeon|sea of stars|mass effect|witcher|"
    r"cyberpunk|diablo|fallout|starfield|sekiro|bloodborne|lies of p|kingdom come|dragon'?s dogma|"
    r"monster hunter|path of exile|lost ark|icewind dale|planescape|neverwinter|solasta|"
    r"expedition 33|metaphor|unicorn overlord|like a dragon|yakuza|genshin|honkai|grim dawn|kenshi|"
    r"wartales|rogue trader|pathfinder:? kingmaker|pillars of eternity(?!\s*(ii|2)\b)|"
    r"divinity:? original sin 3|baldur'?s gate 4|dark souls 4|elden ring nightreign|tales of)\b",
    re.I,
)

_EN = {
    "the", "and", "is", "are", "you", "your", "for", "with", "this", "that", "would", "like", "have",
    "it", "of", "to", "however", "found", "some", "any", "which", "want", "not", "can", "here", "these",
    "if", "or", "we", "our", "about", "more", "information", "games", "game", "offers", "also",
}
_PT = {
    "o", "os", "as", "de", "do", "da", "dos", "das", "que", "nao", "e", "um", "uma", "para", "com", "voce",
    "temos", "jogo", "jogos", "por", "mas", "se", "no", "na", "em", "mais", "ou", "isso", "esse", "este",
    "quer", "posso", "sao", "tem", "seu", "sua", "sobre", "loja", "turnos",
}


_ROMANOS = {"ii": "2", "iii": "3", "iv": "4", "v": "5"}


def normalizar(texto: str) -> str:
    """Minúsculas, sem acento/pontuação e numerais romanos como dígitos ("Sin II" == "Sin 2")."""
    sem_acento = unicodedata.normalize("NFKD", texto or "").encode("ascii", "ignore").decode("ascii")
    palavras = re.sub(r"[^a-z0-9]+", " ", sem_acento.lower()).split()
    return " ".join(_ROMANOS.get(p, p) for p in palavras)


def _contem(maior: str, menor: str) -> bool:
    return bool(menor) and f" {menor} " in f" {maior} "


def _bate_nome(rotulo: str, nome: str) -> bool:
    r, n = normalizar(rotulo), normalizar(nome)
    return bool(r and n) and (_contem(n, r) or _contem(r, n))


_ES = {
    "el", "los", "las", "es", "con", "juego", "juegos", "tenemos", "puedes", "tambien", "pero", "muy",
    "usted", "quieres", "jugar", "hay", "del", "al", "y", "amigos", "recomiendo", "puede", "ofrece",
}


def _palavras_sem_links(texto: str) -> list[str]:
    return normalizar(re.sub(r"\([^)]*\)", " ", texto or "")).split()  # ignora URLs dos links


def parece_ingles(texto: str) -> bool:
    palavras = _palavras_sem_links(texto)
    en = sum(p in _EN for p in palavras)
    pt = sum(p in _PT for p in palavras)
    return en >= 4 and en > pt


def parece_espanhol(texto: str) -> bool:
    palavras = _palavras_sem_links(texto)
    es = sum(p in _ES for p in palavras)
    pt = sum(p in _PT for p in palavras)
    return es >= 4 and es > pt


def apelidos(nome: str) -> set[str]:
    """Formas com que um produto do catálogo costuma ser citado."""
    formas = {nome}
    formas.add(re.sub(r"\s+-\s+.*edition$", "", nome, flags=re.I))  # "Divinity: Original Sin 2"
    formas.add(re.sub(r":\s*enhanced edition$", "", nome, flags=re.I))  # "Baldur's Gate II"
    m = re.match(r"the elder scrolls [ivx]+:\s*(\w+)", nome, re.I)
    if m:
        formas.add(m.group(1))  # "Skyrim", "Oblivion"
    return {normalizar(f) for f in formas if normalizar(f)}


def _citacoes_do_catalogo(texto_norm: str, catalogo: list[dict]) -> list[tuple[str, str]]:
    """(id, nome) de cada produto do catálogo citado no texto, do apelido mais longo ao mais curto."""
    nomes = [normalizar(str(p["nome"])) for p in catalogo if p.get("nome")]
    pares = sorted(
        (
            (a, str(p.get("id")), str(p.get("nome")))
            for p in catalogo if p.get("nome")
            for a in apelidos(p["nome"])
            # Apelido curto que é prefixo de outro produto ("Baldur's Gate" x "Baldur's Gate 3") é ambíguo.
            if a == normalizar(p["nome"]) or not any(n != normalizar(p["nome"]) and n.startswith(a + " ") for n in nomes)
        ),
        key=lambda x: -len(x[0]),
    )
    restante = f" {texto_norm} "
    citados = []
    for apelido, pid, nome in pares:
        alvo = f" {apelido} "
        if alvo in restante:
            restante = restante.replace(alvo, " # ")  # "Divinity Original Sin 2" não conta como o 1
            if (pid, nome) not in citados:
                citados.append((pid, nome))
    return citados


def _negrito_e_nome_de_jogo(rotulo: str) -> bool:
    """Só trata como título o negrito com cara de nome próprio ("Octopath Traveler II", "Persona 5").
    Ênfase comum ("**três opções**", "**não**", "**Temos três opções**") não é conferida."""
    if _PRECO.search(rotulo) or rotulo.strip().endswith(":"):
        return False
    palavras = normalizar(rotulo).split()
    if not palavras or len(palavras) > 8 or palavras[0] in _GENERICAS:
        return False
    if all(p in _GENERICAS or p.isdigit() for p in palavras):
        return False
    originais = re.findall(r"[^\W_]+", rotulo)
    longas = [w for w in originais if len(w) > 3 and not w.isdigit()]
    return bool(originais) and originais[0][0].isupper() and all(w[0].isupper() for w in longas)


def problemas_da_resposta(texto: str, *, conhecidos: dict, catalogo: list[dict], pergunta: str) -> list[str]:
    conhecidos = {str(k): v for k, v in (conhecidos or {}).items()}
    pergunta_norm = normalizar(pergunta)
    problemas: list[str] = []

    for rotulo, pid in _LINK_PRODUTO.findall(texto):
        nome = conhecidos.get(pid)
        if not nome or not _bate_nome(rotulo, nome):
            problemas.append(f"link \"{rotulo}\" (id {pid}) não corresponde a um produto devolvido pelas ferramentas")

    # Tira o link junto com o negrito em volta ("**[Nome](url)**"); senão sobram "**" soltos que
    # emparelham com o próximo negrito e viram um falso "nome" (ex.: "** e **").
    sem_links = re.sub(r"\*{0,2}" + _LINK_PRODUTO.pattern + r"\*{0,2}", " ", texto)
    for rotulo in _NEGRITO.findall(sem_links):
        if not _negrito_e_nome_de_jogo(rotulo):
            continue
        if any(_bate_nome(rotulo, n) for n in conhecidos.values()) or _contem(pergunta_norm, normalizar(rotulo)):
            continue
        problemas.append(f"\"{rotulo}\" não é um produto devolvido pelas ferramentas")

    for pid, nome in _citacoes_do_catalogo(normalizar(texto), catalogo or []):
        if pid not in conhecidos:
            problemas.append(f"citou \"{nome}\" sem consultá-lo antes com buscar_produtos")

    for m in _FORA_DO_CATALOGO.finditer(texto):
        if not _contem(pergunta_norm, normalizar(m.group(0))):
            problemas.append(f"\"{m.group(0)}\" não existe no catálogo da loja")

    if parece_ingles(texto):
        problemas.append("a resposta está em inglês; responda em português do Brasil")
    elif parece_espanhol(texto):
        problemas.append("a resposta está em espanhol; responda em português do Brasil")

    vistos, unicos = set(), []
    for p in problemas:
        if p not in vistos:
            vistos.add(p)
            unicos.append(p)
    return unicos
