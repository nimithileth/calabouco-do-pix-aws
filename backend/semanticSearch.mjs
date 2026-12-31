/**
 * semanticSearch.mjs — Lambda para busca semântica com embeddings (Desafio 2)
 *
 * Rota: GET /search?q=...
 * Pública (sem autenticação JWT).
 *
 * Fluxo:
 *  1. Valida e sanitiza a query (2–200 chars)
 *  2. Gera embedding da query via Amazon Bedrock (titan-embed-text-v2:0)
 *  3. Calcula similaridade de cosseno contra catalog-embeddings.json (empacotado)
 *  4. Retorna top-k resultados acima do threshold, ordenados por score
 *  5. Fallback lexical se Bedrock falhar, com mode: "lexical_fallback"
 */

import { BedrockRuntimeClient, InvokeModelCommand } from "@aws-sdk/client-bedrock-runtime";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { join, dirname } from "node:path";
import { readFileSync } from "node:fs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

// Carregado uma vez no cold start — 20 itens × ~1536 floats = ~120 KB
let catalogEmbeddings = null;
function getEmbeddings() {
    if (!catalogEmbeddings) {
        try {
            const raw = readFileSync(join(__dirname, "data/catalog-embeddings.json"), "utf-8");
            catalogEmbeddings = JSON.parse(raw);
        } catch {
            catalogEmbeddings = [];
        }
    }
    return catalogEmbeddings;
}

const bedrockClient = new BedrockRuntimeClient({ region: process.env.AWS_REGION || "us-east-1" });
const EMBED_MODEL = process.env.EMBED_MODEL_ID || "amazon.titan-embed-text-v2:0";
const TOP_K = 5;
// Domínio da loja configurável (o site do Desafio 3 usa outro domínio). Sem barra final.
const STORE_URL = (process.env.STORE_URL || "https://d3eiz2ykv9d06r.cloudfront.net").replace(/\/$/, "");
const THRESHOLD = 0.25; // similaridade mínima para não trazer lixo

/** Calcula similaridade de cosseno entre dois vetores. */
export function cosineSimilarity(a, b) {
    if (!a || !b || a.length !== b.length) return 0;
    let dot = 0, normA = 0, normB = 0;
    for (let i = 0; i < a.length; i++) {
        dot += a[i] * b[i];
        normA += a[i] * a[i];
        normB += b[i] * b[i];
    }
    const denom = Math.sqrt(normA) * Math.sqrt(normB);
    return denom === 0 ? 0 : dot / denom;
}

/** Gera embedding de texto via Bedrock Titan. */
async function generateEmbedding(text) {
    const body = JSON.stringify({ inputText: text });
    const cmd = new InvokeModelCommand({
        modelId: EMBED_MODEL,
        contentType: "application/json",
        accept: "application/json",
        body,
    });
    const response = await bedrockClient.send(cmd);
    const result = JSON.parse(Buffer.from(response.body).toString("utf-8"));
    return result.embedding;
}

/** Fallback: busca lexical simples por nome/descrição/tags. */
function lexicalSearch(query, embeddings) {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    return embeddings
        .map((entry) => {
            const text = `${entry.nome} ${entry.descricao || ""} ${(entry.tags || []).join(" ")}`.toLowerCase();
            const matches = terms.filter((t) => text.includes(t)).length;
            return { ...entry, score: matches / terms.length };
        })
        .filter((e) => e.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, TOP_K);
}

export const handler = async (event) => {
    const bruto = event.queryStringParameters?.q;

    // Sanitiza ANTES de validar o tamanho: remove caracteres de controle e espaços das pontas,
    // para que "   " ou "\u0000\u0001" não passem como query válida (e não cheguem ao Bedrock).
    const sanitizedQuery = (typeof bruto === "string" ? bruto : "").replace(/[\x00-\x1F\x7F]/g, "").trim();

    if (sanitizedQuery.length < 2 || sanitizedQuery.length > 200) {
        return {
            statusCode: 400,
            headers: { "Content-Type": "application/json; charset=utf-8" },
            body: JSON.stringify({ message: "Parâmetro 'q' deve ter entre 2 e 200 caracteres." }),
        };
    }

    const embeddings = getEmbeddings();

    let results = [];
    let mode = "semantic";

    try {
        const queryVec = await generateEmbedding(sanitizedQuery);
        results = embeddings
            .map((entry) => ({
                id: entry.id,
                nome: entry.nome,
                descricao: entry.descricao,
                preco: entry.preco,
                imagem: entry.imagem,
                categoria: entry.categoria,
                tags: entry.tags || [],
                modos: entry.modos || [],
                estiloDeCombate: entry.estiloDeCombate || null,
                url: `${STORE_URL}/produto.html?id=${entry.id}`,
                score: cosineSimilarity(queryVec, entry.embedding),
            }))
            .filter((e) => e.score >= THRESHOLD)
            .sort((a, b) => b.score - a.score)
            .slice(0, TOP_K)
            .map(({ embedding: _e, ...rest }) => rest); // nunca expõe vetores
    } catch (err) {
        console.warn("Bedrock indisponível, usando fallback lexical:", err.message);
        mode = "lexical_fallback";
        results = lexicalSearch(sanitizedQuery, embeddings).map(({ embedding: _e, ...rest }) => rest);
    }

    return {
        statusCode: 200,
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ mode, query: sanitizedQuery, results }),
    };
};
