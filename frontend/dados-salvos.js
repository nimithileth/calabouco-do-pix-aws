/**
 * dados-salvos.js — e-mails, endereços e cartões FICTÍCIOS salvos pelo cliente (Desafio 3).
 *
 * Fica no localStorage do navegador, numa chave por usuário logado
 * ("calabouco_dadosSalvos:<e-mail>"): sem infra nova e sem dado pessoal no backend.
 * O logout explícito apaga essas chaves (auth.js), como já faz com perfil e carrinho.
 * Limite de 2 itens por tipo:
 *  - emails:    e-mail de entrega digital;
 *  - enderecos: { street, complement, neighborhood, city, state, zipCode } (mesmo formato do POST /orders);
 *  - cartoes:   { apelido, ultimos4, nome, validade } — NUNCA o número completo nem o CVV, sem bandeira.
 * Cartão: a única regra de validade é o ano não ser anterior ao ano atual (sem Luhn nem número real).
 *
 * Usado em checkout.html (escolher/salvar e-mail, endereço e cartão), perfil.html (gerenciar)
 * e no chat (oraculo-agente.js: atalhos de e-mail/endereço; cartão nunca passa pelo chat).
 * Tudo entra no DOM como texto (textContent/value); nada vira HTML.
 */

const LIMITE_DADOS_SALVOS = 2;
const PREFIXO_DADOS_SALVOS = 'calabouco_dadosSalvos:';
const TIPOS_DADOS_SALVOS = ['emails', 'enderecos', 'cartoes'];
const ROTULOS_DADOS_SALVOS = { emails: 'e-mails', enderecos: 'endereços', cartoes: 'cartões' };
const EMAIL_SALVO_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const UFS_DADOS_SALVOS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB',
    'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];

function limparTextoSalvo(valor, max) {
    return String(valor == null ? '' : valor).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function chaveDadosSalvos(emailUsuario) {
    const email = limparTextoSalvo(emailUsuario, 254).toLowerCase();
    return email ? PREFIXO_DADOS_SALVOS + email : null;
}

function normalizarEmailSalvo(valor) {
    const email = limparTextoSalvo(valor, 254).toLowerCase();
    return EMAIL_SALVO_RE.test(email) ? email : '';
}

/** Endereço no formato do POST /orders, ou null se faltar algo. */
function normalizarEnderecoSalvo(e) {
    if (!e || typeof e !== 'object') return null;
    const digitosCep = String(e.zipCode || '').replace(/\D/g, '');
    const end = {
        street: limparTextoSalvo(e.street, 120),
        complement: limparTextoSalvo(e.complement, 60),
        neighborhood: limparTextoSalvo(e.neighborhood, 80),
        city: limparTextoSalvo(e.city, 80),
        state: limparTextoSalvo(e.state, 2).toUpperCase(),
        zipCode: digitosCep.length === 8 ? `${digitosCep.slice(0, 5)}-${digitosCep.slice(5)}` : '',
    };
    if (end.street.length < 3 || end.neighborhood.length < 2 || end.city.length < 2) return null;
    if (!UFS_DADOS_SALVOS.includes(end.state) || !end.zipCode) return null;
    return end;
}

/** "MM/AA" ou "MM/AAAA" → { mes, ano (4 dígitos) } ou null. */
function lerValidadeCartao(validade) {
    const m = /^(\d{2})\s*\/\s*(\d{2}|\d{4})$/.exec(String(validade || '').trim());
    if (!m) return null;
    const mes = Number(m[1]);
    if (mes < 1 || mes > 12) return null;
    const ano = m[2].length === 2 ? 2000 + Number(m[2]) : Number(m[2]);
    return { mes, ano };
}

/** '' se a validade serve; senão a mensagem. Regra única: ano >= ano atual. */
function validarValidadeCartao(validade, agora) {
    const v = lerValidadeCartao(validade);
    if (!v) return 'Informe a validade no formato MM/AA.';
    const anoAtual = (agora || new Date()).getFullYear();
    if (v.ano < anoAtual) return `O ano de validade não pode ser anterior a ${anoAtual}.`;
    return '';
}

/**
 * Cartão fictício para salvar: só apelido, últimos 4 dígitos, nome e validade.
 * Aceita `numero` (usa só os 4 últimos dígitos e descarta o resto) ou `ultimos4`.
 */
function normalizarCartaoSalvo(dados, agora) {
    const d = dados || {};
    const digitos = String(d.ultimos4 || d.numero || '').replace(/\D/g, '');
    const ultimos4 = digitos.slice(-4);
    if (ultimos4.length !== 4) return { erro: 'Informe os 4 últimos dígitos do cartão.' };
    const nome = limparTextoSalvo(d.nome, 60);
    if (nome.length < 3) return { erro: 'Informe o nome impresso no cartão.' };
    const erroValidade = validarValidadeCartao(d.validade, agora);
    if (erroValidade) return { erro: erroValidade };
    const v = lerValidadeCartao(d.validade);
    const validadeTxt = `${String(v.mes).padStart(2, '0')}/${v.ano}`;
    const apelido = limparTextoSalvo(d.apelido, 30) || `Cartão final ${ultimos4}`;
    return { item: { apelido, ultimos4, nome, validade: validadeTxt } };
}

/**
 * Cadastro com os dados completos do cartão fictício (perfil e checkout): nome, número completo,
 * validade e CVV. Valida o formato e devolve só o que pode ser guardado — o número completo e o
 * CVV são descartados aqui. Sem Luhn; a validade só precisa ter ano >= ano atual.
 */
function normalizarCartaoCompleto(dados, agora) {
    const d = dados || {};
    if (limparTextoSalvo(d.nome, 60).length < 3) return { erro: 'Informe o nome impresso no cartão.' };
    const digitos = String(d.numero || '').replace(/\D/g, '');
    if (digitos.length < 13 || digitos.length > 19) return { erro: 'Informe o número do cartão (fictício) com 13 a 19 dígitos.' };
    const erroValidade = validarValidadeCartao(d.validade, agora);
    if (erroValidade) return { erro: erroValidade };
    if (!/^\d{3}$/.test(String(d.cvv || '').trim())) return { erro: 'Informe o CVV com 3 dígitos.' };
    return normalizarCartaoSalvo({ apelido: d.apelido, ultimos4: digitos.slice(-4), nome: d.nome, validade: d.validade }, agora);
}

function cartaoMascarado(ultimos4) {
    return `**** **** **** ${ultimos4}`;
}

function idDadoSalvo(tipo, item) {
    if (tipo === 'emails') return String(item);
    if (tipo === 'enderecos') {
        return [item.zipCode, item.street, item.complement].map((s) => String(s || '').toLowerCase()).join('|');
    }
    return [item.ultimos4, item.validade, String(item.nome || '').toLowerCase()].join('|');
}

function normalizarItemSalvo(tipo, valor, agora) {
    if (tipo === 'emails') {
        const email = normalizarEmailSalvo(valor);
        return email ? { item: email } : { erro: 'Informe um e-mail válido.' };
    }
    if (tipo === 'enderecos') {
        const end = normalizarEnderecoSalvo(valor);
        return end ? { item: end } : { erro: 'Endereço incompleto: informe rua e número, bairro, cidade, UF e CEP.' };
    }
    if (tipo === 'cartoes') {
        // Cadastro novo (perfil/checkout) traz número completo + CVV; o que já está salvo, só o final.
        const completo = valor && typeof valor === 'object' && ('numero' in valor || 'cvv' in valor);
        return completo ? normalizarCartaoCompleto(valor, agora) : normalizarCartaoSalvo(valor, agora);
    }
    return { erro: 'Tipo de dado inválido.' };
}

/** { emails, enderecos, cartoes } do usuário, já validados (dados corrompidos são ignorados). */
function lerDadosSalvos(emailUsuario, storage) {
    const vazio = { emails: [], enderecos: [], cartoes: [] };
    const chave = chaveDadosSalvos(emailUsuario);
    if (!chave) return vazio;
    let bruto = null;
    try {
        bruto = JSON.parse((storage || localStorage).getItem(chave) || 'null');
    } catch (e) {
        bruto = null;
    }
    if (!bruto || typeof bruto !== 'object') return vazio;
    const saida = { emails: [], enderecos: [], cartoes: [] };
    TIPOS_DADOS_SALVOS.forEach((tipo) => {
        (Array.isArray(bruto[tipo]) ? bruto[tipo] : []).forEach((v) => {
            // Cartão salvo antes deste ano continua listado só se ainda for válido.
            const { item } = normalizarItemSalvo(tipo, v);
            if (item && saida[tipo].length < LIMITE_DADOS_SALVOS) saida[tipo].push(item);
        });
    });
    return saida;
}

function gravarDadosSalvos(emailUsuario, dados, storage) {
    const chave = chaveDadosSalvos(emailUsuario);
    if (!chave) return;
    (storage || localStorage).setItem(chave, JSON.stringify(dados));
}

/** Salva (ou atualiza, se igual a um existente). Devolve { ok, erro?, itens }. */
function salvarDadoSalvo(tipo, valor, emailUsuario, storage, agora) {
    if (!chaveDadosSalvos(emailUsuario)) return { ok: false, erro: 'Entre na sua conta para salvar seus dados.', itens: [] };
    const { item, erro } = normalizarItemSalvo(tipo, valor, agora);
    const dados = lerDadosSalvos(emailUsuario, storage);
    if (erro) return { ok: false, erro, itens: dados[tipo] || [] };
    const lista = dados[tipo];
    const id = idDadoSalvo(tipo, item);
    const pos = lista.findIndex((x) => idDadoSalvo(tipo, x) === id);
    if (pos >= 0) {
        lista[pos] = item;
    } else if (lista.length >= LIMITE_DADOS_SALVOS) {
        return {
            ok: false,
            erro: `Você já tem ${LIMITE_DADOS_SALVOS} ${ROTULOS_DADOS_SALVOS[tipo]} salvos. Remova um em Meu Perfil para salvar outro.`,
            itens: lista,
        };
    } else {
        lista.push(item);
    }
    gravarDadosSalvos(emailUsuario, dados, storage);
    return { ok: true, itens: lista };
}

function removerDadoSalvo(tipo, id, emailUsuario, storage) {
    const dados = lerDadosSalvos(emailUsuario, storage);
    if (!dados[tipo]) return [];
    dados[tipo] = dados[tipo].filter((x) => idDadoSalvo(tipo, x) !== id);
    gravarDadosSalvos(emailUsuario, dados, storage);
    return dados[tipo];
}

function enderecoSalvoEmLinha(e) {
    const rua = e.complement ? `${e.street} - ${e.complement}` : e.street;
    return `${rua}, ${e.neighborhood}, ${e.city}/${e.state}, CEP ${e.zipCode}`;
}

/** Texto para o chat no formato que o agente entende (rua e número, compl., bairro, cidade - UF, CEP). */
function enderecoSalvoParaChat(e) {
    const partes = [e.street, e.complement, e.neighborhood, `${e.city} - ${e.state}`, e.zipCode].filter(Boolean);
    return partes.join(', ');
}

function descreverDadoSalvo(tipo, item) {
    if (tipo === 'emails') return item;
    if (tipo === 'enderecos') return enderecoSalvoEmLinha(item);
    return `${item.apelido} • ${cartaoMascarado(item.ultimos4)} • ${item.nome} • ${item.validade}`;
}

/** "Rua X, 123 - Apto 4, Bairro, Cidade/UF, CEP 00000-000" (resumo do agente) → endereço, ou null. */
function enderecoDoTextoDoPedido(texto) {
    const m = /^(.+), ([^,]+), ([^,/]+)\/([A-Za-z]{2}), CEP (\d{5}-?\d{3})$/.exec(limparTextoSalvo(texto, 300));
    if (!m) return null;
    const corte = m[1].lastIndexOf(' - ');
    const street = corte > 0 ? m[1].slice(0, corte) : m[1];
    const complement = corte > 0 ? m[1].slice(corte + 3) : '';
    return normalizarEnderecoSalvo({ street, complement, neighborhood: m[2], city: m[3], state: m[4], zipCode: m[5] });
}

// ── UI ────────────────────────────────────────────────────────────────────────

function elDadosSalvos(tag, atributos, texto) {
    const el = document.createElement(tag);
    Object.keys(atributos || {}).forEach((k) => el.setAttribute(k, atributos[k]));
    if (texto != null) el.textContent = texto;
    return el;
}

/** <select> "Usar ... salvo" que chama aoEscolher(item | null). Devolve null se não há itens. */
function criarSeletorDadosSalvos({ tipo, itens, id, rotulo, opcaoVazia, aoEscolher }) {
    if (!Array.isArray(itens) || itens.length === 0) return null;
    const grupo = elDadosSalvos('div', { class: 'form-group dados-salvos-seletor' });
    grupo.appendChild(elDadosSalvos('label', { for: id }, rotulo));
    const select = elDadosSalvos('select', { id });
    select.appendChild(elDadosSalvos('option', { value: '' }, opcaoVazia || 'Digitar um novo'));
    itens.forEach((item, i) => select.appendChild(elDadosSalvos('option', { value: String(i) }, descreverDadoSalvo(tipo, item))));
    select.addEventListener('change', () => aoEscolher(select.value === '' ? null : itens[Number(select.value)]));
    grupo.appendChild(select);
    return grupo;
}

/** Caixa "Salvar ... para as próximas compras". */
function criarCaixaSalvarDado(id, texto) {
    const rotulo = elDadosSalvos('label', { class: 'dados-salvos-salvar', for: id });
    const caixa = elDadosSalvos('input', { type: 'checkbox', id });
    rotulo.append(caixa, ` ${texto}`);
    return rotulo;
}

// ── checkout.html: cartão salvo ───────────────────────────────────────────────

let cartaoSalvoEscolhido = null;

function obterCartaoSalvoEscolhido() {
    return cartaoSalvoEscolhido;
}

function validadeCurta(validade) {
    const v = lerValidadeCartao(validade);
    return v ? `${String(v.mes).padStart(2, '0')}/${String(v.ano).slice(-2)}` : '';
}

/** Monta o seletor de cartões salvos em #cartoes-salvos-slot (checkout.html). */
function iniciarCartoesSalvosCheckout(emailUsuario, storage) {
    const slot = document.getElementById('cartoes-salvos-slot');
    if (!slot) return;
    slot.textContent = '';
    cartaoSalvoEscolhido = null;
    const { cartoes } = lerDadosSalvos(emailUsuario, storage);
    const numero = document.getElementById('num-cartao');
    const grupoNumero = numero ? numero.closest('.form-group') : null;
    const seletor = criarSeletorDadosSalvos({
        tipo: 'cartoes',
        itens: cartoes,
        id: 'cartao-salvo',
        rotulo: 'Cartão salvo',
        opcaoVazia: 'Usar um cartão novo',
        aoEscolher: (cartao) => {
            cartaoSalvoEscolhido = cartao;
            const nome = document.getElementById('nome-cartao');
            const validade = document.getElementById('validade');
            if (numero) numero.value = '';
            if (grupoNumero) grupoNumero.hidden = Boolean(cartao);
            if (cartao) {
                if (nome) nome.value = cartao.nome;
                if (validade) validade.value = validadeCurta(cartao.validade);
            }
            const salvar = document.getElementById('grupo-salvar-cartao');
            if (salvar) salvar.hidden = Boolean(cartao);
        },
    });
    if (seletor) slot.appendChild(seletor);
}

/**
 * Se "Salvar este cartão" estiver marcado (e não for um cartão já salvo), salva só apelido,
 * 4 últimos dígitos, nome e validade. Devolve '' ou a mensagem de erro.
 */
function salvarCartaoDoCheckoutSeMarcado(emailUsuario, storage) {
    const caixa = document.getElementById('salvar-cartao');
    if (!caixa || !caixa.checked || cartaoSalvoEscolhido) return '';
    const r = salvarDadoSalvo('cartoes', {
        apelido: (document.getElementById('apelido-cartao') || {}).value,
        numero: (document.getElementById('num-cartao') || {}).value,
        nome: (document.getElementById('nome-cartao') || {}).value,
        validade: (document.getElementById('validade') || {}).value,
        cvv: (document.getElementById('cvv') || {}).value,
    }, emailUsuario, storage);
    return r.ok ? '' : r.erro;
}

// ── perfil.html: painel "Dados salvos" ────────────────────────────────────────

const CAMPOS_ENDERECO_PERFIL = [
    ['street', 'Rua e número', 120], ['complement', 'Complemento (opcional)', 60], ['neighborhood', 'Bairro', 80],
    ['city', 'Cidade', 80], ['state', 'UF', 2], ['zipCode', 'CEP', 9],
];
// Cadastro com os dados completos; só apelido, nome, validade e os 4 últimos dígitos são guardados.
const CAMPOS_CARTAO_PERFIL = [
    ['apelido', 'Apelido (opcional)', 30], ['nome', 'Nome no cartão', 60], ['numero', 'Número do cartão (fictício)', 23],
    ['validade', 'Validade (MM/AA ou MM/AAAA)', 7], ['cvv', 'CVV', 3],
];

function montarPainelDadosSalvos(container, emailUsuario, storage) {
    if (!container) return;
    container.textContent = '';
    container.appendChild(elDadosSalvos('div', { class: 'dungeon-divider' }, 'Dados salvos'));
    container.appendChild(elDadosSalvos('p', { class: 'dados-salvos-ajuda' },
        `Até ${LIMITE_DADOS_SALVOS} de cada, só neste navegador e apagados ao sair da conta. Cartões são fictícios: guardamos apelido, final, nome e validade — nunca o número completo nem o CVV.`));
    const dados = lerDadosSalvos(emailUsuario, storage);
    const blocos = [
        ['emails', 'E-mails de entrega digital', [['email', 'E-mail', 254]]],
        ['enderecos', 'Endereços de entrega física', CAMPOS_ENDERECO_PERFIL],
        ['cartoes', 'Cartões fictícios', CAMPOS_CARTAO_PERFIL],
    ];
    blocos.forEach(([tipo, titulo, campos]) => {
        const bloco = elDadosSalvos('div', { class: 'dados-salvos-bloco', 'data-tipo': tipo });
        bloco.appendChild(elDadosSalvos('h3', {}, `${titulo} (${dados[tipo].length}/${LIMITE_DADOS_SALVOS})`));
        const lista = elDadosSalvos('ul', { class: 'dados-salvos-lista' });
        dados[tipo].forEach((item) => {
            const li = elDadosSalvos('li', {});
            li.appendChild(elDadosSalvos('span', {}, descreverDadoSalvo(tipo, item)));
            const remover = elDadosSalvos('button', { type: 'button', class: 'dados-salvos-remover' }, 'Remover');
            remover.addEventListener('click', () => {
                removerDadoSalvo(tipo, idDadoSalvo(tipo, item), emailUsuario, storage);
                montarPainelDadosSalvos(container, emailUsuario, storage);
            });
            li.appendChild(remover);
            lista.appendChild(li);
        });
        if (dados[tipo].length === 0) lista.appendChild(elDadosSalvos('li', { class: 'dados-salvos-vazio' }, 'Nada salvo ainda.'));
        bloco.appendChild(lista);

        if (dados[tipo].length < LIMITE_DADOS_SALVOS) {
            const form = elDadosSalvos('form', { class: 'dados-salvos-form', novalidate: '' });
            campos.forEach(([nome, rotulo, max]) => {
                const atributos = { type: 'text', name: nome, maxlength: String(max), placeholder: rotulo, 'aria-label': rotulo };
                if (nome === 'numero' || nome === 'cvv') Object.assign(atributos, { inputmode: 'numeric', autocomplete: 'off' });
                form.appendChild(elDadosSalvos('input', atributos));
            });
            const erro = elDadosSalvos('p', { class: 'dados-salvos-erro', role: 'alert' });
            const salvar = elDadosSalvos('button', { type: 'submit', class: 'dados-salvos-adicionar' }, 'Salvar');
            form.append(salvar, erro);
            form.addEventListener('submit', (ev) => {
                ev.preventDefault();
                const valores = {};
                campos.forEach(([nome]) => { valores[nome] = form.elements[nome].value; });
                const r = salvarDadoSalvo(tipo, tipo === 'emails' ? valores.email : valores, emailUsuario, storage);
                if (!r.ok) {
                    erro.textContent = r.erro;
                    return;
                }
                montarPainelDadosSalvos(container, emailUsuario, storage);
            });
            bloco.appendChild(form);
        }
        container.appendChild(bloco);
    });
}
