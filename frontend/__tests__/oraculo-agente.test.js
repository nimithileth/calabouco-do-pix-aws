/**
 * @jest-environment node
 *
 * Checkout conversacional no chat do Oráculo (Desafio 3): oraculo-agente.js REAL e o
 * sendChatMessage REAL de index.html, em jsdom.
 *  - com agente publicado + login: POST /agent com Bearer e sessionId; card do pedido
 *  - sem login ou sem agente: continua no POST /chat (RAG do Desafio 2)
 *  - card do pedido só com textContent (sem XSS)
 */

'use strict';

const { readFileSync } = require('fs');
const { join } = require('path');
const vm = require('vm');
const { JSDOM, VirtualConsole } = require('jsdom');

const FRONTEND_DIR = join(__dirname, '..');
const ler = (arquivo) => readFileSync(join(FRONTEND_DIR, arquivo), 'utf-8');

const HTML_CHAT = `
  <div id="chat-messages"></div>
  <div id="chat-sugestoes"></div>
  <input id="chat-input">`;

function criarPagina({ comSendChat = false } = {}) {
  const dom = new JSDOM(`<!doctype html><html><body>${HTML_CHAT}</body></html>`, {
    url: 'https://loja.test/index.html',
    runScripts: 'outside-only',
    virtualConsole: new VirtualConsole(),
  });
  const ctx = dom.getInternalVMContext();
  new vm.Script(ler('oraculo-agente.js'), { filename: 'oraculo-agente.js' }).runInContext(ctx);
  if (comSendChat) {
    // Trecho REAL do index.html: sendChatMessage até o fim do <script>.
    const trecho = ler('index.html').match(/async function sendChatMessage\(\) \{[\s\S]*?(?=\n\s*<\/script>)/);
    if (!trecho) throw new Error('sendChatMessage não encontrado em index.html');
    const estado = `
      let chatHistory = []; let chatConfig = null; let dicaLoginAgenteMostrada = false;
      var mensagens = []; var fontes = [];
      function appendMessage(role, text) { mensagens.push({ role, text }); }
      function appendSources(s) { fontes.push(s); }`;
    new vm.Script(estado, { filename: 'estado' }).runInContext(ctx);
    new vm.Script(trecho[0], { filename: 'index.html#sendChatMessage' }).runInContext(ctx);
  }
  return dom;
}

// const de script não vira propriedade de window: lê pelo escopo global do contexto.
const constante = (window, nome) => window.eval(nome);

function respostaJson(status, corpo) {
  return { status, ok: status >= 200 && status < 300, json: async () => corpo };
}

describe('agenteDisponivel', () => {
  const { window } = criarPagina();
  it.each([
    [{ agentEnabled: true }, { token: 't' }, true],
    [{ agentEnabled: true }, null, false],
    [{ agentEnabled: true }, { token: '' }, false],
    [{}, { token: 't' }, false],
    [{ agentEnabled: 'true' }, { token: 't' }, false],
    [null, { token: 't' }, false],
  ])('config %j + usuário %j → %s', (config, usuario, esperado) => {
    expect(window.agenteDisponivel(config, usuario)).toBe(esperado);
  });
});

describe('obterSessaoAgente', () => {
  it('gera um id e reaproveita na mesma aba', () => {
    const { window } = criarPagina();
    const id = window.obterSessaoAgente();
    expect(id).toMatch(/^[A-Za-z0-9-]{16,100}$/);
    expect(window.obterSessaoAgente()).toBe(id);
    expect(window.sessionStorage.getItem('oraculoAgenteSessao')).toBe(id);
  });

  it('substitui valor adulterado no storage', () => {
    const { window } = criarPagina();
    window.sessionStorage.setItem('oraculoAgenteSessao', '<script>');
    expect(window.obterSessaoAgente()).not.toBe('<script>');
  });

  it('o logout (auth.js) apaga a sessão do agente', () => {
    expect(ler('auth.js')).toMatch(/CHAVES_SESSAO_LOGOUT = \[[^\]]*'oraculoAgenteSessao'/);
  });
});

describe('chamarAgente', () => {
  const { window } = criarPagina();
  const base = { apiUrl: 'https://api.test', token: 'jwt', message: 'quero comprar', sessionId: 's'.repeat(36) };

  it('POST /agent com Bearer, mensagem e sessão', async () => {
    const fetchImpl = jest.fn(async () => respostaJson(200, { response: 'ok', order: null, sources: [{ id: 3 }] }));
    const r = await window.chamarAgente({ ...base, fetchImpl });
    expect(r).toEqual({ response: 'ok', order: null, sources: [{ id: 3 }] });
    const [url, opts] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.test/agent');
    expect(opts.method).toBe('POST');
    expect(opts.headers.Authorization).toBe('Bearer jwt');
    expect(JSON.parse(opts.body)).toEqual({ message: 'quero comprar', sessionId: base.sessionId });
  });

  it('401 vira mensagem de sessão expirada', async () => {
    const fetchImpl = async () => respostaJson(401, { message: 'Unauthorized' });
    await expect(window.chamarAgente({ ...base, fetchImpl })).rejects.toMatchObject({ status: 401, message: constante(window, 'MSG_AGENTE_SESSAO') });
  });

  it('erro do servidor usa a mensagem da API (ou a padrão)', async () => {
    await expect(window.chamarAgente({ ...base, fetchImpl: async () => respostaJson(429, { message: 'Muitas mensagens seguidas.' }) }))
      .rejects.toMatchObject({ status: 429, message: 'Muitas mensagens seguidas.' });
    await expect(window.chamarAgente({ ...base, fetchImpl: async () => ({ status: 502, ok: false, json: async () => { throw new Error(); } }) }))
      .rejects.toMatchObject({ status: 502, message: constante(window, 'MSG_AGENTE_INDISPONIVEL') });
  });

  it('falha de rede', async () => {
    await expect(window.chamarAgente({ ...base, fetchImpl: async () => { throw new TypeError('offline'); } }))
      .rejects.toMatchObject({ status: 0 });
  });
});

describe('removerRaciocinio e contemNumeroDeCartao (oraculo-agente.js)', () => {
  const { window } = criarPagina();

  it('tira <thinking> em inglês, com quebras de linha, maiúsculas e sem fechamento', () => {
    expect(window.removerRaciocinio('<thinking>\nI should search.\n</thinking>\nOlá!')).toBe('Olá!');
    expect(window.removerRaciocinio('<THINKING a="1">x</THINKING>Oi<thinking>resto')).toBe('Oi');
    expect(window.removerRaciocinio('texto normal')).toBe('texto normal');
  });

  it('detecta cartão e ignora CEP/CPF/telefone', () => {
    expect(window.contemNumeroDeCartao('4111 1111 1111 1111')).toBe(true);
    expect(window.contemNumeroDeCartao('5500-0000-0000-0004')).toBe(true);
    ['01234-567', '123.456.789-09', '(11) 98765-4321'].forEach((t) => expect(window.contemNumeroDeCartao(t)).toBe(false));
  });

  it('chamarAgente devolve a resposta sem <thinking>', async () => {
    const fetchImpl = async () => respostaJson(200, { response: '<thinking>plan</thinking>\n Temos BG3. ' });
    const r = await window.chamarAgente({ apiUrl: 'https://api.test', token: 't', message: 'oi', sessionId: 's'.repeat(36), fetchImpl });
    expect(r.response).toBe('Temos BG3.');
  });
});

const PEDIDO_ID = '2b7d4c1e-9a8f-4e2b-8c3d-1f2e3d4c5b6a';
const aguardando = (over = {}) => ({
  orderId: PEDIDO_ID, numero: '2B7D4C1E', status: 'AGUARDANDO_PAGAMENTO', tipo: 'digital',
  produto: "Baldur's Gate 3", email: 'a@b.com', totalBruto: 199.99, desconto: 10, totalFinal: 189.99, ...over,
});

describe('pagamento fora do chat', () => {
  it('cartão: botão "Clique aqui para finalizar a sua compra" leva ao checkout da loja', () => {
    const { window } = criarPagina();
    const card = window.criarCardPedido(aguardando({ metodo: 'cartao', totalFinal: 199.99, desconto: 0 }));
    const link = card.querySelector('a.chat-link-checkout');
    expect(link.textContent).toBe('Clique aqui para finalizar a sua compra');
    expect(link.getAttribute('href')).toBe(`checkout.html?pedido=${PEDIDO_ID}`);
    expect(card.querySelector('input')).toBeNull(); // nenhum campo de cartão no chat
  });

  it('cartão com orderId inválido não gera link', () => {
    const { window } = criarPagina();
    const card = window.criarCardPedido(aguardando({ metodo: 'cartao', orderId: 'javascript:alert(1)' }));
    expect(card.querySelector('a.chat-link-checkout')).toBeNull();
  });

  it('PIX: card igual ao do checkout (5% OFF, QR 🏰, chave, COPIAR, nota e botão)', () => {
    const { window } = criarPagina();
    const card = window.criarCardPedido(aguardando({ metodo: 'pix' }));
    expect(card.querySelector('.metodo-desconto-badge').textContent).toBe('PIX 5% OFF');
    expect(card.querySelector('.qr-simulado .qr-inner').textContent).toBe('🏰');
    expect(card.querySelector('.pix-chave-label').textContent).toBe('CHAVE PIX (FICTÍCIA)');
    expect(card.querySelector('.pix-chave-texto').textContent).toBe('calabouco-do-pix@dungeon.com');
    expect(card.querySelector('.btn-copiar').textContent).toBe('COPIAR');
    expect(card.querySelector('.pix-nota').textContent).toBe('Escaneie o QR Code ou copie a chave.');
    expect(card.querySelector('button.btn-confirmar').textContent).toBe('CONFIRMAR PAGAMENTO VIA PIX');
    expect(card.textContent.replace(/\s+/g, ' ')).toMatch(/Total com desconto: R\$\s?189,99/);
  });

  it('PIX: confirmar troca o card pelo pedido pago com a chave digital', async () => {
    const dom = criarPagina();
    const { window } = dom;
    const container = window.document.getElementById('chat-messages');
    const aoConfirmarPix = jest.fn(async () => ({
      status: 'CONFIRMED', emailStatus: 'simulated_or_failed',
      chaves: [{ item: "Baldur's Gate 3", chaveAtivacao: 'ABCD-EFGH-IJKL' }],
    }));
    const card = window.criarCardPedido(aguardando({ metodo: 'pix' }), { aoConfirmarPix });
    container.appendChild(card);
    card.querySelector('button.btn-confirmar').click();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(aoConfirmarPix).toHaveBeenCalledTimes(1);
    const novo = container.querySelector('.chat-pedido-card');
    expect(novo.textContent).toContain('pago e confirmado');
    expect(novo.querySelector('code').textContent).toBe('ABCD-EFGH-IJKL');
  });

  it('PIX físico pago mostra o resumo do envio', async () => {
    const { window } = criarPagina();
    const container = window.document.getElementById('chat-messages');
    const card = window.criarCardPedido(
      aguardando({ metodo: 'pix', tipo: 'fisica', destinatario: 'Maria', endereco: 'Rua X, 1, Centro, SP/SP, CEP 01234-567' }),
      { aoConfirmarPix: async () => ({ status: 'CONFIRMED' }) },
    );
    container.appendChild(card);
    card.querySelector('button.btn-confirmar').click();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    const texto = container.querySelector('.chat-pedido-card').textContent;
    expect(texto).toContain('CEP 01234-567');
    expect(texto).toContain('confirmado para o endereço acima');
  });

  it('confirmarPagamentoPix: POST /orders/{id}/pagamento só com o método e espera o CONFIRMED', async () => {
    const { window } = criarPagina();
    const chamadas = [];
    let consultas = 0;
    const fetchImpl = async (url, opts = {}) => {
      chamadas.push({ url, opts });
      if (url.endsWith('/pagamento')) return respostaJson(202, { status: 'PENDING' });
      consultas += 1;
      return respostaJson(200, { orderId: PEDIDO_ID, status: consultas >= 2 ? 'CONFIRMED' : 'PENDING', chaves: [] });
    };
    const pedido = await window.confirmarPagamentoPix({ apiUrl: 'https://api.test', token: 'jwt', orderId: PEDIDO_ID, fetchImpl, esperar: async () => {} });
    expect(pedido.status).toBe('CONFIRMED');
    expect(chamadas[0].url).toBe(`https://api.test/orders/${PEDIDO_ID}/pagamento`);
    expect(JSON.parse(chamadas[0].opts.body)).toEqual({ metodoPagamento: 'pix' });
    expect(chamadas[0].opts.headers.Authorization).toBe('Bearer jwt');
    await expect(window.confirmarPagamentoPix({ apiUrl: 'x', token: 't', orderId: '../x', fetchImpl })).rejects.toThrow('Pedido inválido.');
  });
});

describe('checkout.html?pedido= (pagamento-pedido.js)', () => {
  const carregar = () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://loja.test/checkout.html', runScripts: 'outside-only', virtualConsole: new VirtualConsole() });
    new vm.Script(ler('pagamento-pedido.js'), { filename: 'pagamento-pedido.js' }).runInContext(dom.getInternalVMContext());
    return dom.window;
  };

  it('lê o id da URL ou do sessionStorage e rejeita valor adulterado', () => {
    const window = carregar();
    expect(window.obterIdPedidoPendente(`?pedido=${PEDIDO_ID.toUpperCase()}`, window.sessionStorage)).toBe(PEDIDO_ID);
    expect(window.obterIdPedidoPendente('?pedido=<script>', window.sessionStorage)).toBeNull();
    window.sessionStorage.setItem('pedidoAguardandoPagamento', PEDIDO_ID);
    expect(window.obterIdPedidoPendente('', window.sessionStorage)).toBe(PEDIDO_ID);
  });

  it('valida o cartão fictício só no navegador', () => {
    const window = carregar();
    const ok = { nome: 'Aragorn', numero: '4111 1111 1111 1111', validade: '12/30', cvv: '123' };
    expect(window.validarCartaoFicticio(ok)).toBe('');
    expect(window.validarCartaoFicticio({ ...ok, numero: '123' })).toMatch(/13 a 19/);
    expect(window.validarCartaoFicticio({ ...ok, validade: '13/30' })).toMatch(/MM\/AA/);
    expect(window.validarCartaoFicticio({ ...ok, cvv: '12' })).toMatch(/CVV/);
    expect(window.validarCartaoFicticio({ ...ok, nome: '' })).toMatch(/nome/);
  });

  it('o pagamento envia só { metodoPagamento } e descarta os campos do cartão', () => {
    const fonte = ler('pagamento-pedido.js');
    expect(fonte).toMatch(/body: JSON\.stringify\(\{ metodoPagamento: pedido\.metodoPagamento \}\)/);
    expect(fonte).toMatch(/descartarDadosCartao\(\);/);
    const checkout = ler('checkout.html');
    expect(checkout).toContain('<script src="pagamento-pedido.js"></script>');
    expect(checkout).toMatch(/iniciarPagamentoPedido\(\)\) return;/);
    expect(checkout).toMatch(/pedidoPendenteAtivo\(\)\) \{\s*return pagarPedidoPendente\(event\);/);
  });

  it('logout limpa o pedido pendente da aba', () => {
    expect(ler('auth.js')).toMatch(/CHAVES_SESSAO_LOGOUT = \[[^\]]*'pedidoAguardandoPagamento'/);
  });
});

describe('criarCardPedido', () => {
  it('digital: número, total em reais e chaves', () => {
    const { window } = criarPagina();
    const card = window.criarCardPedido({
      numero: 'ABCD1234', tipo: 'digital', produto: "Baldur's Gate 3", totalFinal: 189.99, status: 'CONFIRMED',
      metodo_pagamento: 'PIX (5% de desconto)', emailStatus: 'sent',
      chaves: [{ item: "Baldur's Gate 3", chave: 'AAAA-BBBB-CCCC' }],
    });
    const texto = card.textContent.replace(/\s+/g, ' ');
    expect(texto).toContain('Pedido #ABCD1234 pago e confirmado');
    expect(texto).toContain('Mídia digital');
    expect(texto).toMatch(/R\$\s?189,99/);
    expect(card.querySelector('code').textContent).toBe('AAAA-BBBB-CCCC');
    expect(texto).not.toContain('pode não chegar');
  });

  it('físico: destinatário e endereço, aviso quando o e-mail não saiu', () => {
    const { window } = criarPagina();
    const card = window.criarCardPedido({
      numero: 'X1', tipo: 'fisica', produto: 'Elden Ring', totalFinal: 274.5, emailStatus: 'simulated_or_failed',
      destinatario: 'Maria Silva', endereco: 'Rua das Flores, 123, Centro, São Paulo/SP, CEP 01234-567', email: 'm@x.com',
    });
    const texto = card.textContent;
    expect(texto).toContain('Mídia física');
    expect(texto).toContain('Maria Silva');
    expect(texto).toContain('CEP 01234-567');
    expect(texto).toContain('m@x.com pode não chegar');
    expect(card.querySelector('code')).toBeNull();
  });

  it('não interpreta HTML vindo do servidor (XSS)', () => {
    const { window } = criarPagina();
    const xss = '<img src=x onerror="window.pwned=1">';
    const card = window.criarCardPedido({ tipo: 'digital', numero: xss, produto: xss, chaves: [{ item: xss, chave: xss }] });
    expect(card.querySelector('img')).toBeNull();
    expect(card.textContent).toContain(xss);
    expect(window.pwned).toBeUndefined();
  });
});

describe('index.html — sendChatMessage (código real)', () => {
  const montar = ({ config, usuario, fetchImpl }) => {
    const dom = criarPagina({ comSendChat: true });
    const { window } = dom;
    window.carregarConfig = async () => config;
    window.obterUsuarioLogado = () => usuario;
    window.fetch = jest.fn(fetchImpl);
    return window;
  };
  const enviar = async (window, texto) => {
    window.document.getElementById('chat-input').value = texto;
    await window.sendChatMessage();
  };

  it('número de cartão digitado no chat não é enviado nem exibido', async () => {
    const window = montar({
      config: { apiUrl: 'https://api.test', agentEnabled: true },
      usuario: { token: 'jwt', email: 'u@x.com' },
      fetchImpl: async () => respostaJson(200, { response: 'x' }),
    });
    await enviar(window, 'meu cartão é 4111 1111 1111 1111');
    expect(window.fetch).not.toHaveBeenCalled();
    expect(window.mensagens.map((m) => m.text)).toEqual([constante(window, 'MSG_CARTAO_BLOQUEADO')]);
    expect(window.document.getElementById('chat-input').value).toBe('');
  });

  it('logado + agente publicado: usa POST /agent e mostra o card do pedido', async () => {
    const pedido = { numero: 'ABCD1234', tipo: 'digital', produto: 'BG3', totalFinal: 189.99, chaves: [], status: 'CONFIRMED' };
    const window = montar({
      config: { apiUrl: 'https://api.test', agentEnabled: true },
      usuario: { token: 'jwt', email: 'u@x.com' },
      fetchImpl: async () => respostaJson(200, { response: 'Pedido criado!', order: pedido, sources: [{ id: 3, nome: 'BG3' }] }),
    });
    await enviar(window, 'confirmo');
    expect(window.fetch.mock.calls[0][0]).toBe('https://api.test/agent');
    expect(window.fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer jwt');
    expect(window.mensagens.map((m) => m.text)).toEqual(['confirmo', 'Pedido criado!']);
    expect(window.document.querySelector('.chat-pedido-card').textContent).toContain('Pedido #ABCD1234');
    expect(window.fontes).toHaveLength(1);
  });

  it('sem login: continua no /chat e mostra a dica de login uma vez', async () => {
    const window = montar({
      config: { apiUrl: 'https://api.test', agentEnabled: true },
      usuario: null,
      fetchImpl: async () => respostaJson(200, { response: 'Resposta RAG', sources: [] }),
    });
    await enviar(window, 'oi');
    await enviar(window, 'de novo');
    expect(window.fetch.mock.calls.map((c) => c[0])).toEqual(['https://api.test/chat', 'https://api.test/chat']);
    const dicas = window.mensagens.filter((m) => m.text === constante(window, 'MSG_DICA_LOGIN'));
    expect(dicas).toHaveLength(1);
  });

  it('stack sem agente: /chat e nenhuma dica', async () => {
    const window = montar({
      config: { apiUrl: 'https://api.test' },
      usuario: { token: 'jwt', email: 'u@x.com' },
      fetchImpl: async () => respostaJson(200, { response: 'Resposta RAG', sources: [] }),
    });
    await enviar(window, 'oi');
    expect(window.fetch.mock.calls[0][0]).toBe('https://api.test/chat');
    expect(window.mensagens.map((m) => m.text)).toEqual(['oi', 'Resposta RAG']);
  });

  it('erro do agente aparece no chat com a mensagem pronta', async () => {
    const window = montar({
      config: { apiUrl: 'https://api.test', agentEnabled: true },
      usuario: { token: 'jwt', email: 'u@x.com' },
      fetchImpl: async () => respostaJson(401, {}),
    });
    await enviar(window, 'comprar');
    expect(window.mensagens[1].text).toBe(constante(window, 'MSG_AGENTE_SESSAO'));
  });
});
