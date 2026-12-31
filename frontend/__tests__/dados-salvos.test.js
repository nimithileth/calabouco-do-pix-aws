/**
 * @jest-environment node
 *
 * E-mails, endereços e cartões FICTÍCIOS salvos (dados-salvos.js REAL), em jsdom:
 *  - até 2 por tipo, por usuário, sem duplicar; cartão só com apelido/final/nome/validade
 *  - validade do cartão: só ano >= ano atual (sem Luhn nem número real)
 *  - checkout.html real: escolher/salvar cartão e e-mail/endereço no modal de entrega
 *  - perfil: painel para adicionar/remover; chat: atalhos e "Salvar este e-mail/endereço"
 *  - botão "Clique aqui para finalizar a sua compra" cabe no card do chat
 *  - logout apaga os dados salvos
 */

'use strict';

const { readFileSync } = require('fs');
const { join } = require('path');
const vm = require('vm');
const { JSDOM, VirtualConsole } = require('jsdom');

const FRONTEND_DIR = join(__dirname, '..');
const ler = (arquivo) => readFileSync(join(FRONTEND_DIR, arquivo), 'utf-8');
const USUARIO = 'u@x.com';
const CHAVE = `calabouco_dadosSalvos:${USUARIO}`;
const ANO = new Date().getFullYear();
const AA = String(ANO).slice(-2);
const ENDERECO = { street: 'Rua das Flores, 100', complement: 'Apto 4', neighborhood: 'Centro', city: 'São Paulo', state: 'SP', zipCode: '01234567' };
const PEDIDO_ID = '2b7d4c1e-9a8f-4e2b-8c3d-1f2e3d4c5b6a';

function tokenValido() {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b64({ alg: 'none' })}.${b64({ exp: Math.floor(Date.now() / 1000) + 3600, email: USUARIO })}.sig`;
}

function pagina(scripts, corpo = '') {
  const dom = new JSDOM(`<!doctype html><html><body>${corpo}</body></html>`, {
    url: 'https://loja.test/index.html',
    runScripts: 'outside-only',
    virtualConsole: new VirtualConsole(),
  });
  const ctx = dom.getInternalVMContext();
  scripts.forEach((s) => new vm.Script(ler(s), { filename: s }).runInContext(ctx));
  return dom.window;
}

/** Página real (todos os <script>), como paginas-reais.test.js. */
function paginaReal(arquivo, storage = {}) {
  const dom = new JSDOM(ler(arquivo), {
    url: `https://loja.test/${arquivo}`,
    runScripts: 'outside-only',
    virtualConsole: new VirtualConsole(),
    beforeParse(window) {
      Object.entries(storage).forEach(([k, v]) => window.localStorage.setItem(k, v));
      window.fetch = async () => { throw new TypeError('sem rede nos testes'); };
      window.alert = () => {};
    },
  });
  const ctx = dom.getInternalVMContext();
  dom.window.document.querySelectorAll('script').forEach((s) => {
    if (s.type && s.type !== 'text/javascript') return;
    const src = s.getAttribute('src');
    new vm.Script(src ? ler(src) : s.textContent, { filename: src || `${arquivo}#inline` }).runInContext(ctx);
  });
  return dom.window;
}

const logado = (extra = {}) => ({ cognitoIdToken: tokenValido(), cognitoUserEmail: USUARIO, ...extra });
const comSalvos = (dados) => logado({ [CHAVE]: JSON.stringify(dados) });
const mudar = (window, el, valor) => { el.value = valor; el.dispatchEvent(new window.Event('change')); };

describe('dados-salvos.js — regras', () => {
  const w = pagina(['dados-salvos.js']);
  beforeEach(() => w.localStorage.clear());

  it('salva até 2 e-mails por usuário, normaliza e não duplica', () => {
    expect(w.salvarDadoSalvo('emails', ' Maria@Ex.com ', USUARIO).ok).toBe(true);
    expect(w.salvarDadoSalvo('emails', 'maria@ex.com', USUARIO).itens).toEqual(['maria@ex.com']);
    expect(w.salvarDadoSalvo('emails', 'joao@ex.com', USUARIO).ok).toBe(true);
    const terceiro = w.salvarDadoSalvo('emails', 'ana@ex.com', USUARIO);
    expect(terceiro.ok).toBe(false);
    expect(terceiro.erro).toMatch(/já tem 2 e-mails salvos/);
    expect(w.lerDadosSalvos(USUARIO).emails).toEqual(['maria@ex.com', 'joao@ex.com']);
    expect(w.lerDadosSalvos('outro@x.com').emails).toEqual([]); // separado por usuário
    expect(w.salvarDadoSalvo('emails', 'invalido', USUARIO).erro).toMatch(/e-mail válido/);
    expect(w.salvarDadoSalvo('emails', 'a@b.com', '').ok).toBe(false); // sem login
  });

  it('endereço: formato do POST /orders, CEP com hífen, UF e campos obrigatórios', () => {
    const r = w.salvarDadoSalvo('enderecos', ENDERECO, USUARIO);
    expect(r.ok).toBe(true);
    expect(r.itens[0]).toEqual({ ...ENDERECO, zipCode: '01234-567' });
    expect(w.salvarDadoSalvo('enderecos', { ...ENDERECO, state: 'XX' }, USUARIO).ok).toBe(false);
    expect(w.salvarDadoSalvo('enderecos', { ...ENDERECO, zipCode: '123' }, USUARIO).ok).toBe(false);
    expect(w.salvarDadoSalvo('enderecos', { ...ENDERECO, city: '' }, USUARIO).ok).toBe(false);
    expect(w.salvarDadoSalvo('enderecos', ENDERECO, USUARIO).itens).toHaveLength(1); // mesmo endereço: atualiza
  });

  it('cartão: só ano >= ano atual; guarda apenas apelido, final, nome e validade', () => {
    const agora = new Date(ANO, 5, 15);
    expect(w.validarValidadeCartao(`01/${AA}`, agora)).toBe(''); // mês já passado, ano atual: aceito
    expect(w.validarValidadeCartao(`12/${ANO - 1}`, agora)).toBe(`O ano de validade não pode ser anterior a ${ANO}.`);
    expect(w.validarValidadeCartao('13/30', agora)).toMatch(/MM\/AA/);
    expect(w.validarValidadeCartao(`07/${ANO + 3}`, agora)).toBe('');

    const r = w.salvarDadoSalvo('cartoes', { numero: '1234 5678 9012 3456', nome: 'Aragorn', validade: `08/${AA}`, cvv: '999' }, USUARIO, undefined, agora);
    expect(r.ok).toBe(true);
    expect(r.itens[0]).toEqual({ apelido: 'Cartão final 3456', ultimos4: '3456', nome: 'Aragorn', validade: `08/${ANO}` });
    const bruto = w.localStorage.getItem(CHAVE);
    expect(bruto).not.toMatch(/1234 5678|123456789012|999/); // nem número completo nem CVV
    expect(Object.keys(JSON.parse(bruto).cartoes[0]).sort()).toEqual(['apelido', 'nome', 'ultimos4', 'validade']);
    expect(w.salvarDadoSalvo('cartoes', { ultimos4: '12', nome: 'Aragorn', validade: `08/${AA}` }, USUARIO).erro).toMatch(/4 últimos/);
    expect(w.salvarDadoSalvo('cartoes', { ultimos4: '1111', nome: 'Aragorn', validade: `08/${ANO - 1}` }, USUARIO).erro).toMatch(/anterior a/);
  });

  it('ignora dado corrompido e cartão salvo que já venceu', () => {
    w.localStorage.setItem(CHAVE, JSON.stringify({
      emails: ['ok@x.com', 42, '<script>'],
      cartoes: [{ apelido: 'Velho', ultimos4: '1111', nome: 'Gandalf', validade: `01/${ANO - 2}` }],
      enderecos: 'nao-e-lista',
    }));
    expect(w.lerDadosSalvos(USUARIO)).toEqual({ emails: ['ok@x.com'], enderecos: [], cartoes: [] });
    w.localStorage.setItem(CHAVE, '{quebrado');
    expect(w.lerDadosSalvos(USUARIO)).toEqual({ emails: [], enderecos: [], cartoes: [] });
  });

  it('endereço do resumo do agente vira endereço salvo; e volta para o chat no formato que o agente lê', () => {
    expect(w.enderecoDoTextoDoPedido('Rua das Flores, 100 - Apto 4, Centro, São Paulo/SP, CEP 01234-567'))
      .toEqual({ ...ENDERECO, zipCode: '01234-567' });
    expect(w.enderecoDoTextoDoPedido('Av. Brasil, 5, Jardim, Rio de Janeiro/RJ, CEP 20000-000').complement).toBe('');
    expect(w.enderecoDoTextoDoPedido('texto qualquer')).toBeNull();
    expect(w.enderecoSalvoParaChat({ ...ENDERECO, zipCode: '01234-567' }))
      .toBe('Rua das Flores, 100, Apto 4, Centro, São Paulo - SP, 01234-567');
  });
});

describe('validarCartaoFicticio (pagamento-pedido.js)', () => {
  const w = pagina(['pagamento-pedido.js']);
  const ok = { nome: 'Aragorn', numero: '4111 1111 1111 1111', validade: `12/${AA}`, cvv: '123' };

  it('ano de validade anterior ao atual é recusado; MM/AAAA aceito; sem Luhn', () => {
    expect(w.validarCartaoFicticio(ok)).toBe('');
    expect(w.validarCartaoFicticio({ ...ok, numero: '1234 5678 9012 3456' })).toBe(''); // não passa no Luhn: ok
    expect(w.validarCartaoFicticio({ ...ok, validade: `12/${ANO + 1}` })).toBe('');
    expect(w.validarCartaoFicticio({ ...ok, validade: `12/${String(ANO - 1).slice(-2)}` })).toMatch(/anterior a/);
  });

  it('com cartão salvo escolhido, o número não é pedido (o CVV sim)', () => {
    const salvo = { apelido: 'Guilda', ultimos4: '1111', nome: 'Aragorn', validade: `12/${ANO}` };
    expect(w.validarCartaoFicticio({ ...ok, numero: '', cartaoSalvo: salvo })).toBe('');
    expect(w.validarCartaoFicticio({ ...ok, numero: '', cartaoSalvo: salvo, cvv: '' })).toMatch(/CVV/);
    expect(w.validarCartaoFicticio({ ...ok, numero: '' })).toMatch(/13 a 19/);
  });
});

describe('checkout.html real', () => {
  const CARTAO = { apelido: 'Guilda', ultimos4: '4242', nome: 'Aragorn Filho', validade: `11/${ANO + 1}` };

  it('cartão salvo: escolher preenche nome e validade e esconde o número', () => {
    const w = paginaReal('checkout.html', comSalvos({ cartoes: [CARTAO] }));
    const select = w.document.getElementById('cartao-salvo');
    expect(select).not.toBeNull();
    expect(select.options[1].textContent).toBe(`Guilda • **** **** **** 4242 • Aragorn Filho • 11/${ANO + 1}`);
    mudar(w, select, '0');
    expect(w.document.getElementById('nome-cartao').value).toBe('Aragorn Filho');
    expect(w.document.getElementById('validade').value).toBe(`11/${String(ANO + 1).slice(-2)}`);
    expect(w.document.getElementById('num-cartao').closest('.form-group').hidden).toBe(true);
    expect(w.document.getElementById('grupo-salvar-cartao').hidden).toBe(true);
    expect(w.obterCartaoSalvoEscolhido()).toEqual(CARTAO);
    mudar(w, select, '');
    expect(w.document.getElementById('num-cartao').closest('.form-group').hidden).toBe(false);
  });

  it('sem cartões salvos não aparece seletor; "Salvar este cartão" guarda só o final', () => {
    const w = paginaReal('checkout.html', logado());
    expect(w.document.getElementById('cartao-salvo')).toBeNull();
    w.document.getElementById('nome-cartao').value = 'Legolas';
    w.document.getElementById('num-cartao').value = '5555 4444 3333 2222';
    w.document.getElementById('validade').value = `03/${AA}`;
    w.document.getElementById('cvv').value = '321';
    w.document.getElementById('apelido-cartao').value = 'Élfico';
    expect(w.salvarCartaoDoCheckoutSeMarcado(USUARIO)).toBe(''); // desmarcado: não salva
    expect(w.lerDadosSalvos(USUARIO).cartoes).toEqual([]);
    w.document.getElementById('salvar-cartao').checked = true;
    expect(w.salvarCartaoDoCheckoutSeMarcado(USUARIO)).toBe('');
    expect(w.lerDadosSalvos(USUARIO).cartoes).toEqual([{ apelido: 'Élfico', ultimos4: '2222', nome: 'Legolas', validade: `03/${ANO}` }]);
    expect(w.localStorage.getItem(CHAVE)).not.toMatch(/5555|4444 3333|321/); // número completo e CVV descartados
    w.document.getElementById('cvv').value = '';
    expect(w.salvarCartaoDoCheckoutSeMarcado(USUARIO)).toMatch(/CVV/); // cadastro exige o CVV
    w.document.getElementById('validade').value = `03/${String(ANO - 1).slice(-2)}`;
    expect(w.salvarCartaoDoCheckoutSeMarcado(USUARIO)).toMatch(/anterior a/);
  });

  it('modal de entrega digital: escolher e-mail salvo preenche; "Salvar" guarda o novo', () => {
    const w = paginaReal('checkout.html', comSalvos({ emails: ['salvo@x.com'] }));
    const radio = w.document.getElementById('midia-digital');
    radio.checked = true;
    radio.dispatchEvent(new w.Event('change'));
    const select = w.document.getElementById('entrega-salvo');
    expect(select.options[1].textContent).toBe('salvo@x.com');
    mudar(w, select, '0');
    expect(w.document.getElementById('entrega-email').value).toBe('salvo@x.com');

    w.document.getElementById('entrega-email').value = 'novo@x.com';
    w.document.getElementById('salvar-entrega').checked = true;
    w.document.getElementById('form-entrega').dispatchEvent(new w.Event('submit', { cancelable: true }));
    expect(w.document.getElementById('modal-entrega').hidden).toBe(true);
    expect(w.lerDadosSalvos(USUARIO).emails).toEqual(['salvo@x.com', 'novo@x.com']);
  });

  it('modal de entrega física: endereço salvo preenche todos os campos', () => {
    const w = paginaReal('checkout.html', comSalvos({ enderecos: [ENDERECO] }));
    const radio = w.document.getElementById('midia-physical');
    radio.checked = true;
    radio.dispatchEvent(new w.Event('change'));
    mudar(w, w.document.getElementById('entrega-salvo'), '0');
    expect(w.document.getElementById('entrega-street').value).toBe('Rua das Flores, 100');
    expect(w.document.getElementById('entrega-state').value).toBe('SP');
    expect(w.document.getElementById('entrega-zipCode').value).toBe('01234-567');
  });

  it('limite cheio não bloqueia a entrega: só avisa', () => {
    const w = paginaReal('checkout.html', comSalvos({ emails: ['a@x.com', 'b@x.com'] }));
    const radio = w.document.getElementById('midia-digital');
    radio.checked = true;
    radio.dispatchEvent(new w.Event('change'));
    w.document.getElementById('entrega-email').value = 'c@x.com';
    w.document.getElementById('salvar-entrega').checked = true;
    w.document.getElementById('form-entrega').dispatchEvent(new w.Event('submit', { cancelable: true }));
    expect(w.document.getElementById('modal-entrega').hidden).toBe(true);
    expect(w.document.getElementById('aviso-entrega').textContent).toMatch(/já tem 2 e-mails/);
  });
});

describe('perfil: painel de dados salvos', () => {
  const corpo = '<div id="box"></div>';

  it('lista, adiciona e remove; com 2 itens o formulário some; tudo como texto', () => {
    const w = pagina(['dados-salvos.js'], corpo);
    w.localStorage.setItem(CHAVE, JSON.stringify({ cartoes: [{ apelido: '<img src=x onerror=alert(1)>', ultimos4: '1111', nome: 'Gimli', validade: `01/${ANO + 1}` }] }));
    const box = w.document.getElementById('box');
    w.montarPainelDadosSalvos(box, USUARIO);
    const blocos = box.querySelectorAll('.dados-salvos-bloco');
    expect(Array.from(blocos, (b) => b.dataset.tipo)).toEqual(['emails', 'enderecos', 'cartoes']);
    expect(box.querySelector('img')).toBeNull();
    expect(box.textContent).toContain('<img src=x onerror=alert(1)>');

    const formEmail = blocos[0].querySelector('form');
    formEmail.elements.email.value = 'um@x.com';
    formEmail.dispatchEvent(new w.Event('submit', { cancelable: true }));
    let bloco = box.querySelector('[data-tipo="emails"]');
    expect(bloco.querySelector('h3').textContent).toBe('E-mails de entrega digital (1/2)');
    bloco.querySelector('form').elements.email.value = 'dois@x.com';
    bloco.querySelector('form').dispatchEvent(new w.Event('submit', { cancelable: true }));
    bloco = box.querySelector('[data-tipo="emails"]');
    expect(bloco.querySelector('form')).toBeNull();

    bloco.querySelector('.dados-salvos-remover').click();
    expect(w.lerDadosSalvos(USUARIO).emails).toEqual(['dois@x.com']);
  });

  it('cartão inválido mostra o erro no formulário', () => {
    const w = pagina(['dados-salvos.js'], corpo);
    const box = w.document.getElementById('box');
    w.montarPainelDadosSalvos(box, USUARIO);
    const form = box.querySelector('[data-tipo="cartoes"] form');
    form.elements.nome.value = 'Frodo';
    form.elements.numero.value = '4000 1234 5678 9010';
    form.elements.validade.value = `05/${ANO - 1}`;
    form.elements.cvv.value = '123';
    form.dispatchEvent(new w.Event('submit', { cancelable: true }));
    expect(box.querySelector('[data-tipo="cartoes"] .dados-salvos-erro').textContent).toMatch(/anterior a/);
  });

  it('cadastro completo no perfil: pede nome, número, validade e CVV; guarda só o final e mostra mascarado', () => {
    const w = pagina(['dados-salvos.js'], corpo);
    const box = w.document.getElementById('box');
    w.montarPainelDadosSalvos(box, USUARIO);
    const form = () => box.querySelector('[data-tipo="cartoes"] form');
    expect(Array.from(form().querySelectorAll('input'), (i) => i.name)).toEqual(['apelido', 'nome', 'numero', 'validade', 'cvv']);
    const enviar = (valores) => {
      Object.entries(valores).forEach(([k, v]) => { form().elements[k].value = v; });
      form().dispatchEvent(new w.Event('submit', { cancelable: true }));
      return box.querySelector('[data-tipo="cartoes"] .dados-salvos-erro')?.textContent || '';
    };
    expect(enviar({ nome: 'Sam', numero: '123', validade: `01/${AA}`, cvv: '111' })).toMatch(/13 a 19/);
    expect(enviar({ nome: 'Sam Gamgi', numero: '4000 1234 5678 9010', validade: `01/${AA}`, cvv: '1' })).toMatch(/CVV/);
    enviar({ apelido: 'Condado', nome: 'Sam Gamgi', numero: '4000 1234 5678 9010', validade: `01/${ANO + 2}`, cvv: '987' });
    expect(w.lerDadosSalvos(USUARIO).cartoes).toEqual([{ apelido: 'Condado', ultimos4: '9010', nome: 'Sam Gamgi', validade: `01/${ANO + 2}` }]);
    expect(w.localStorage.getItem(CHAVE)).not.toMatch(/4000|5678|987/);
    expect(box.querySelector('[data-tipo="cartoes"] li span').textContent).toBe(`Condado • **** **** **** 9010 • Sam Gamgi • 01/${ANO + 2}`);
  });

  it('perfil.html carrega o script e monta o painel', () => {
    const html = ler('perfil.html');
    expect(html).toContain('<script src="dados-salvos.js"></script>');
    expect(html).toContain('id="dados-salvos-box"');
    expect(html).toMatch(/montarPainelDadosSalvos\(document\.getElementById\('dados-salvos-box'\), obterUsuarioLogado\(\)\.email\)/);
  });
});

describe('chat: botão do cartão, atalhos e salvar e-mail/endereço', () => {
  const HTML_CHAT = '<div id="chat-messages"></div><input id="chat-input">';
  const chat = () => pagina(['dados-salvos.js', 'oraculo-agente.js'], HTML_CHAT);
  const aguardando = (over = {}) => ({
    orderId: PEDIDO_ID, numero: '2B7D4C1E', status: 'AGUARDANDO_PAGAMENTO', tipo: 'digital', metodo: 'cartao',
    produto: "Baldur's Gate 3", email: 'a@b.com', totalFinal: 199.99, ...over,
  });

  it('"Clique aqui para finalizar a sua compra" centralizado, border-box e sem estourar o card', () => {
    const w = chat();
    const card = w.criarCardPedido(aguardando());
    const link = card.querySelector('a.chat-link-checkout');
    expect(link.style.boxSizing).toBe('border-box');
    expect(link.style.maxWidth).toBe('100%');
    expect(link.style.marginLeft).toBe('auto');
    expect(link.style.marginRight).toBe('auto');
    expect(link.style.textAlign).toBe('center');
    expect(link.style.whiteSpace).toBe('normal');
    expect(link.style.fontSize).toBe('12px');
    expect(card.style.boxSizing).toBe('border-box');
    // Item de coluna flex com max-height: não pode encolher nem esconder o conteúdo (era cortado).
    expect(card.style.flexShrink).toBe('0');
    expect(card.style.overflow).toBe('visible');
    const css = ler('style.css');
    expect(css).toMatch(/#chat-messages > \* \{\s*flex-shrink: 0;/);
    expect(css).toMatch(/\.chat-pedido-card \.chat-link-checkout \{[^}]*box-sizing: border-box;[^}]*max-width: 100%;/);
  });

  it('agente pede e-mail: atalho com o e-mail salvo preenche a caixa do chat (sem enviar)', () => {
    const w = chat();
    w.salvarDadoSalvo('emails', 'salvo@x.com', USUARIO);
    w.salvarDadoSalvo('enderecos', ENDERECO, USUARIO);
    w.anexarAtalhosDadosSalvos('Qual e-mail devo usar para enviar a chave?', USUARIO);
    const linhas = w.document.querySelectorAll('.chat-atalhos-salvos');
    expect(linhas).toHaveLength(1);
    linhas[0].querySelector('button').click();
    expect(w.document.getElementById('chat-input').value).toBe('salvo@x.com');

    w.anexarAtalhosDadosSalvos('Me passe o endereço completo para o envio.', USUARIO);
    const endereco = w.document.querySelectorAll('.chat-atalhos-salvos')[1];
    expect(endereco.textContent).toContain('Usar endereço salvo:');
    endereco.querySelector('button').click();
    expect(w.document.getElementById('chat-input').value).toBe('Rua das Flores, 100, Apto 4, Centro, São Paulo - SP, 01234-567');
  });

  it('sem dados salvos ou sem pedir e-mail/endereço, não mostra atalhos', () => {
    const w = chat();
    w.anexarAtalhosDadosSalvos('Qual e-mail?', USUARIO);
    w.salvarDadoSalvo('emails', 'salvo@x.com', USUARIO);
    w.anexarAtalhosDadosSalvos('Temos Baldur\'s Gate 3.', USUARIO);
    expect(w.document.querySelectorAll('.chat-atalhos-salvos')).toHaveLength(0);
  });

  it('card do pedido: "Salvar este e-mail" e "Salvar este endereço"; nunca cartão', () => {
    const w = chat();
    w.anexarPedidoNoChat(aguardando(), { apiUrl: 'https://api.test', emailUsuario: USUARIO });
    const botao = w.document.querySelector('.chat-salvar-entrega button');
    expect(botao.textContent).toBe('💾 Salvar este e-mail');
    botao.click();
    expect(w.lerDadosSalvos(USUARIO).emails).toEqual(['a@b.com']);
    expect(botao.disabled).toBe(true);

    w.anexarPedidoNoChat(aguardando({ tipo: 'fisica', destinatario: 'Maria', endereco: 'Rua das Flores, 100 - Apto 4, Centro, São Paulo/SP, CEP 01234-567' }),
      { apiUrl: 'https://api.test', emailUsuario: USUARIO });
    const fisico = w.document.querySelectorAll('.chat-salvar-entrega button')[1];
    expect(fisico.textContent).toBe('💾 Salvar este endereço');
    fisico.click();
    expect(w.lerDadosSalvos(USUARIO).enderecos).toEqual([{ ...ENDERECO, zipCode: '01234-567' }]);
    expect(w.lerDadosSalvos(USUARIO).cartoes).toEqual([]);
    expect(ler('oraculo-agente.js')).not.toMatch(/salvarDadoSalvo\('cartoes'/);
  });

  it('index.html carrega dados-salvos.js antes do chat e passa o e-mail do usuário', () => {
    const html = ler('index.html');
    expect(html.indexOf('<script src="dados-salvos.js"></script>')).toBeGreaterThan(-1);
    expect(html.indexOf('<script src="dados-salvos.js"></script>')).toBeLessThan(html.indexOf('<script src="oraculo-agente.js"></script>'));
    expect(html).toMatch(/emailUsuario: usuario\.email/);
    expect(html).toMatch(/anexarAtalhosDadosSalvos\(resposta, usuario\.email\)/);
  });
});

describe('logotipo no header de todas as páginas', () => {
  it.each(['index.html', 'carrinho.html', 'checkout.html', 'login.html', 'perfil.html', 'produto.html', 'como-fiz.html'])(
    '%s usa o logo com link para index.html',
    (arquivo) => {
      const doc = new JSDOM(ler(arquivo)).window.document;
      const link = doc.querySelector('header h1 a.logo-link');
      expect(link.getAttribute('href')).toBe('index.html');
      expect(link.querySelector('img.logo-header').getAttribute('src')).toBe('logo-sem-fundo.png');
      expect(link.querySelector('img').getAttribute('alt')).toBe('Calabouço do Pix');
    },
  );
});

describe('logout apaga os dados salvos', () => {
  it('limparSessaoECarrinho remove calabouco_dadosSalvos:* e mantém o resto', () => {
    const w = pagina(['auth.js']);
    w.localStorage.setItem(CHAVE, '{}');
    w.localStorage.setItem('calabouco_dadosSalvos:outro@x.com', '{}');
    w.localStorage.setItem('calabouco_steam_votes_v4', '1');
    w.limparSessaoECarrinho();
    expect(w.localStorage.getItem(CHAVE)).toBeNull();
    expect(w.localStorage.getItem('calabouco_dadosSalvos:outro@x.com')).toBeNull();
    expect(w.localStorage.getItem('calabouco_steam_votes_v4')).toBe('1');
  });
});
