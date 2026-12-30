/**
 * oraculo-agente.js — checkout conversacional no chat do Oráculo (Desafio 3).
 *
 * Com o agente publicado (config.json com agentEnabled: true) e o cliente logado, o chat
 * conversa com o agente de compras (Strands no Amazon Bedrock AgentCore) pela rota POST /agent:
 * o cliente pede para comprar, informa e-mail ou endereço na conversa e confirma o resumo.
 * Sem login ou sem agente, o chat continua no RAG do Desafio 2 (POST /chat).
 *
 * Tudo que vem do servidor entra no DOM como texto (textContent); nada vira HTML.
 */

const CHAVE_SESSAO_AGENTE = 'oraculoAgenteSessao';
const SESSAO_AGENTE_RE = /^[A-Za-z0-9-]{16,100}$/;
const MSG_AGENTE_INDISPONIVEL = 'O Oráculo está meditando. Tente novamente em instantes.';
const MSG_AGENTE_SESSAO = 'Sua sessão expirou. Entre de novo na conta para continuar a compra pelo chat.';
const MSG_DICA_LOGIN = 'Dica: entre na sua conta para comprar direto pelo chat (mídia digital ou física).';

/** O chat usa o agente só se a stack publicou a rota e há um usuário com token válido. */
function agenteDisponivel(config, usuario) {
    return Boolean(config && config.agentEnabled === true && usuario && usuario.token);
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
        response: data.response,
        order: data.order && typeof data.order === 'object' ? data.order : null,
        sources: Array.isArray(data.sources) ? data.sources : [],
    };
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

/** Card de confirmação do pedido criado pelo agente (montado só com textContent). */
function criarCardPedido(order) {
    const card = document.createElement('div');
    card.className = 'chat-pedido-card';
    card.setAttribute('role', 'status');
    card.style.cssText = 'background:#132a1a;border:1px solid #3fae6a88;border-radius:12px;padding:10px 14px;color:#d8f5e3;font-size:12px;line-height:1.6;align-self:flex-start;max-width:85%;word-break:break-word;';

    const fisica = order.tipo === 'fisica';
    const titulo = document.createElement('div');
    titulo.style.cssText = 'font-weight:700;font-size:13px;margin-bottom:4px;';
    titulo.textContent = `✅ Pedido #${order.numero || String(order.orderId || '').slice(0, 8).toUpperCase()} criado`;
    card.appendChild(titulo);

    card.appendChild(linhaCard('Produto', order.produto));
    card.appendChild(linhaCard('Entrega', fisica ? 'Mídia física' : 'Mídia digital'));
    card.appendChild(linhaCard('Total', formatarReaisAgente(order.totalFinal)));
    if (order.metodo_pagamento) card.appendChild(linhaCard('Pagamento', order.metodo_pagamento));

    if (fisica) {
        if (order.destinatario) card.appendChild(linhaCard('Destinatário', order.destinatario));
        card.appendChild(linhaCard('Endereço', order.endereco));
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

/** Adiciona o card ao chat. */
function anexarPedidoNoChat(order) {
    const container = document.getElementById('chat-messages');
    if (!container || !order) return;
    container.appendChild(criarCardPedido(order));
    container.scrollTop = container.scrollHeight;
}
