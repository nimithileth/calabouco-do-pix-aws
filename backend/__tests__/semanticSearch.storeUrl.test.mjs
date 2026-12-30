/**
 * Testes — STORE_URL configurável em semanticSearch.mjs (Desafio 3)
 * O módulo lê a variável no import: cada teste reimporta com o ambiente desejado.
 */
import { jest, describe, it, expect, beforeEach, afterEach } from "@jest/globals";

const mockBedrockSend = jest.fn();

jest.unstable_mockModule("@aws-sdk/client-bedrock-runtime", () => ({
    BedrockRuntimeClient: jest.fn(() => ({ send: mockBedrockSend })),
    InvokeModelCommand: jest.fn((p) => ({ _params: p })),
}));
jest.unstable_mockModule("node:fs", () => ({
    readFileSync: jest.fn(() => JSON.stringify([
        { id: 1, nome: "Baldur's Gate 3", descricao: "RPG", preco: 199.99, imagem: "i.jpg", categoria: "RPG", tags: ["rpg"], embedding: [1, 0, 0] },
    ])),
}));

const ORIGINAL = process.env.STORE_URL;
const ANTIGO = "https://d3eiz2ykv9d06r.cloudfront.net";

async function buscar(storeUrl) {
    if (storeUrl === undefined) delete process.env.STORE_URL;
    else process.env.STORE_URL = storeUrl;
    jest.resetModules();
    const { handler } = await import("../semanticSearch.mjs");
    mockBedrockSend.mockReset();
    mockBedrockSend.mockResolvedValue({ body: Buffer.from(JSON.stringify({ embedding: [1, 0, 0] })) });
    const result = await handler({ queryStringParameters: { q: "RPG" } });
    return JSON.parse(result.body).results;
}

describe("semanticSearch — STORE_URL", () => {
    beforeEach(() => jest.clearAllMocks());
    afterEach(() => {
        if (ORIGINAL === undefined) delete process.env.STORE_URL;
        else process.env.STORE_URL = ORIGINAL;
    });

    it("com STORE_URL, results[].url usa o novo domínio", async () => {
        const results = await buscar("https://exemplo-d3.cloudfront.net");
        expect(results.length).toBeGreaterThan(0);
        results.forEach((r) => expect(r.url).toBe(`https://exemplo-d3.cloudfront.net/produto.html?id=${r.id}`));
    });

    it("remove a barra final de STORE_URL", async () => {
        const results = await buscar("https://exemplo-d3.cloudfront.net/");
        results.forEach((r) => expect(r.url).toBe(`https://exemplo-d3.cloudfront.net/produto.html?id=${r.id}`));
    });

    it("sem STORE_URL, usa o domínio antigo", async () => {
        const results = await buscar(undefined);
        results.forEach((r) => expect(r.url).toBe(`${ANTIGO}/produto.html?id=${r.id}`));
    });
});
