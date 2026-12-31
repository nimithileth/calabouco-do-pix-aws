/**
 * catalog-metadata.mjs — Metadados auditados dos 20 jogos (Desafio 3).
 *
 * Fonte: página oficial de cada jogo na Steam (store.steampowered.com/app/<appid>):
 * categorias da loja (Single-player, Online Co-op, LAN Co-op, PvP...), gêneros e tags de usuários,
 * consultadas em dez/2026. World of Warcraft não está na Steam: fonte worldofwarcraft.blizzard.com.
 * O enriquecimento antigo (gerado por LLM) tinha erros como Baldur's Gate 1/2 com "combate em
 * turnos" (é tempo real com pausa), Tyranny e Dragon Age: Origins como "RPG de ação" e tags
 * concatenadas ("rpg, mundoaberto, ..." numa string só).
 *
 * Uso: node scripts/catalog-metadata.mjs
 *   Atualiza scripts/products.json (tags, modos, estiloDeCombate) e
 *   backend/data/products-enriched.json (os mesmos campos + mecânicas, estilo e dificuldade).
 *   Depois: node scripts/generate-embeddings.mjs && node scripts/generate-jsonld.mjs
 *   e, para a stack do Desafio 3: PRODUCTS_TABLE=CalaboucoProducts-Desafio3 node scripts/seed.mjs
 */

import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SP = "single-player";
const SOULS_MODOS = [SP, "co-op online (invocação de outros jogadores)", "PvP online (invasões)"];
const SOULS_COMBATE = "tempo real (ação souls-like, baseado em stamina)";

export const METADADOS = {
    1: {
        steamAppId: 228280,
        modos: [SP, "co-op online (até 6 jogadores)"],
        estiloDeCombate: "tempo real com pausa",
        tags: ["crpg", "rpg em grupo", "isométrico", "tempo real com pausa", "dungeons & dragons", "fantasia", "história rica", "single-player", "co-op online"],
        mecanicasPrincipais: ["combate em tempo real com pausa tática", "grupo de até 6 personagens", "regras de AD&D 2ª edição", "exploração da Costa da Espada", "reputação e escolhas de diálogo"],
        estiloDeJogo: "CRPG isométrico clássico baseado em grupo, com combate em tempo real com pausa",
        dificuldadePercebida: "alta",
    },
    2: {
        steamAppId: 257350,
        modos: [SP, "co-op online (até 6 jogadores)"],
        estiloDeCombate: "tempo real com pausa",
        tags: ["crpg", "rpg em grupo", "isométrico", "tempo real com pausa", "dungeons & dragons", "fantasia", "escolhas importam", "single-player", "co-op online"],
        mecanicasPrincipais: ["combate em tempo real com pausa tática", "grupo de até 6 personagens", "regras de AD&D 2ª edição", "companheiros com romances e missões próprias", "escolhas que mudam a história"],
        estiloDeJogo: "CRPG isométrico clássico baseado em grupo, com combate em tempo real com pausa",
        dificuldadePercebida: "alta",
    },
    3: {
        steamAppId: 1086940,
        modos: [SP, "co-op online (até 4 jogadores)", "co-op LAN"],
        estiloDeCombate: "por turnos",
        tags: ["rpg", "crpg", "combate por turnos", "dungeons & dragons", "escolhas importam", "fantasia", "romance", "single-player", "co-op online"],
        mecanicasPrincipais: ["combate tático por turnos com regras de D&D 5ª edição", "testes com rolagem de dados em diálogos", "grupo de até 4 personagens", "interação com o ambiente (altura, superfícies, empurrões)", "escolhas e consequências"],
        estiloDeJogo: "CRPG por turnos baseado em grupo, com foco em escolhas",
        dificuldadePercebida: "ajustável (do modo Explorador ao modo Honra)",
    },
    4: {
        steamAppId: 373420,
        modos: [SP, "co-op online (2 jogadores)", "co-op local em tela dividida"],
        estiloDeCombate: "por turnos",
        tags: ["rpg", "crpg", "combate por turnos", "co-op", "tela dividida", "isométrico", "fantasia", "puzzles", "single-player"],
        mecanicasPrincipais: ["combate tático por turnos com pontos de ação", "combinação de elementos e superfícies (fogo, água, óleo, veneno)", "co-op online e local em tela dividida", "puzzles no ambiente", "escolhas morais entre os dois protagonistas"],
        estiloDeJogo: "CRPG tático por turnos com co-op",
        dificuldadePercebida: "alta",
    },
    5: {
        steamAppId: 435150,
        modos: [SP, "co-op online (até 4 jogadores)", "co-op local em tela dividida (2 jogadores)", "PvP (modo Arena)"],
        estiloDeCombate: "por turnos",
        tags: ["rpg", "crpg", "combate por turnos", "estratégia tática", "co-op", "pvp arena", "fantasia", "escolhas importam", "isométrico", "single-player"],
        mecanicasPrincipais: ["combate tático por turnos com pontos de ação", "combinação de elementos e superfícies", "grupo de até 4 personagens com origens jogáveis", "co-op online e local", "modo Arena PvP e modo Mestre do Jogo"],
        estiloDeJogo: "CRPG tático por turnos com foco em co-op e liberdade sistêmica",
        dificuldadePercebida: "ajustável (do modo Explorador ao Tático e Honra)",
    },
    6: {
        steamAppId: 2623190,
        modos: [SP],
        estiloDeCombate: "tempo real (ação em primeira ou terceira pessoa)",
        tags: ["rpg", "rpg de ação", "mundo aberto", "primeira pessoa", "terceira pessoa", "fantasia", "exploração", "single-player"],
        mecanicasPrincipais: ["combate em tempo real com armas, magia e furtividade", "mundo aberto de Cyrodiil", "criação de feitiços e encantamentos", "guildas e missões paralelas", "personalização de personagem"],
        estiloDeJogo: "RPG de ação em mundo aberto, exclusivamente single-player",
        dificuldadePercebida: "ajustável",
    },
    7: {
        steamAppId: 489830,
        modos: [SP],
        estiloDeCombate: "tempo real (ação em primeira ou terceira pessoa)",
        tags: ["rpg", "rpg de ação", "mundo aberto", "primeira pessoa", "fantasia", "dragões", "moddável", "single-player"],
        mecanicasPrincipais: ["combate em tempo real com armas, magia e gritos (Thu'um)", "mundo aberto de Skyrim", "progressão pelo uso das habilidades", "guildas e missões paralelas", "suporte a mods"],
        estiloDeJogo: "RPG de ação em mundo aberto, exclusivamente single-player (sem multiplayer)",
        dificuldadePercebida: "ajustável",
    },
    8: {
        steamAppId: 47810,
        modos: [SP],
        estiloDeCombate: "tempo real com pausa tática",
        tags: ["rpg", "rpg em grupo", "tempo real com pausa", "tático", "fantasia sombria", "escolhas importam", "romance", "single-player"],
        mecanicasPrincipais: ["combate tático em tempo real com pausa", "táticas programáveis para os companheiros", "seis origens jogáveis", "escolhas e consequências", "romances com companheiros"],
        estiloDeJogo: "RPG tático em grupo, com pausa, focado em narrativa",
        dificuldadePercebida: "moderada a alta",
    },
    9: {
        steamAppId: 1238040,
        modos: [SP],
        estiloDeCombate: "tempo real (ação) com pausa tática",
        tags: ["rpg", "rpg de ação", "terceira pessoa", "fantasia sombria", "escolhas importam", "romance", "single-player"],
        mecanicasPrincipais: ["combate de ação em tempo real com pausa tática", "grupo de 4 personagens", "história em três atos em Kirkwall", "escolhas e consequências", "romances com companheiros"],
        estiloDeJogo: "RPG de ação em terceira pessoa focado em narrativa",
        dificuldadePercebida: "moderada",
    },
    10: {
        steamAppId: 1222690,
        modos: [SP, "co-op online (modo multijogador separado, até 4 jogadores)"],
        estiloDeCombate: "tempo real (ação) com câmera tática",
        tags: ["rpg", "rpg de ação", "terceira pessoa", "regiões abertas", "escolhas importam", "fantasia", "romance", "single-player", "co-op online"],
        mecanicasPrincipais: ["combate de ação em tempo real com câmera tática", "mesa de guerra e gestão da Inquisição", "regiões abertas para explorar", "escolhas políticas e romances", "modo multijogador cooperativo separado da campanha"],
        estiloDeJogo: "RPG de ação em terceira pessoa com regiões abertas",
        dificuldadePercebida: "moderada",
    },
    11: {
        steamAppId: 1845910,
        modos: [SP],
        estiloDeCombate: "tempo real (ação)",
        tags: ["rpg", "rpg de ação", "terceira pessoa", "fantasia", "escolhas importam", "romance", "companheiros", "single-player"],
        mecanicasPrincipais: ["combate de ação em tempo real", "roda de habilidades que pausa a ação para comandar os companheiros", "grupo de 3 (protagonista e 2 companheiros)", "escolhas que afetam o final", "romances com companheiros"],
        estiloDeJogo: "RPG de ação single-player em terceira pessoa",
        dificuldadePercebida: "ajustável",
    },
    12: {
        steamAppId: 1184370,
        modos: [SP],
        estiloDeCombate: "tempo real com pausa ou por turnos (alternável)",
        tags: ["rpg", "crpg", "isométrico", "por turnos", "tempo real com pausa", "pathfinder", "escolhas importam", "fantasia sombria", "single-player"],
        mecanicasPrincipais: ["combate alternável entre tempo real com pausa e por turnos", "regras do RPG de mesa Pathfinder 1ª edição", "mais de 25 classes e dezenas de arquétipos", "caminhos míticos", "gestão da cruzada"],
        estiloDeJogo: "CRPG isométrico baseado em grupo, fiel ao RPG de mesa Pathfinder",
        dificuldadePercebida: "ajustável (do modo História ao Injusto)",
    },
    13: {
        steamAppId: 560130,
        modos: [SP],
        estiloDeCombate: "tempo real com pausa ou por turnos (alternável)",
        tags: ["rpg", "crpg", "isométrico", "tempo real com pausa", "por turnos", "piratas", "exploração naval", "single-player"],
        mecanicasPrincipais: ["combate em tempo real com pausa ou modo por turnos", "exploração naval e combate entre navios", "reputação com facções", "grupo de até 5 personagens", "escolhas e consequências"],
        estiloDeJogo: "CRPG isométrico narrativo com aventura marítima",
        dificuldadePercebida: "ajustável",
    },
    14: {
        steamAppId: 362960,
        modos: [SP],
        estiloDeCombate: "tempo real com pausa",
        tags: ["rpg", "crpg", "isométrico", "tempo real com pausa", "escolhas importam", "fantasia sombria", "protagonista vilão", "single-player"],
        mecanicasPrincipais: ["combate em tempo real com pausa", "lealdade e medo de companheiros e facções", "habilidades que evoluem com o uso", "escolhas que decidem o destino dos territórios", "criação de feitiços personalizados"],
        estiloDeJogo: "CRPG isométrico narrativo focado em escolhas morais",
        dificuldadePercebida: "moderada",
    },
    15: {
        steamAppId: 570940,
        modos: SOULS_MODOS,
        estiloDeCombate: SOULS_COMBATE,
        tags: ["rpg de ação", "souls-like", "difícil", "fantasia sombria", "terceira pessoa", "single-player", "co-op online", "pvp online"],
        mecanicasPrincipais: ["combate de ação em tempo real baseado em stamina", "fogueiras como pontos de controle", "almas perdidas ao morrer, recuperáveis", "mundo interconectado de Lordran", "invocação cooperativa e invasões PvP online"],
        estiloDeJogo: "RPG de ação souls-like em terceira pessoa",
        dificuldadePercebida: "muito alta",
    },
    16: {
        steamAppId: 335300,
        modos: SOULS_MODOS,
        estiloDeCombate: SOULS_COMBATE,
        tags: ["rpg de ação", "souls-like", "difícil", "fantasia sombria", "terceira pessoa", "single-player", "co-op online", "pvp online"],
        mecanicasPrincipais: ["combate de ação em tempo real baseado em stamina", "viagem rápida entre fogueiras desde o início", "inimigos reposicionados na edição Scholar of the First Sin", "almas perdidas ao morrer, recuperáveis", "invocação cooperativa e invasões PvP online"],
        estiloDeJogo: "RPG de ação souls-like em terceira pessoa",
        dificuldadePercebida: "muito alta",
    },
    17: {
        steamAppId: 374320,
        modos: SOULS_MODOS,
        estiloDeCombate: SOULS_COMBATE,
        tags: ["rpg de ação", "souls-like", "difícil", "fantasia sombria", "terceira pessoa", "chefes", "single-player", "co-op online", "pvp online"],
        mecanicasPrincipais: ["combate de ação em tempo real mais rápido, com artes de arma", "fogueiras como pontos de controle", "chefes com várias fases", "almas perdidas ao morrer, recuperáveis", "invocação cooperativa e invasões PvP online"],
        estiloDeJogo: "RPG de ação souls-like em terceira pessoa (não é por turnos)",
        dificuldadePercebida: "muito alta",
    },
    18: {
        steamAppId: 1245620,
        modos: [SP, "co-op online", "PvP online"],
        estiloDeCombate: SOULS_COMBATE,
        tags: ["rpg de ação", "souls-like", "mundo aberto", "difícil", "fantasia sombria", "terceira pessoa", "single-player", "co-op online", "pvp online"],
        mecanicasPrincipais: ["combate de ação em tempo real baseado em stamina", "mundo aberto com montaria (Torrente)", "invocação de espíritos e cooperação online", "invasões PvP online", "construção de personagem com armas, magias e cinzas de guerra"],
        estiloDeJogo: "RPG de ação souls-like em mundo aberto",
        dificuldadePercebida: "muito alta",
    },
    19: {
        fonte: "https://worldofwarcraft.blizzard.com",
        modos: ["MMO (somente online)", "multiplayer online", "co-op online (masmorras e raides)", "PvP online"],
        estiloDeCombate: "tempo real (MMO, com seleção de alvo)",
        tags: ["mmorpg", "online", "multiplayer", "pve", "pvp", "masmorras", "raides", "fantasia", "assinatura"],
        mecanicasPrincipais: ["combate em tempo real com seleção de alvo", "masmorras e raides em grupo", "PvP em campos de batalha e arenas", "profissões, guildas e casa de leilões", "expansões com novos continentes"],
        estiloDeJogo: "MMORPG online por assinatura",
        dificuldadePercebida: "variável por conteúdo",
    },
    20: {
        steamAppId: 2457220,
        modos: [SP],
        estiloDeCombate: "tempo real (ação em primeira pessoa, com opção de terceira)",
        tags: ["rpg", "rpg de ação", "primeira pessoa", "fantasia", "magia", "escolhas importam", "exploração", "single-player"],
        mecanicasPrincipais: ["combate de ação em tempo real com armas e magia nas duas mãos", "companheiros com habilidades próprias", "regiões abertas para explorar", "escolhas que moldam o final", "construção de personagem sem classes fixas"],
        estiloDeJogo: "RPG de ação single-player em primeira pessoa",
        dificuldadePercebida: "ajustável",
    },
};

// Correções de texto que estavam erradas ou incompletas.
const DESCRICOES = {
    13: "Persiga um deus fugitivo pelos mares do arquipélago Deadfire em um RPG isométrico com narrativa de tirar o fôlego, combate em tempo real com pausa (ou por turnos, no modo opcional) e um sistema de reputação reativo.",
};
const SINOPSES = {
    3: "Explore mundos intrincados e faça escolhas que moldam o destino em um RPG por turnos baseado nas regras de Dungeons & Dragons 5ª edição. Jogue sozinho ou em co-op online com até 4 pessoas.",
    7: "Explore um vasto mundo medieval com uma rica história, enfrente dragões e desvende mistérios em um RPG de ação single-player que combina combate em tempo real com uma narrativa profunda.",
};

const CAMPOS_CATALOGO = ["tags", "modos", "estiloDeCombate"];
const CAMPOS_ENRIQUECIDOS = [...CAMPOS_CATALOGO, "mecanicasPrincipais", "estiloDeJogo", "dificuldadePercebida"];

export function aplicar(produtos, campos) {
    return produtos.map((p) => {
        const meta = METADADOS[p.id];
        if (!meta) throw new Error(`Sem metadados auditados para o produto ${p.id}`);
        const novo = { ...p };
        for (const c of campos) novo[c] = meta[c];
        if (DESCRICOES[p.id]) novo.descricao = DESCRICOES[p.id];
        if (campos.includes("mecanicasPrincipais") && SINOPSES[p.id]) novo.sinopseExpandida = SINOPSES[p.id];
        return novo;
    });
}

const executadoDireto = process.argv[1]
    && resolve(fileURLToPath(import.meta.url)).toLowerCase() === resolve(process.argv[1]).toLowerCase();

if (executadoDireto) {
    const aqui = dirname(fileURLToPath(import.meta.url));
    const caminhos = {
        catalogo: join(aqui, "products.json"),
        enriquecido: join(aqui, "../backend/data/products-enriched.json"),
    };
    const catalogo = aplicar(JSON.parse(readFileSync(caminhos.catalogo, "utf-8")), CAMPOS_CATALOGO);
    const enriquecido = aplicar(JSON.parse(readFileSync(caminhos.enriquecido, "utf-8")), CAMPOS_ENRIQUECIDOS);
    writeFileSync(caminhos.catalogo, JSON.stringify(catalogo, null, 2) + "\n", "utf-8");
    writeFileSync(caminhos.enriquecido, JSON.stringify(enriquecido, null, 2) + "\n", "utf-8");
    console.log(`Metadados aplicados em ${catalogo.length} produtos (catálogo e enriquecido).`);
}
