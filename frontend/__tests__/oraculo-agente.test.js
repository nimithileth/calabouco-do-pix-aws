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

describe('criarCardPedido', () => {
  it('digital: número, total em reais e chaves', () => {
    const { window } = criarPagina();
    const card = window.criarCardPedido({
      numero: 'ABCD1234', tipo: 'digital', produto: "Baldur's Gate 3", totalFinal: 189.99,
      metodo_pagamento: 'PIX (5% de desconto)', emailStatus: 'sent',
      chaves: [{ item: "Baldur's Gate 3", chave: 'AAAA-BBBB-CCCC' }],
    });
    const texto = card.textContent.replace(/\s+/g, ' ');
    expect(texto).toContain('Pedido #ABCD1234 criado');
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

  it('logado + agente publicado: usa POST /agent e mostra o card do pedido', async () => {
    const pedido = { numero: 'ABCD1234', tipo: 'digital', produto: 'BG3', totalFinal: 189.99, chaves: [] };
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
