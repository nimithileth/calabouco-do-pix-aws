/**
 * oraculo-agente.js — checkout conversacional no chat do Oráculo (Desafio 3).
 *
 * Com o agente publicado (config.json com agentEnabled: true) e o cliente logado, o chat
 * conversa com o agente de compras (Strands no Amazon Bedrock AgentCore) pela rota POST /agent:
 * o cliente pede para comprar, informa e-mail ou endereço na conversa e confirma o resumo.
 * Sem login ou sem agente, o chat continua no RAG do Desafio 2 (POST /chat).
 *
 * Pagamento fora do modelo: o pedido nasce AGUARDANDO_PAGAMENTO.
 *  - Cartão: botão "Clique aqui para finalizar a sua compra" → checkout.html?pedido=<id>.
 *  - PIX: card igual ao do checkout (QR Code, chave, COPIAR) com "CONFIRMAR PAGAMENTO VIA PIX",
 *    que chama POST /orders/{id}/pagamento e mostra a chave digital ou o resumo do envio.
 * Número de cartão digitado no chat é barrado aqui, antes de sair do navegador.
 *
 * Tudo que vem do servidor entra no DOM como texto (textContent); nada vira HTML.
 */

const CHAVE_SESSAO_AGENTE = 'oraculoAgenteSessao';
const SESSAO_AGENTE_RE = /^[A-Za-z0-9-]{16,100}$/;
const PEDIDO_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHAVE_PIX_FICTICIA = 'calabouco-do-pix@dungeon.com';
const MSG_AGENTE_INDISPONIVEL = 'O Oráculo está meditando. Tente novamente em instantes.';
const MSG_AGENTE_SESSAO = 'Sua sessão expirou. Entre de novo na conta para continuar a compra pelo chat.';
const MSG_DICA_LOGIN = 'Dica: entre na sua conta para comprar direto pelo chat (mídia digital ou física).';
const MSG_CARTAO_BLOQUEADO = '⚠️ Por segurança, não digite dados de cartão no chat. Sua mensagem não foi enviada ao Oráculo '
    + 'nem registrada. Escolha "cartão" como forma de pagamento: no fim eu mostro um link para você '
    + 'finalizar a compra na página de checkout da loja.';

/** O chat usa o agente só se a stack publicou a rota e há um usuário com token válido. */
function agenteDisponivel(config, usuario) {
    return Boolean(config && config.agentEnabled === true && usuario && usuario.token);
}

/** Remove raciocínio interno (<thinking>...</thinking>) que o modelo às vezes devolve. */
function removerRaciocinio(texto) {
    if (typeof texto !== 'string') return '';
    return texto
        .replace(/<(thinking|reasoning)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
        .replace(/<(thinking|reasoning)\b[^>]*>[\s\S]*$/gi, '')
        .replace(/<\/?(thinking|reasoning)\b[^>]*>/gi, '')
        .trim();
}

/** 13 a 19 dígitos seguidos (com um espaço, ponto ou hífen entre eles) = número de cartão. */
function contemNumeroDeCartao(texto) {
    if (typeof texto !== 'string') return false;
    for (const m of texto.matchAll(/(?:\d[ .-]?){12,22}\d/g)) {
        const digitos = m[0].replace(/\D/g, '').length;
        if (digitos >= 13 && digitos <= 19) return true;
    }
    return false;
}

function gerarIdSessaoAgente() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Id da conversa com o agente, guardado na aba (sessionStorage). Limpo no logout (auth.js). */
function obterSessaoAgente(storage) {
    const s = storage || sessionStorage;
    let id = s.getItem(CHAVE_SESSAO_AGENTE);
    if (!id || !SESSAO_AGENTE_RE.test(id)) {
        id = gerarIdSessaoAgente();
        s.setItem(CHAVE_SESSAO_AGENTE, id);
    }
    return id;
}

/**
 * POST /agent. Devolve { response, order, sources } ou lança Error com `status` e uma
 * mensagem pronta para o chat.
 */
async function chamarAgente({ apiUrl, token, message, sessionId, fetchImpl }) {
    const enviar = fetchImpl || fetch;
    let res;
    try {
        res = await enviar(`${apiUrl}/agent`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ message, sessionId }),
        });
    } catch (e) {
        const erro = new Error('Falha ao invocar o Oráculo. Verifique sua conexão e tente novamente.');
        erro.status = 0;
        throw erro;
    }
    let data = null;
    try {
        data = await res.json();
    } catch (e) {
        data = null;
    }
    if (res.status === 401) {
        const erro = new Error(MSG_AGENTE_SESSAO);
        erro.status = 401;
        throw erro;
    }
    if (!res.ok || !data || typeof data.response !== 'string') {
        const erro = new Error((data && typeof data.message === 'string' && data.message) || MSG_AGENTE_INDISPONIVEL);
        erro.status = res.status;
        throw erro;
    }
    return {
        response: removerRaciocinio(data.response),
        order: data.order && typeof data.order === 'object' ? data.order : null,
        sources: Array.isArray(data.sources) ? data.sources : [],
    };
}

/**
 * Confirma o PIX (POST /orders/{id}/pagamento) e espera o processOrder confirmar o pedido.
 * Devolve o pedido do GET /orders/{id} (com `chaves` no digital) ou lança Error com mensagem pronta.
 */
async function confirmarPagamentoPix({ apiUrl, token, orderId, fetchImpl, esperar, tentativas = 8 }) {
    const enviar = fetchImpl || fetch;
    const dormir = esperar || ((ms) => new Promise((r) => setTimeout(r, ms)));
    if (!PEDIDO_ID_RE.test(String(orderId || ''))) throw new Error('Pedido inválido.');
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
    const id = encodeURIComponent(orderId);
    const res = await enviar(`${apiUrl}/orders/${id}/pagamento`, {
        method: 'POST', headers, body: JSON.stringify({ metodoPagamento: 'pix' }),
    });
    if (res.status === 401) throw new Error(MSG_AGENTE_SESSAO);
    if (!res.ok) {
        let data = null;
        try { data = await res.json(); } catch (e) { data = null; }
        throw new Error((data && typeof data.message === 'string' && data.message) || 'Não foi possível confirmar o PIX agora. Tente de novo.');
    }
    let pedido = null;
    for (let i = 0; i < tentativas; i++) {
        try {
            const r = await enviar(`${apiUrl}/orders/${id}`, { headers });
            if (r.ok) pedido = await r.json();
        } catch (e) {
            // Falha de rede na consulta: tenta de novo; o pagamento já foi registrado.
        }
        if (pedido && pedido.status === 'CONFIRMED') break;
        await dormir(1000);
    }
    return pedido || { orderId, status: 'PENDING' };
}

function formatarReaisAgente(valor) {
    const n = Number(valor);
    if (!Number.isFinite(n)) return '—';
    return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function linhaCard(rotulo, valor) {
    const p = document.createElement('div');
    const b = document.createElement('strong');
    b.textContent = `${rotulo}: `;
    p.appendChild(b);
    p.appendChild(document.createTextNode(String(valor == null ? '—' : valor)));
    return p;
}

function numeroPedido(order) {
    return order.numero || String(order.orderId || '').slice(0, 8).toUpperCase();
}

function baseCard(cor) {
    const card = document.createElement('div');
    card.className = 'chat-pedido-card';
    card.setAttribute('role', 'status');
    card.style.cssText = `background:${cor.fundo};border:1px solid ${cor.borda};border-radius:12px;padding:10px 14px;color:#e8e2d0;font-size:12px;line-height:1.6;align-self:stretch;word-break:break-word;box-sizing:border-box;max-width:100%;flex-shrink:0;overflow:visible;`;
    return card;
}

function tituloCard(texto) {
    const t = document.createElement('div');
    t.style.cssText = 'font-weight:700;font-size:13px;margin-bottom:4px;';
    t.textContent = texto;
    return t;
}

function linhasResumo(card, order) {
    const fisica = order.tipo === 'fisica';
    card.appendChild(linhaCard('Produto', order.produto));
    card.appendChild(linhaCard('Entrega', fisica ? 'Mídia física' : 'Mídia digital'));
    if (fisica) {
        if (order.destinatario) card.appendChild(linhaCard('Destinatário', order.destinatario));
        card.appendChild(linhaCard('Endereço', order.endereco));
    } else if (order.email) {
        card.appendChild(linhaCard('E-mail', order.email));
    }
}

/** Cartão: resumo + link para pagar na página de checkout da loja (fora do chat). */
function criarCardCartao(order) {
    const card = baseCard({ fundo: '#1c1a12', borda: '#c8a84b88' });
    card.appendChild(tituloCard(`🧾 Pedido #${numeroPedido(order)} aguardando pagamento`));
    linhasResumo(card, order);
    card.appendChild(linhaCard('Total', formatarReaisAgente(order.totalFinal)));
    card.appendChild(linhaCard('Pagamento', 'Cartão de crédito'));
    if (PEDIDO_ID_RE.test(String(order.orderId || ''))) {
        const link = document.createElement('a');
        link.className = 'btn-confirmar chat-link-checkout';
        link.href = `checkout.html?pedido=${encodeURIComponent(order.orderId)}`;
        link.textContent = 'Clique aqui para finalizar a sua compra';
        // .btn-confirmar tem width:100% + padding de 15px; num <a> (content-box) isso estourava o card.
        link.style.cssText = 'display:block;box-sizing:border-box;width:fit-content;max-width:100%;margin:8px auto 0;'
            + 'padding:8px 14px;font-size:12px;line-height:1.35;text-align:center;white-space:normal;'
            + 'overflow-wrap:anywhere;text-decoration:none;';
        card.appendChild(link);
    }
    const nota = document.createElement('div');
    nota.style.cssText = 'margin-top:6px;color:#bdb39a;';
    nota.textContent = 'Os dados do cartão são preenchidos na página de checkout, nunca no chat.';
    card.appendChild(nota);
    return card;
}

/** PIX: mesmo visual do checkout da loja (selo 5% OFF, QR Code 🏰, chave, COPIAR, confirmar). */
function criarCardPix(order, opcoes) {
    const card = baseCard({ fundo: '#1a1610', borda: '#ff9e2c88' });
    const topo = document.createElement('div');
    topo.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;';
    const t = tituloCard(`⚡ Pedido #${numeroPedido(order)} — pagamento via PIX`);
    t.style.marginBottom = '0';
    const selo = document.createElement('span');
    selo.className = 'metodo-desconto-badge';
    selo.textContent = 'PIX 5% OFF';
    topo.append(t, selo);
    card.appendChild(topo);
    linhasResumo(card, order);
    if (typeof order.desconto === 'number' && order.desconto > 0) {
        card.appendChild(linhaCard('Desconto PIX (5%)', `— ${formatarReaisAgente(order.desconto)}`));
    }
    card.appendChild(linhaCard('Total com desconto', formatarReaisAgente(order.totalFinal)));

    const instrucoes = document.createElement('div');
    instrucoes.className = 'pix-instrucoes';
    instrucoes.style.cssText = 'padding:14px;margin:8px 0;';
    const qr = document.createElement('div');
    qr.className = 'pix-qrcode';
    qr.setAttribute('aria-label', 'QR Code fictício do PIX');
    const qrSim = document.createElement('div');
    qrSim.className = 'qr-simulado';
    const qrInner = document.createElement('div');
    qrInner.className = 'qr-inner';
    qrInner.textContent = '🏰';
    qrSim.appendChild(qrInner);
    qr.appendChild(qrSim);
    const rotulo = document.createElement('p');
    rotulo.className = 'pix-chave-label';
    rotulo.textContent = 'CHAVE PIX (FICTÍCIA)';
    const caixa = document.createElement('div');
    caixa.className = 'pix-chave-box';
    const chave = document.createElement('span');
    chave.className = 'pix-chave-texto';
    chave.textContent = CHAVE_PIX_FICTICIA;
    const copiar = document.createElement('button');
    copiar.type = 'button';
    copiar.className = 'btn-copiar';
    copiar.textContent = 'COPIAR';
    copiar.setAttribute('aria-label', 'Copiar chave PIX');
    copiar.addEventListener('click', () => {
        const ok = () => { copiar.textContent = 'COPIADO!'; setTimeout(() => { copiar.textContent = 'COPIAR'; }, 2000); };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(CHAVE_PIX_FICTICIA).then(ok, () => {});
    });
    caixa.append(chave, copiar);
    const nota = document.createElement('p');
    nota.className = 'pix-nota';
    nota.textContent = 'Escaneie o QR Code ou copie a chave.';
    instrucoes.append(qr, rotulo, caixa, nota);
    card.appendChild(instrucoes);

    const botao = document.createElement('button');
    botao.type = 'button';
    botao.className = 'btn-confirmar';
    botao.textContent = 'CONFIRMAR PAGAMENTO VIA PIX';
    botao.style.cssText = 'font-size:13px;padding:11px;';
    const status = document.createElement('div');
    status.setAttribute('aria-live', 'polite');
    status.style.cssText = 'margin-top:6px;color:#f0d78c;';
    botao.addEventListener('click', async () => {
        if (!opcoes || typeof opcoes.aoConfirmarPix !== 'function') return;
        botao.disabled = true;
        botao.textContent = 'CONFIRMANDO PAGAMENTO...';
        status.textContent = '';
        try {
            const pago = await opcoes.aoConfirmarPix(order);
            card.replaceWith(criarCardConcluido({ ...order, ...normalizarPedidoApi(pago) }));
        } catch (e) {
            botao.disabled = false;
            botao.textContent = 'CONFIRMAR PAGAMENTO VIA PIX';
            status.textContent = (e && e.message) || 'Não foi possível confirmar o PIX agora.';
        }
    });
    card.append(botao, status);
    return card;
}

/** GET /orders/{id} → campos usados no card (chaves no formato do card). */
function normalizarPedidoApi(p) {
    if (!p || typeof p !== 'object') return {};
    const saida = { status: p.status, emailStatus: p.emailStatus };
    if (typeof p.totalFinal === 'number') saida.totalFinal = p.totalFinal;
    if (Array.isArray(p.chaves)) {
        saida.chaves = p.chaves
            .filter((c) => c && typeof c === 'object')
            .map((c) => ({ item: String(c.item || ''), chave: String(c.chave || c.chaveAtivacao || '') }));
    }
    return saida;
}

/** Pedido pago: número, total e chaves (digital) ou resumo do envio (físico). */
function criarCardConcluido(order) {
    const card = baseCard({ fundo: '#132a1a', borda: '#3fae6a88' });
    card.style.color = '#d8f5e3';
    const fisica = order.tipo === 'fisica';
    const confirmado = order.status === 'CONFIRMED';
    card.appendChild(tituloCard(confirmado
        ? `✅ Pedido #${numeroPedido(order)} pago e confirmado`
        : `⏳ Pedido #${numeroPedido(order)} pago, em processamento`));
    linhasResumo(card, order);
    card.appendChild(linhaCard('Total', formatarReaisAgente(order.totalFinal)));
    if (order.metodo_pagamento) card.appendChild(linhaCard('Pagamento', order.metodo_pagamento));

    if (fisica) {
        card.appendChild(linhaCard('Envio', confirmado ? 'confirmado para o endereço acima' : 'será confirmado em instantes'));
    } else {
        const chaves = Array.isArray(order.chaves) ? order.chaves : [];
        if (chaves.length > 0) {
            const rotulo = document.createElement('div');
            rotulo.style.cssText = 'margin-top:4px;font-weight:700;';
            rotulo.textContent = chaves.length > 1 ? 'Chaves de ativação:' : 'Chave de ativação:';
            card.appendChild(rotulo);
            chaves.forEach((c) => {
                const linha = document.createElement('div');
                const code = document.createElement('code');
                code.style.cssText = 'background:#0b1a10;padding:1px 6px;border-radius:4px;letter-spacing:1px;';
                code.textContent = String(c.chave || '');
                linha.appendChild(document.createTextNode(`${c.item || 'Item'}: `));
                linha.appendChild(code);
                card.appendChild(linha);
            });
        } else {
            card.appendChild(linhaCard('Chave', 'sendo gerada; aparece em Meu Perfil em instantes'));
        }
    }

    if (order.emailStatus !== 'sent') {
        const aviso = document.createElement('div');
        aviso.style.cssText = 'margin-top:6px;color:#f0d78c;';
        aviso.textContent = order.email
            ? `O e-mail para ${order.email} pode não chegar no ambiente de demonstração. O pedido fica em Meu Perfil.`
            : 'O pedido fica em Meu Perfil.';
        card.appendChild(aviso);
    }

    const link = document.createElement('a');
    link.href = 'perfil.html';
    link.textContent = 'Ver em Meu Perfil';
    link.style.cssText = 'display:inline-block;margin-top:6px;color:#7ee2a8;text-decoration:underline;';
    card.appendChild(link);
    return card;
}

/** Escolhe o card pelo estado do pedido criado pelo agente. */
function criarCardPedido(order, opcoes) {
    if (order.status === 'AGUARDANDO_PAGAMENTO') {
        return order.metodo === 'pix' ? criarCardPix(order, opcoes) : criarCardCartao(order);
    }
    return criarCardConcluido(order);
}

/**
 * Botão "Salvar este e-mail/endereço" no card do pedido (dados-salvos.js). Cartão nunca:
 * os dados do cartão só existem na página de checkout.
 */
function criarBotaoSalvarEntrega(order, emailUsuario, storage) {
    if (typeof salvarDadoSalvo !== 'function' || !emailUsuario) return null;
    const fisica = order.tipo === 'fisica';
    const valor = fisica
        ? (typeof enderecoDoTextoDoPedido === 'function' ? enderecoDoTextoDoPedido(order.endereco) : null)
        : order.email;
    if (!valor) return null;
    const caixa = document.createElement('div');
    caixa.className = 'chat-salvar-entrega';
    caixa.style.cssText = 'margin-top:6px;';
    const botao = document.createElement('button');
    botao.type = 'button';
    botao.className = 'chat-atalho-salvo';
    botao.textContent = fisica ? '💾 Salvar este endereço' : '💾 Salvar este e-mail';
    const status = document.createElement('span');
    status.setAttribute('aria-live', 'polite');
    status.style.cssText = 'margin-left:6px;color:#bdb39a;';
    botao.addEventListener('click', () => {
        const r = salvarDadoSalvo(fisica ? 'enderecos' : 'emails', valor, emailUsuario, storage);
        status.textContent = r.ok ? 'Salvo! Aparece no checkout e em Meu Perfil.' : r.erro;
        if (r.ok) botao.disabled = true;
    });
    caixa.append(botao, status);
    return caixa;
}

/** O que a resposta do agente está pedindo: e-mail e/ou endereço. */
function dadosPedidosNaResposta(texto) {
    const t = String(texto || '');
    const tipos = [];
    if (/e-?mail/i.test(t)) tipos.push('emails');
    if (/endere[cç]o/i.test(t)) tipos.push('enderecos');
    return tipos;
}

/**
 * Quando o agente pede e-mail ou endereço e o cliente tem dados salvos, mostra atalhos que
 * preenchem a caixa do chat (o cliente revisa e envia). Nada é enviado sozinho.
 */
function anexarAtalhosDadosSalvos(resposta, emailUsuario, storage) {
    const container = document.getElementById('chat-messages');
    if (!container || typeof lerDadosSalvos !== 'function' || !emailUsuario) return;
    const dados = lerDadosSalvos(emailUsuario, storage);
    dadosPedidosNaResposta(resposta).forEach((tipo) => {
        const itens = dados[tipo];
        if (!itens || itens.length === 0) return;
        const linha = document.createElement('div');
        linha.className = 'chat-atalhos-salvos';
        linha.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;align-items:center;font-size:12px;color:#bdb39a;flex-shrink:0;';
        linha.appendChild(document.createTextNode(tipo === 'emails' ? 'Usar e-mail salvo:' : 'Usar endereço salvo:'));
        itens.forEach((item) => {
            const botao = document.createElement('button');
            botao.type = 'button';
            botao.className = 'chat-atalho-salvo';
            botao.textContent = tipo === 'emails' ? item : (item.complement ? `${item.street} (${item.complement})` : item.street);
            botao.title = descreverDadoSalvo(tipo, item);
            botao.addEventListener('click', () => {
                const input = document.getElementById('chat-input');
                if (!input) return;
                input.value = tipo === 'emails' ? item : enderecoSalvoParaChat(item);
                input.focus();
            });
            linha.appendChild(botao);
        });
        container.appendChild(linha);
    });
    container.scrollTop = container.scrollHeight;
}

/**
 * Adiciona o card ao chat. `contexto` = { apiUrl, obterToken, emailUsuario }: o token serve ao
 * botão do PIX; o e-mail do usuário, ao "Salvar este e-mail/endereço".
 */
function anexarPedidoNoChat(order, contexto) {
    const container = document.getElementById('chat-messages');
    if (!container || !order) return;
    const opcoes = contexto ? {
        aoConfirmarPix: (pedido) => confirmarPagamentoPix({
            apiUrl: contexto.apiUrl,
            token: typeof contexto.obterToken === 'function' ? contexto.obterToken() : contexto.token,
            orderId: pedido.orderId,
        }),
    } : undefined;
    const card = criarCardPedido(order, opcoes);
    const salvar = contexto && contexto.emailUsuario ? criarBotaoSalvarEntrega(order, contexto.emailUsuario) : null;
    if (salvar) card.appendChild(salvar);
    container.appendChild(card);
    container.scrollTop = container.scrollHeight;
}
