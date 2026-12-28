(function () {
    const AVATAR_PADRAO = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' shape-rendering='crispEdges'%3E%3Crect width='16' height='16' fill='%23141822'/%3E%3Cpath fill='%23788296' d='M5 2h6v2H5zM4 4h8v6H4zM5 10h6v3H5z'/%3E%3Cpath fill='%23b8c2d4' d='M6 3h4v1H6zM5 4h2v5H5z'/%3E%3Cpath fill='%23101218' d='M5 6h6v2H5zM7 8h2v2H7z'/%3E%3Cpath fill='%23ff9e2c' d='M6 6h1v1H6zM9 6h1v1H9zM7 1h2v1H7z'/%3E%3Cpath fill='%238f2424' d='M3 13h10v3H3z'/%3E%3C/svg%3E";

    const GANDALF_SVG = `
        <svg viewBox="0 0 140 120" width="120" height="104" aria-hidden="true">
            <circle cx="70" cy="60" r="52" fill="rgba(255, 80, 80, 0.14)" />
            <line x1="106" y1="22" x2="106" y2="108" stroke="#8c5828" stroke-width="6" stroke-linecap="round"/>
            <circle cx="106" cy="20" r="7" fill="#7be3ff" stroke="#1b2b38" stroke-width="2.5"/>
            <polygon points="34,54 70,10 102,54" fill="#6b7280" stroke="#181c24" stroke-width="3.5" stroke-linejoin="round"/>
            <ellipse cx="68" cy="54" rx="44" ry="8" fill="#525866" stroke="#181c24" stroke-width="3"/>
            <rect x="52" y="56" width="32" height="20" rx="6" fill="#e8c3a5" stroke="#181c24" stroke-width="2.5"/>
            <path d="M54 63 L64 66 M82 63 L72 66" stroke="#c8ced8" stroke-width="3" stroke-linecap="round"/>
            <circle cx="61" cy="67" r="2.2" fill="#181c24"/>
            <circle cx="75" cy="67" r="2.2" fill="#181c24"/>
            <path d="M52 72 Q68 114 84 72 Q76 80 68 77 Q60 80 52 72 Z" fill="#d8dee9" stroke="#181c24" stroke-width="2.8" stroke-linejoin="round"/>
            <path d="M38 112 Q46 84 68 86 Q90 84 98 112 Z" fill="#4b5262" stroke="#181c24" stroke-width="3"/>
        </svg>
    `;

    const PREGOES_MERCADOR = [
        {
            titulo: "OURO, TOMOS PROIBIDOS E NENHUM IMPOSTO DO REI!",
            texto: "Esquece os mercadores mercenários da superfície! Aqui nas profundezas do Calabouço do Pix, os dragões guardam os menores preços do reino, os baús transbordam de chaves lendárias e o Pix cai mais rápido que crítico de ladino."
        },
        {
            titulo: "PREÇOS TÃO BAIXOS QUE ATÉ O NECROMANTE RESSUSCITOU A CARTEIRA!",
            texto: "Por que vender a alma pra um lorde demônio por um RPG lançamento se aqui tu leva o baú inteiro com desconto abissal e aprovação imediata?"
        },
        {
            titulo: "TESOUROS LENDÁRIOS SEM PRECISAR ROLAR 20 NATURAL!",
            texto: "Sem loot box amaldiçoada, sem fila de taverna e sem taxa de caravana. Escolhe teu tomo, sela o pacto no Pix e parte direto pra masmorra."
        },
        {
            titulo: "A GUILDA DOS AVENTUREIROS APROVA: MAIS XP POR MOEDA DE OURO!",
            texto: "Nossos goblins contadores cortaram todos os lucros abusivos na base da machadada. Teu único trabalho é sobreviver ao primeiro chefe."
        }
    ];

    const METADADOS_JOGOS = [
        {
            match: ["baldur's gate 3", "baldurs gate 3", "baldur’s gate 3"],
            ano: "2023",
            dataCompleta: "3/ago./2023",
            nota: 96,
            fonte: "Metacritic (PC)",
            selo: "Aclamação Universal",
            faixaEtaria: "+17 (ESRB M / Mature)",
            idadeMinima: 17,
            totalPremios: 35,
            premios: [
                "Jogo do Ano (The Game Awards 2023)",
                "Primeiro jogo da história a vencer GOTY nas 5 grandes premiações (TGA, Golden Joystick, D.I.C.E., GDC e BAFTA)",
                "Melhor RPG e Melhor Multiplayer (The Game Awards 2023)",
                "Melhor Narrativa (GDC e BAFTA 2024)"
            ],
            dev: "Larian Studios",
            pub: "Larian Studios",
            tags: ["RPG", "Escolhas Importam", "Combate em Turnos", "D&D"]
        },
        {
            match: ["baldur's gate ii", "baldur's gate 2", "baldurs gate 2", "baldur’s gate ii", "baldur’s gate 2"],
            ano: "2000",
            dataCompleta: "21/set./2000",
            nota: 95,
            fonte: "Metacritic (PC)",
            selo: "Aclamação Universal",
            faixaEtaria: "+12 (PEGI 12 / Teen)",
            idadeMinima: 12,
            totalPremios: 8,
            premios: [
                "Jogo do Ano (Eurogamer 2000)",
                "RPG do Ano (IGN, GameSpot e Computer Gaming World)"
            ],
            dev: "BioWare",
            pub: "Black Isle Studios / Interplay",
            tags: ["CRPG Clássico", "D&D", "Fantasia", "Baseado em Grupo"]
        },
        {
            match: ["baldur's gate", "baldurs gate", "baldur’s gate"],
            ano: "1998",
            dataCompleta: "21/dez./1998",
            nota: 91,
            fonte: "Metacritic (PC)",
            selo: "Aclamação Universal",
            faixaEtaria: "+16 (Fantasia Clássica / RPG)",
            idadeMinima: 16,
            totalPremios: 5,
            premios: [
                "RPG do Ano (Academy of Interactive Arts & Sciences / D.I.C.E.)",
                "RPG do Ano (IGN e GameSpot 1998)"
            ],
            dev: "BioWare",
            pub: "Interplay Entertainment",
            tags: ["CRPG Clássico", "D&D", "Fantasia", "Isométrico"]
        },
        {
            match: ["divinity: original sin 2", "divinity original sin 2"],
            ano: "2017",
            dataCompleta: "14/set./2017",
            nota: 93,
            fonte: "Metacritic (PC) / 95 Definitive",
            selo: "Aclamação Universal",
            faixaEtaria: "+18 (PEGI 18 / ESRB M)",
            idadeMinima: 18,
            totalPremios: 6,
            premios: [
                "Jogo de PC do Ano (PC Gamer 2017)",
                "Melhor RPG (GameSpot e IGN)",
                "Melhor Jogo Multiplayer (BAFTA Games Awards 2018)"
            ],
            dev: "Larian Studios",
            pub: "Larian Studios",
            tags: ["RPG Tático", "Turnos", "Cooperativo", "Fantasia"]
        },
        {
            match: ["divinity: original sin", "divinity original sin"],
            ano: "2014",
            dataCompleta: "30/jun./2014",
            nota: 87,
            fonte: "Metacritic (PC) / 88 Enhanced",
            selo: "Geralmente Favorável",
            faixaEtaria: "+16 (RPG Tático / Fantasia)",
            idadeMinima: 16,
            totalPremios: 3,
            premios: [
                "Jogo de PC do Ano (GameSpot 2014)",
                "Melhor RPG Tático (RPGFan)"
            ],
            dev: "Larian Studios",
            pub: "Larian Studios",
            tags: ["RPG Tático", "Turnos", "Cooperativo", "Fantasia"]
        },
        {
            match: ["elden ring"],
            ano: "2022",
            dataCompleta: "25/fev./2022",
            nota: 96,
            fonte: "Metacritic (PC / PS5)",
            selo: "Aclamação Universal",
            faixaEtaria: "+16 (PEGI 16 / ESRB M 17+)",
            idadeMinima: 16,
            totalPremios: 330,
            premios: [
                "Jogo do Ano (The Game Awards 2022)",
                "Melhor Direção e Melhor RPG (The Game Awards 2022)",
                "Ultimate Game of the Year (Golden Joystick 2022)",
                "Jogo do Ano (D.I.C.E. Awards e GDC Awards 2023)"
            ],
            dev: "FromSoftware Inc.",
            pub: "FromSoftware Inc., Bandai Namco",
            tags: ["Soulslike", "Fantasia Sombria", "Mundo Aberto", "RPG de Ação"]
        },
        {
            match: ["dark souls iii", "dark souls 3"],
            ano: "2016",
            dataCompleta: "11/abr./2016",
            nota: 89,
            fonte: "Metacritic (PC / PS4)",
            selo: "Geralmente Favorável",
            faixaEtaria: "+18 (PEGI 18 / ESRB M)",
            idadeMinima: 18,
            totalPremios: 4,
            premios: [
                "Ultimate Game of the Year (Golden Joystick Awards 2016)",
                "RPG do Ano (20th D.I.C.E. Awards 2017)",
                "Melhor Jogo de Ação/Aventura (Satellite Awards)"
            ],
            dev: "FromSoftware Inc.",
            pub: "Bandai Namco Entertainment",
            tags: ["Soulslike", "Fantasia Sombria", "Difícil", "RPG de Ação"]
        },
        {
            match: ["dark souls ii", "dark souls 2"],
            ano: "2014",
            dataCompleta: "24/abr./2014",
            nota: 91,
            fonte: "Metacritic (PC / PS3)",
            selo: "Aclamação Universal",
            faixaEtaria: "+16 (Fantasia Sombria / Soulslike)",
            idadeMinima: 16,
            totalPremios: 2,
            premios: [
                "Jogo do Ano (Golden Joystick Awards 2014)",
                "Melhor RPG (Global Game Awards)"
            ],
            dev: "FromSoftware Inc.",
            pub: "Bandai Namco Entertainment",
            tags: ["Soulslike", "Fantasia Sombria", "Difícil", "RPG"]
        },
        {
            match: ["dark souls"],
            ano: "2018",
            dataCompleta: "23/mai./2018",
            nota: 89,
            fonte: "Metacritic (Original) / 84 (Remastered)",
            selo: "Geralmente Favorável",
            faixaEtaria: "+17 (ESRB M / Fantasia Sombria)",
            idadeMinima: 17,
            totalPremios: 7,
            premios: [
                "Ultimate Game of All Time (Golden Joystick Awards 2021)",
                "Melhor RPG (GameTrailers)",
                "Prêmio de Excelência (Famitsu Awards)"
            ],
            dev: "QLOC, FromSoftware",
            pub: "Bandai Namco Entertainment",
            tags: ["Soulslike", "Fantasia Sombria", "Atmosférico", "RPG"]
        },
        {
            match: ["dragon age: origins", "dragon age origins"],
            ano: "2009",
            dataCompleta: "3/nov./2009",
            nota: 91,
            fonte: "Metacritic (PC)",
            selo: "Aclamação Universal",
            faixaEtaria: "+18 (PEGI 18 / ESRB M)",
            idadeMinima: 18,
            totalPremios: 30,
            premios: [
                "Melhor RPG (Spike Video Game Awards 2009)",
                "Jogo de PC do Ano e Melhor RPG (IGN e GameSpot)"
            ],
            dev: "BioWare",
            pub: "Electronic Arts",
            tags: ["RPG Clássico", "Fantasia Sombria", "Baseado em Grupo", "Escolhas"]
        },
        {
            match: ["dragon age ii", "dragon age 2"],
            ano: "2011",
            dataCompleta: "8/mar./2011",
            nota: 82,
            fonte: "Metacritic (PC)",
            selo: "Geralmente Favorável",
            faixaEtaria: "+17 (ESRB M / Fantasia Sombria)",
            idadeMinima: 17,
            totalPremios: 2,
            premios: [
                "Melhor RPG (Canadian Videogame Awards)",
                "Destaque de Roteiro e Personagens (RPGamer)"
            ],
            dev: "BioWare",
            pub: "Electronic Arts",
            tags: ["RPG", "Fantasia", "Narrativa", "Ação"],
            amarela: true
        },
        {
            match: ["dragon age: inquisition", "dragon age inquisition"],
            ano: "2014",
            dataCompleta: "18/nov./2014",
            nota: 85,
            fonte: "Metacritic (PC) / 89 (PS4)",
            selo: "Geralmente Favorável",
            faixaEtaria: "+17 (ESRB M / Mature)",
            idadeMinima: 17,
            totalPremios: 150,
            premios: [
                "Jogo do Ano (The Game Awards 2014)",
                "Jogo do Ano e RPG do Ano (D.I.C.E. Awards 2015)",
                "Mais de 150 prêmios de Jogo do Ano da imprensa especializada"
            ],
            dev: "BioWare",
            pub: "Electronic Arts",
            tags: ["RPG", "Fantasia", "Baseado em Grupo", "Mundo Aberto"]
        },
        {
            match: ["dragon age: the veilguard", "veilguard"],
            ano: "2024",
            dataCompleta: "31/out./2024",
            nota: 82,
            fonte: "Metacritic (PS5) / 76 (PC)",
            selo: "Geralmente Favorável",
            faixaEtaria: "+17 (ESRB M / Mature)",
            idadeMinima: 17,
            totalPremios: 1,
            premios: [
                "Melhor Representatividade e Inclusão (Gayming Awards 2025)"
            ],
            dev: "BioWare",
            pub: "Electronic Arts",
            tags: ["RPG de Ação", "Fantasia", "Baseado em Grupo", "Aventura"],
            amarela: true
        },
        {
            match: ["pillars of eternity ii", "pillars of eternity 2", "deadfire"],
            ano: "2018",
            dataCompleta: "8/mai./2018",
            nota: 88,
            fonte: "Metacritic (PC)",
            selo: "Geralmente Favorável",
            faixaEtaria: "+16 (CRPG / Fantasia)",
            idadeMinima: 16,
            totalPremios: 3,
            premios: [
                "Melhor RPG Clássico (PC Gamer 2018)",
                "Melhor RPG (Game Informer)"
            ],
            dev: "Obsidian Entertainment",
            pub: "Versus Evil",
            tags: ["CRPG", "Piratas", "Isométrico", "Baseado em Grupo"]
        },
        {
            match: ["pillars of eternity"],
            ano: "2015",
            dataCompleta: "26/mar./2015",
            nota: 89,
            fonte: "Metacritic (PC)",
            selo: "Geralmente Favorável",
            faixaEtaria: "+16 (PEGI 16 / ESRB M)",
            idadeMinima: 16,
            totalPremios: 3,
            premios: [
                "Melhor RPG (Global Game Awards 2015)",
                "Spirit of the PC Award (PC Gamer 2015)",
                "Melhor RPG (Rock, Paper, Shotgun)"
            ],
            dev: "Obsidian Entertainment",
            pub: "Paradox Interactive",
            tags: ["CRPG", "Fantasia Sombria", "Isométrico", "Narrativa"]
        },
        {
            match: ["tyranny"],
            ano: "2016",
            dataCompleta: "10/nov./2016",
            nota: 80,
            fonte: "Metacritic (PC)",
            selo: "Geralmente Favorável",
            faixaEtaria: "+16 (Escolhas Morais / Fantasia)",
            idadeMinima: 16,
            totalPremios: 2,
            premios: [
                "Melhor RPG (Game Debate Awards 2016)",
                "Melhor Narrativa e Escolha Moral (RPGFan)"
            ],
            dev: "Obsidian Entertainment",
            pub: "Paradox Interactive",
            tags: ["CRPG", "Escolhas Morais", "Vilão Protagonista", "Fantasia"],
            amarela: true
        },
        {
            match: ["avowed"],
            ano: "2025",
            dataCompleta: "18/fev./2025",
            nota: 80,
            fonte: "Metacritic (Xbox Series X) / 77 (PC)",
            selo: "Geralmente Favorável",
            faixaEtaria: "+18 (PEGI 18 / ESRB M)",
            idadeMinima: 18,
            totalPremios: 0,
            premios: [
                "Indicado a Melhor RPG (The Game Awards 2025)",
                "Indicado ao Prêmio Herman Melville de Melhor Roteiro (New York Game Awards)"
            ],
            dev: "Obsidian Entertainment",
            pub: "Xbox Game Studios",
            tags: ["RPG em Primeira Pessoa", "Fantasia", "Magia", "Aventura"],
            amarela: true
        },
        {
            match: ["pathfinder: kingmaker", "kingmaker"],
            ano: "2018",
            dataCompleta: "25/set./2018",
            nota: 80,
            fonte: "Metacritic (PC - Enhanced Edition)",
            selo: "Geralmente Favorável",
            faixaEtaria: "+16 (PEGI 16 / ESRB T)",
            idadeMinima: 16,
            totalPremios: 2,
            premios: [
                "Melhor RPG (DevGAMM Awards)",
                "Escolha da Comunidade (RPG Codex)"
            ],
            dev: "Owlcat Games",
            pub: "Deep Silver",
            tags: ["CRPG", "Gerenciamento de Reino", "Tático", "Fantasia"],
            amarela: true
        },
        {
            match: ["pathfinder: wrath", "wrath of the righteous"],
            ano: "2021",
            dataCompleta: "2/set./2021",
            nota: 83,
            fonte: "Metacritic (PC)",
            selo: "Geralmente Favorável",
            faixaEtaria: "+16 (PEGI 16 / ESRB M)",
            idadeMinima: 16,
            totalPremios: 1,
            premios: [
                "Melhor CRPG Tático (RPGamer)",
                "Indicado a RPG do Ano (25º D.I.C.E. Awards)"
            ],
            dev: "Owlcat Games",
            pub: "META Publishing",
            tags: ["CRPG", "Caminhos Míticos", "Baseado em Grupo", "Tático"],
            amarela: true
        },
        {
            // Edição à venda no catálogo = Special Edition (arte do app Steam 489830).
            // 74 = Metascore da Special Edition no PC; o jogo original de 2011 tem 94 no PC.
            match: ["skyrim", "elder scrolls v"],
            ano: "2011",
            dataCompleta: "11/nov./2011",
            nota: 74,
            fonte: "Metacritic (PC, Special Edition) / 94 no original de 2011",
            selo: "Avaliações Mistas ou Médias",
            faixaEtaria: "+17 (ESRB M / Mature)",
            idadeMinima: 17,
            totalPremios: 24,
            premios: [
                "Jogo do Ano (Spike Video Game Awards 2011)",
                "Melhor RPG e Estúdio do Ano para a Bethesda Game Studios (Spike Video Game Awards 2011)",
                "Mais de duas dúzias de prêmios de Jogo do Ano da imprensa mundial (segundo a Bethesda, 2012)"
            ],
            dev: "Bethesda Game Studios",
            pub: "Bethesda Softworks",
            tags: ["RPG de Ação", "Mundo Aberto", "Fantasia", "Sandbox"],
            amarela: true
        },
        {
            match: ["oblivion remastered", "elder scrolls iv: oblivion remastered"],
            ano: "2025",
            dataCompleta: "22/abr./2025",
            nota: 80,
            fonte: "Metacritic (PC)",
            selo: "Geralmente Favorável",
            faixaEtaria: "+17 (ESRB M / Mature)",
            idadeMinima: 17,
            totalPremios: 1,
            premios: [
                "Melhor Remake/Remaster (Golden Joystick Awards 2025)"
            ],
            dev: "Virtuos / Bethesda Game Studios",
            pub: "Bethesda Softworks",
            tags: ["RPG de Ação", "Mundo Aberto", "Remaster", "Unreal Engine 5"],
            amarela: true
        },
        {
            match: ["world of warcraft", "wow"],
            ano: "2004",
            dataCompleta: "23/nov./2004",
            nota: 93,
            fonte: "Metacritic (PC)",
            selo: "Aclamação Universal",
            faixaEtaria: "+12 (PEGI 12 / Teen)",
            idadeMinima: 12,
            totalPremios: 15,
            premios: [
                "Jogo do Ano (Spike Video Game Awards, IGN e GameSpot 2004)",
                "MMORPG do Ano (D.I.C.E. Awards)",
                "Prêmio BAFTA de Melhor Jogo Multiplayer"
            ],
            dev: "Blizzard Entertainment",
            pub: "Blizzard Entertainment",
            tags: ["MMORPG", "Fantasia", "Masmorras e Raids", "Multijogador"]
        }
    ];

    const REVIEWS_POR_MATCH = [
        {
            match: ["baldur's gate 3", "baldurs gate 3", "baldur’s gate 3"],
            reviews: [
                {
                    id: "rev-bg3-1",
                    autor: "Astarion_Sonegador",
                    recomenda: true,
                    horas: 312.4,
                    texto: "Passei 4 horas só escolhendo a cor da unha do meu personagem, mais 40 rolando dado pra convencer um esquilo e valeu cada moeda.",
                    data: "10/11/2026",
                    likes: 148,
                    dislikes: 7
                },
                {
                    id: "rev-bg3-2",
                    autor: "DadoSabotado_D20",
                    recomenda: false,
                    horas: 64.2,
                    texto: "Errei um teste de 95% de chance com vantagem e meu grupo inteiro explodiu num barril de pólvora que eu mesmo deixei ali.",
                    data: "18/11/2026",
                    likes: 93,
                    dislikes: 29
                },
                {
                    id: "rev-bg3-3",
                    autor: "GaleComeBota",
                    recomenda: true,
                    horas: 198.7,
                    texto: "Meu mago só quer comer amuleto lendário e os NPCs reagem a literalmente qualquer idiotice que eu tento fazer.",
                    data: "24/11/2026",
                    likes: 76,
                    dislikes: 4
                }
            ]
        },
        {
            match: ["baldur's gate ii", "baldur's gate 2", "baldurs gate 2", "baldur’s gate ii", "baldur’s gate 2"],
            reviews: [
                {
                    id: "rev-bg2-1",
                    autor: "MinscEOHamster",
                    recomenda: true,
                    horas: 220.0,
                    texto: "O Boo é o verdadeiro estrategista da minha party, e ver um lich levantar 14 camadas de proteção mágica me ensinou bastante humildade.",
                    data: "04/10/2026",
                    likes: 64,
                    dislikes: 2
                },
                {
                    id: "rev-bg2-2",
                    autor: "Prebuff_De40Minutos",
                    recomenda: false,
                    horas: 41.5,
                    texto: "Passei mais tempo clicando em poção e proteção antes da luta do que batendo no dragão, e ainda tomei Dispel na cara.",
                    data: "12/10/2026",
                    likes: 51,
                    dislikes: 19
                }
            ]
        },
        {
            match: ["baldur's gate", "baldurs gate", "baldur’s gate"],
            reviews: [
                {
                    id: "rev-bg1-1",
                    autor: "LobinhoDeCandlekeep",
                    recomenda: true,
                    horas: 115.0,
                    texto: "O primeiro lobo de nível 1 me matou em dois tapas e já deixou bem claro que eu não sou o escolhido coisa nenhuma.",
                    data: "02/09/2026",
                    likes: 58,
                    dislikes: 3
                },
                {
                    id: "rev-bg1-2",
                    autor: "F5_Compulsivo",
                    recomenda: false,
                    horas: 19.3,
                    texto: "Apertei F5 e F8 tantas vezes que meu teclado quase pediu aposentadoria, e um mago com 4 de vida deu one-shot na minha linha de frente.",
                    data: "15/09/2026",
                    likes: 37,
                    dislikes: 14
                }
            ]
        },
        {
            match: ["divinity: original sin 2", "divinity original sin 2"],
            reviews: [
                {
                    id: "rev-dos2-1",
                    autor: "ChaoPegandoFogo",
                    recomenda: true,
                    horas: 274.8,
                    texto: "Choveu óleo, alguém soltou uma faísca e o mapa inteiro virou o inferno em dois turnos. Caos puro e maravilhoso.",
                    data: "08/11/2026",
                    likes: 112,
                    dislikes: 5
                },
                {
                    id: "rev-dos2-2",
                    autor: "ArmaduraQuebrada",
                    recomenda: false,
                    horas: 33.1,
                    texto: "Se eu não quebro a armadura física ou mágica primeiro, o inimigo ignora meu empurrão, meu atordoamento e minha dignidade.",
                    data: "19/11/2026",
                    likes: 44,
                    dislikes: 22
                }
            ]
        },
        {
            match: ["divinity: original sin", "divinity original sin"],
            reviews: [
                {
                    id: "rev-dos1-1",
                    autor: "DetetiveDeCyseal",
                    recomenda: true,
                    horas: 96.5,
                    texto: "O combate em turnos com elementos interagindo é viciante demais, mesmo quando meu próprio arqueiro acerta quem tá do lado.",
                    data: "11/08/2026",
                    likes: 42,
                    dislikes: 2
                },
                {
                    id: "rev-dos1-2",
                    autor: "FofoqueiroDaPraca",
                    recomenda: false,
                    horas: 14.0,
                    texto: "Ouvi 'Ninguém tem mais perícia que um vendedor de peixes' umas 400 vezes na mesma praça e quase abri um portal dimensional.",
                    data: "27/08/2026",
                    likes: 89,
                    dislikes: 9
                }
            ]
        },
        {
            match: ["elden ring"],
            reviews: [
                {
                    id: "rev-er-1",
                    autor: "MaculadoSemRumo",
                    recomenda: true,
                    horas: 245.0,
                    texto: "Morri 47 vezes pro primeiro cavaleiro dourado logo na saída da caverna e ainda agradeci.",
                    data: "14/11/2026",
                    likes: 204,
                    dislikes: 8
                },
                {
                    id: "rev-er-2",
                    autor: "EsquivaAtrasada",
                    recomenda: false,
                    horas: 28.6,
                    texto: "O chefe levantou o martelo em março, hesitou em abril, fingiu que ia bater em maio e só acertou quando eu já tinha largado o controle.",
                    data: "22/11/2026",
                    likes: 163,
                    dislikes: 31
                },
                {
                    id: "rev-er-3",
                    autor: "ExploradorDeRuina",
                    recomenda: true,
                    horas: 189.2,
                    texto: "Fui só pegar uma florzinha no mato e caí num elevador que me levou pra uma cidade subterrânea gigante com um alce espiritual.",
                    data: "26/11/2026",
                    likes: 97,
                    dislikes: 3
                }
            ]
        },
        {
            match: ["dark souls iii", "dark souls 3"],
            reviews: [
                {
                    id: "rev-ds3-1",
                    autor: "RolaLadeiraAbaixo",
                    recomenda: true,
                    horas: 154.0,
                    texto: "A trilha sonora dos chefes me faz sentir um deus grego mesmo quando eu tô rolando desesperado sem estamina.",
                    data: "03/10/2026",
                    likes: 81,
                    dislikes: 4
                },
                {
                    id: "rev-ds3-2",
                    autor: "QuedaBobaEmLothric",
                    recomenda: false,
                    horas: 37.8,
                    texto: "O chefe mais mortal pra mim foi uma escada com dois cachorros e uma beirada de 1 metro de altura.",
                    data: "16/10/2026",
                    likes: 69,
                    dislikes: 12
                }
            ]
        },
        {
            match: ["dark souls ii", "dark souls 2"],
            reviews: [
                {
                    id: "rev-ds2-1",
                    autor: "MajulaPazDeEspirito",
                    recomenda: true,
                    horas: 132.5,
                    texto: "O hub de Majula com aquela música calma cura metade da depressão que o resto do jogo me causa.",
                    data: "07/09/2026",
                    likes: 73,
                    dislikes: 6
                },
                {
                    id: "rev-ds2-2",
                    autor: "ADP_Zero",
                    recomenda: false,
                    horas: 24.0,
                    texto: "Descobri tarde demais que a invulnerabilidade da minha esquiva dependia de subir atributo de agilidade e eu tava apanhando no vento.",
                    data: "20/09/2026",
                    likes: 84,
                    dislikes: 15
                }
            ]
        },
        {
            match: ["dark souls"],
            reviews: [
                {
                    id: "rev-ds1-1",
                    autor: "ElogioAoSol_Solaire",
                    recomenda: true,
                    horas: 178.0,
                    texto: "Quando eu finalmente abri aquele atalho de volta pra Firelink Shrine, bateu uma paz que terapeuta nenhum alcança.",
                    data: "01/08/2026",
                    likes: 129,
                    dislikes: 3
                },
                {
                    id: "rev-ds1-2",
                    autor: "CemiterioSemMachado",
                    recomenda: false,
                    horas: 11.4,
                    texto: "Ninguém me avisou que ir direto pro cemitério no começo era caminho de suicídio e eu achei que o jogo só odiava iniciantes.",
                    data: "19/08/2026",
                    likes: 55,
                    dislikes: 18
                }
            ]
        },
        {
            match: ["dragon age: origins", "dragon age origins"],
            reviews: [
                {
                    id: "rev-dao-1",
                    autor: "GuardaCinzento_Ferelden",
                    recomenda: true,
                    horas: 162.0,
                    texto: "O Alistair fazendo piada no meio do apocalipse e meu cachorro Mabari mordendo canela deixam tudo melhor.",
                    data: "09/10/2026",
                    likes: 91,
                    dislikes: 2
                },
                {
                    id: "rev-dao-2",
                    autor: "TaticaNoPause",
                    recomenda: false,
                    horas: 29.0,
                    texto: "Se eu não configuro a IA dos companheiros direito, meu mago corre pra cima do ogro com um graveto e vira panqueca.",
                    data: "25/10/2026",
                    likes: 34,
                    dislikes: 11
                }
            ]
        },
        {
            match: ["dragon age ii", "dragon age 2"],
            reviews: [
                {
                    id: "rev-da2-1",
                    autor: "HawkeDeKirkwall",
                    recomenda: true,
                    horas: 88.5,
                    texto: "Meu Hawke sarcástico é uma das melhores coisas que a franquia já fez, mesmo morando na mesma cidade por anos.",
                    data: "05/11/2026",
                    likes: 52,
                    dislikes: 6
                },
                {
                    id: "rev-da2-2",
                    autor: "MesmaCavernaDeNovo",
                    recomenda: false,
                    horas: 22.0,
                    texto: "Juro que já entrei nessa mesma caverna oito vezes, só mudaram qual porta tava trancada com um pedaço de madeira.",
                    data: "17/11/2026",
                    likes: 77,
                    dislikes: 10
                }
            ]
        },
        {
            match: ["dragon age: inquisition", "dragon age inquisition"],
            reviews: [
                {
                    id: "rev-dai-1",
                    autor: "Inquisidor_DoSkyhold",
                    recomenda: true,
                    horas: 141.0,
                    texto: "O Dorian e o Iron Bull conversando no grupo valem a viagem, e fechar fenda mágica com trilha épica empolga.",
                    data: "06/09/2026",
                    likes: 49,
                    dislikes: 5
                },
                {
                    id: "rev-dai-2",
                    autor: "RefemDasHinterlands",
                    recomenda: false,
                    horas: 35.4,
                    texto: "Fiquei 20 horas pegando ovelha, plantinha e carta de soldado nas Hinterlands achando que precisava limpar tudo antes de sair de lá.",
                    data: "21/09/2026",
                    likes: 88,
                    dislikes: 9
                }
            ]
        },
        {
            match: ["dragon age: the veilguard", "veilguard"],
            reviews: [
                {
                    id: "rev-dav-1",
                    autor: "Rook_DoVeu",
                    recomenda: true,
                    horas: 79.0,
                    texto: "O combate em tempo real é bem fluido e o visual de Tevinter e Minrathous chama bastante atenção.",
                    data: "11/11/2026",
                    likes: 41,
                    dislikes: 17
                },
                {
                    id: "rev-dav-2",
                    autor: "SaudadeDoTomSombrio",
                    recomenda: false,
                    horas: 26.5,
                    texto: "Todo mundo resolve treta séria com reunião de RH amigável e eu tava esperando sangue, traição e clima pesado de Origins.",
                    data: "23/11/2026",
                    likes: 106,
                    dislikes: 24
                }
            ]
        },
        {
            match: ["pillars of eternity ii", "pillars of eternity 2", "deadfire"],
            reviews: [
                {
                    id: "rev-poe2-1",
                    autor: "CapitaoDoDeadfire",
                    recomenda: true,
                    horas: 127.0,
                    texto: "Virar capitão de navio, atirar canhão em pirata e ainda ter um sistema de classes absurdo é bom demais.",
                    data: "08/10/2026",
                    likes: 63,
                    dislikes: 2
                },
                {
                    id: "rev-poe2-2",
                    autor: "EnjooDeMar",
                    recomenda: false,
                    horas: 18.2,
                    texto: "O sistema de moralidade das facções me deixou indeciso até na hora de escolher o que comer no café da manhã.",
                    data: "20/10/2026",
                    likes: 23,
                    dislikes: 8
                }
            ]
        },
        {
            match: ["pillars of eternity"],
            reviews: [
                {
                    id: "rev-poe1-1",
                    autor: "ObservadorDeAlmas",
                    recomenda: true,
                    horas: 108.5,
                    texto: "A ambientação e os diálogos têm peso de romance de fantasia séria, sem enrolação boba.",
                    data: "03/09/2026",
                    likes: 47,
                    dislikes: 3
                },
                {
                    id: "rev-poe1-2",
                    autor: "LeitorExausto",
                    recomenda: false,
                    horas: 15.0,
                    texto: "Abri um baú e apareceu um texto enorme com nome dourado escrito por apoiador de financiamento coletivo que não tinha nada a ver com a história.",
                    data: "14/09/2026",
                    likes: 95,
                    dislikes: 11
                }
            ]
        },
        {
            match: ["tyranny"],
            reviews: [
                {
                    id: "rev-tyr-1",
                    autor: "ArautoDeKyros",
                    recomenda: true,
                    horas: 74.0,
                    texto: "O mal já ganhou antes de eu começar e eu decido se vou ser o burocrata tirano ou o cara que sabota o império por dentro.",
                    data: "12/10/2026",
                    likes: 79,
                    dislikes: 2
                },
                {
                    id: "rev-tyr-2",
                    autor: "FinalCurtoDemais",
                    recomenda: false,
                    horas: 42.0,
                    texto: "Quando a história tava ficando boa de verdade pra peitar o Kyros, o jogo encerrou pedindo sequência que nunca veio.",
                    data: "28/10/2026",
                    likes: 61,
                    dislikes: 13
                }
            ]
        },
        {
            match: ["avowed"],
            reviews: [
                {
                    id: "rev-avw-1",
                    autor: "MagoDaTerrasVivas",
                    recomenda: true,
                    horas: 68.4,
                    texto: "Combinar magia com arma na mão em primeira pessoa e explorar as Terras Vivas flui muito bem.",
                    data: "15/11/2026",
                    likes: 45,
                    dislikes: 9
                },
                {
                    id: "rev-avw-2",
                    autor: "NPC_Imortal",
                    recomenda: false,
                    horas: 16.5,
                    texto: "Tentei dar uma espadada num guarda metido da cidade e ele ficou lá parado olhando pra minha cara como se eu fosse um poste.",
                    data: "25/11/2026",
                    likes: 72,
                    dislikes: 16
                }
            ]
        },
        {
            match: ["pathfinder: kingmaker", "kingmaker"],
            reviews: [
                {
                    id: "rev-pkm-1",
                    autor: "BaraoDasTerrasRoubadas",
                    recomenda: true,
                    horas: 184.0,
                    texto: "Montar build absurda com dezenas de arquétipos e ver meu reino crescer é um vício sem cura.",
                    data: "07/10/2026",
                    likes: 54,
                    dislikes: 4
                },
                {
                    id: "rev-pkm-2",
                    autor: "PrazoEstourado",
                    recomenda: false,
                    horas: 39.0,
                    texto: "Eu tava explorando o mapa tranquilão e recebi aviso de que o reino ia ruir porque ignorei um evento de crise a 300 léguas de distância.",
                    data: "19/10/2026",
                    likes: 67,
                    dislikes: 14
                }
            ]
        },
        {
            match: ["pathfinder: wrath", "wrath of the righteous"],
            reviews: [
                {
                    id: "rev-pwotr-1",
                    autor: "LichDoAbismo",
                    recomenda: true,
                    horas: 261.5,
                    texto: "Virar Lich, Anjo ou Trickster mudando completamente o tom da campanha e o poder do grupo é coisa de doido.",
                    data: "13/11/2026",
                    likes: 86,
                    dislikes: 3
                },
                {
                    id: "rev-pwotr-2",
                    autor: "BuffadorProfissional",
                    recomenda: false,
                    horas: 52.0,
                    texto: "A tela de buffs antes de um chefe parece lista de compras de supermercado e se eu esqueço uma resistência, tomo surra.",
                    data: "26/11/2026",
                    likes: 59,
                    dislikes: 12
                }
            ]
        },
        {
            match: ["world of warcraft", "wow"],
            reviews: [
                {
                    id: "rev-wow-1",
                    autor: "TanqueSemPaciencia",
                    recomenda: true,
                    horas: 1420.0,
                    texto: "Eu 'só ia dar uma olhada rápida' na assinatura e já tô discutindo mecânica de raid às 2 da manhã de novo.",
                    data: "09/11/2026",
                    likes: 134,
                    dislikes: 9
                },
                {
                    id: "rev-wow-2",
                    autor: "HealerCulpaDeTudo",
                    recomenda: false,
                    horas: 410.5,
                    texto: "O DPS fica em cima do fogo, ignora mecânica, morre sozinho e ainda manda 'heal?' no chat da masmorra.",
                    data: "21/11/2026",
                    likes: 179,
                    dislikes: 15
                }
            ]
        }
    ];

    function obterMetadadosJogo(tituloJogo) {
        const normalizado = (tituloJogo || "").toLowerCase();
        for (const item of METADADOS_JOGOS) {
            if (item.match.some(p => normalizado.includes(p))) {
                return item;
            }
        }
        return {
            ano: "2022",
            dataCompleta: "14/out./2022",
            nota: null,
            fonte: "Catálogo Calabouço do Pix",
            selo: "Sem nota",
            faixaEtaria: "+16 (Fantasia / RPG)",
            idadeMinima: 16,
            totalPremios: 1,
            premios: ["Seleção Oficial do Calabouço"],
            dev: "Estúdio Independente",
            pub: "Guilda Digital",
            tags: ["RPG", "Fantasia", "Aventura"]
        };
    }

    function obterReviewsIniciaisDoJogo(tituloJogo) {
        const normalizado = (tituloJogo || "").toLowerCase();
        for (const grupo of REVIEWS_POR_MATCH) {
            if (grupo.match.some(p => normalizado.includes(p))) {
                return grupo.reviews.map(r => Object.assign({}, r));
            }
        }
        return [
            {
                id: "rev-gen-1-" + normalizado.replace(/\W+/g, ""),
                autor: "CavaleiroDoPix",
                recomenda: true,
                horas: 74.5,
                texto: "Entrou na minha mochila sem burocracia e rendeu boas horas de masmorra.",
                data: "20/11/2026",
                likes: 38,
                dislikes: 3
            },
            {
                id: "rev-gen-2-" + normalizado.replace(/\W+/g, ""),
                autor: "GoblinCansado",
                recomenda: false,
                horas: 12.0,
                texto: "O chefe final tentou cobrar imposto sobre o meu inventário inteiro.",
                data: "25/11/2026",
                likes: 27,
                dislikes: 8
            }
        ];
    }

    function escaparHTML(str) {
        const div = document.createElement("div");
        div.textContent = String(str || "");
        return div.innerHTML;
    }

    // Carrinho salvo, com JSON corrompido/não-array tratado como vazio (e removido do storage)
    // por lerCarrinhoSalvo() de auth.js, que é carregado antes deste script.
    function lerCarrinhoSeguro() {
        return typeof lerCarrinhoSalvo === "function" ? lerCarrinhoSalvo() : [];
    }

    // Lê JSON de uma chave; valor corrompido ou de tipo inesperado vira `padrao` e é removido.
    function lerJsonSeguro(chave, padrao, validar) {
        const bruto = localStorage.getItem(chave);
        if (bruto === null) return padrao;
        try {
            const dados = JSON.parse(bruto);
            if (validar(dados)) return dados;
        } catch (e) {
            console.error(chave + " corrompido no localStorage; tratado como vazio.");
        }
        localStorage.removeItem(chave);
        return padrao;
    }

    function estaLogado() {
        if (typeof obterUsuarioLogado === "function") {
            return Boolean(obterUsuarioLogado());
        }
        const token = localStorage.getItem("cognitoIdToken");
        const email = localStorage.getItem("cognitoUserEmail");
        return Boolean(token && email);
    }

    function exigirContaOuRedirecionar() {
        if (estaLogado()) return true;
        window.location.href = "login.html";
        return false;
    }

    function limparCarrinhoSemAutorizacao() {
        localStorage.removeItem("carrinhoCompras");
        localStorage.removeItem("carrinho");
        localStorage.removeItem("cart");
        if (Array.isArray(window.carrinho)) {
            window.carrinho.length = 0;
        }
        if (typeof atualizarCarrinhoHTML === "function") {
            atualizarCarrinhoHTML();
        }
        sincronizarBotoesCarrinhoComSessao();
    }

    function somarListaCarrinho(lista) {
        if (!Array.isArray(lista)) return 0;
        return lista.reduce((acc, item) => {
            if (!item || typeof item !== "object") return acc + 1;
            const qtd = Number(item.quantidade ?? item.qtd ?? item.quantity ?? 1);
            return acc + (Number.isFinite(qtd) && qtd > 0 ? qtd : 1);
        }, 0);
    }

    function obterQuantidadeItensCarrinho() {
        if (Array.isArray(window.carrinho) && window.carrinho.length > 0) {
            return somarListaCarrinho(window.carrinho);
        }

        const chaves = ["carrinhoCompras", "carrinho", "cart"];
        for (const chave of chaves) {
            const lista = chave === "carrinhoCompras"
                ? lerCarrinhoSeguro()
                : lerJsonSeguro(chave, [], Array.isArray); // chaves legadas
            if (lista.length > 0) return somarListaCarrinho(lista);
        }

        return Array.isArray(window.carrinho) ? window.carrinho.length : 0;
    }

    function bloquearPerfilSeDeslogado() {
        const ehPaginaPerfil = window.location.pathname.toLowerCase().includes("perfil");
        if (!ehPaginaPerfil || estaLogado()) return;

        localStorage.removeItem("calabouco_historico");
        // Token expirado (ainda presente) preserva o carrinho; sem token nenhum, limpa.
        if (!localStorage.getItem("cognitoIdToken")) {
            limparCarrinhoSemAutorizacao();
        }

        const mainEl = document.querySelector("main.container") || document.querySelector(".container") || document.body;
        mainEl.innerHTML = `
            <div style="max-width:520px; margin:48px auto; padding:28px; border-radius:12px; background:#141722; border:1px solid rgba(255,158,44,0.45); color:#f3efe6; text-align:center;">
                <p style="font-size:12px; letter-spacing:0.08em; text-transform:uppercase; color:#ff9e2c; font-weight:700; margin:0 0 8px;">Acesso Restrito à Guilda</p>
                <h2 style="margin:0 0 10px;">Tu precisa estar logada pra ver tua ficha e tuas compras</h2>
                <p style="color:#b8c2d4; margin:0 0 20px; line-height:1.5;">Quando a conta tá deslogada, o perfil, as configurações e o histórico de compras ficam bloqueados.</p>
                <div style="display:flex; gap:12px; justify-content:center; flex-wrap:wrap;">
                    <a href="login.html" style="padding:10px 18px; border-radius:7px; background:#ff9e2c; color:#14100a; font-weight:700; text-decoration:none;">Juramentar-se / Entrar</a>
                    <a href="index.html" style="padding:10px 18px; border-radius:7px; background:rgba(255,255,255,0.08); color:#f3efe6; font-weight:600; text-decoration:none; border:1px solid rgba(255,255,255,0.2);">Voltar pra Vitrine</a>
                </div>
            </div>
        `;
    }

    function montarModalPortaoIdade() {
        if (document.getElementById("dungeon-age-gate-modal")) return;

        const style = document.createElement("style");
        style.textContent = `
            #dungeon-age-gate-modal {
                position: fixed;
                inset: 0;
                z-index: 9999;
                display: none;
                align-items: center;
                justify-content: center;
                padding: 16px;
                background: rgba(6, 8, 13, 0.86);
            }
            #dungeon-age-gate-modal.ativo {
                display: flex;
            }
            .dungeon-age-box {
                width: 100%;
                max-width: 460px;
                background: linear-gradient(180deg, #1b1822 0%, #11131a 100%);
                border: 2px solid rgba(255, 158, 44, 0.55);
                border-radius: 12px;
                padding: 24px;
                color: #f3efe6;
                text-align: center;
                box-shadow: 0 20px 50px rgba(0, 0, 0, 0.75);
            }
            .dungeon-age-eyebrow {
                display: inline-block;
                font-size: 11px;
                letter-spacing: 0.1em;
                text-transform: uppercase;
                color: #ff9e2c;
                margin-bottom: 8px;
                font-weight: 700;
            }
            .dungeon-age-pergunta {
                font-size: 19px;
                line-height: 1.4;
                margin: 0 0 20px;
                font-weight: 600;
            }
            .dungeon-age-acoes {
                display: flex;
                gap: 12px;
                justify-content: center;
                flex-wrap: wrap;
            }
            .btn-age-sim, .btn-age-nao, .btn-gandalf-voltar {
                padding: 10px 22px;
                border-radius: 7px;
                font-size: 14px;
                font-weight: 700;
                cursor: pointer;
                border: 1px solid transparent;
            }
            .btn-age-sim, .btn-gandalf-voltar {
                background: #ff9e2c;
                color: #14100a;
                border-color: #ffd269;
            }
            .btn-age-nao {
                background: rgba(255, 255, 255, 0.08);
                color: #f3efe6;
                border-color: rgba(255, 255, 255, 0.22);
            }
            .dungeon-gandalf-wrap {
                display: flex;
                flex-direction: column;
                align-items: center;
                gap: 12px;
            }
            .dungeon-gandalf-fala {
                font-size: 24px;
                font-weight: 900;
                letter-spacing: 0.05em;
                color: #ff6b6b;
                margin: 4px 0;
            }
            .dungeon-gandalf-sub {
                font-size: 13px;
                color: #b8c2d4;
                margin: 0 0 6px;
            }
            .dungeon-jogo-age-pill {
                display: inline-block;
                margin: 6px 0 4px;
                padding: 3px 9px;
                border-radius: 999px;
                font-size: 11px;
                font-weight: 700;
                background: rgba(255, 158, 44, 0.14);
                border: 1px solid rgba(255, 158, 44, 0.4);
                color: #ffae4c;
            }
            .dungeon-jogo-age-pill.restrita {
                background: rgba(214, 54, 54, 0.18);
                border-color: rgba(255, 92, 92, 0.5);
                color: #ff8585;
            }
        `;
        document.head.appendChild(style);

        const modal = document.createElement("div");
        modal.id = "dungeon-age-gate-modal";
        modal.setAttribute("role", "dialog");
        modal.setAttribute("aria-modal", "true");
        modal.innerHTML = `<div class="dungeon-age-box" id="dungeon-age-box"></div>`;
        document.body.appendChild(modal);
    }

    function mostrarGandalfComBotao() {
        limparCarrinhoSemAutorizacao();
        montarModalPortaoIdade();
        const modal = document.getElementById("dungeon-age-gate-modal");
        const box = document.getElementById("dungeon-age-box");

        box.innerHTML = `
            <div class="dungeon-gandalf-wrap">
                <span class="dungeon-age-eyebrow">Guardião da Ponte de Khazad-dûm</span>
                ${GANDALF_SVG}
                <div class="dungeon-gandalf-fala">YOU SHALL NOT PASS!</div>
                <p class="dungeon-gandalf-sub">O cajado cinzento bateu no chão. Este jogo não entra no teu carrinho.</p>
                <button type="button" class="btn-gandalf-voltar" id="btn-gandalf-voltar-inicio">
                    Voltar para a página principal
                </button>
            </div>
        `;
        modal.classList.add("ativo");

        document.getElementById("btn-gandalf-voltar-inicio").addEventListener("click", () => {
            window.location.href = "index.html";
        });
    }

    function executarAcaoSemPortao(gatilho) {
        if (!estaLogado()) {
            exigirContaOuRedirecionar();
            return;
        }
        if (gatilho.tagName === "A" && gatilho.getAttribute("href")) {
            window.location.href = gatilho.getAttribute("href");
            return;
        }
        const onclickAttr = gatilho.getAttribute("onclick");
        if (onclickAttr) {
            // eslint-disable-next-line no-new-func
            new Function(onclickAttr).call(gatilho);
        }
        setTimeout(sincronizarBotoesCarrinhoComSessao, 50);
    }

    function verificarIdadeParaJogo(nomeJogo, aoLiberar) {
        const info = obterMetadadosJogo(nomeJogo);
        const idadeMinima = Number(info.idadeMinima || 0);

        if (idadeMinima < 16) {
            aoLiberar();
            return;
        }

        montarModalPortaoIdade();
        const modal = document.getElementById("dungeon-age-gate-modal");
        const box = document.getElementById("dungeon-age-box");

        function fecharModal() {
            modal.classList.remove("ativo");
        }

        function abrirEtapaMentira() {
            box.innerHTML = `
                <span class="dungeon-age-eyebrow">Oráculo da Taverna • ${escaparHTML(nomeJogo)}</span>
                <p class="dungeon-age-pergunta">Você está mentindo?</p>
                <div class="dungeon-age-acoes">
                    <button type="button" class="btn-age-sim" id="btn-mentindo-sim">Sim</button>
                    <button type="button" class="btn-age-nao" id="btn-mentindo-nao">Não</button>
                </div>
            `;

            document.getElementById("btn-mentindo-sim").addEventListener("click", () => {
                mostrarGandalfComBotao();
            });

            document.getElementById("btn-mentindo-nao").addEventListener("click", () => {
                fecharModal();
                aoLiberar();
            });
        }

        box.innerHTML = `
            <span class="dungeon-age-eyebrow">Portão Etário • ${escaparHTML(nomeJogo)}</span>
            <p class="dungeon-age-pergunta">Esse jogo é apenas para maiores de ${idadeMinima} anos. Você tem mais de ${idadeMinima} anos?</p>
            <div class="dungeon-age-acoes">
                <button type="button" class="btn-age-sim" id="btn-idade-sim">Sim</button>
                <button type="button" class="btn-age-nao" id="btn-idade-nao">Não</button>
            </div>
        `;

        modal.classList.add("ativo");

        document.getElementById("btn-idade-sim").addEventListener("click", () => {
            abrirEtapaMentira();
        });

        document.getElementById("btn-idade-nao").addEventListener("click", () => {
            mostrarGandalfComBotao();
        });
    }

    function interceptarCompraComPortaoIdade() {
        document.addEventListener("click", (e) => {
            const gatilho = e.target.closest("button.btn-add, a.btn-add, .btn-dlc");
            if (!gatilho) return;

            let nomeJogo = "";
            const card = gatilho.closest(".produto");
            if (card) {
                const h3 = card.querySelector("h3");
                if (h3) nomeJogo = h3.textContent.trim();
            } else {
                const pdpH2 = document.querySelector(".pdp-info h2");
                if (pdpH2) nomeJogo = pdpH2.textContent.trim();
            }

            if (!nomeJogo) return;

            const info = obterMetadadosJogo(nomeJogo);
            if (Number(info.idadeMinima || 0) >= 16) {
                e.preventDefault();
                e.stopPropagation();

                verificarIdadeParaJogo(nomeJogo, () => {
                    executarAcaoSemPortao(gatilho);
                });
                return;
            }

            if (!estaLogado()) {
                e.preventDefault();
                e.stopPropagation();
                exigirContaOuRedirecionar();
                return;
            }

            setTimeout(sincronizarBotoesCarrinhoComSessao, 50);
        }, true);
    }

    function esconderBotoesCarrinhoNativosHeader() {
        const header = document.querySelector("header") || document.body;
        if (!header) return;

        const candidatos = header.querySelectorAll("button, a, [role='button']");

        candidatos.forEach((el) => {
            if (
                el.classList.contains("dungeon-header-cart-btn") ||
                el.classList.contains("btn-revisar-carrinho") ||
                el.classList.contains("dungeon-auth-link") ||
                el.classList.contains("header-perfil-chip") ||
                el.closest("#dungeon-age-gate-modal")
            ) {
                return;
            }

            const href = (el.getAttribute("href") || "").toLowerCase();
            const texto = (el.textContent || "").replace(/\s+/g, " ").trim().toUpperCase();
            const ehCarrinhoNativo =
                href.includes("carrinho.html") ||
                texto.includes("CARRINHO") ||
                el.classList.contains("btn-carrinho") ||
                el.classList.contains("cart-btn");

            if (ehCarrinhoNativo) {
                el.style.setProperty("display", "none", "important");
            }
        });
    }

    function observarCabecalhoCarrinho() {
        const header = document.querySelector("header");
        if (!header || header.dataset.observandoCarrinho === "true") return;

        header.dataset.observandoCarrinho = "true";
        const observer = new MutationObserver(() => {
            esconderBotoesCarrinhoNativosHeader();
        });
        observer.observe(header, { childList: true, subtree: true });
    }

    function observarAtualizacoesCarrinho() {
        if (window.__dungeonCarrinhoWatcherAtivo) return;
        window.__dungeonCarrinhoWatcherAtivo = true;

        window.addEventListener("storage", (e) => {
            if (!e.key || ["carrinhoCompras", "carrinho", "cart"].includes(e.key)) {
                sincronizarBotoesCarrinhoComSessao();
            }
        });

        const origSetItem = localStorage.setItem.bind(localStorage);
        localStorage.setItem = function (key, value) {
            origSetItem(key, value);
            if (["carrinhoCompras", "carrinho", "cart"].includes(key)) {
                sincronizarBotoesCarrinhoComSessao();
            }
        };

        const origRemoveItem = localStorage.removeItem.bind(localStorage);
        localStorage.removeItem = function (key) {
            origRemoveItem(key);
            if (["carrinhoCompras", "carrinho", "cart"].includes(key)) {
                sincronizarBotoesCarrinhoComSessao();
            }
        };

        const carrinhoContainer = document.querySelector("#carrinho-itens, .carrinho-itens, aside.carrinho, .carrinho");
        if (carrinhoContainer) {
            const observer = new MutationObserver(() => {
                sincronizarBotoesCarrinhoComSessao();
            });
            observer.observe(carrinhoContainer, { childList: true, subtree: true });
        }
    }

    function sincronizarBotoesCarrinhoComSessao() {
        const logado = estaLogado();
        const actions = document.querySelector(".header-actions");

        esconderBotoesCarrinhoNativosHeader();
        observarCabecalhoCarrinho();
        observarAtualizacoesCarrinho();

        if (actions) {
            let linkCarrinhoHeader = actions.querySelector(".dungeon-header-cart-btn");
            if (!linkCarrinhoHeader) {
                linkCarrinhoHeader = document.createElement("a");
                linkCarrinhoHeader.className = "dungeon-header-cart-btn";
                linkCarrinhoHeader.style.cssText = [
                    "padding:6px 12px",
                    "border-radius:6px",
                    "font-size:12px",
                    "font-weight:700",
                    "text-decoration:none",
                    "border:1px solid rgba(255,158,44,0.45)",
                    "background:rgba(255,158,44,0.12)",
                    "color:#ffae4c",
                    "white-space:nowrap"
                ].join(";");

                const linkAuth = actions.querySelector(".dungeon-auth-link");
                if (linkAuth) {
                    actions.insertBefore(linkCarrinhoHeader, linkAuth);
                } else {
                    actions.appendChild(linkCarrinhoHeader);
                }
            }

            if (logado) {
                const qtd = obterQuantidadeItensCarrinho();
                linkCarrinhoHeader.href = "carrinho.html";
                linkCarrinhoHeader.textContent = `Mochila (${qtd})`;
                linkCarrinhoHeader.onclick = null;
            } else {
                linkCarrinhoHeader.href = "login.html";
                linkCarrinhoHeader.textContent = "Juramentar-se para abrir a mochila";
                linkCarrinhoHeader.onclick = (e) => {
                    e.preventDefault();
                    window.location.href = "login.html";
                };
            }
        }

        const btnRevisar = document.querySelector(".btn-revisar-carrinho");
        if (btnRevisar) {
            if (logado) {
                btnRevisar.href = "carrinho.html";
                btnRevisar.textContent = "Revisar na Mochila Completa";
                btnRevisar.onclick = null;
            } else {
                btnRevisar.href = "login.html";
                btnRevisar.textContent = "Juramentar-se para abrir a mochila";
                btnRevisar.onclick = (e) => {
                    e.preventDefault();
                    window.location.href = "login.html";
                };
            }
        }
    }

    window.atualizarChipPerfilCabecalho = function () {
        const actions = document.querySelector(".header-actions");
        if (!actions) return;

        const logado = estaLogado();

        let linksNav = actions.querySelector(".links-uteis");
        if (!linksNav) {
            linksNav = document.createElement("nav");
            linksNav.className = "links-uteis";
            actions.prepend(linksNav);
        }

        const linkCarrinhoAntigo = linksNav.querySelector('a[href="carrinho.html"]');
        if (linkCarrinhoAntigo) {
            linkCarrinhoAntigo.remove();
        }

        let linkAuth = actions.querySelector(".dungeon-auth-link");
        if (!linkAuth) {
            linkAuth = document.createElement("a");
            linkAuth.className = "dungeon-auth-link";
            linkAuth.style.cssText = [
                "padding:6px 12px",
                "border-radius:6px",
                "font-size:12px",
                "font-weight:700",
                "text-decoration:none",
                "border:1px solid rgba(255,158,44,0.45)",
                "background:rgba(255,158,44,0.12)",
                "color:#ffae4c",
                "white-space:nowrap"
            ].join(";");
            actions.appendChild(linkAuth);
        }

        if (logado) {
            linkAuth.href = "#sair";
            linkAuth.textContent = "Sair";
            linkAuth.onclick = (ev) => {
                ev.preventDefault();
                // Mesma função do botão "Sair" do auth.js (única fonte da lista de chaves que o
                // logout apaga: sessão, carrinho, perfil, histórico e chaves do checkout).
                // Todas as páginas que carregam este script carregam auth.js antes.
                sairDaConta();
            };
        } else {
            linkAuth.href = "login.html";
            linkAuth.textContent = "Entrar / Criar conta";
            linkAuth.onclick = null;
        }

        let chip = actions.querySelector(".header-perfil-chip");
        if (logado) {
            let perfil = null;
            try {
                perfil = JSON.parse(localStorage.getItem("calabouco_perfil") || "null");
            } catch (e) {}

            const nomeExibicao = (perfil && perfil.nome) ? perfil.nome : "Aventureiro";
            const avatarExibicao = (perfil && perfil.avatar) ? perfil.avatar : AVATAR_PADRAO;

            if (!chip) {
                chip = document.createElement("a");
                chip.href = "perfil.html";
                chip.className = "header-perfil-chip";
                chip.title = "Abrir Ficha do Aventureiro";
                actions.appendChild(chip);
            }
            chip.style.display = "";
            chip.innerHTML = `<img src="${avatarExibicao}" alt="Perfil"><span>${escaparHTML(nomeExibicao)}</span>`;
        } else if (chip) {
            chip.style.display = "none";
        }

        sincronizarBotoesCarrinhoComSessao();
    };

    function injetarBannerTesouros() {
        const mainContainer = document.querySelector("main.container") || document.querySelector(".container");
        const buscaEl = document.querySelector(".busca-container");
        const pdpEl = document.getElementById("detalhe-produto");
        const alvoInsercao = buscaEl || pdpEl;
        if (!mainContainer || !alvoInsercao || document.querySelector(".dungeon-treasure-banner")) return;

        const banner = document.createElement("section");
        banner.className = "dungeon-treasure-banner";
        banner.innerHTML = `
            <div class="dungeon-banner-grid">
                <div class="dungeon-banner-chest" aria-hidden="true">
                    <!-- Baú medieval detalhado: madeira escura, ferragem dourada, moedas e brilho interno -->
                    <svg viewBox="0 0 140 130" width="112" height="104" xmlns="http://www.w3.org/2000/svg">
                        <defs>
                            <radialGradient id="glowBau" cx="50%" cy="60%" r="50%">
                                <stop offset="0%" stop-color="#ffe066" stop-opacity="0.45"/>
                                <stop offset="60%" stop-color="#ff9e2c" stop-opacity="0.18"/>
                                <stop offset="100%" stop-color="#ff9e2c" stop-opacity="0"/>
                            </radialGradient>
                            <linearGradient id="tampaGrad" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stop-color="#7a4a22"/>
                                <stop offset="100%" stop-color="#3d1f0a"/>
                            </linearGradient>
                            <linearGradient id="corpoGrad" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stop-color="#5c3015"/>
                                <stop offset="100%" stop-color="#2a1005"/>
                            </linearGradient>
                            <linearGradient id="ouroGrad" x1="0" y1="0" x2="1" y2="1">
                                <stop offset="0%" stop-color="#ffe57a"/>
                                <stop offset="50%" stop-color="#c8860a"/>
                                <stop offset="100%" stop-color="#ffe57a"/>
                            </linearGradient>
                            <filter id="brilhoInterno">
                                <feGaussianBlur stdDeviation="2.5" result="blur"/>
                                <feComposite in="SourceGraphic" in2="blur" operator="over"/>
                            </filter>
                        </defs>

                        <!-- Halo de brilho dourado atrás do baú -->
                        <ellipse cx="70" cy="90" rx="52" ry="20" fill="url(#glowBau)"/>

                        <!-- Sombra do baú no chão -->
                        <ellipse cx="70" cy="118" rx="44" ry="8" fill="rgba(0,0,0,0.5)"/>

                        <!-- ─── CORPO DO BAÚ ─── -->
                        <rect x="16" y="68" width="108" height="46" rx="5" fill="url(#corpoGrad)" stroke="#140a04" stroke-width="3"/>

                        <!-- Tábuas horizontais do corpo -->
                        <line x1="16" y1="83" x2="124" y2="83" stroke="#1e0d04" stroke-width="1.5" opacity="0.7"/>
                        <line x1="16" y1="98" x2="124" y2="98" stroke="#1e0d04" stroke-width="1.5" opacity="0.7"/>
                        <!-- Realce de tábua (grão da madeira) -->
                        <rect x="16" y="68" width="108" height="6" rx="2" fill="rgba(255,255,255,0.05)"/>

                        <!-- ─── TAMPA ARQUEADA ─── -->
                        <path d="M14 70 Q70 30 126 70 L126 72 Q70 34 14 72 Z" fill="url(#tampaGrad)" stroke="#140a04" stroke-width="3"/>
                        <!-- Realce da aresta da tampa -->
                        <path d="M16 70 Q70 32 124 70" fill="none" stroke="rgba(255,200,80,0.18)" stroke-width="2"/>

                        <!-- Tábuas da tampa -->
                        <path d="M38 60 Q70 36 102 60" fill="none" stroke="#1e0d04" stroke-width="1.2" opacity="0.6"/>
                        <path d="M24 66 Q70 32 116 66" fill="none" stroke="#1e0d04" stroke-width="1.2" opacity="0.5"/>

                        <!-- ─── BANDA DE FERRO CENTRAL (horizontal) ─── -->
                        <rect x="16" y="68" width="108" height="7" fill="url(#ouroGrad)" stroke="#8a5c00" stroke-width="1.5" opacity="0.9"/>
                        <!-- Parafusos decorativos na banda -->
                        <circle cx="30" cy="71.5" r="3" fill="#b8820a" stroke="#5a3800" stroke-width="1"/>
                        <circle cx="110" cy="71.5" r="3" fill="#b8820a" stroke="#5a3800" stroke-width="1"/>
                        <circle cx="70" cy="71.5" r="3.5" fill="#ffe07a" stroke="#8a5c00" stroke-width="1.2"/>

                        <!-- ─── DOBRADIÇAS (canto esquerdo e direito) ─── -->
                        <rect x="14" y="66" width="14" height="10" rx="2" fill="url(#ouroGrad)" stroke="#8a5c00" stroke-width="1.2"/>
                        <rect x="112" y="66" width="14" height="10" rx="2" fill="url(#ouroGrad)" stroke="#8a5c00" stroke-width="1.2"/>
                        <circle cx="21" cy="71" r="2.5" fill="#c8980a" stroke="#5a3800" stroke-width="1"/>
                        <circle cx="119" cy="71" r="2.5" fill="#c8980a" stroke="#5a3800" stroke-width="1"/>

                        <!-- ─── BANDA VERTICAL (centro do corpo) ─── -->
                        <rect x="62" y="71" width="16" height="43" fill="url(#ouroGrad)" stroke="#8a5c00" stroke-width="1.5" opacity="0.85"/>

                        <!-- ─── FECHADURA ─── -->
                        <rect x="58" y="82" width="24" height="20" rx="4" fill="#c8980a" stroke="#5a3800" stroke-width="2"/>
                        <rect x="62" y="86" width="16" height="12" rx="2" fill="#1a0d04" stroke="#8a5c00" stroke-width="1.5"/>
                        <!-- Buraco de fechadura -->
                        <circle cx="70" cy="90" r="3.5" fill="#ffe07a"/>
                        <rect x="68.5" y="90" width="3" height="5" rx="1" fill="#ffe07a"/>
                        <!-- Reflexo na fechadura -->
                        <circle cx="68.5" cy="88.5" r="1" fill="rgba(255,255,255,0.6)"/>

                        <!-- ─── ARGOLAS LATERAIS ─── -->
                        <circle cx="28" cy="90" r="6" fill="none" stroke="url(#ouroGrad)" stroke-width="3"/>
                        <circle cx="112" cy="90" r="6" fill="none" stroke="url(#ouroGrad)" stroke-width="3"/>
                        <!-- Parafuso de fixação das argolas -->
                        <circle cx="28" cy="90" r="2" fill="#b8820a" stroke="#5a3800" stroke-width="1"/>
                        <circle cx="112" cy="90" r="2" fill="#b8820a" stroke="#5a3800" stroke-width="1"/>

                        <!-- ─── MOEDAS SAINDO DO BAÚ (brilho entreabert) ─── -->
                        <ellipse cx="52" cy="69" rx="7" ry="4" fill="#ffe07a" stroke="#b8820a" stroke-width="1.2" opacity="0.9"/>
                        <ellipse cx="70" cy="66" rx="8" ry="4.5" fill="#ffd24c" stroke="#c8900a" stroke-width="1.5"/>
                        <ellipse cx="88" cy="69" rx="7" ry="4" fill="#ffe07a" stroke="#b8820a" stroke-width="1.2" opacity="0.9"/>
                        <!-- Brilho interno entreabert (linha de luz) -->
                        <path d="M42 69 Q70 56 98 69" fill="none" stroke="rgba(255,240,120,0.35)" stroke-width="6" stroke-linecap="round" filter="url(#brilhoInterno)"/>

                        <!-- ─── PÉS DO BAÚ ─── -->
                        <rect x="22" y="111" width="14" height="6" rx="2" fill="#3d1f0a" stroke="#8a5c00" stroke-width="1.5"/>
                        <rect x="104" y="111" width="14" height="6" rx="2" fill="#3d1f0a" stroke="#8a5c00" stroke-width="1.5"/>
                        <!-- Tachinhas douradas nos pés -->
                        <circle cx="27" cy="114" r="2" fill="#c8980a"/>
                        <circle cx="34" cy="114" r="2" fill="#c8980a"/>
                        <circle cx="106" cy="114" r="2" fill="#c8980a"/>
                        <circle cx="115" cy="114" r="2" fill="#c8980a"/>
                    </svg>
                </div>

                <div class="dungeon-banner-copy">
                    <span class="dungeon-banner-eyebrow">Édito da Masmorra Subterrânea</span>
                    <h2 id="dungeon-banner-titulo">${PREGOES_MERCADOR[0].titulo}</h2>
                    <p id="dungeon-banner-texto">${PREGOES_MERCADOR[0].texto}</p>

                    <div class="dungeon-banner-controls">
                        <button type="button" class="btn-pregao-mercador" id="btn-trocar-pregao">
                            Ouvir outro pregão do mercador
                        </button>
                        <div class="dungeon-relics-strip">
                            <span>Baús sem imposto real</span>
                            <span>Entrega instantânea via PIX</span>
                            <span>Nota oficial Metacritic</span>
                        </div>
                    </div>
                </div>
            </div>
        `;

        mainContainer.insertBefore(banner, alvoInsercao);

        let idx = 0;
        document.getElementById("btn-trocar-pregao").addEventListener("click", () => {
            idx = (idx + 1) % PREGOES_MERCADOR.length;
            document.getElementById("dungeon-banner-titulo").textContent = PREGOES_MERCADOR[idx].titulo;
            document.getElementById("dungeon-banner-texto").textContent = PREGOES_MERCADOR[idx].texto;
        });
    }

    function aprimorarCarrinhoLateral() {
        const footer = document.querySelector(".carrinho-footer");
        if (footer && !footer.querySelector(".btn-revisar-carrinho")) {
            const btnRevisar = document.createElement("a");
            btnRevisar.href = "carrinho.html";
            btnRevisar.className = "btn-revisar-carrinho";
            btnRevisar.textContent = "Revisar na Mochila Completa";
            const btnCheckout = footer.querySelector(".btn-checkout");
            if (btnCheckout) {
                footer.insertBefore(btnRevisar, btnCheckout);
            } else {
                footer.appendChild(btnRevisar);
            }
        }
        sincronizarBotoesCarrinhoComSessao();
    }

    const STORAGE_REVIEWS_KEY = "calabouco_steam_reviews_v4";
    const STORAGE_VOTES_KEY = "calabouco_steam_votes_v4";

    function obterIdentidadeAutorLogado() {
        if (!estaLogado()) return null;
        const user = typeof obterUsuarioLogado === "function"
            ? obterUsuarioLogado()
            : { email: localStorage.getItem("cognitoUserEmail") };
        if (!user || !user.email) return null;

        let apelidoPerfil = "";
        try {
            const perfil = JSON.parse(localStorage.getItem("calabouco_perfil") || "null");
            if (perfil && perfil.nome && perfil.nome.trim() !== "") {
                apelidoPerfil = perfil.nome.trim();
            }
        } catch (e) {}

        const prefixoEmail = user.email.includes("@") ? user.email.split("@")[0] : user.email;
        const nomeExibicao = apelidoPerfil || prefixoEmail;

        return {
            email: user.email.trim().toLowerCase(),
            nomeExibicao
        };
    }

    function reviewPertenceAoUsuario(review, identidade) {
        if (!identidade) return false;
        if (review.autorEmail) {
            return review.autorEmail.toLowerCase() === identidade.email;
        }
        const prefixoEmail = identidade.email.split("@")[0];
        return review.autor === identidade.nomeExibicao || review.autor === prefixoEmail;
    }

    function lerReviewsDoJogo(nomeJogo) {
        let salvo = {};
        try {
            salvo = JSON.parse(localStorage.getItem(STORAGE_REVIEWS_KEY) || "{}");
        } catch (e) {
            salvo = {};
        }

        if (Array.isArray(salvo[nomeJogo])) {
            return salvo[nomeJogo];
        }

        const iniciais = obterReviewsIniciaisDoJogo(nomeJogo);
        salvo[nomeJogo] = iniciais;
        localStorage.setItem(STORAGE_REVIEWS_KEY, JSON.stringify(salvo));
        return iniciais;
    }

    function salvarReviewsDoJogo(nomeJogo, lista) {
        let salvo = {};
        try {
            salvo = JSON.parse(localStorage.getItem(STORAGE_REVIEWS_KEY) || "{}");
        } catch (e) {
            salvo = {};
        }
        salvo[nomeJogo] = lista;
        localStorage.setItem(STORAGE_REVIEWS_KEY, JSON.stringify(salvo));
    }

    function lerVotos() {
        try {
            return JSON.parse(localStorage.getItem(STORAGE_VOTES_KEY) || "{}");
        } catch (e) {
            return {};
        }
    }

    function montarSecaoReviewsPDP(nomeJogo) {
        const container = document.querySelector("main.container") || document.querySelector(".container");
        if (!container || document.querySelector(".steam-reviews-secao")) return;

        const secao = document.createElement("section");
        secao.className = "steam-reviews-secao";
        secao.innerHTML = `
            <div class="steam-reviews-topo">
                <h2>Análises dos Aventureiros da Guilda</h2>
                <div class="steam-resumo-geral" id="steam-resumo-geral"></div>
            </div>

            <div class="steam-composer-card">
                <h3>Escrever análise de jogador</h3>
                <p class="steam-composer-autor" id="steam-composer-autor"></p>

                <form id="form-steam-review">
                    <div class="steam-escolha-botoes">
                        <button type="button" class="btn-vote-choice ativo-sim" id="btn-escolha-sim">
                            Recomendo
                        </button>
                        <button type="button" class="btn-vote-choice" id="btn-escolha-nao">
                            Não recomendo
                        </button>
                    </div>

                    <div class="steam-horas-grupo">
                        <label for="input-horas-jogo">Horas jogadas registradas:</label>
                        <input type="number" id="input-horas-jogo" min="0.1" max="50000" step="0.1" placeholder="Ex: 85.5" required>
                    </div>

                    <div class="steam-texto-grupo">
                        <label for="input-texto-review" id="label-texto-review">O que eu achei de bom...</label>
                        <textarea id="input-texto-review" rows="4" placeholder="Conta o que curtiu ou o que te fez passar raiva..." required></textarea>
                    </div>

                    <button type="submit" class="btn-publicar-review" id="btn-publicar-review">Publicar Análise no Mural</button>
                </form>
            </div>

            <div class="steam-filtros-barra">
                <button type="button" class="filter-btn ativo" data-filtro="todas">Todas</button>
                <button type="button" class="filter-btn" data-filtro="positivas">Recomendo</button>
                <button type="button" class="filter-btn" data-filtro="negativas">Não recomendo</button>
            </div>

            <div id="mural-reviews-lista"></div>
        `;

        container.appendChild(secao);

        let recomenda = true;
        let filtro = "todas";

        const btnSim = document.getElementById("btn-escolha-sim");
        const btnNao = document.getElementById("btn-escolha-nao");
        const labelTexto = document.getElementById("label-texto-review");
        const inputTexto = document.getElementById("input-texto-review");

        btnSim.addEventListener("click", () => {
            recomenda = true;
            btnSim.className = "btn-vote-choice ativo-sim";
            btnNao.className = "btn-vote-choice";
            labelTexto.textContent = "O que eu achei de bom...";
            inputTexto.placeholder = "O que eu curti nessa campanha...";
        });

        btnNao.addEventListener("click", () => {
            recomenda = false;
            btnSim.className = "btn-vote-choice";
            btnNao.className = "btn-vote-choice ativo-nao";
            labelTexto.textContent = "O que me quebrou...";
            inputTexto.placeholder = "O que me fez passar raiva ou largar...";
        });

        secao.querySelectorAll(".filter-btn").forEach(btn => {
            btn.addEventListener("click", () => {
                secao.querySelectorAll(".filter-btn").forEach(b => b.classList.remove("ativo"));
                btn.classList.add("ativo");
                filtro = btn.dataset.filtro;
                renderizarLista();
            });
        });

        document.getElementById("form-steam-review").addEventListener("submit", (e) => {
            e.preventDefault();
            const identidade = obterIdentidadeAutorLogado();
            if (!identidade) {
                exigirContaOuRedirecionar();
                return;
            }

            const horas = parseFloat(document.getElementById("input-horas-jogo").value);
            const texto = inputTexto.value.trim();
            if (!texto || isNaN(horas) || horas <= 0) return;

            const listaAtual = lerReviewsDoJogo(nomeJogo);
            listaAtual.unshift({
                id: "rev-" + Date.now(),
                autor: identidade.nomeExibicao,
                autorEmail: identidade.email,
                recomenda,
                horas: Number(horas.toFixed(1)),
                texto,
                data: new Date().toLocaleDateString("pt-BR"),
                likes: 0,
                dislikes: 0
            });

            salvarReviewsDoJogo(nomeJogo, listaAtual);
            e.target.reset();
            renderizarLista();
        });

        function renderizarLista() {
            const identidade = obterIdentidadeAutorLogado();
            const autorEl = document.getElementById("steam-composer-autor");
            const btnPublicar = document.getElementById("btn-publicar-review");

            if (identidade) {
                autorEl.innerHTML = `Publicando como: <strong style="color:var(--torch-amber);">${escaparHTML(identidade.nomeExibicao)}</strong>`;
                btnPublicar.disabled = false;
                btnPublicar.style.opacity = "1";
                btnPublicar.textContent = "Publicar Análise no Mural";
            } else {
                autorEl.innerHTML = `Tu não tá logada. <a href="login.html" style="color:var(--torch-amber); text-decoration:underline;">Entra na tua conta</a> pra comentar.`;
                btnPublicar.disabled = true;
                btnPublicar.style.opacity = "0.55";
                btnPublicar.textContent = "Faça login para comentar";
            }

            const listaJogo = lerReviewsDoJogo(nomeJogo);
            const votos = lerVotos();

            const resumoEl = document.getElementById("steam-resumo-geral");
            if (listaJogo.length === 0) {
                resumoEl.textContent = "Nenhuma análise de jogador ainda";
            } else {
                const pos = listaJogo.filter(r => r.recomenda).length;
                const pct = Math.round((pos / listaJogo.length) * 100);
                const status = pct >= 80 ? "Muito Positivas" : pct >= 50 ? "Neutras" : "Negativas";
                resumoEl.textContent = `${status} (${pct}% de ${listaJogo.length} análise${listaJogo.length > 1 ? "s" : ""})`;
            }

            const filtradas = listaJogo.filter(r => {
                if (filtro === "positivas") return r.recomenda;
                if (filtro === "negativas") return !r.recomenda;
                return true;
            });

            const mural = document.getElementById("mural-reviews-lista");
            if (filtradas.length === 0) {
                mural.innerHTML = `<p style="color:var(--text-muted);">Nenhuma análise encontrada neste filtro.</p>`;
                return;
            }

            const chaveEleitor = identidade ? identidade.email : "";

            mural.innerHTML = filtradas.map(r => {
                const meuVoto = chaveEleitor ? votos[`${chaveEleitor}::${r.id}`] : null;
                const podeDeletar = reviewPertenceAoUsuario(r, identidade);

                return `
                    <article class="steam-review-card">
                        <div class="steam-review-header">
                            <div class="steam-thumb-icon ${r.recomenda ? "sim" : "nao"}">
                                ${r.recomenda ? "👍" : "👎"}
                            </div>
                            <div class="steam-review-autor-info">
                                <strong>${escaparHTML(r.autor)} &mdash; ${r.recomenda ? "Recomendo" : "Não recomendo"}</strong>
                                <span>${Number(r.horas).toLocaleString("pt-BR")} h registradas &bull; Postada em ${escaparHTML(r.data)}</span>
                            </div>
                            ${podeDeletar ? `
                                <button type="button" class="btn-delete-review" data-id="${r.id}" style="margin-left:auto; padding:5px 10px; font-size:12px; border-radius:5px; border:1px solid #8f2424; background:rgba(143,36,36,0.18); color:#ff7b7b; cursor:pointer;">
                                    Delete
                                </button>
                            ` : ""}
                        </div>
                        <p class="steam-review-corpo">${escaparHTML(r.texto)}</p>
                        <div class="steam-review-rodape">
                            <span>Esta análise foi útil?</span>
                            <button type="button" class="btn-helpful ${meuVoto === "like" ? "votado" : ""}" data-id="${r.id}" data-tipo="like">
                                Sim (${r.likes || 0})
                            </button>
                            <button type="button" class="btn-helpful ${meuVoto === "dislike" ? "votado" : ""}" data-id="${r.id}" data-tipo="dislike">
                                Não (${r.dislikes || 0})
                            </button>
                        </div>
                    </article>
                `;
            }).join("");

            mural.querySelectorAll(".btn-delete-review").forEach(btn => {
                btn.addEventListener("click", () => {
                    const id = btn.dataset.id;
                    const atualIdentidade = obterIdentidadeAutorLogado();
                    if (!atualIdentidade) {
                        exigirContaOuRedirecionar();
                        return;
                    }
                    const listaAtual = lerReviewsDoJogo(nomeJogo);
                    const alvo = listaAtual.find(item => item.id === id);
                    if (!alvo || !reviewPertenceAoUsuario(alvo, atualIdentidade)) return;

                    const filtradaSemItem = listaAtual.filter(item => item.id !== id);
                    salvarReviewsDoJogo(nomeJogo, filtradaSemItem);
                    renderizarLista();
                });
            });

            mural.querySelectorAll(".btn-helpful").forEach(btn => {
                btn.addEventListener("click", () => {
                    const atualIdentidade = obterIdentidadeAutorLogado();
                    if (!atualIdentidade) {
                        exigirContaOuRedirecionar();
                        return;
                    }

                    const id = btn.dataset.id;
                    const tipo = btn.dataset.tipo;
                    const listaAtual = lerReviewsDoJogo(nomeJogo);
                    const rev = listaAtual.find(item => item.id === id);
                    if (!rev) return;

                    const votosAtual = lerVotos();
                    const chave = `${atualIdentidade.email}::${id}`;
                    const anterior = votosAtual[chave];

                    if (anterior === "like") rev.likes = Math.max(0, (rev.likes || 0) - 1);
                    if (anterior === "dislike") rev.dislikes = Math.max(0, (rev.dislikes || 0) - 1);

                    if (anterior === tipo) {
                        delete votosAtual[chave];
                    } else {
                        votosAtual[chave] = tipo;
                        if (tipo === "like") rev.likes = (rev.likes || 0) + 1;
                        if (tipo === "dislike") rev.dislikes = (rev.dislikes || 0) + 1;
                    }

                    salvarReviewsDoJogo(nomeJogo, listaAtual);
                    localStorage.setItem(STORAGE_VOTES_KEY, JSON.stringify(votosAtual));
                    renderizarLista();
                });
            });
        }

        renderizarLista();
    }

    function injetarDadosMetacriticESteam() {
        document.querySelectorAll("#vitrine .produto").forEach(card => {
            if (card.dataset.steamInjected === "true") return;
            const tituloEl = card.querySelector("h3");
            if (!tituloEl) return;

            const info = obterMetadadosJogo(tituloEl.textContent);
            const textoPremios = info.totalPremios > 0
                ? `${info.totalPremios} ${info.totalPremios === 1 ? "prêmio" : "prêmios"}`
                : "Indicado ao GOTY";
            const restrita = Number(info.idadeMinima || 0) >= 16;

            const bloco = document.createElement("div");
            bloco.className = "card-steam-info";
            bloco.innerHTML = `
                <div class="card-steam-row">
                    <span class="card-steam-label">Faixa Etária</span>
                    <span class="dungeon-jogo-age-pill ${restrita ? "restrita" : ""}">${escaparHTML(info.faixaEtaria)}</span>
                </div>
                <div class="card-steam-row">
                    <span class="card-steam-label">Metacritic</span>
                    <span class="metacritic-pill ${info.amarela ? "amarela" : ""}">${info.nota == null ? "Sem nota" : `Nota ${info.nota}/100`}</span>
                </div>
                <div class="card-steam-row">
                    <span class="card-steam-label">Honrarias</span>
                    <span class="premios-pill">${textoPremios}</span>
                </div>
                <div class="card-steam-row">
                    <span class="card-steam-label">Lançamento</span>
                    <span class="card-steam-val">${info.ano}</span>
                </div>
                <div class="card-steam-row">
                    <span class="card-steam-label">Estúdio</span>
                    <span class="card-steam-val" title="${escaparHTML(info.dev)}">${escaparHTML(info.dev)}</span>
                </div>
            `;

            const precoEl = card.querySelector("p.preco");
            if (precoEl) {
                card.insertBefore(bloco, precoEl);
            } else {
                card.appendChild(bloco);
            }

            const linkDetalhe = card.querySelector('a[href^="produto.html"]');
            const btnPrincipal = card.querySelector("button.btn-add, a.btn-add");
            if (linkDetalhe && !card.querySelector(".btn-tomo-detalhes")) {
                const btnInfo = document.createElement("a");
                btnInfo.href = linkDetalhe.getAttribute("href");
                btnInfo.className = "btn-tomo-detalhes";
                btnInfo.style.cssText = [
                    "display:flex",
                    "align-items:center",
                    "justify-content:center",
                    "width:fit-content",
                    "max-width:100%",
                    "margin:8px auto 0",
                    "padding:7px 14px",
                    "text-align:center",
                    "text-decoration:none",
                    "font-size:13px",
                    "font-weight:600",
                    "line-height:1.25",
                    "box-sizing:border-box",
                    "border-radius:6px",
                    "border:1px solid rgba(255, 158, 44, 0.35)",
                    "background:rgba(255, 158, 44, 0.08)",
                    "color:var(--torch-amber, #ff9e2c)",
                    "transition:background 0.2s ease, border-color 0.2s ease"
                ].join(";");
                btnInfo.textContent = "Abrir Tomo, Tags e Avaliações";
                btnInfo.addEventListener("mouseenter", () => {
                    btnInfo.style.background = "rgba(255, 158, 44, 0.18)";
                    btnInfo.style.borderColor = "rgba(255, 158, 44, 0.7)";
                });
                btnInfo.addEventListener("mouseleave", () => {
                    btnInfo.style.background = "rgba(255, 158, 44, 0.08)";
                    btnInfo.style.borderColor = "rgba(255, 158, 44, 0.35)";
                });

                if (btnPrincipal && btnPrincipal.parentNode === card) {
                    btnPrincipal.insertAdjacentElement("afterend", btnInfo);
                } else {
                    card.appendChild(btnInfo);
                }
            }

            card.dataset.steamInjected = "true";
        });

        const pdpInfo = document.querySelector(".pdp-info");
        if (pdpInfo && pdpInfo.dataset.steamInjected !== "true") {
            const h2 = pdpInfo.querySelector("h2");
            if (h2 && h2.textContent.trim() !== "") {
                const nomeJogo = h2.textContent.trim();
                const info = obterMetadadosJogo(nomeJogo);
                const textoPremios = info.totalPremios > 0
                    ? `${info.totalPremios} ${info.totalPremios === 1 ? "prêmio conquistado" : "prêmios conquistados"}`
                    : "Indicado em grandes premiações";

                const metaBox = document.createElement("div");
                metaBox.className = "steam-meta-box";
                metaBox.innerHTML = `
                    <div class="steam-meta-grid">
                        <span class="steam-meta-key">Faixa Etária:</span>
                        <span class="steam-meta-value" style="color:var(--torch-amber); font-weight:700;">${escaparHTML(info.faixaEtaria)}</span>

                        <span class="steam-meta-key">Crítica Oficial:</span>
                        <span class="steam-meta-value">
                            ${info.nota == null ? "" : `<span class="meta-nota-destaque ${info.amarela ? "amarela" : ""}">${info.nota}/100</span>`}
                            <strong>${escaparHTML(info.fonte)}</strong> &bull; ${escaparHTML(info.selo)}
                        </span>

                        <span class="steam-meta-key">Prêmios:</span>
                        <span class="steam-meta-value" style="color:var(--torch-amber);">${textoPremios}</span>

                        <span class="steam-meta-key">Lançamento:</span>
                        <span class="steam-meta-value">${escaparHTML(info.dataCompleta)} (${info.ano})</span>

                        <span class="steam-meta-key">Desenvolvedor:</span>
                        <span class="steam-meta-value destaque-azul">${escaparHTML(info.dev)}</span>

                        <span class="steam-meta-key">Distribuidora:</span>
                        <span class="steam-meta-value destaque-azul">${escaparHTML(info.pub)}</span>
                    </div>

                    <ul class="premios-pdp-lista">
                        ${info.premios.map(p => `<li>${escaparHTML(p)}</li>`).join("")}
                    </ul>

                    <div class="steam-tags-lista">
                        ${info.tags.map(t => `<span class="steam-tag">${escaparHTML(t)}</span>`).join("")}
                    </div>
                `;

                const precoPdp = pdpInfo.querySelector(".preco");
                if (precoPdp) {
                    pdpInfo.insertBefore(metaBox, precoPdp);
                } else {
                    pdpInfo.appendChild(metaBox);
                }
                pdpInfo.dataset.steamInjected = "true";

                montarSecaoReviewsPDP(nomeJogo);
            }
        }
    }

    window.reinjetarMetadadosVitrine = function () {
        document.querySelectorAll("#vitrine .produto").forEach(card => {
            card.dataset.steamInjected = "false";
            const blocoAntigo = card.querySelector(".card-steam-info");
            if (blocoAntigo) blocoAntigo.remove();
            const btnAntigo = card.querySelector(".btn-tomo-detalhes");
            if (btnAntigo) btnAntigo.remove();
        });
        injetarDadosMetacriticESteam();
    };

    function conectarHistoricoCheckout() {
        const btnConfirmar = document.querySelector(".btn-confirmar");
        if (!btnConfirmar || !window.location.pathname.includes("checkout")) return;

        if (!exigirContaOuRedirecionar()) return;

        btnConfirmar.addEventListener("click", () => {
            if (!exigirContaOuRedirecionar()) return;
            const itens = lerCarrinhoSeguro();
            if (itens.length === 0) return;
            const total = itens.reduce((acc, it) => acc + Number(it.preco ?? it.price ?? 0), 0);
            const historico = lerJsonSeguro("calabouco_historico", [], Array.isArray);
            historico.unshift({
                data: new Date().toLocaleDateString("pt-BR"),
                itens: itens.length,
                total
            });
            localStorage.setItem("calabouco_historico", JSON.stringify(historico.slice(0, 20)));
        });
    }

    document.addEventListener("DOMContentLoaded", () => {
        // Só limpa se não há token nenhum (logout real). Token apenas expirado preserva o carrinho.
        if (!estaLogado() && !localStorage.getItem("cognitoIdToken")) {
            limparCarrinhoSemAutorizacao();
        }

        bloquearPerfilSeDeslogado();
        interceptarCompraComPortaoIdade();
        window.atualizarChipPerfilCabecalho();
        injetarBannerTesouros();
        aprimorarCarrinhoLateral();
        injetarDadosMetacriticESteam();
        conectarHistoricoCheckout();

        setTimeout(() => {
            bloquearPerfilSeDeslogado();
            window.atualizarChipPerfilCabecalho();
            injetarDadosMetacriticESteam();
        }, 400);
    });
})();