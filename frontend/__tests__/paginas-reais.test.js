/**
 * @jest-environment node
 *
 * Testes das páginas e scripts REAIS (não cópias de funções).
 * (Ambiente "node": cada teste cria o próprio JSDOM; o ambiente jsdom do Jest não expõe
 * TextEncoder, que o pacote jsdom exige.)
 *
 * Carrega login.html, index.html, carrinho.html, auth.js, app.js e dungeon-extras.js do disco,
 * em jsdom, e exercita o comportamento que importa:
 *  - login: destino do redirect só pode ser página interna (open redirect / javascript:)
 *  - busca: resultado do /search vira o produto completo do catálogo (WoW com tipo/planos)
 *  - carrinho: sem cupom fantasma (total = subtotal, mesmo com chave antiga no localStorage)
 *  - sessão: token EXPIRADO preserva o carrinho; sem token (logout) limpa
 *  - metadados: jogo sem cadastro mostra "Sem nota", não uma nota/fonte inventadas
 */

'use strict';

const { readFileSync } = require('fs');
const { join } = require('path');
const vm = require('vm');
const { JSDOM, VirtualConsole } = require('jsdom');

const FRONTEND_DIR = join(__dirname, '..');
const ler = (arquivo) => readFileSync(join(FRONTEND_DIR, arquivo), 'utf-8');

// ─── Helpers ──────────────────────────────────────────────────────────────────

const b64url = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64')
  .replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const jwt = (payload) => `${b64url({ alg: 'none' })}.${b64url(payload)}.assinatura`;
const agora = () => Math.floor(Date.now() / 1000);
const tokenValido = () => jwt({ exp: agora() + 3600, email: 'u@x.com' });
const tokenExpirado = () => jwt({ exp: agora() - 60, email: 'u@x.com' });

const CARRINHO = JSON.stringify([{ id: 1, nome: 'Elden Ring', preco: 100, quantidade: 2 }]);

/** Monta uma página jsdom e executa os scripts reais na ordem dada (como o navegador faria). */
function criarPagina({ html, scripts = [], storage = {}, url = 'https://loja.test/index.html' }) {
  const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`, {
    url,
    runScripts: 'outside-only',
    virtualConsole: new VirtualConsole(), // não vaza console.error das páginas para o Jest
    beforeParse(window) {
      Object.entries(storage).forEach(([k, v]) => window.localStorage.setItem(k, v));
    },
  });
  const ctx = dom.getInternalVMContext();
  scripts.forEach((arquivo) => new vm.Script(ler(arquivo), { filename: arquivo }).runInContext(ctx));
  return dom;
}

async function dispararDOMContentLoaded(dom) {
  dom.window.document.dispatchEvent(new dom.window.Event('DOMContentLoaded'));
  await new Promise((r) => setTimeout(r, 25)); // deixa os handlers async terminarem
}

const normalizar = (s) => String(s).replace(/\s+/g, ' ').trim(); // NBSP do toLocaleString → espaço

// ─── 1) login.html: open redirect ─────────────────────────────────────────────

describe('login.html — destino do redirect pós-login', () => {
  // Extrai e executa o trecho REAL que decide o destino.
  const trecho = ler('login.html').match(/const dest = [\s\S]*?window\.location\.href = [^;]+;/);

  function destinoPara(redirect) {
    const window = { location: { href: '' } };
    const params = { get: (k) => (k === 'redirect' ? redirect : null) };
    new Function('params', 'window', trecho[0])(params, window);
    return window.location.href;
  }

  it('o trecho de validação existe em login.html', () => {
    expect(trecho).not.toBeNull();
  });

  it.each(['checkout.html', 'perfil.html', 'carrinho.html', 'produto.html', 'CHECKOUT.HTML'])(
    'aceita página interna: %s', (r) => {
      expect(destinoPara(r)).toBe(r);
    },
  );

  it.each([
    ['URL absoluta', 'https://evil.com'],
    ['protocolo relativo', '//evil.com'],
    ['javascript:', "javascript:alert(localStorage.getItem('cognitoIdToken'))"],
    ['data:', 'data:text/html,<script>alert(1)</script>'],
    ['com query string', 'checkout.html?x=1'],
    ['subindo diretório', '../checkout.html'],
    ['com caminho', '/checkout.html'],
    ['com espaço', 'a b.html'],
    ['sem extensão', 'checkout'],
    ['vazio', ''],
    ['ausente (null)', null],
  ])('rejeita %s e cai em index.html', (_rotulo, r) => {
    expect(destinoPara(r)).toBe('index.html');
  });
});

// ─── 2a) index.html: resultados da busca viram o produto completo ─────────────

describe('index.html — mapeamento dos resultados de /search', () => {
  const html = ler('index.html');
  const trecho = html.match(/const mapped = data\.results\.map\(r => \{[\s\S]*?\n\s*\}\);/);

  const WOW = {
    id: 19, nome: 'World of Warcraft', tipo: 'assinatura', categoria: 'MMORPG',
    planos: [{ id: 'wow-1m', label: '1 mês', preco: 54.9 }, { id: 'wow-3m', label: '3 meses', preco: 153.71 }],
  };
  const TYRANNY = { id: 14, nome: 'Tyranny', preco: 59.9, categoria: 'RPG' };

  function mapear(results, produtosGlobais) {
    return new Function('data', 'produtosGlobais', `${trecho[0]}\nreturn mapped;`)({ results }, produtosGlobais);
  }

  it('o trecho de mapeamento existe e não usa mais "preco: r.preco || 0"', () => {
    expect(trecho).not.toBeNull();
    expect(html).not.toContain('preco: r.preco || 0');
  });

  it('o WoW (que o /search devolve sem tipo/planos/preco) vira o objeto completo do catálogo', () => {
    const [item] = mapear([{ id: 19, nome: 'World of Warcraft', descricao: '…', preco: undefined }], [TYRANNY, WOW]);

    expect(item).toBe(WOW);
    expect(item.tipo).toBe('assinatura');
    expect(item.planos).toHaveLength(2);
    expect(item.preco).toBeUndefined(); // nada de preco: 0 → renderizarVitrine usa planos[0].preco
  });

  it('preserva a ordem de relevância devolvida pelo /search', () => {
    const itens = mapear([{ id: 19 }, { id: 14 }], [TYRANNY, WOW]);
    expect(itens.map((p) => p.id)).toEqual([19, 14]);
  });

  it('id que não existe no catálogo local mantém o resultado original (não quebra)', () => {
    const r = { id: 999, nome: 'Desconhecido', preco: 10 };
    expect(mapear([r], [TYRANNY, WOW])[0]).toBe(r);
  });
});

// ─── 4) carrinho.html: sem cupom fantasma ─────────────────────────────────────

describe('carrinho.html — sem cupom MASMORRA10', () => {
  function abrirCarrinho(storage) {
    return new JSDOM(ler('carrinho.html'), {
      url: 'https://loja.test/carrinho.html',
      runScripts: 'dangerously', // roda o script inline; <script src> externo não é baixado
      virtualConsole: new VirtualConsole(),
      beforeParse(window) {
        Object.entries(storage).forEach(([k, v]) => window.localStorage.setItem(k, v));
      },
    });
  }
  const texto = (dom, id) => normalizar(dom.window.document.getElementById(id).textContent);

  it('o HTML não tem mais campo de cupom, linha de desconto nem menção a MASMORRA10', () => {
    const html = ler('carrinho.html');
    expect(html).not.toMatch(/MASMORRA10/);
    expect(html).not.toContain('input-cupom');
    expect(html).not.toContain('btn-aplicar-cupom');
    expect(html).not.toContain('linha-desconto-cupom');
    expect(html).not.toContain('calabouco_cupom');
    expect(html).not.toContain('cupom-box');
  });

  it('subtotal e total são iguais, mesmo com a chave antiga calabouco_cupom=MASMORRA10 no storage', () => {
    const dom = abrirCarrinho({
      carrinhoCompras: JSON.stringify([
        { id: 1, nome: 'Elden Ring', preco: 100, quantidade: 2 },
        { id: 2, nome: 'Tyranny', preco: 50 },
      ]),
      calabouco_cupom: 'MASMORRA10',
    });

    expect(texto(dom, 'resumo-subtotal')).toBe('R$ 250,00');
    expect(texto(dom, 'resumo-total-final')).toBe('R$ 250,00'); // antes: R$ 225,00 (-10% fantasma)
    expect(dom.window.document.getElementById('input-cupom')).toBeNull();
  });

  it('os botões +/- continuam funcionando e o total acompanha, sem desconto', () => {
    const dom = abrirCarrinho({ carrinhoCompras: CARRINHO });
    expect(texto(dom, 'resumo-total-final')).toBe('R$ 200,00');

    dom.window.document.querySelector('button[data-acao="mais"]').click();

    expect(texto(dom, 'resumo-subtotal')).toBe('R$ 300,00');
    expect(texto(dom, 'resumo-total-final')).toBe('R$ 300,00');
  });

  const salvo = (dom) => JSON.parse(dom.window.localStorage.getItem('carrinhoCompras'));

  it('"+" grava UM objeto com quantidade, sem duplicar cópias no localStorage', () => {
    const dom = abrirCarrinho({ carrinhoCompras: CARRINHO });
    dom.window.document.querySelector('button[data-acao="mais"]').click();
    expect(salvo(dom)).toEqual([{ id: 1, nome: 'Elden Ring', preco: 100, quantidade: 3 }]);
  });

  it('"-" decrementa a quantidade e, ao chegar a zero, tira o item', () => {
    const dom = abrirCarrinho({ carrinhoCompras: CARRINHO });
    dom.window.document.querySelector('button[data-acao="menos"]').click();
    expect(salvo(dom)).toEqual([{ id: 1, nome: 'Elden Ring', preco: 100, quantidade: 1 }]);
    dom.window.document.querySelector('button[data-acao="menos"]').click();
    expect(salvo(dom)).toEqual([]);
  });

  it('cópias antigas repetidas no storage são consolidadas num objeto só ao clicar', () => {
    const copia = { id: 2, nome: 'Tyranny', preco: 50 };
    const dom = abrirCarrinho({ carrinhoCompras: JSON.stringify([copia, copia]) });
    dom.window.document.querySelector('button[data-acao="mais"]').click();
    expect(salvo(dom)).toEqual([{ ...copia, quantidade: 3 }]);
    expect(texto(dom, 'resumo-total-final')).toBe('R$ 150,00');
  });

  it('carrinho vazio renderiza sem erro: totais zerados e botão de checkout desabilitado', () => {
    const dom = abrirCarrinho({});

    expect(texto(dom, 'resumo-subtotal')).toBe('R$ 0,00');
    expect(texto(dom, 'resumo-total-final')).toBe('R$ 0,00');
    expect(dom.window.document.getElementById('btn-ir-checkout').disabled).toBe(true);
  });
});

// ─── 6) sessão expirada não pode apagar o carrinho ────────────────────────────

describe('index.html + app.js — widget do Oráculo some com o carrinho lateral aberto (código real)', () => {
  // Trecho real do chat em index.html (estado + toggleChat + fecharChat).
  const trechoChat = ler('index.html').match(/let chatOpen = false;[\s\S]*?(?=\n\s*function chatSuggest)/);
  // Regra real do style.css que esconde o widget.
  const regraCss = ler('style.css').match(/body\.carrinho-aberto #chat-widget \{[^}]*\}/);

  function montar() {
    const dom = criarPagina({
      html: `
        <style>${regraCss ? regraCss[0] : ''}</style>
        <div class="overlay" id="overlay"></div>
        <div class="carrinho-lateral" id="carrinho-lateral"></div>
        <div id="chat-widget" style="position:fixed;bottom:24px;right:24px;z-index:9999;">
          <button id="chat-toggle">Pergunte ao Oráculo</button>
          <div id="chat-box" style="display:none;"><input id="chat-input"></div>
        </div>`,
      scripts: ['auth.js', 'app.js'],
    });
    new vm.Script(trechoChat[0], { filename: 'index.html#chat' }).runInContext(dom.getInternalVMContext());
    const doc = dom.window.document;
    const widgetVisivel = () => dom.window.getComputedStyle(doc.getElementById('chat-widget')).display !== 'none';
    return { dom, doc, widgetVisivel };
  }

  it('os trechos de index.html e style.css existem', () => {
    expect(trechoChat).not.toBeNull();
    expect(trechoChat[0]).toContain('function fecharChat()');
    expect(regraCss[0]).toContain('display: none');
  });

  it('abrir o carrinho esconde o widget; fechar devolve o botão', () => {
    const { dom, doc, widgetVisivel } = montar();
    expect(widgetVisivel()).toBe(true);

    dom.window.eval('toggleCarrinho()');
    expect(doc.body.classList.contains('carrinho-aberto')).toBe(true);
    expect(widgetVisivel()).toBe(false);

    dom.window.eval('toggleCarrinho()');
    expect(doc.body.classList.contains('carrinho-aberto')).toBe(false);
    expect(widgetVisivel()).toBe(true);
  });

  it('abrirCarrinho() (ao adicionar item) também esconde o widget', () => {
    const { dom, doc, widgetVisivel } = montar();
    dom.window.eval('abrirCarrinho()');
    expect(doc.body.classList.contains('carrinho-aberto')).toBe(true);
    expect(widgetVisivel()).toBe(false);
  });

  it('com o chat aberto, abrir o carrinho fecha a janela; ao fechar o carrinho só o botão volta', () => {
    const { dom, doc } = montar();
    dom.window.eval('toggleChat()');
    expect(doc.getElementById('chat-box').style.display).toBe('flex');

    dom.window.eval('toggleCarrinho()');
    expect(doc.getElementById('chat-box').style.display).toBe('none');

    dom.window.eval('toggleCarrinho()');
    expect(doc.getElementById('chat-box').style.display).toBe('none');
    dom.window.eval('toggleChat()'); // estado consistente: um clique reabre
    expect(doc.getElementById('chat-box').style.display).toBe('flex');
  });

  it('em página sem chat (fecharChat inexistente) o carrinho abre sem erro', () => {
    const dom = criarPagina({
      html: '<div id="overlay"></div><div id="carrinho-lateral"></div>',
      scripts: ['auth.js', 'app.js'],
    });
    expect(() => dom.window.eval('toggleCarrinho()')).not.toThrow();
    expect(dom.window.document.body.classList.contains('carrinho-aberto')).toBe(true);
  });
});

describe('auth.js — atualizarHeaderAuth não interpreta o e-mail como HTML (código real)', () => {
  const PAYLOAD = '<img src=x onerror="window.__xss=1">@x.com';

  function header(email) {
    const dom = criarPagina({
      html: '<div id="auth-header-slot"></div>',
      scripts: ['auth.js'],
      storage: { cognitoIdToken: tokenValido(), cognitoUserEmail: email },
    });
    dom.window.eval('atualizarHeaderAuth()');
    return { dom, slot: dom.window.document.getElementById('auth-header-slot') };
  }

  it('e-mail adulterado no localStorage aparece como texto, sem criar elementos', () => {
    const { dom, slot } = header(PAYLOAD);
    expect(slot.querySelector('img')).toBeNull();
    expect(slot.textContent).toContain(PAYLOAD);
    expect(dom.window.__xss).toBeUndefined();
  });

  it('e-mail normal continua aparecendo, com o botão Sair ligado a sairDaConta', () => {
    const { dom, slot } = header('u@x.com');
    expect(slot.querySelector('span').textContent).toBe('🧙 u@x.com');
    const btn = slot.querySelector('button');
    expect(btn.textContent).toBe('Sair');
    dom.window.eval('window.sairDaConta = undefined'); // não deve importar: listener já ligado
    let chamou = false;
    dom.window.limparSessaoECarrinho = () => { chamou = true; };
    try { btn.click(); } catch { /* navegação não implementada no jsdom */ }
    expect(chamou).toBe(true);
  });

  it('sem sessão mostra o link de login', () => {
    const dom = criarPagina({ html: '<div id="auth-header-slot"></div>', scripts: ['auth.js'] });
    dom.window.eval('atualizarHeaderAuth()');
    expect(dom.window.document.querySelector('#auth-header-slot a').getAttribute('href')).toBe('login.html');
  });
});

describe('auth.js — obterUsuarioLogado (código real)', () => {
  function obter(storage) {
    const dom = criarPagina({ html: '', scripts: ['auth.js'], storage });
    return { dom, user: dom.window.eval('obterUsuarioLogado()') };
  }

  it('token válido + e-mail → devolve { token, email }', () => {
    const token = tokenValido();
    const { user } = obter({ cognitoIdToken: token, cognitoUserEmail: 'u@x.com' });
    expect(user.token).toBe(token);
    expect(user.email).toBe('u@x.com');
  });

  it('sem token ou sem e-mail → null', () => {
    expect(obter({ cognitoUserEmail: 'u@x.com' }).user).toBeNull();
    expect(obter({ cognitoIdToken: tokenValido() }).user).toBeNull();
  });

  it('token EXPIRADO → null, mas token, e-mail e carrinho continuam no storage', () => {
    const { dom, user } = obter({
      cognitoIdToken: tokenExpirado(), cognitoUserEmail: 'u@x.com', carrinhoCompras: CARRINHO,
    });

    expect(user).toBeNull();
    const ls = dom.window.localStorage;
    expect(ls.getItem('cognitoIdToken')).not.toBeNull(); // é o que distingue "expirou" de "logout"
    expect(ls.getItem('cognitoUserEmail')).toBe('u@x.com');
    expect(ls.getItem('carrinhoCompras')).toBe(CARRINHO);
  });

  it.each([
    ['sem pontos', 'abc'],
    ['payload com caracteres inválidos', 'a.%%%.c'],
    ['payload que não é JSON', `a.${Buffer.from('nao-json').toString('base64')}.c`],
  ])('token malformado (%s) → null e remove só as credenciais, nunca o carrinho', (_rotulo, token) => {
    const { dom, user } = obter({ cognitoIdToken: token, cognitoUserEmail: 'u@x.com', carrinhoCompras: CARRINHO });

    expect(user).toBeNull();
    const ls = dom.window.localStorage;
    expect(ls.getItem('cognitoIdToken')).toBeNull();
    expect(ls.getItem('cognitoUserEmail')).toBeNull();
    expect(ls.getItem('carrinhoCompras')).toBe(CARRINHO);
  });

  it('limparSessaoECarrinho (logout explícito) remove token E carrinho', () => {
    const { dom } = obter({ cognitoIdToken: tokenValido(), cognitoUserEmail: 'u@x.com', carrinhoCompras: CARRINHO });

    dom.window.eval('limparSessaoECarrinho()');

    const ls = dom.window.localStorage;
    expect(ls.getItem('cognitoIdToken')).toBeNull();
    expect(ls.getItem('cognitoUserEmail')).toBeNull();
    expect(ls.getItem('carrinhoCompras')).toBeNull();
  });
});

describe('páginas reais (auth.js + app.js + dungeon-extras.js) — carrinho × sessão', () => {
  const HTML = '<header><div class="header-actions"></div></header><main class="container"></main>';

  async function carregar(storage) {
    const dom = criarPagina({ html: HTML, scripts: ['auth.js', 'app.js', 'dungeon-extras.js'], storage });
    await dispararDOMContentLoaded(dom);
    return dom.window.localStorage;
  }

  it('token EXPIRADO: o carrinho salvo sobrevive ao carregamento da página', async () => {
    const ls = await carregar({
      cognitoIdToken: tokenExpirado(), cognitoUserEmail: 'u@x.com', carrinhoCompras: CARRINHO,
    });

    expect(ls.getItem('carrinhoCompras')).toBe(CARRINHO);
  });

  it('SEM token (logout / nunca logou): o carrinho é limpo', async () => {
    const ls = await carregar({ carrinhoCompras: CARRINHO });

    expect(ls.getItem('carrinhoCompras')).toBeNull();
  });

  it('token válido: o carrinho é mantido', async () => {
    const ls = await carregar({
      cognitoIdToken: tokenValido(), cognitoUserEmail: 'u@x.com', carrinhoCompras: CARRINHO,
    });

    expect(ls.getItem('carrinhoCompras')).toBe(CARRINHO);
  });

  it('ao logar de novo depois de expirar, o carrinho de antes ainda está lá', async () => {
    const dom = criarPagina({
      html: HTML, scripts: ['auth.js', 'app.js', 'dungeon-extras.js'],
      storage: { cognitoIdToken: tokenExpirado(), cognitoUserEmail: 'u@x.com', carrinhoCompras: CARRINHO },
    });
    await dispararDOMContentLoaded(dom);

    // login (o que logarUsuario faz: grava o novo token) e nova leitura do carrinho
    dom.window.localStorage.setItem('cognitoIdToken', tokenValido());
    expect(dom.window.eval('obterUsuarioLogado()')).not.toBeNull();
    expect(JSON.parse(dom.window.localStorage.getItem('carrinhoCompras'))).toHaveLength(1);
  });
});

// ─── 9) dungeon-extras.js: fallback de metadados sem nota inventada ───────────

describe('dungeon-extras.js — metadados de crítica e fallback para jogo sem cadastro', () => {
  const card = (nome) => `
    <div class="produto"><a href="produto.html?id=1"></a><h3>${nome}</h3>
      <p class="preco">R$ 10,00</p><button class="btn-add">Adicionar</button></div>`;

  // Página de vitrine com um card por nome; devolve o DOM para inspecionar texto e classes
  async function paginaVitrine(...nomes) {
    const dom = criarPagina({
      html: `<header><div class="header-actions"></div></header>
             <main class="container"><div class="busca-container"></div>
             <div id="vitrine">${nomes.map(card).join('')}</div></main>`,
      scripts: ['dungeon-extras.js'],
    });
    await dispararDOMContentLoaded(dom);
    return dom;
  }
  const textosDosCards = (dom) =>
    [...dom.window.document.querySelectorAll('.produto')].map((c) => normalizar(c.textContent));
  async function renderizarVitrine(...nomes) {
    return textosDosCards(await paginaVitrine(...nomes));
  }

  // Página de produto (PDP): devolve o texto do bloco de metadados e a lista de prêmios
  async function paginaPDP(titulo) {
    const dom = criarPagina({
      html: `<header><div class="header-actions"></div></header>
             <main class="container"><div id="detalhe-produto"><div class="pdp-info">
             <h2>${titulo}</h2><div class="preco">R$ 10,00</div></div></div></main>`,
      scripts: ['dungeon-extras.js'],
    });
    await dispararDOMContentLoaded(dom);
    const doc = dom.window.document;
    return {
      dom,
      meta: normalizar(doc.querySelector('.steam-meta-box').textContent),
      premios: [...doc.querySelectorAll('.premios-pdp-lista li')].map((li) => normalizar(li.textContent)),
    };
  }

  // Título que NÃO existe em METADADOS_JOGOS: é ele que exercita o fallback
  const SEM_CADASTRO = 'Jogo Sem Cadastro';

  it('jogo sem cadastro mostra "Sem nota", sem nota 85 nem "null"', async () => {
    const [semCadastro] = await renderizarVitrine(SEM_CADASTRO);

    expect(semCadastro).toContain('Sem nota');
    expect(semCadastro).not.toMatch(/Nota\s*85/);
    expect(semCadastro).not.toContain('null');
  });

  it('Skyrim tem entrada própria: nota 74 (Special Edition no PC), 2011, Bethesda; não cai no fallback', async () => {
    const dom = await paginaVitrine('The Elder Scrolls V: Skyrim');
    const [skyrim] = textosDosCards(dom);

    expect(skyrim).toContain('Nota 74/100');
    expect(skyrim).toContain('2011');
    expect(skyrim).toContain('Bethesda Game Studios');
    expect(skyrim).toContain('+17 (ESRB M / Mature)');
    expect(skyrim).not.toContain('Sem nota');
    expect(skyrim).not.toContain('Estúdio Independente');
    expect(dom.window.document.querySelector('.metacritic-pill').classList.contains('amarela')).toBe(true);
  });

  it('Oblivion Remastered tem entrada própria: nota 80, lançamento em 2025, Virtuos + Bethesda', async () => {
    const dom = await paginaVitrine('The Elder Scrolls IV: Oblivion Remastered');
    const [oblivion] = textosDosCards(dom);

    expect(oblivion).toContain('Nota 80/100');
    expect(oblivion).toContain('2025');
    expect(oblivion).toContain('Virtuos / Bethesda Game Studios');
    expect(oblivion).toContain('+17 (ESRB M / Mature)');
    expect(oblivion).not.toContain('Sem nota');
    expect(oblivion).not.toContain('Estúdio Independente');
  });

  it('PDP do Skyrim: nota da Special Edition com o 94 do original na fonte, data e prêmios reais', async () => {
    const { meta, premios } = await paginaPDP('The Elder Scrolls V: Skyrim');

    expect(meta).toContain('74/100');
    expect(meta).toContain('Special Edition');
    expect(meta).toContain('94 no original de 2011');
    expect(meta).toContain('Avaliações Mistas ou Médias');
    expect(meta).toContain('11/nov./2011');
    expect(meta).toContain('Bethesda Softworks');
    expect(premios.join(' | ')).toContain('Jogo do Ano (Spike Video Game Awards 2011)');
    expect(meta).not.toContain('Catálogo Calabouço do Pix');
  });

  it('PDP do Oblivion Remastered: nota 80, data 22/abr./2025 e o prêmio de Melhor Remake/Remaster', async () => {
    const { meta, premios } = await paginaPDP('The Elder Scrolls IV: Oblivion Remastered');

    expect(meta).toContain('80/100');
    expect(meta).toContain('Metacritic (PC)');
    expect(meta).toContain('Geralmente Favorável');
    expect(meta).toContain('22/abr./2025');
    expect(meta).toContain('Virtuos / Bethesda Game Studios');
    expect(meta).toContain('Bethesda Softworks');
    expect(premios).toEqual(['Melhor Remake/Remaster (Golden Joystick Awards 2025)']);
  });

  it('NENHUM dos produtos do catálogo real (scripts/products.json) cai no fallback "Sem nota"', async () => {
    const nomes = JSON.parse(readFileSync(join(__dirname, '../../scripts/products.json'), 'utf-8')).map((p) => p.nome);
    const textos = await renderizarVitrine(...nomes);

    expect(textos).toHaveLength(nomes.length);
    const semMetadados = nomes.filter((_, i) => textos[i].includes('Sem nota'));
    expect(semMetadados).toEqual([]); // se um jogo novo entrar no catálogo sem entrada, este teste acusa
  });

  it('jogo cadastrado continua com a nota real (Dragon Age: Inquisition = 85 no Metacritic PC)', async () => {
    const [dai] = await renderizarVitrine('Dragon Age: Inquisition');

    expect(dai).toContain('Nota 85/100');
    expect(dai).not.toContain('Sem nota');
  });

  it('página do produto (PDP) sem cadastro: mostra a fonte do catálogo e não exibe "x/100"', async () => {
    const { dom, meta } = await paginaPDP(SEM_CADASTRO);

    expect(meta).toContain('Catálogo Calabouço do Pix');
    expect(meta).toContain('Sem nota');
    expect(meta).not.toContain('/100');
    expect(meta).not.toContain('null');
    expect(dom.window.document.querySelector('.meta-nota-destaque')).toBeNull();
  });

  it('o fallback antigo (nota 85 / "Metacritic (PC)" / selo "Geralmente Favorável") não existe mais', () => {
    const fonte = ler('dungeon-extras.js');
    const iniFallback = fonte.indexOf('function obterMetadadosJogo');
    const corpo = fonte.slice(iniFallback, fonte.indexOf('function obterReviewsIniciaisDoJogo'));
    expect(corpo).toContain('nota: null');
    expect(corpo).toContain('"Catálogo Calabouço do Pix"');
    expect(corpo).not.toMatch(/nota:\s*85/);
    expect(corpo).not.toContain('Metacritic');
  });

  it('dados-critica.js (código morto) foi removido e nenhuma página o referencia', () => {
    const { existsSync } = require('fs');
    expect(existsSync(join(FRONTEND_DIR, 'dados-critica.js'))).toBe(false);
    ['index', 'produto', 'checkout', 'carrinho', 'perfil', 'login', 'como-fiz'].forEach((p) => {
      expect(ler(`${p}.html`)).not.toContain('dados-critica');
    });
  });
});
