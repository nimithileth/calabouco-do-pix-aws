const METADADOS_JOGOS = {
  "baldurs-gate-3": {
    nota: 96,
    fonte: "Metacritic (PC)",
    selo: "Aclamação Universal",
    totalPremios: 35,
    premios: [
      "Jogo do Ano (The Game Awards 2023)",
      "Primeiro jogo da história a vencer GOTY nas 5 grandes premiações (TGA, Golden Joystick, D.I.C.E., GDC e BAFTA)",
      "Melhor RPG e Melhor Multiplayer (The Game Awards 2023)",
      "Melhor Narrativa (GDC e BAFTA 2024)"
    ]
  },
  "baldurs-gate-2": {
    nota: 95,
    fonte: "Metacritic (PC)",
    selo: "Aclamação Universal",
    totalPremios: 8,
    premios: [
      "Jogo do Ano (Eurogamer 2000)",
      "RPG do Ano (IGN, GameSpot e Computer Gaming World)"
    ]
  },
  "baldurs-gate": {
    nota: 91,
    fonte: "Metacritic (PC)",
    selo: "Aclamação Universal",
    totalPremios: 5,
    premios: [
      "RPG do Ano (Academy of Interactive Arts & Sciences / D.I.C.E.)",
      "RPG do Ano (IGN e GameSpot 1998)"
    ]
  },
  "divinity-original-sin-2": {
    nota: 93,
    fonte: "Metacritic (PC) / 95 Definitive Edition",
    selo: "Aclamação Universal",
    totalPremios: 6,
    premios: [
      "Jogo de PC do Ano (PC Gamer 2017)",
      "Melhor RPG (GameSpot e IGN)",
      "Melhor Jogo Multiplayer (BAFTA Games Awards 2018)"
    ]
  },
  "divinity-original-sin": {
    nota: 87,
    fonte: "Metacritic (PC) / 88 Enhanced Edition",
    selo: "Geralmente Favorável",
    totalPremios: 3,
    premios: [
      "Jogo de PC do Ano (GameSpot 2014)",
      "Melhor RPG Tático (RPGFan)"
    ]
  },
  "elden-ring": {
    nota: 96,
    fonte: "Metacritic (PC / PS5)",
    selo: "Aclamação Universal",
    totalPremios: 330,
    premios: [
      "Jogo do Ano (The Game Awards 2022)",
      "Melhor Direção e Melhor RPG (The Game Awards 2022)",
      "Ultimate Game of the Year (Golden Joystick 2022)",
      "Jogo do Ano (D.I.C.E. Awards e GDC Awards 2023)"
    ]
  },
  "dark-souls-3": {
    nota: 89,
    fonte: "Metacritic (PC / PS4)",
    selo: "Geralmente Favorável",
    totalPremios: 4,
    premios: [
      "Ultimate Game of the Year (Golden Joystick Awards 2016)",
      "RPG do Ano (20th D.I.C.E. Awards 2017)",
      "Melhor Jogo de Ação/Aventura (Satellite Awards)"
    ]
  },
  "dark-souls-2": {
    nota: 91,
    fonte: "Metacritic (PC / PS3)",
    selo: "Aclamação Universal",
    totalPremios: 2,
    premios: [
      "Jogo do Ano (Golden Joystick Awards 2014)",
      "Melhor RPG (Global Game Awards)"
    ]
  },
  "dark-souls-remastered": {
    nota: 89,
    fonte: "Metacritic (Versão Original) / 84 (Remastered PC)",
    selo: "Geralmente Favorável",
    totalPremios: 7,
    premios: [
      "Ultimate Game of All Time (Golden Joystick Awards 2021)",
      "Melhor RPG (GameTrailers)",
      "Prêmio de Excelência (Famitsu Awards)"
    ]
  },
  "dragon-age-origins": {
    nota: 91,
    fonte: "Metacritic (PC)",
    selo: "Aclamação Universal",
    totalPremios: 30,
    premios: [
      "Melhor RPG (Spike Video Game Awards 2009)",
      "Jogo de PC do Ano e Melhor RPG (IGN e GameSpot)"
    ]
  },
  "dragon-age-2": {
    nota: 82,
    fonte: "Metacritic (PC)",
    selo: "Geralmente Favorável",
    totalPremios: 2,
    premios: [
      "Melhor RPG (Canadian Videogame Awards)",
      "Destaque de Roteiro e Personagens (RPGamer)"
    ]
  },
  "dragon-age-inquisition": {
    nota: 85,
    fonte: "Metacritic (PC) / 89 (PS4)",
    selo: "Geralmente Favorável",
    totalPremios: 150,
    premios: [
      "Jogo do Ano (The Game Awards 2014)",
      "Jogo do Ano e RPG do Ano (D.I.C.E. Awards 2015)",
      "Mais de 150 prêmios de Jogo do Ano da imprensa especializada"
    ]
  },
  "dragon-age-the-veilguard": {
    nota: 82,
    fonte: "Metacritic (PS5) / 76 (PC)",
    selo: "Geralmente Favorável",
    totalPremios: 1,
    premios: [
      "Melhor Representatividade e Inclusão (Gayming Awards 2025)"
    ]
  },
  "pillars-of-eternity": {
    nota: 89,
    fonte: "Metacritic (PC)",
    selo: "Geralmente Favorável",
    totalPremios: 3,
    premios: [
      "Melhor RPG (Global Game Awards 2015)",
      "Spirit of the PC Award (PC Gamer 2015)",
      "Melhor RPG (Rock, Paper, Shotgun)"
    ]
  },
  "pillars-of-eternity-2-deadfire": {
    nota: 88,
    fonte: "Metacritic (PC)",
    selo: "Geralmente Favorável",
    totalPremios: 3,
    premios: [
      "Melhor RPG Clássico (PC Gamer 2018)",
      "Melhor RPG (Game Informer)"
    ]
  },
  "tyranny": {
    nota: 80,
    fonte: "Metacritic (PC)",
    selo: "Geralmente Favorável",
    totalPremios: 2,
    premios: [
      "Melhor RPG (Game Debate Awards 2016)",
      "Melhor Narrativa e Escolha Moral (RPGFan)"
    ]
  },
  "avowed": {
    nota: 80,
    fonte: "Metacritic (Xbox Series X) / 77 (PC)",
    selo: "Geralmente Favorável",
    totalPremios: 0,
    premios: [
      "Indicado a Melhor RPG (The Game Awards 2025)",
      "Indicado ao Prêmio Herman Melville de Melhor Roteiro (New York Game Awards)"
    ]
  },
  "pathfinder-kingmaker": {
    nota: 80,
    fonte: "Metacritic (PC - Enhanced Edition)",
    selo: "Geralmente Favorável",
    totalPremios: 2,
    premios: [
      "Melhor RPG (DevGAMM Awards)",
      "Escolha da Comunidade (RPG Codex)"
    ]
  },
  "pathfinder-wrath-of-the-righteous": {
    nota: 83,
    fonte: "Metacritic (PC)",
    selo: "Geralmente Favorável",
    totalPremios: 1,
    premios: [
      "Melhor CRPG Tático (RPGamer)",
      "Indicado a RPG do Ano (25º D.I.C.E. Awards)"
    ]
  },
  "world-of-warcraft": {
    nota: 93,
    fonte: "Metacritic (PC)",
    selo: "Aclamação Universal",
    totalPremios: 15,
    premios: [
      "Jogo do Ano (Spike Video Game Awards, IGN e GameSpot 2004)",
      "MMORPG do Ano (D.I.C.E. Awards)",
      "Prêmio BAFTA de Melhor Jogo Multiplayer"
    ]
  }
};

function buscarMetadadosJogo(nomeJogo) {
  const normalizado = nomeJogo
    .toLowerCase()
    .replace(/'/g, "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");

  if (METADADOS_JOGOS[normalizado]) return METADADOS_JOGOS[normalizado];

  // Fallback por correspondência parcial (ex: DLCs ou edições especiais)
  const chaveEncontrada = Object.keys(METADADOS_JOGOS).find(chave =>
    normalizado.includes(chave) || chave.includes(normalizado)
  );

  return chaveEncontrada ? METADADOS_JOGOS[chaveEncontrada] : {
    nota: null,
    fonte: "Catálogo Calabouço do Pix",
    selo: "Sem nota",
    totalPremios: 1,
    premios: ["Seleção Oficial do Calabouço"]
  };
}