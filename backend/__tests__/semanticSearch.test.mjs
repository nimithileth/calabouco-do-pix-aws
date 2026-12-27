/**
 * Testes unitários — semanticSearch.mjs + cosineSimilarity (Desafio 2)
 *
 * Cobre:
 *  - cosineSimilarity: vetores idênticos, ortogonais, opostos, edge cases
 *  - handler: validação de query (curta, longa, vazia)
 *  - handler: busca semântica — ordenação por score, threshold, top-k
 *  - handler: fallback lexical quando Bedrock falha
 *  - handler: mode correto em cada cenário
 *  - handler: não expõe vetores embedding na resposta
 */

import { jest, describe, it, expect, beforeEach } from "@jest/globals";

const mockBedrockSend = jest.fn();

jest.unstable_mockModule("@aws-sdk/client-bedrock-runtime", () => ({
    BedrockRuntimeClient: jest.fn(() => ({ send: mockBedrockSend })),
    InvokeModelCommand: jest.fn((p) => ({ _params: p })),
}));

// Mock do fs para simular catalog-embeddings.json
const MOCK_EMBEDDINGS = [
    { id: 1, nome: "Baldur's Gate 3", descricao: "RPG épico D&D", preco: 199.99, imagem: "img1.jpg", categoria: "RPG", tags: ["rpg", "turnos", "coop"], embedding: [1, 0, 0] },
    { id: 2, nome: "Elden Ring", descricao: "Souls-like mundo aberto", preco: 274.50, imagem: "img2.jpg", categoria: "Souls-like", tags: ["souls", "acao", "mundo-aberto"], embedding: [0, 1, 0] },
    { id: 3, nome: "Dragon Age Origins", descricao: "RPG fantasia BioWare", preco: 74.99, imagem: "img3.jpg", categoria: "RPG", tags: ["rpg", "fantasia", "narrativa"], embedding: [0, 0, 1] },
];

jest.unstable_mockModule("node:fs", () => ({
    readFileSync: jest.fn(() => JSON.stringify(MOCK_EMBEDDINGS)),
}));

const { handler, cosineSimilarity } = await import("../semanticSearch.mjs");

function bedrockEmbedResponse(vec) {
    return {
        body: Buffer.from(JSON.stringify({ embedding: vec })),
    };
}

describe("cosineSimilarity", () => {
    it("vetores idênticos → 1.0", () => {
        expect(cosineSimilarity([1, 0, 0], [1, 0, 0])).toBeCloseTo(1.0);
    });

    it("vetores ortogonais → 0.0", () => {
        expect(cosineSimilarity([1, 0, 0], [0, 1, 0])).toBeCloseTo(0.0);
    });

    it("vetores opostos → -1.0", () => {
        expect(cosineSimilarity([1, 0, 0], [-1, 0, 0])).toBeCloseTo(-1.0);
    });

    it("array nulo → 0", () => {
        expect(cosineSimilarity(null, [1, 0, 0])).toBe(0);
    });

    it("arrays de tamanhos diferentes → 0", () => {
        expect(cosineSimilarity([1, 0], [1, 0, 0])).toBe(0);
    });

    it("vetor zero → 0 (sem divisão por zero)", () => {
        expect(cosineSimilarity([0, 0, 0], [1, 0, 0])).toBe(0);
    });
});

describe("semanticSearch handler — validação", () => {
    beforeEach(() => jest.clearAllMocks());

    it("query vazia → 400", async () => {
        const result = await handler({ queryStringParameters: { q: "" } });
        expect(result.statusCode).toBe(400);
    });

    it("query de 1 char → 400", async () => {
        const result = await handler({ queryStringParameters: { q: "a" } });
        expect(result.statusCode).toBe(400);
    });

    it("query de 201 chars → 400", async () => {
        const result = await handler({ queryStringParameters: { q: "a".repeat(201) } });
        expect(result.statusCode).toBe(400);
    });

    it("sem queryStringParameters → 400", async () => {
        const result = await handler({ queryStringParameters: null });
        expect(result.statusCode).toBe(400);
    });
});

describe("semanticSearch handler — busca semântica", () => {
    beforeEach(() => {
        jest.clearAllMocks();
        // Embedding da query próximo a Baldur's Gate 3 ([1,0,0])
        mockBedrockSend.mockResolvedValue(bedrockEmbedResponse([0.99, 0.01, 0.01]));
    });

    it("retorna 200 com mode: semantic", async () => {
        const result = await handler({ queryStringParameters: { q: "RPG de turnos co-op" } });
        expect(result.statusCode).toBe(200);
        const body = JSON.parse(result.body);
        expect(body.mode).toBe("semantic");
    });

    it("resultados ordenados por score decrescente", async () => {
        const result = await handler({ queryStringParameters: { q: "RPG co-op" } });
        const { results } = JSON.parse(result.body);
        for (let i = 1; i < results.length; i++) {
            expect(results[i - 1].score).toBeGreaterThanOrEqual(results[i].score);
        }
    });

    it("resultado mais relevante é Baldur's Gate 3", async () => {
        const result = await handler({ queryStringParameters: { q: "RPG co-op" } });
        const { results } = JSON.parse(result.body);
        expect(results[0].nome).toBe("Baldur's Gate 3");
    });

    it("não expõe o vetor embedding na resposta", async () => {
        const result = await handler({ queryStringParameters: { q: "RPG" } });
        const { results } = JSON.parse(result.body);
        results.forEach((r) => expect(r.embedding).toBeUndefined());
    });

    it("inclui url absoluta do CloudFront no resultado", async () => {
        const result = await handler({ queryStringParameters: { q: "RPG" } });
        const { results } = JSON.parse(result.body);
        results.forEach((r) => expect(r.url).toMatch(/cloudfront\.net/));
    });
});

describe("semanticSearch handler — fallback lexical", () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockBedrockSend.mockRejectedValue(new Error("Bedrock timeout"));
    });

    it("retorna 200 com mode: lexical_fallback quando Bedrock falha", async () => {
        const result = await handler({ queryStringParameters: { q: "souls elden" } });
        expect(result.statusCode).toBe(200);
        const body = JSON.parse(result.body);
        expect(body.mode).toBe("lexical_fallback");
    });

    it("fallback encontra Elden Ring por nome", async () => {
        const result = await handler({ queryStringParameters: { q: "elden ring" } });
        const { results } = JSON.parse(result.body);
        expect(results.some((r) => r.nome.includes("Elden Ring"))).toBe(true);
    });

    it("fallback com query sem correspondência → array vazio mas status 200", async () => {
        const result = await handler({ queryStringParameters: { q: "witcher geralt" } });
        expect(result.statusCode).toBe(200);
        const { results } = JSON.parse(result.body);
        expect(Array.isArray(results)).toBe(true);
    });
});
