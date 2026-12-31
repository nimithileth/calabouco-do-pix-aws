/**
 * generate-embeddings.mjs — Gera embeddings de todos os produtos com Amazon Bedrock Titan
 *
 * Uso:
 *   node scripts/generate-embeddings.mjs             # real com Bedrock
 *   node scripts/generate-embeddings.mjs --dry-run   # vetores dummy (dimensão 1536)
 *
 * Lê:    backend/data/products-enriched.json
 * Salva: backend/data/catalog-embeddings.json
 *
 * Estratégia: texto de embedding = nome + tags + sinopseExpandida + mecanicasPrincipais
 * Sem banco vetorial — 20 itens × ~1536 floats = ~120 KB empacotados com a Lambda.
 */

import { BedrockRuntimeClient, InvokeModelCommand } from "@aws-sdk/client-bedrock-runtime";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DRY_RUN = process.argv.includes("--dry-run");
const EMBED_MODEL = process.env.EMBED_MODEL_ID || "amazon.titan-embed-text-v2:0";
const INPUT_PATH = join(__dirname, "../backend/data/products-enriched.json");
const OUTPUT_PATH = join(__dirname, "../backend/data/catalog-embeddings.json");

function buildEmbedText(product) {
    const tags = (product.tags || []).join(", ");
    const mecanicas = (product.mecanicasPrincipais || []).join(", ");
    // Modos e estilo de combate auditados na Steam (scripts/catalog-metadata.mjs): deixam claro no
    // vetor que Skyrim é single-player e que Dark Souls III é ação em tempo real, não por turnos.
    const modos = (product.modos || []).length ? `Modos: ${product.modos.join(", ")}` : "";
    const combate = product.estiloDeCombate ? `Combate: ${product.estiloDeCombate}` : "";
    return [
        product.nome,
        product.categoria || "",
        modos,
        combate,
        tags,
        product.sinopseExpandida || product.descricao || "",
        mecanicas,
        product.estiloDeJogo || "",
        product.publicoAlvo || "",
    ].filter(Boolean).join(". ").slice(0, 2048); // Titan v2 aceita até 8192 tokens
}

async function getEmbedding(text, client) {
    const cmd = new InvokeModelCommand({
        modelId: EMBED_MODEL,
        contentType: "application/json",
        accept: "application/json",
        body: JSON.stringify({ inputText: text }),
    });
    const res = await client.send(cmd);
    const parsed = JSON.parse(Buffer.from(res.body).toString("utf-8"));
    return parsed.embedding;
}

function dummyEmbedding(dim = 1536) {
    // Vetor pseudoaleatório normalizado — apenas para CI/dry-run
    const vec = Array.from({ length: dim }, () => (Math.random() - 0.5));
    const norm = Math.sqrt(vec.reduce((s, x) => s + x * x, 0));
    return vec.map((x) => x / norm);
}

async function main() {
    console.log(`\n🔮 Geração de Embeddings — Calabouço do Pix`);
    console.log(`Modo: ${DRY_RUN ? "DRY-RUN (vetores dummy)" : "REAL (Amazon Bedrock Titan)"}`);
    console.log(`Modelo: ${EMBED_MODEL}\n`);

    let products;
    try {
        products = JSON.parse(readFileSync(INPUT_PATH, "utf-8"));
    } catch {
        console.error(`❌ Arquivo não encontrado: ${INPUT_PATH}`);
        console.error("   Execute primeiro: node scripts/enrich-catalog.mjs");
        process.exit(1);
    }

    mkdirSync(dirname(OUTPUT_PATH), { recursive: true });

    const client = DRY_RUN ? null : new BedrockRuntimeClient({ region: process.env.AWS_REGION || "us-east-1" });
    const result = [];

    for (const product of products) {
        process.stdout.write(`  → ${product.nome}... `);
        const text = buildEmbedText(product);

        let embedding;
        if (DRY_RUN) {
            embedding = dummyEmbedding(1536);
            console.log("✓ (dummy)");
        } else {
            try {
                embedding = await getEmbedding(text, client);
                console.log(`✓ (dim ${embedding.length})`);
                await new Promise((r) => setTimeout(r, 300)); // Rate limiting
            } catch (err) {
                console.log(`⚠ fallback dummy (${err.message})`);
                embedding = dummyEmbedding(1536);
            }
        }

        // Armazena produto + embedding. Remove só `dlcs` (pesado e sem uso no chat/busca).
        // `planos` DEVE ficar: a assinatura (WoW) não tem `preco`, e o chatRag deriva o preço
        // de planos[0]. Sem ele o WoW some do ranking de preço e aparece como "N/A" no prompt.
        const { dlcs: _d, ...productBase } = product;
        result.push({ ...productBase, embedding });
    }

    writeFileSync(OUTPUT_PATH, JSON.stringify(result), "utf-8"); // sem pretty-print — reduz tamanho
    const sizeKB = Math.round(Buffer.byteLength(JSON.stringify(result)) / 1024);
    console.log(`\n✅ Salvo em ${OUTPUT_PATH} (${result.length} produtos, ~${sizeKB} KB)`);
}

main().catch((err) => {
    console.error("Erro na geração de embeddings:", err);
    process.exit(1);
});
