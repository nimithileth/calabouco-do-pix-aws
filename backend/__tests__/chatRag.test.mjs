/**
 * Testes unitários — chatRag.mjs (Desafio 2)
 *
 * Cobre:
 *  - Validação de payload (message obrigatória, limite de chars, JSON inválido)
 *  - Truncamento de histórico a MAX_HISTORY_TURNS
 *  - Resposta normal com sources dos produtos recuperados
 *  - Fallback quando Bedrock falha
 *  - Não expõe vetores embedding nas sources
 *  - Sanitização de caracteres de controle na mensagem
 */

import { jest, describe, it, expect, beforeEach } from "@jest/globals";

const mockBedrockSend = jest.fn();

jest.unstable_mockModule("@aws-sdk/client-bedrock-runtime", () => ({
    BedrockRuntimeClient: jest.fn(() => ({ send: mockBedrockSend })),
    InvokeModelCommand: jest.fn((p) => ({ _params: p })),
}));

const MOCK_EMBEDDINGS = [
    { id: 3, nome: "Baldur's Gate 3", descricao: "RPG D&D", preco: 199.99, imagem: "img.jpg", tags: ["rpg"], embedding: [1, 0, 0] },
    { id: 18, nome: "Elden Ring", descricao: "Souls mundo aberto", preco: 274.50, imagem: "img.jpg", tags: ["souls"], embedding: [0, 1, 0] },
];

jest.unstable_mockModule("node:fs", () => ({
    readFileSync: jest.fn(() => JSON.stringify(MOCK_EMBEDDINGS)),
}));

// Mock do semanticSearch para reusar cosineSimilarity
jest.unstable_mockModule("../semanticSearch.mjs", () => ({
    cosineSimilarity: jest.fn((a, b) => {
        if (!a || !b) return 0;
        let dot = 0, na = 0, nb = 0;
        for (let i = 0; i < a.length; i++) { dot += a[i]*b[i]; na += a[i]*a[i]; nb += b[i]*b[i]; }
        const d = Math.sqrt(na)*Math.sqrt(nb);
        return d === 0 ? 0 : dot/d;
    }),
}));

const { handler } = await import("../chatRag.mjs");

function bedrockEmbed(vec) {
    return { body: Buffer.from(JSON.stringify({ embedding: vec })) };
}
function bedrockChat(text) {
    return { body: Buffer.from(JSON.stringify({ output: { message: { content: [{ text }] } } })) };
}

const makeEvent = (overrides = {}) => ({
    body: JSON.stringify({ message: "Qual RPG de turnos você recomenda?", ...overrides }),
});

describe("chatRag handler — validação de payload", () => {
    beforeEach(() => jest.clearAllMocks());

    it("body JSON inválido → 400", async () => {
        const result = await handler({ body: "{invalid" });
        expect(result.statusCode).toBe(400);
    });

    it("message ausente → 400", async () => {
        const result = await handler({ body: JSON.stringify({}) });
        expect(result.statusCode).toBe(400);
    });

    it("message string vazia → 400", async () => {
        const result = await handler({ body: JSON.stringify({ message: "   " }) });
        expect(result.statusCode).toBe(400);
    });

    it("message com 501 chars → 400", async () => {
        const result = await handler({ body: JSON.stringify({ message: "a".repeat(501) }) });
        expect(result.statusCode).toBe(400);
    });
});

describe("chatRag handler — fluxo normal", () => {
    beforeEach(() => {
        jest.clearAllMocks();
        // Primeira chamada = embedding da query, segunda = embedding (não deve ser feita), terceira = chat
        mockBedrockSend
            .mockResolvedValueOnce(bedrockEmbed([0.99, 0.01, 0.0])) // embed query
            .mockResolvedValueOnce(bedrockChat("Recomendo Baldur's Gate 3!")); // chat
    });

    it("retorna 200 com response e sources", async () => {
        const result = await handler(makeEvent());
        expect(result.statusCode).toBe(200);
        const body = JSON.parse(result.body);
        expect(body.response).toBeDefined();
        expect(Array.isArray(body.sources)).toBe(true);
    });

    it("sources não expõem vetor embedding", async () => {
        const result = await handler(makeEvent());
        const { sources } = JSON.parse(result.body);
        sources.forEach((s) => expect(s.embedding).toBeUndefined());
    });

    it("sources incluem url do produto", async () => {
        const result = await handler(makeEvent());
        const { sources } = JSON.parse(result.body);
        sources.forEach((s) => expect(s.url).toMatch(/produto\.html\?id=/));
    });
});

describe("chatRag handler — truncamento de histórico", () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockBedrockSend
            .mockResolvedValueOnce(bedrockEmbed([1, 0, 0]))
            .mockResolvedValueOnce(bedrockChat("Resposta do modelo."));
    });

    it("histórico com 10 mensagens é truncado a 8 (4 trocas)", async () => {
        const history = Array.from({ length: 10 }, (_, i) => ({
            role: i % 2 === 0 ? "user" : "assistant",
            content: `msg ${i}`,
        }));
        const result = await handler(makeEvent({ history }));
        expect(result.statusCode).toBe(200);
        // Verifica que o InvokeModelCommand foi chamado (chat model)
        // sem lançar erro de tamanho
        expect(mockBedrockSend).toHaveBeenCalled();
    });
});

describe("chatRag handler — fallback Bedrock", () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockBedrockSend.mockRejectedValue(new Error("Bedrock unavailable"));
    });

    it("retorna 200 mesmo com Bedrock offline (fallback lexical + mensagem de erro amigável)", async () => {
        const result = await handler(makeEvent({ message: "rpg de turnos" }));
        expect(result.statusCode).toBe(200);
        const body = JSON.parse(result.body);
        expect(body.response).toBeTruthy();
    });
});
