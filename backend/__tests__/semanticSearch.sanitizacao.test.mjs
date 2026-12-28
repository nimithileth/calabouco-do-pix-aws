/**
 * Testes de regressão — semanticSearch.mjs (BE-16): a query é sanitizada ANTES da validação de
 * tamanho; vazia, só espaços ou só caracteres de controle → 400 sem chamar o Bedrock.
 */

import { jest, describe, it, expect, beforeEach } from "@jest/globals";

const mockBedrockSend = jest.fn();

jest.unstable_mockModule("@aws-sdk/client-bedrock-runtime", () => ({
    BedrockRuntimeClient: jest.fn(() => ({ send: mockBedrockSend })),
    InvokeModelCommand: jest.fn((p) => ({ _params: p })),
}));
jest.unstable_mockModule("node:fs", () => ({
    readFileSync: jest.fn(() => JSON.stringify([
        { id: 1, nome: "Baldur's Gate 3", descricao: "RPG", preco: 199.99, tags: ["rpg"], embedding: [1, 0, 0] },
    ])),
}));

const { handler } = await import("../semanticSearch.mjs");

describe("semanticSearch — sanitização antes da validação (BE-16)", () => {
    beforeEach(() => mockBedrockSend.mockReset());

    it.each([
        ["só espaços", "   "],
        ["só controles", "\u0000\u0001"],
        ["controles e espaços", " \u0007 \t "],
        ["um caractere útil entre controles", "\u0000a\u0001"],
        ["um caractere com espaços", "  a  "],
    ])("q com %s → 400 e Bedrock não é chamado", async (_rotulo, q) => {
        const r = await handler({ queryStringParameters: { q } });
        expect(r.statusCode).toBe(400);
        expect(r.headers["Content-Type"]).toBe("application/json; charset=utf-8");
        expect(JSON.parse(r.body).message).toBe("Parâmetro 'q' deve ter entre 2 e 200 caracteres.");
        expect(mockBedrockSend).not.toHaveBeenCalled();
    });

    it("200 chars úteis + controles extras é aceito (tamanho vale depois de sanitizar)", async () => {
        mockBedrockSend.mockResolvedValueOnce({ body: Buffer.from(JSON.stringify({ embedding: [1, 0, 0] })) });
        const q = "\u0000" + "a".repeat(200) + "\u0001  ";
        const r = await handler({ queryStringParameters: { q } });
        expect(r.statusCode).toBe(200);
        expect(JSON.parse(r.body).query).toBe("a".repeat(200));
    });

    it("query com controles no meio é limpa antes de ir ao Bedrock", async () => {
        mockBedrockSend.mockResolvedValueOnce({ body: Buffer.from(JSON.stringify({ embedding: [1, 0, 0] })) });
        const r = await handler({ queryStringParameters: { q: "  rp\u0000g  " } });
        expect(r.statusCode).toBe(200);
        expect(JSON.parse(r.body).query).toBe("rpg");
        expect(JSON.parse(mockBedrockSend.mock.calls[0][0]._params.body).inputText).toBe("rpg");
    });
});
