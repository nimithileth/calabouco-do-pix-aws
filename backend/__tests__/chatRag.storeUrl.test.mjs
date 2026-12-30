/**
 * Testes — STORE_URL configurável em chatRag.mjs (Desafio 3)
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
        { id: 14, nome: "Tyranny", descricao: "CRPG vilão", preco: 59.9, imagem: "img.jpg", tags: ["crpg"], embedding: [1, 0, 0] },
    ])),
}));
jest.unstable_mockModule("../semanticSearch.mjs", () => ({
    cosineSimilarity: jest.fn((a, b) => (a && b && a[0] === b[0] ? 1 : 0)),
}));

const ORIGINAL = process.env.STORE_URL;
const ANTIGO = "https://d3eiz2ykv9d06r.cloudfront.net";

async function carregar(storeUrl) {
    if (storeUrl === undefined) delete process.env.STORE_URL;
    else process.env.STORE_URL = storeUrl;
    jest.resetModules();
    const { handler } = await import("../chatRag.mjs");
    mockBedrockSend.mockReset();
    mockBedrockSend
        .mockResolvedValueOnce({ body: Buffer.from(JSON.stringify({ embedding: [1, 0, 0] })) })
        .mockResolvedValueOnce({ body: Buffer.from(JSON.stringify({ output: { message: { content: [{ text: "Recomendo Tyranny." }] } } })) });
    const result = await handler({ body: JSON.stringify({ message: "Qual CRPG você recomenda?" }) });
    const systemPrompt = JSON.parse(mockBedrockSend.mock.calls[1][0]._params.body);
    return { body: JSON.parse(result.body), prompt: JSON.stringify(systemPrompt) };
}

describe("chatRag — STORE_URL", () => {
    beforeEach(() => jest.clearAllMocks());
    afterEach(() => {
        if (ORIGINAL === undefined) delete process.env.STORE_URL;
        else process.env.STORE_URL = ORIGINAL;
    });

    it("com STORE_URL, sources[].url e o prompt usam o novo domínio", async () => {
        const { body, prompt } = await carregar("https://exemplo-d3.cloudfront.net");
        expect(body.sources.length).toBeGreaterThan(0);
        body.sources.forEach((s) => expect(s.url).toBe(`https://exemplo-d3.cloudfront.net/produto.html?id=${s.id}`));
        expect(prompt).toContain("https://exemplo-d3.cloudfront.net/produto.html?id=<id>");
        expect(prompt).not.toContain("d3eiz2ykv9d06r");
    });

    it("remove a barra final de STORE_URL", async () => {
        const { body } = await carregar("https://exemplo-d3.cloudfront.net/");
        body.sources.forEach((s) => expect(s.url).toBe(`https://exemplo-d3.cloudfront.net/produto.html?id=${s.id}`));
    });

    it("sem STORE_URL, usa o domínio antigo", async () => {
        const { body, prompt } = await carregar(undefined);
        body.sources.forEach((s) => expect(s.url).toBe(`${ANTIGO}/produto.html?id=${s.id}`));
        expect(prompt).toContain(`${ANTIGO}/produto.html?id=<id>`);
    });
});
