/**
 * enrich-catalog.mjs — Script offline/batch para enriquecer o catálogo com Amazon Bedrock
 *
 * Uso:
 *   node scripts/enrich-catalog.mjs             # enriquecimento real com Bedrock
 *   node scripts/enrich-catalog.mjs --dry-run   # usa dados locais sem chamar AWS
 *
 * Saída: backend/data/products-enriched.json
 *
 * Campos adicionados por produto (inferência semântica, sem inventar fatos):
 *   tags, sinopseExpandida, publicoAlvo, mecanicasPrincipais,
 *   estiloDeJogo, dificuldadePercebida
 *
 * NUNCA inventar: preço, estoque, avaliação, plataforma falsa.
 */

import { BedrockRuntimeClient, InvokeModelCommand } from "@aws-sdk/client-bedrock-runtime";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DRY_RUN = process.argv.includes("--dry-run");
const MODEL_ID = process.env.ENRICH_MODEL_ID || "amazon.nova-micro-v1:0";
const PRODUCTS_PATH = join(__dirname, "products.json");
const OUTPUT_PATH = join(__dirname, "../backend/data/products-enriched.json");

const products = JSON.parse(readFileSync(PRODUCTS_PATH, "utf-8"));

// Dados de enriquecimento pré-calculados (fallback para --dry-run e CI)
// Inferências razoáveis de gênero/estilo — sem notas, estoque ou preço inventados
const DRY_RUN_ENRICHMENTS = {
  1:  { tags: ["crpg", "fantasia", "d&d", "isometrico", "classico"], sinopseExpandida: "Clássico CRPG isométrico ambientado nos Reinos Esquecidos de D&D. Narrativa focada em escolhas morais e identidade do protagonista.", publicoAlvo: "Fãs de CRPG clássico e D&D", mecanicasPrincipais: ["combate por iniciativa", "gestão de grupo", "diálogos ramificados"], estiloDeJogo: "CRPG isométrico, ritmo pausado", dificuldadePercebida: "moderada" },
  2:  { tags: ["crpg", "fantasia", "d&d", "isometrico", "narrativa"], sinopseExpandida: "Considerado por muitos o melhor CRPG já feito. Enredo denso com vilão memorável e sistema de magia aprofundado.", publicoAlvo: "Veteranos de RPG de mesa e CRPG", mecanicasPrincipais: ["combate em tempo real com pausa", "magias avançadas", "romances"], estiloDeJogo: "CRPG isométrico narrativo", dificuldadePercebida: "alta" },
  3:  { tags: ["rpg", "d&d", "turnos", "coop", "multijogador", "escolhas"], sinopseExpandida: "RPG moderno baseado em D&D 5e com liberdade extrema de escolha, construção de personagem e multiplayer cooperativo.", publicoAlvo: "Jogadores de RPG moderno e fãs de D&D 5e", mecanicasPrincipais: ["combate em turnos por grade", "co-op 4 jogadores", "rolagem de dados", "diálogos ramificados"], estiloDeJogo: "RPG de turnos moderno, alta liberdade", dificuldadePercebida: "moderada" },
  4:  { tags: ["rpg", "turnos", "coop", "puzzle", "fantasia", "moralidade"], sinopseExpandida: "RPG tático por turnos com forte ênfase em cooperação, magia elemental e dilemas morais que definem o rumo da história.", publicoAlvo: "Fãs de jogos co-op e RPG tático", mecanicasPrincipais: ["combate elementar por turnos", "co-op local/online", "puzzles ambientais"], estiloDeJogo: "RPG tático cooperativo", dificuldadePercebida: "moderada" },
  5:  { tags: ["rpg", "turnos", "coop", "narrativa", "divinity", "fantasia"], sinopseExpandida: "Evolução do Original Sin com narrativa mais profunda, sistema de habilidades expandido e combate refinado.", publicoAlvo: "Fãs de RPG tático e narrativa imersiva", mecanicasPrincipais: ["combate por turnos em AP", "origem de personagem", "co-op 4 jogadores"], estiloDeJogo: "RPG tático narrativo de alto calibre", dificuldadePercebida: "alta" },
  6:  { tags: ["rpg", "mundo-aberto", "elder-scrolls", "fantasia", "exploracao", "remaster"], sinopseExpandida: "Reconstrução do clássico de 2006 com gráficos modernos em Unreal Engine 5, mantendo a liberdade de exploração que definiu uma geração.", publicoAlvo: "Fãs de mundo aberto e da franquia TES", mecanicasPrincipais: ["exploração livre", "builds de personagem", "missões de guilda"], estiloDeJogo: "RPG de mundo aberto, pace próprio", dificuldadePercebida: "baixa a moderada" },
  7:  { tags: ["rpg", "mundo-aberto", "elder-scrolls", "dragao", "exploracao", "sandbox"], sinopseExpandida: "O Dovahkiin desvenda o segredo dos dragões numa terra nórdica vasta. Um dos RPGs mais vendidos da história com conteúdo quase infinito.", publicoAlvo: "Amplo — do iniciante ao veterano de RPG", mecanicasPrincipais: ["sistema Shout de dragão", "crafting", "exploração aberta"], estiloDeJogo: "Sandbox RPG de mundo aberto", dificuldadePercebida: "baixa a moderada" },
  8:  { tags: ["rpg", "fantasia", "dark-fantasy", "bioware", "narrativa", "origem"], sinopseExpandida: "Exploração de um mundo de fantasia sombria onde a origem do personagem muda o prólogo e as relações.", publicoAlvo: "Fãs de dark fantasy e narrativa BioWare", mecanicasPrincipais: ["combate tático em pausa", "sistema de origem", "aprovação de companheiros"], estiloDeJogo: "RPG tático narrativo com ênfase em personagens", dificuldadePercebida: "moderada a alta" },
  9:  { tags: ["rpg", "fantasia", "bioware", "narrativa", "pessoal"], sinopseExpandida: "História mais íntima focada em um personagem e sua família, com escolhas que afetam relações pessoais.", publicoAlvo: "Fãs de narrativa centrada em personagens", mecanicasPrincipais: ["combate de ação com pausa", "sistema de lealdade", "importação de save"], estiloDeJogo: "RPG de ação narrativo pessoal", dificuldadePercebida: "moderada" },
  10: { tags: ["rpg", "fantasia", "bioware", "mundo-aberto", "inquisicao", "politico"], sinopseExpandida: "Jogo do Ano 2014. Combina exploração de mundo aberto com gestão de uma inquisição e decisões políticas de grande escala.", publicoAlvo: "Fãs de RPG de grande escala e BioWare", mecanicasPrincipais: ["exploração em zonas abertas", "table des stratèges", "romances e alianças"], estiloDeJogo: "RPG de grande escala com politica e exploração", dificuldadePercebida: "moderada" },
  11: { tags: ["rpg", "fantasia", "bioware", "acao", "veilguard", "elfico"], sinopseExpandida: "Capítulo final da saga Dragon Age com visual renovado e ritmo mais ágil de combate.", publicoAlvo: "Seguidores da franquia Dragon Age", mecanicasPrincipais: ["combate de ação em tempo real", "poderes da Guarda do Véu", "companheiros especializados"], estiloDeJogo: "RPG de ação narrativo moderno", dificuldadePercebida: "moderada" },
  12: { tags: ["crpg", "pathfinder", "fantasia", "turnos", "cruzada", "dificil"], sinopseExpandida: "CRPG de regras densas baseado no sistema Pathfinder com modo mítico e uma cruzada para gerir.", publicoAlvo: "Fãs de CRPG clássico e RPG de mesa Pathfinder", mecanicasPrincipais: ["combate por turnos ou em tempo real", "progressão mítica", "gestão de cruzada"], estiloDeJogo: "CRPG denso e complexo", dificuldadePercebida: "muito alta" },
  13: { tags: ["crpg", "isometrico", "marinha", "narrativa", "turnos", "reputacao"], sinopseExpandida: "CRPG isométrico com cenário de piratas e deuses, sistema de reputação com facções e combate com pausa.", publicoAlvo: "Fãs de CRPG isométrico e narrativas de aventura marítima", mecanicasPrincipais: ["combate em tempo real com pausa", "gestão de reputação", "exploração naval"], estiloDeJogo: "CRPG isométrico narrativo", dificuldadePercebida: "moderada a alta" },
  14: { tags: ["crpg", "isometrico", "vilao", "moralidade", "narrativa", "politico"], sinopseExpandida: "RPG onde você serve o lado vencedor do mal. Escolhas moldam o destino de um mundo já conquistado.", publicoAlvo: "Fãs de narrativas morais complexas e CRPG", mecanicasPrincipais: ["sistema de editos", "reputação com facções", "combate tático em pausa"], estiloDeJogo: "CRPG narrativo com ênfase em moral", dificuldadePercebida: "moderada" },
  15: { tags: ["souls-like", "acao", "rpg", "desafiador", "narrativa-ambiental", "dark-souls"], sinopseExpandida: "O original que definiu o souls-like. Narrativa contada pelo ambiente, mortalidade alta e satisfação pura.", publicoAlvo: "Jogadores que buscam desafio real e atmosfera", mecanicasPrincipais: ["stamina management", "parry e dodge", "bonfire progression"], estiloDeJogo: "Action RPG desafiador com narrativa ambiental", dificuldadePercebida: "muito alta" },
  16: { tags: ["souls-like", "acao", "rpg", "desafiador", "inimigos-reposicionados", "dark-souls"], sinopseExpandida: "Versão definitiva do segundo capítulo com inimigos reposicionados e DLCs integrados.", publicoAlvo: "Fãs da franquia Souls e veteranos do gênero", mecanicasPrincipais: ["combate de posicionamento", "coleção de almas", "adaptabilidade de atributo"], estiloDeJogo: "Action RPG desafiador com construção profunda", dificuldadePercebida: "muito alta" },
  17: { tags: ["souls-like", "acao", "rpg", "desafiador", "conclusao-trilogia", "dark-souls"], sinopseExpandida: "Capítulo final e mais fluido da trilogia. Chefes memoráveis e um desfecho épico para o ciclo do Fogo.", publicoAlvo: "Veteranos de Souls e novatos ao gênero", mecanicasPrincipais: ["combate rápido e fluido", "FP para magias/técnicas", "invasões e PvP"], estiloDeJogo: "Action RPG desafiador e cinematográfico", dificuldadePercebida: "muito alta" },
  18: { tags: ["souls-like", "mundo-aberto", "acao", "rpg", "george-rr-martin", "lendario"], sinopseExpandida: "Souls-like em mundo aberto co-escrito por George R.R. Martin. A maior conquista de FromSoftware.", publicoAlvo: "Fãs de Souls e de mundo aberto épico", mecanicasPrincipais: ["exploração em Torrent", "arte de guerra", "magia das runas"], estiloDeJogo: "Open world action RPG desafiador", dificuldadePercebida: "muito alta" },
  19: { tags: ["mmorpg", "assinatura", "mundo-aberto", "multijogador", "azeroth", "raids"], sinopseExpandida: "O MMORPG que definiu o gênero moderno. 20 anos de conteúdo, expansões e comunidade global.", publicoAlvo: "Fãs de MMO, competitivo e comunidade online", mecanicasPrincipais: ["raids de 10/25 jogadores", "pvp arenas e battlegrounds", "progressão de classe"], estiloDeJogo: "MMORPG massivo com assinatura mensal", dificuldadePercebida: "variável por conteúdo" },
  20: { tags: ["rpg", "acao", "fantasia", "obsidian", "eora", "exploracao"], sinopseExpandida: "RPG de ação em primeira pessoa no universo de Pillars of Eternity, com narrativa profunda e combate ágil.", publicoAlvo: "Fãs de RPG de ação e do universo Pillars", mecanicasPrincipais: ["combate de ação em FPP", "magia de Eora", "exploração de mundo vivo"], estiloDeJogo: "RPG de ação narrativo em primeira pessoa", dificuldadePercebida: "moderada" },
};

async function enrichWithBedrock(product) {
    const client = new BedrockRuntimeClient({ region: process.env.AWS_REGION || "us-east-1" });
    const prompt = `Você é um especialista em jogos RPG. Analise o jogo abaixo e forneça um JSON com os campos solicitados.
    
Jogo: ${product.nome}
Categoria: ${product.categoria}
Descrição: ${product.descricao}

Retorne APENAS um JSON válido (sem markdown) com estes campos:
{
  "tags": ["array de 5-8 tags em português, minúsculas, sem espaços"],
  "sinopseExpandida": "2-3 frases descrevendo mecânicas e atmosfera",
  "publicoAlvo": "descrição do público em 1 frase",
  "mecanicasPrincipais": ["3-5 mecânicas principais"],
  "estiloDeJogo": "classificação em 1 frase",
  "dificuldadePercebida": "uma de: baixa | moderada | alta | muito alta | variável por conteúdo"
}

IMPORTANTE: Não invente preços, notas, datas, estoque ou fatos não verificáveis.`;

    const cmd = new InvokeModelCommand({
        modelId: MODEL_ID,
        contentType: "application/json",
        accept: "application/json",
        body: JSON.stringify({
            messages: [{ role: "user", content: [{ text: prompt }] }],
            inferenceConfig: { maxTokens: 400, temperature: 0.3 },
        }),
    });

    const res = await client.send(cmd);
    const parsed = JSON.parse(Buffer.from(res.body).toString("utf-8"));
    const text = parsed.output?.message?.content?.[0]?.text || "";

    // Extrai JSON da resposta (remove markdown se presente)
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error(`Resposta inválida do modelo para ${product.nome}`);
    return JSON.parse(jsonMatch[0]);
}

async function main() {
    console.log(`\n🏰 Enriquecimento do Catálogo — Calabouço do Pix`);
    console.log(`Modo: ${DRY_RUN ? "DRY-RUN (dados locais)" : "REAL (Amazon Bedrock)"}`);
    console.log(`Modelo: ${MODEL_ID}\n`);

    mkdirSync(dirname(OUTPUT_PATH), { recursive: true });

    const enriched = [];

    for (const product of products) {
        process.stdout.write(`  → ${product.nome}... `);

        let extraFields;
        if (DRY_RUN) {
            extraFields = DRY_RUN_ENRICHMENTS[product.id] || {
                tags: ["rpg"],
                sinopseExpandida: product.descricao,
                publicoAlvo: "Fãs de RPG",
                mecanicasPrincipais: ["exploração", "combate"],
                estiloDeJogo: "RPG",
                dificuldadePercebida: "moderada",
            };
            console.log("✓ (dry-run)");
        } else {
            try {
                extraFields = await enrichWithBedrock(product);
                console.log("✓");
                // Rate limiting básico — evita ThrottlingException
                await new Promise((r) => setTimeout(r, 500));
            } catch (err) {
                console.log(`⚠ fallback (${err.message})`);
                extraFields = DRY_RUN_ENRICHMENTS[product.id] || { tags: ["rpg"], sinopseExpandida: product.descricao };
            }
        }

        enriched.push({ ...product, ...extraFields });
    }

    writeFileSync(OUTPUT_PATH, JSON.stringify(enriched, null, 2), "utf-8");
    console.log(`\n✅ Salvo em ${OUTPUT_PATH} (${enriched.length} produtos)`);
}

main().catch((err) => {
    console.error("Erro no enriquecimento:", err);
    process.exit(1);
});
