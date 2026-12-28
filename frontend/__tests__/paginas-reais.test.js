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

  it('carrinho vazio renderiza sem erro: totais zerados e botão de checkout desabilitado', () => {
    const dom = abrirCarrinho({});

    expect(texto(dom, 'resumo-subtotal')).toBe('R$ 0,00');
    expect(texto(dom, 'resumo-total-final')).toBe('R$ 0,00');
    expect(dom.window.document.getElementById('btn-ir-checkout').disabled).toBe(true);
  });
});

// ─── 6) sessão expirada não pode apagar o carrinho ────────────────────────────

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

describe('dungeon-extras.js — jogo sem metadados cadastrados', () => {
  const card = (nome) => `
    <div class="produto"><a href="produto.html?id=1"></a><h3>${nome}</h3>
      <p class="preco">R$ 10,00</p><button class="btn-add">Adicionar</button></div>`;

  async function renderizarVitrine(...nomes) {
    const dom = criarPagina({
      html: `<header><div class="header-actions"></div></header>
             <main class="container"><div class="busca-container"></div>
             <div id="vitrine">${nomes.map(card).join('')}</div></main>`,
      scripts: ['dungeon-extras.js'],
    });
    await dispararDOMContentLoaded(dom);
    return [...dom.window.document.querySelectorAll('.produto')].map((c) => normalizar(c.textContent));
  }

  it('Skyrim (sem cadastro) mostra "Sem nota", sem nota 85 nem "null"', async () => {
    const [skyrim] = await renderizarVitrine('The Elder Scrolls V: Skyrim');

    expect(skyrim).toContain('Sem nota');
    expect(skyrim).not.toMatch(/Nota\s*85/);
    expect(skyrim).not.toContain('null');
  });

  it('jogo cadastrado continua com a nota real (Dragon Age: Inquisition = 85 no Metacritic PC)', async () => {
    const [dai] = await renderizarVitrine('Dragon Age: Inquisition');

    expect(dai).toContain('Nota 85/100');
    expect(dai).not.toContain('Sem nota');
  });

  it('página do produto (PDP) sem cadastro: mostra a fonte do catálogo e não exibe "x/100"', async () => {
    const dom = criarPagina({
      html: `<header><div class="header-actions"></div></header>
             <main class="container"><div id="detalhe-produto"><div class="pdp-info">
             <h2>The Elder Scrolls IV: Oblivion Remastered</h2><div class="preco">R$ 10,00</div></div></div></main>`,
      scripts: ['dungeon-extras.js'],
    });
    await dispararDOMContentLoaded(dom);

    const meta = normalizar(dom.window.document.querySelector('.steam-meta-box').textContent);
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
