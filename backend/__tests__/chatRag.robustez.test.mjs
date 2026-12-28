/**
 * Testes de regressão — chatRag.mjs
 *  - BE-03: body JSON que não é objeto → 400 (antes: TypeError → 500)
 *  - BE-04: limite de preço só casa com indicação monetária
 *  - BE-05: regex "mais caro" não casa "mais características"
 *  - BE-06: stripInternalIds não corrompe texto comum
 *  - BE-16: message só com espaços/controles → 400 sem chamar o Bedrock
 */

import { jest, describe, it, expect, beforeEach } from "@jest/globals";

const mockBedrockSend = jest.fn();

jest.unstable_mockModule("@aws-sdk/client-bedrock-runtime", () => ({
    BedrockRuntimeClient: jest.fn(() => ({ send: mockBedrockSend })),
    InvokeModelCommand: jest.fn((p) => ({ _params: p })),
}));

jest.unstable_mockModule("node:fs", () => ({
    readFileSync: jest.fn(() => JSON.stringify([
        { id: 14, nome: "Tyranny", descricao: "CRPG", preco: 59.9, tags: [], embedding: [1, 0, 0] },
    ])),
}));

jest.unstable_mockModule("../semanticSearch.mjs", () => ({
    cosineSimilarity: jest.fn(() => 0),
}));

const { handler, extractPriceLimit, PRICE_SORT_PATTERNS, stripInternalIds } = await import("../chatRag.mjs");

const JSON_UTF8 = "application/json; charset=utf-8";

// ─── BE-03 / BE-16: validação do body e da mensagem ──────────────────────────

describe("chatRag — body que não é objeto (BE-03)", () => {
    beforeEach(() => mockBedrockSend.mockReset());

    it.each([
        ["null", "null"],
        ["número", "42"],
        ["array", "[1,2]"],
        ["string JSON", '"oi"'],
        ["booleano", "true"],
        ["JSON inválido", "{oops"],
    ])("body %s → 400 com JSON válido e charset, sem chamar o Bedrock", async (_rotulo, bruto) => {
        const r = await handler({ body: bruto });
        expect(r.statusCode).toBe(400);
        expect(r.headers["Content-Type"]).toBe(JSON_UTF8);
        expect(JSON.parse(r.body).message).toEqual(expect.any(String));
        expect(mockBedrockSend).not.toHaveBeenCalled();
    });
});

describe("chatRag — message vazia após sanitização (BE-16)", () => {
    beforeEach(() => mockBedrockSend.mockReset());

    it.each([
        ["só caractere de controle (BEL)", "\u0007"],
        ["só controles", "\u0000\u0001\u001f\u007f"],
        ["só espaços e tabs", " \t \n "],
        ["controles misturados com espaços", " \u0007 \u0000 "],
    ])("message %s → 400 e Bedrock não é chamado", async (_rotulo, message) => {
        const r = await handler({ body: JSON.stringify({ message }) });
        expect(r.statusCode).toBe(400);
        expect(r.headers["Content-Type"]).toBe(JSON_UTF8);
        expect(mockBedrockSend).not.toHaveBeenCalled();
    });

    it.each([
        ["número", 5],
        ["objeto", { a: 1 }],
        ["array", ["oi"]],
    ])("message %s → 400", async (_rotulo, message) => {
        const r = await handler({ body: JSON.stringify({ message }) });
        expect(r.statusCode).toBe(400);
        expect(mockBedrockSend).not.toHaveBeenCalled();
    });
});

// ─── BE-04: limite de preço ──────────────────────────────────────────────────

describe("chatRag — extractPriceLimit (BE-04)", () => {
    it.each([
        ["abaixo de 100", 100],
        ["abaixo de R$ 100", 100],
        ["até R$ 59,90", 59.9],
        ["até 59,90 reais", 59.9],
        ["menos de 80 reais", 80],
        ["jogos de até R$50", 50],
        ["abaixo de 100 reais", 100],
        ["Jogos ABAIXO DE 100", 100],
        ["ate R$ 20", 20],
        ["menos de 12.5 real", 12.5],
    ])('"%s" casa e extrai %d', (frase, valor) => {
        expect(extractPriceLimit(frase)).toBe(valor);
    });

    it.each([
        "até 4 jogadores",
        "co-op para até 4 jogadores",
        "até 2 pessoas",
        "menos de 10 horas de jogo",
        "até o fim",
        "abaixo de 3 amigos",
        "abaixo de 59,90 jogadores",
        "menos de 100",
        "me recomenda um rpg",
    ])('"%s" NÃO casa', (frase) => {
        expect(extractPriceLimit(frase)).toBeNull();
    });
});

describe("chatRag — detecção de limite pelo handler (BE-04)", () => {
    beforeEach(() => mockBedrockSend.mockReset());

    it('"co-op para até 4 jogadores" não vira filtro de preço (sem nota "PRODUTOS ATÉ")', async () => {
        mockBedrockSend
            .mockResolvedValueOnce({ body: Buffer.from(JSON.stringify({ embedding: [1, 0, 0] })) })
            .mockResolvedValueOnce({ body: Buffer.from(JSON.stringify({ output: { message: { content: [{ text: "ok" }] } } })) });
        const r = await handler({ body: JSON.stringify({ message: "co-op para até 4 jogadores" }) });
        expect(r.statusCode).toBe(200);
        const chat = mockBedrockSend.mock.calls.find((c) => JSON.parse(c[0]._params.body).system);
        expect(JSON.parse(chat[0]._params.body).system[0].text).not.toContain("PRODUTOS ATÉ");
    });
});

// ─── BE-05: "mais caro" ──────────────────────────────────────────────────────

describe("chatRag — regex expensive (BE-05)", () => {
    it.each([
        "mais caro",
        "qual o jogo mais caro?",
        "o mais cara",
        "os mais caros",
        "maior preço",
        "preço mais alto",
        "MAIS CARO",
    ])('"%s" casa', (frase) => {
        expect(PRICE_SORT_PATTERNS.expensive.test(frase)).toBe(true);
    });

    it.each([
        "mais características",
        "quero mais caracteres",
        "um herói mais carismático",
        "mais cartas",
        "maior precisão",
    ])('"%s" NÃO casa', (frase) => {
        expect(PRICE_SORT_PATTERNS.expensive.test(frase)).toBe(false);
    });
});

// ─── BE-06: stripInternalIds ─────────────────────────────────────────────────

describe("chatRag — stripInternalIds (BE-06)", () => {
    it.each([
        "Roda em Android 12 e Windows 11.",
        "Feito pela id Software em 1993.",
        "A Idade das Trevas",
        "Uma ideia 3 vezes melhor",
        "Todos os Ids são internos",
        "Bid 3 no leilão",
        "Veja [Tyranny](https://loja.example/produto.html?id=14).",
        "https://loja.example/produto.html?x=1&id=14",
    ])('preserva "%s"', (texto) => {
        expect(stripInternalIds(texto)).toBe(texto);
    });

    it.each([
        ["Recomendo Tyranny (id=14) por R$ 59,90.", "Recomendo Tyranny por R$ 59,90."],
        ["Elden Ring (ID: 18).", "Elden Ring."],
        ["Elden Ring (id 18) é ótimo", "Elden Ring é ótimo"],
        ["Tyranny id=14 é bom", "Tyranny é bom"],
        ["Tyranny ID: 14.", "Tyranny."],
    ])('remove id interno de "%s"', (entrada, esperado) => {
        expect(stripInternalIds(entrada)).toBe(esperado);
    });
});
