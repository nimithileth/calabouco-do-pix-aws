// Catálogo completo carregado pela API da AWS — compartilhado entre todas as funções
let produtosGlobais = [];

// Carrinho só existe enquanto houver sessão ativa; sem login fica zerado
// lerCarrinhoSalvo (auth.js) trata JSON corrompido / não-array como carrinho vazio.
let carrinho = (typeof obterUsuarioLogado === 'function' && obterUsuarioLogado())
    ? lerCarrinhoSalvo()
    : [];

window.carrinho = carrinho;

// O localStorage é a fonte da verdade do carrinho: outra aba pode ter adicionado, removido ou
// finalizado a compra depois que esta aba carregou. Toda mutação começa relendo o storage, para
// não gravar de volta uma cópia velha que ressuscitaria itens já comprados.
function sincronizarCarrinhoComStorage() {
    if (typeof obterUsuarioLogado === 'function' && obterUsuarioLogado()) {
        carrinho = lerCarrinhoSalvo();
    }
    window.carrinho = carrinho;
}

// Identifica a "linha" do carrinho de forma estável entre abas (o índice pode ter mudado).
function chaveLinhaCarrinho(item) {
    return [item.tipo || 'jogo', item.id, item.planoId || ''].join('|');
}

// Outra aba mexeu no carrinho (ou fez logout): relê e redesenha esta aba.
window.addEventListener('storage', (e) => {
    if (e.key !== null && e.key !== 'carrinhoCompras') return; // key === null: storage.clear()
    if (typeof obterUsuarioLogado === 'function' && obterUsuarioLogado()) {
        carrinho = lerCarrinhoSalvo();
    } else {
        // Sem sessão válida o carrinho em memória fica vazio; o storage não é tocado aqui
        // (token expirado preserva o carrinho salvo).
        carrinho = [];
    }
    atualizarCarrinhoHTML();
});

function exigirContaParaAcao(mensagem) {
    if (typeof obterUsuarioLogado === 'function' && obterUsuarioLogado()) {
        return true;
    }
    alert(mensagem || 'A porta só abre pra quem tem registro na guilda. Faz teu login primeiro.');
    window.location.href = 'login.html';
    return false;
}

function persistirCarrinhoAtivo() {
    if (typeof obterUsuarioLogado === 'function' && !obterUsuarioLogado()) {
        // Sem sessão válida. Só limpa se não há token nenhum (logout real). Se o token apenas
        // expirou, preserva o carrinho salvo e NÃO grava o estado em memória por cima dele
        // (com sessão expirada o array em memória começa vazio).
        if (!localStorage.getItem('cognitoIdToken')) {
            carrinho = [];
            window.carrinho = carrinho;
            localStorage.removeItem('carrinhoCompras');
        }
        return;
    }
    window.carrinho = carrinho;
    localStorage.setItem('carrinhoCompras', JSON.stringify(carrinho));
}

// Total de unidades no carrinho (soma das quantidades, não o número de linhas)
function contarUnidadesCarrinho() {
    if (!Array.isArray(carrinho)) return 0;
    return carrinho.reduce((acc, item) => acc + normalizarQuantidade(item.quantidade), 0);
}

function sincronizarMochilaCabecalho() {
    const logado = typeof obterUsuarioLogado === 'function' && Boolean(obterUsuarioLogado());
    const btnMochila = document.querySelector('.dungeon-header-cart-btn');
    if (!btnMochila) return;

    if (logado) {
        const qtd = contarUnidadesCarrinho();
        btnMochila.href = 'carrinho.html';
        btnMochila.textContent = `Mochila (${qtd})`;
        btnMochila.onclick = null;
    } else {
        btnMochila.href = 'login.html';
        btnMochila.textContent = 'Juramentar-se para abrir a mochila';
    }
}

// =============================================================
// INICIALIZAÇÃO
// =============================================================

document.addEventListener('DOMContentLoaded', async () => {
    if (typeof obterUsuarioLogado === 'function' && !obterUsuarioLogado()
        && !localStorage.getItem('cognitoIdToken')) {
        // Só limpa se não há token nenhum (logout real), não se o token apenas expirou:
        // assim o usuário não perde o carrinho depois de 1h e o recupera ao logar de novo.
        carrinho = [];
        window.carrinho = carrinho;
        localStorage.removeItem('carrinhoCompras');
    }

    atualizarCarrinhoHTML();
    setTimeout(sincronizarMochilaCabecalho, 50);

    try {
        const cfg = await carregarConfig();
        const response = await fetch(`${cfg.apiUrl}/products`);
        if (!response.ok) throw new Error('Não foi possível carregar o catálogo da API.');
        const produtos = await response.json();

        produtosGlobais = produtos;

        // Roteamento: um único app.js serve index.html e produto.html
        if (document.getElementById('vitrine')) {
            renderizarVitrine(produtos);
        } else if (document.getElementById('detalhe-produto')) {
            renderizarPDP(produtos);
        }
    } catch (error) {
        console.error('Erro ao carregar produtos:', error);
        const vitrine = document.getElementById('vitrine');
        if (vitrine) {
            vitrine.innerHTML = '<p style="color: #ff6b6b;">Erro ao carregar os produtos da AWS. Tente recarregar a página.</p>';
        }
    }
});


// =============================================================
// VITRINE
// =============================================================

function renderizarVitrine(produtos) {
    const vitrine = document.getElementById('vitrine');
    vitrine.innerHTML = '';

    if (produtos.length === 0) {
        vitrine.innerHTML = '<p style="color: var(--text-muted);">Nenhum jogo encontrado.</p>';
        return;
    }

    produtos.forEach(produto => {
        if (produto.tipo === 'assinatura') {
            const menorPreco = produto.planos[0].preco;
            vitrine.innerHTML += `
                <div class="produto produto-assinatura">
                    <a href="produto.html?id=${produto.id}" style="text-decoration: none; color: inherit; display: block;">
                        <div class="badge-assinatura">Assinatura</div>
                        <img src="${produto.imagem}" alt="Capa do jogo ${produto.nome}" loading="lazy" width="300" height="400">
                        <h3>${produto.nome}</h3>
                        <p class="categoria">${produto.categoria}</p>
                    </a>
                    <p class="preco">A partir de R$ ${menorPreco.toFixed(2).replace('.', ',')}/mês</p>
                    <a href="produto.html?id=${produto.id}" class="btn-add btn-ver-planos">Ver Planos</a>
                </div>
            `;
            return;
        }

        vitrine.innerHTML += `
            <div class="produto">
                <a href="produto.html?id=${produto.id}" style="text-decoration: none; color: inherit; display: block;">
                    <img src="${produto.imagem}" alt="Capa do jogo ${produto.nome}" loading="lazy" width="300" height="400">
                    <h3>${produto.nome}</h3>
                    <p class="categoria">${produto.categoria}</p>
                </a>
                <p class="preco">R$ ${produto.preco.toFixed(2).replace('.', ',')}</p>
                <button class="btn-add" onclick="adicionarAoCarrinho(${produto.id})">Adicionar ao Carrinho</button>
            </div>
        `;
    });

    if (typeof window.reinjetarMetadadosVitrine === 'function') {
        window.reinjetarMetadadosVitrine();
    }
}

function filtrarProdutos() {
    const termo = document.getElementById('busca').value.toLowerCase();
    const filtrados = produtosGlobais.filter(p => p.nome.toLowerCase().includes(termo));
    renderizarVitrine(filtrados);
}


// =============================================================
// PDP (PÁGINA DE DETALHES DO PRODUTO)
// =============================================================

function renderizarPDP(produtos) {
    const urlParams = new URLSearchParams(window.location.search);
    const produtoId = parseInt(urlParams.get('id'));
    const produto = produtos.find(p => p.id === produtoId);
    const detalheContainer = document.getElementById('detalhe-produto');

    if (!produto) {
        detalheContainer.innerHTML = '<h2>Produto não encontrado.</h2><a href="index.html" class="voltar">← Voltar para a Vitrine</a>';
        return;
    }

    document.title = `Calabouço do Pix | ${produto.nome}`;

    if (produto.tipo === 'assinatura') {
        renderizarPDPAssinatura(produto, detalheContainer);
        return;
    }

    detalheContainer.innerHTML = `
        <div class="pdp-grid">
            <div class="pdp-imagem">
                <img src="${produto.imagem}" alt="Capa do jogo ${produto.nome}" width="300" height="400">
            </div>
            <div class="pdp-info">
                <h2>${produto.nome}</h2>
                <span class="categoria">${produto.categoria}</span>
                <p class="descricao">${produto.descricao}</p>
                <div class="preco">R$ ${produto.preco.toFixed(2).replace('.', ',')}</div>
                <button class="btn-add" onclick="adicionarAoCarrinho(${produto.id})">Adicionar ao Carrinho</button>
            </div>
        </div>
        ${renderizarSecaoDLCs(produto)}
    `;
}

function renderizarSecaoDLCs(produto) {
    if (!produto.dlcs || produto.dlcs.length === 0) return '';

    const dlcsHTML = produto.dlcs.map(dlc => `
        <div class="dlc-card">
            <img src="${dlc.imagem}" alt="${dlc.nome}" class="dlc-imagem" loading="lazy">
            <div class="dlc-info">
                <h4 class="dlc-nome">${dlc.nome}</h4>
                <p class="dlc-descricao">${dlc.descricao}</p>
                <div class="dlc-rodape">
                    <span class="dlc-preco">R$ ${dlc.preco.toFixed(2).replace('.', ',')}</span>
                    <button class="btn-dlc" onclick="adicionarDLCAoCarrinho(${produto.id}, '${dlc.id}')">
                        + Grimório
                    </button>
                </div>
            </div>
        </div>
    `).join('');

    return `
        <div class="dlcs-secao">
            <h3 class="dlcs-titulo">Conteúdo Adicional</h3>
            <div class="dlcs-lista">${dlcsHTML}</div>
        </div>
    `;
}

function adicionarDLCAoCarrinho(produtoId, dlcId) {
    if (!exigirContaParaAcao('A porta só abre pra quem tem registro na guilda. Faz teu login primeiro.')) return;

    sincronizarCarrinhoComStorage();
    const produto = produtosGlobais.find(p => p.id === produtoId);
    if (!produto || !produto.dlcs) return;

    const dlc = produto.dlcs.find(d => d.id === dlcId);
    if (!dlc) return;

    // Mesmo DLC já no carrinho: incrementa a quantidade em vez de duplicar a linha
    const idDlc = `${produtoId}-${dlcId}`;
    const existente = carrinho.find(i => i.tipo === 'dlc' && i.id === idDlc);
    if (existente) {
        existente.quantidade = normalizarQuantidade((existente.quantidade || 1) + 1);
    } else {
        carrinho.push({
            id: idDlc,
            produtoId,
            dlcId,
            nome: `${produto.nome} — ${dlc.nome}`,
            preco: dlc.preco,
            tipo: 'dlc',
            quantidade: 1
        });
    }

    persistirCarrinhoAtivo();
    atualizarCarrinhoHTML();
    abrirCarrinho();
}

function renderizarPDPAssinatura(produto, container) {
    const planosHTML = produto.planos.map((plano, index) => {
        const checado = index === 0 ? 'checked' : '';
        const descontoHTML = plano.desconto
            ? `<span class="plano-desconto">${plano.desconto}</span>`
            : '';
        return `
            <label class="plano-opcao ${index === 0 ? 'selecionado' : ''}" for="plano-${plano.id}">
                <input type="radio" name="plano-wow" id="plano-${plano.id}"
                       value="${plano.id}" ${checado}
                       onchange="selecionarPlano(${produto.id}, '${plano.id}')">
                <div class="plano-info">
                    <span class="plano-label">${plano.label}</span>
                    <span class="plano-duracao">${plano.duracao}</span>
                </div>
                <div class="plano-preco-grupo">
                    ${descontoHTML}
                    <span class="plano-preco">R$ ${plano.preco.toFixed(2).replace('.', ',')}</span>
                </div>
            </label>
        `;
    }).join('');

    container.innerHTML = `
        <div class="pdp-grid">
            <div class="pdp-imagem">
                <img src="${produto.imagem}" alt="${produto.nome}" width="300" height="400">
            </div>
            <div class="pdp-info">
                <div class="badge-assinatura badge-assinatura-pdp">Assinatura Recorrente</div>
                <h2>${produto.nome}</h2>
                <span class="categoria">${produto.categoria}</span>
                <p class="descricao">${produto.descricao}</p>
                <div class="planos-container">
                    <h3 class="planos-titulo">Escolha seu plano</h3>
                    <div class="planos-lista" id="planos-lista">${planosHTML}</div>
                </div>
                <button class="btn-add" id="btn-assinar"
                        onclick="adicionarAssinaturaAoCarrinho(${produto.id})">
                    Assinar Agora
                </button>
            </div>
        </div>
    `;
}

function selecionarPlano(produtoId, planoId) {
    document.querySelectorAll('.plano-opcao').forEach(el => el.classList.remove('selecionado'));
    const radio = document.getElementById(`plano-${planoId}`);
    if (radio) radio.closest('.plano-opcao').classList.add('selecionado');
}

function adicionarAssinaturaAoCarrinho(produtoId) {
    if (!exigirContaParaAcao('A porta só abre pra quem tem registro na guilda. Faz teu login primeiro.')) return;

    sincronizarCarrinhoComStorage();
    const produto = produtosGlobais.find(p => p.id === produtoId);
    if (!produto) return;

    const radioMarcado = document.querySelector('input[name="plano-wow"]:checked');
    if (!radioMarcado) return;

    const planoSelecionado = produto.planos.find(p => p.id === radioMarcado.value);
    if (!planoSelecionado) return;

    // Mesmo plano da mesma assinatura já no carrinho: incrementa em vez de duplicar a linha
    const existente = carrinho.find(i =>
        i.tipo === 'assinatura' && i.id === produto.id && i.planoId === planoSelecionado.id
    );
    if (existente) {
        existente.quantidade = normalizarQuantidade((existente.quantidade || 1) + 1);
    } else {
        carrinho.push({
            id: produto.id,
            nome: produto.nome,
            planoLabel: planoSelecionado.label,
            planoId: planoSelecionado.id,
            preco: planoSelecionado.preco,
            tipo: 'assinatura',
            quantidade: 1
        });
    }

    persistirCarrinhoAtivo();
    atualizarCarrinhoHTML();
    abrirCarrinho();
}


// =============================================================
// CARRINHO
// =============================================================

function adicionarAoCarrinho(idProduto) {
    if (!exigirContaParaAcao('A porta só abre pra quem tem registro na guilda. Faz teu login primeiro.')) return;

    sincronizarCarrinhoComStorage();
    const produto = produtosGlobais.find(p => p.id === idProduto);
    if (!produto) return;

    // Incrementa quantidade se o item já estiver no carrinho (mesmo id, mesmo tipo)
    const existente = carrinho.find(p => p.id === produto.id && p.tipo !== 'dlc' && p.tipo !== 'assinatura');
    if (existente) {
        existente.quantidade = normalizarQuantidade((existente.quantidade || 1) + 1);
    } else {
        carrinho.push({ ...produto, quantidade: 1 });
    }
    persistirCarrinhoAtivo();
    atualizarCarrinhoHTML();
    abrirCarrinho();
}

function atualizarCarrinhoHTML() {
    window.carrinho = carrinho;
    sincronizarMochilaCabecalho();

    const lista = document.getElementById('lista-carrinho');
    const totalElement = document.getElementById('total-carrinho');
    const contador = document.getElementById('cart-count');

    if (!lista || !totalElement || !contador) return;

    lista.innerHTML = '';
    let total = 0;
    contador.innerText = contarUnidadesCarrinho();

    if (carrinho.length === 0) {
        lista.innerHTML = '<li style="color: var(--text-muted);">Seu carrinho está vazio.</li>';
    } else {
        carrinho.forEach((item, index) => {
            // Total considera a quantidade da linha (itens repetidos são agrupados em uma linha)
            const qtd = normalizarQuantidade(item.quantidade);
            const subtotal = item.preco * qtd;
            total += subtotal;
            const qtdLabel = qtd > 1 ? ` (x${qtd})` : '';

            const subLabel = item.tipo === 'assinatura'
                ? `<span style="color: var(--text-muted); font-size: 12px; display: block;">Plano ${item.planoLabel}</span>`
                : '';

            lista.innerHTML += `
                <li>
                    <span>${item.nome}${qtdLabel}${subLabel}</span>
                    <span>R$ ${subtotal.toFixed(2).replace('.', ',')}</span>
                    <button class="btn-remover" onclick="removerDoCarrinho(${index})" aria-label="Remover ${item.nome} do carrinho">✕</button>
                </li>
            `;
        });
    }

    totalElement.innerText = `R$ ${total.toFixed(2).replace('.', ',')}`;
}

function removerDoCarrinho(index) {
    if (!exigirContaParaAcao('A porta só abre pra quem tem registro na guilda. Faz teu login primeiro.')) return;

    // O índice vem do que esta aba desenhou; se outra aba mudou o carrinho, localiza a MESMA
    // linha no storage em vez de remover o que por acaso ocupa esse índice agora.
    const alvo = carrinho[index];
    if (!alvo) return;
    sincronizarCarrinhoComStorage();
    const chave = chaveLinhaCarrinho(alvo);
    index = carrinho.findIndex(i => chaveLinhaCarrinho(i) === chave);
    const item = carrinho[index];
    if (!item) {
        // Linha já foi removida/comprada em outra aba: só atualiza a tela.
        atualizarCarrinhoHTML();
        return;
    }
    // Linhas agrupadas (quantidade > 1) perdem uma unidade; a linha só sai ao chegar em 1.
    if ((item.quantidade || 1) > 1) {
        item.quantidade -= 1;
    } else {
        carrinho.splice(index, 1);
    }
    persistirCarrinhoAtivo();
    atualizarCarrinhoHTML();
}

// Reflete o estado do carrinho lateral no <body>: com o carrinho aberto, o CSS esconde o
// widget do Oráculo (que ficava por cima do rodapé e dos botões do carrinho) e a janela
// do chat é fechada, para não reaparecer aberta quando o carrinho fechar.
function carrinhoEstaAberto() {
    const lateral = document.getElementById('carrinho-lateral');
    return Boolean(lateral && lateral.classList.contains('ativo'));
}

function sincronizarEstadoCarrinho() {
    const aberto = carrinhoEstaAberto();
    document.body.classList.toggle('carrinho-aberto', aberto);
    // Acessibilidade: o painel fechado sai da árvore de acessibilidade e os botões que o abrem
    // informam o estado.
    const lateral = document.getElementById('carrinho-lateral');
    if (lateral) lateral.setAttribute('aria-hidden', String(!aberto));
    document.querySelectorAll('.btn-abrir-carrinho').forEach(btn => {
        btn.setAttribute('aria-expanded', String(aberto));
    });
    if (aberto && typeof fecharChat === 'function') fecharChat();
}

// Elemento que tinha o foco quando o carrinho abriu: recebe o foco de volta ao fechar.
let elementoQueAbriuCarrinho = null;

function abrirCarrinho() {
    const lateral = document.getElementById('carrinho-lateral');
    const overlay = document.getElementById('overlay');
    if (!carrinhoEstaAberto()) {
        const ativo = document.activeElement;
        elementoQueAbriuCarrinho = (ativo && ativo !== document.body) ? ativo : null;
    }
    lateral.classList.add('ativo');
    if (overlay) overlay.classList.add('ativo');
    sincronizarEstadoCarrinho();
    // Foco no botão de fechar (✖), para teclado e leitor de tela entrarem no painel.
    const btnFechar = lateral.querySelector('.btn-fechar');
    if (btnFechar) btnFechar.focus();
}

function fecharCarrinho() {
    const lateral = document.getElementById('carrinho-lateral');
    const overlay = document.getElementById('overlay');
    if (!lateral) return;
    lateral.classList.remove('ativo');
    if (overlay) overlay.classList.remove('ativo');
    sincronizarEstadoCarrinho();
    const alvo = elementoQueAbriuCarrinho;
    elementoQueAbriuCarrinho = null;
    if (alvo && alvo.isConnected && typeof alvo.focus === 'function') alvo.focus();
}

function toggleCarrinho() {
    if (carrinhoEstaAberto()) fecharCarrinho();
    else abrirCarrinho();
}

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && carrinhoEstaAberto()) fecharCarrinho();
});

function iniciarCheckout() {
    if (!exigirContaParaAcao('A porta só abre pra quem tem registro na guilda. Faz teu login primeiro.')) return;

    sincronizarCarrinhoComStorage();
    if (carrinho.length === 0) {
        alert('Adicione pelo menos um RPG ao grimório antes de finalizar!');
        return;
    }
    window.location.href = 'checkout.html';
}