/**
 * pagamento-pedido.js — checkout.html?pedido=<id> (Desafio 3, checkout conversacional).
 *
 * O agente de compras cria o pedido AGUARDANDO_PAGAMENTO e o chat mostra o link
 * "Clique aqui para finalizar a sua compra". Esta página:
 *  1. busca o pedido (GET /orders/{id}, com o JWT do cliente) e mostra o resumo calculado no servidor;
 *  2. valida os dados FICTÍCIOS do cartão só no navegador e os descarta (apaga os campos);
 *  3. chama POST /orders/{id}/pagamento com apenas { metodoPagamento } — número, validade e CVV
 *     nunca saem do navegador, nunca vão para o banco nem para logs;
 *  4. o backend simula o pagamento e o pedido segue o fluxo normal (EventBridge → SQS → processOrder).
 *
 * Sem ?pedido=, a página continua sendo o checkout do carrinho (nada muda).
 */

const PEDIDO_PENDENTE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHAVE_PEDIDO_PENDENTE = 'pedidoAguardandoPagamento';
let pedidoPendente = null;

/** Id do pedido na URL (?pedido=) ou guardado antes de mandar para o login. */
function obterIdPedidoPendente(locationSearch, storage) {
    const s = storage || sessionStorage;
    const daUrl = new URLSearchParams(locationSearch == null ? window.location.search : locationSearch).get('pedido');
    const id = daUrl || s.getItem(CHAVE_PEDIDO_PENDENTE);
    return id && PEDIDO_PENDENTE_RE.test(id) ? id.toLowerCase() : null;
}

function pedidoPendenteAtivo() {
    return pedidoPendente !== null;
}

/**
 * Validação local do cartão fictício. Devolve '' se ok ou a mensagem de erro.
 * Sem Luhn nem checagem de número real; a validade só precisa ter ano >= ano atual.
 * Com um cartão salvo escolhido (`cartaoSalvo`), o número não é pedido (só o CVV).
 */
function validarCartaoFicticio({ nome, numero, validade, cvv, cartaoSalvo }, agora) {
    const digitos = String(numero || '').replace(/\D/g, '');
    if (String(nome || '').trim().length < 3) return 'Informe o nome impresso no cartão.';
    if (!cartaoSalvo && (digitos.length < 13 || digitos.length > 19)) return 'Informe um número de cartão (fictício) com 13 a 19 dígitos.';
    const m = /^(\d{2})\/(\d{2}|\d{4})$/.exec(String(validade || '').trim());
    if (!m || Number(m[1]) < 1 || Number(m[1]) > 12) return 'Informe a validade no formato MM/AA.';
    const ano = m[2].length === 2 ? 2000 + Number(m[2]) : Number(m[2]);
    const anoAtual = (agora || new Date()).getFullYear();
    if (ano < anoAtual) return `O ano de validade não pode ser anterior a ${anoAtual}.`;
    if (!/^\d{3}$/.test(String(cvv || '').trim())) return 'Informe o CVV com 3 dígitos.';
    return '';
}

function descartarDadosCartao() {
    ['nome-cartao', 'num-cartao', 'validade', 'cvv', 'apelido-cartao'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
}

function textoReais(valor) {
    return `R$ ${Number(valor || 0).toFixed(2).replace('.', ',')}`;
}

function mostrarAvisoPedido(texto) {
    let aviso = document.getElementById('aviso-pedido-chat');
    if (!aviso) {
        aviso = document.createElement('p');
        aviso.id = 'aviso-pedido-chat';
        aviso.setAttribute('role', 'status');
        aviso.style.cssText = 'background:rgba(255,158,44,0.08);border:1px solid var(--iron-border);border-radius:8px;padding:10px 12px;margin-bottom:14px;';
        const form = document.getElementById('form-checkout');
        form.parentNode.insertBefore(aviso, form);
    }
    aviso.textContent = texto;
}

/** Monta a página para o pedido. Retorna true se assumiu a página (há ?pedido=). */
function iniciarPagamentoPedido() {
    const id = obterIdPedidoPendente();
    if (!id) return false;
    if (!obterUsuarioLogado()) {
        // login.html só aceita redirect para "pagina.html" (sem query): guarda o id na aba.
        sessionStorage.setItem(CHAVE_PEDIDO_PENDENTE, id);
        window.location.href = 'login.html?redirect=checkout.html';
        return true;
    }
    pedidoPendente = { orderId: id };
    carregarPedidoPendente(id);
    return true;
}

async function carregarPedidoPendente(id) {
    const grupoMidia = document.getElementById('grupo-midia');
    if (grupoMidia) grupoMidia.hidden = true;
    const btn = document.getElementById('btn-confirmar');
    btn.disabled = true;
    mostrarAvisoPedido('Carregando o pedido criado no chat do Oráculo...');
    try {
        const cfg = await carregarConfig();
        const res = await fetch(`${cfg.apiUrl}/orders/${encodeURIComponent(id)}`, {
            headers: { Authorization: `Bearer ${obterUsuarioLogado().token}` },
        });
        if (res.status === 401) {
            sessionStorage.setItem(CHAVE_PEDIDO_PENDENTE, id);
            window.location.href = 'login.html?redirect=checkout.html';
            return;
        }
        if (!res.ok) throw new Error(String(res.status));
        const pedido = await res.json();
        pedidoPendente = pedido;
        renderizarPedidoPendente(pedido);
    } catch (e) {
        console.error('Falha ao carregar o pedido do chat:', e && e.message);
        mostrarAvisoPedido('Não foi possível carregar este pedido. Volte ao chat ou confira em Meu Perfil.');
    }
}

function renderizarPedidoPendente(pedido) {
    const lista = document.getElementById('lista-resumo');
    lista.textContent = '';
    (pedido.itens || []).forEach((item) => {
        const li = document.createElement('li');
        const nome = document.createElement('span');
        nome.textContent = item.quantidade > 1 ? `${item.nome} (x${item.quantidade})` : item.nome;
        const valor = document.createElement('span');
        valor.textContent = textoReais(item.precoUnitario * (item.quantidade || 1));
        li.append(nome, valor);
        lista.appendChild(li);
    });

    // Total vem do servidor (createOrder): sem recalcular nada no navegador.
    const pix = pedido.metodoPagamento === 'pix';
    document.getElementById('metodo-pix').checked = pix;
    document.getElementById('metodo-cartao').checked = !pix;
    // O método foi escolhido no chat e o total já reflete isso: a outra opção fica bloqueada.
    document.getElementById(pix ? 'metodo-cartao' : 'metodo-pix').disabled = true;
    if (typeof trocarMetodo === 'function') trocarMetodo(pix ? 'pix' : 'cartao');
    document.getElementById('total-resumo').textContent = textoReais(pedido.totalFinal);
    if (pix) {
        document.getElementById('desconto-pix-linha').style.display = 'flex';
        document.getElementById('valor-desconto-pix').textContent = `— ${textoReais(pedido.desconto)}`;
    }

    const numero = String(pedido.orderId || '').slice(0, 8).toUpperCase();
    const btn = document.getElementById('btn-confirmar');
    if (pedido.status === 'AGUARDANDO_PAGAMENTO') {
        mostrarAvisoPedido(`Pedido #${numero} criado no chat do Oráculo. Confira o resumo e conclua o pagamento.`);
        btn.disabled = false;
    } else {
        sessionStorage.removeItem(CHAVE_PEDIDO_PENDENTE);
        mostrarAvisoPedido(`O pedido #${numero} já foi pago. Acompanhe em Meu Perfil.`);
        btn.disabled = true;
    }
}

async function pagarPedidoPendente(event) {
    if (event && event.preventDefault) event.preventDefault();
    const pedido = pedidoPendente;
    if (!pedido || !pedido.metodoPagamento) return;
    const user = obterUsuarioLogado();
    if (!user) {
        sessionStorage.setItem(CHAVE_PEDIDO_PENDENTE, pedido.orderId);
        window.location.href = 'login.html?redirect=checkout.html';
        return;
    }

    if (pedido.metodoPagamento === 'cartao') {
        const cartaoSalvo = typeof obterCartaoSalvoEscolhido === 'function' ? obterCartaoSalvoEscolhido() : null;
        const erro = validarCartaoFicticio({
            nome: document.getElementById('nome-cartao').value,
            numero: document.getElementById('num-cartao').value,
            validade: document.getElementById('validade').value,
            cvv: document.getElementById('cvv').value,
            cartaoSalvo,
        });
        if (erro) {
            alert(erro);
            return;
        }
        // "Salvar este cartão": guarda só apelido, final, nome e validade (dados-salvos.js).
        if (typeof salvarCartaoDoCheckoutSeMarcado === 'function') {
            const erroSalvar = salvarCartaoDoCheckoutSeMarcado(user.email);
            if (erroSalvar) {
                alert(erroSalvar);
                return;
            }
        }
        // Pagamento simulado: os dados do cartão são descartados aqui e não vão para a API.
        descartarDadosCartao();
    }

    const btn = document.getElementById('btn-confirmar');
    btn.disabled = true;
    btn.textContent = 'Processando na AWS...';
    try {
        const cfg = await carregarConfig();
        const res = await fetch(`${cfg.apiUrl}/orders/${encodeURIComponent(pedido.orderId)}/pagamento`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` },
            body: JSON.stringify({ metodoPagamento: pedido.metodoPagamento }),
        });
        if (res.status === 401) {
            sessionStorage.setItem(CHAVE_PEDIDO_PENDENTE, pedido.orderId);
            window.location.href = 'login.html?redirect=checkout.html';
            return;
        }
        if (!res.ok) {
            let data = null;
            try { data = await res.json(); } catch (e) { data = null; }
            throw new Error((data && data.message) || 'Não foi possível confirmar o pagamento.');
        }
        sessionStorage.removeItem(CHAVE_PEDIDO_PENDENTE);
        const modal = document.getElementById(pedido.metodoPagamento === 'pix' ? 'modal-sucesso-pix' : 'modal-sucesso-cartao');
        const protocolo = document.createElement('p');
        protocolo.style.color = 'var(--neon-accent)';
        protocolo.style.fontFamily = 'monospace';
        protocolo.textContent = `Protocolo: ${pedido.orderId}`;
        modal.appendChild(protocolo);
        modal.classList.add('ativo');
        setTimeout(() => { window.location.href = 'perfil.html'; }, 3500);
    } catch (e) {
        alert(e.message);
        btn.disabled = false;
        btn.textContent = pedido.metodoPagamento === 'pix' ? 'Confirmar Pagamento via PIX' : 'Confirmar Pagamento';
    }
}
