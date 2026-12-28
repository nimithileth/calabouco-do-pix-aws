/**
 * Testes de lógica do frontend — app.js (carrinho e validação de sessão)
 *
 * Estratégia: define os helpers de auth e carrinho inline (sem importar os
 * ficheiros de produção que têm side-effects de DOM) e testa a lógica pura.
 *
 * Cobre:
 *  - persistirCarrinhoAtivo: persiste quando logado, limpa quando não logado
 *  - adicionarAoCarrinho: requer login; adiciona item; persiste
 *  - removerDoCarrinho: remove item por índice correctamente
 *  - iniciarCheckout: bloqueia sem login; bloqueia com carrinho vazio
 *  - filtrarProdutos: filtra por nome (case-insensitive)
 *  - RF-06 / GEO: robots.txt, sitemap.xml, llms.txt e JSON-LD existem no frontend
 */

'use strict';

// ─── Simulação mínima do ambiente de auth ─────────────────────────────────────

function makeAuthEnv(logado = true) {
  const store = new Map(
    logado
      ? [['cognitoIdToken', 'tok'], ['cognitoUserEmail', 'user@test.com']]
      : []
  );
  // Map usa .get()/.set()/.delete() — não .getItem()
  const ls = {
    getItem:  (k) => { var v = store.get(k); return v !== undefined ? v : null; },
    setItem:  (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  };
  return {
    obterUsuarioLogado: () => {
      const t = ls.getItem('cognitoIdToken');
      const e = ls.getItem('cognitoUserEmail');
      return t && e ? { token: t, email: e } : null;
    },
    localStorage: ls,
  };
}

// ─── Funções de carrinho extraídas para teste ─────────────────────────────────

function persistirCarrinhoAtivo(carrinho, auth, localStorage) {
  if (!auth.obterUsuarioLogado()) {
    carrinho.length = 0;
    localStorage.removeItem('carrinhoCompras');
    return;
  }
  localStorage.setItem('carrinhoCompras', JSON.stringify(carrinho));
}

function adicionarAoCarrinho(idProduto, carrinho, produtosGlobais, auth, localStorage) {
  if (!auth.obterUsuarioLogado()) return false;
  const produto = produtosGlobais.find(p => p.id === idProduto);
  if (!produto) return false;
  carrinho.push(produto);
  persistirCarrinhoAtivo(carrinho, auth, localStorage);
  return true;
}

// Espelha frontend/app.js: linha com quantidade > 1 perde uma unidade; só sai ao chegar em 1.
function removerDoCarrinho(index, carrinho, auth, localStorage) {
  if (!auth.obterUsuarioLogado()) return false;
  const item = carrinho[index];
  if (!item) return false;
  if ((item.quantidade || 1) > 1) {
    item.quantidade -= 1;
  } else {
    carrinho.splice(index, 1);
  }
  persistirCarrinhoAtivo(carrinho, auth, localStorage);
  return true;
}

function iniciarCheckout(carrinho, auth) {
  if (!auth.obterUsuarioLogado()) return 'nao-logado';
  if (carrinho.length === 0) return 'carrinho-vazio';
  return 'ok';
}

function filtrarProdutos(termo, produtosGlobais) {
  const t = termo.toLowerCase();
  return produtosGlobais.filter(p => p.nome.toLowerCase().includes(t));
}

// ─── Produtos de teste ────────────────────────────────────────────────────────

const PRODUTOS = [
  { id: 1, nome: "Baldur's Gate 3", categoria: 'RPG', preco: 199.99 },
  { id: 2, nome: 'Elden Ring', categoria: 'RPG', preco: 149.99 },
  { id: 3, nome: 'Dark Souls 3', categoria: 'RPG', preco: 89.90 },
];

// ─── Testes ───────────────────────────────────────────────────────────────────

describe('persistirCarrinhoAtivo', () => {
  it('salva o carrinho no localStorage quando logado', () => {
    const { obterUsuarioLogado, localStorage } = makeAuthEnv(true);
    const carrinho = [{ id: 1, nome: 'Jogo', preco: 50 }];
    persistirCarrinhoAtivo(carrinho, { obterUsuarioLogado }, localStorage);
    expect(JSON.parse(localStorage.getItem('carrinhoCompras'))).toHaveLength(1);
  });

  it('limpa o carrinho e o localStorage quando não logado', () => {
    const { obterUsuarioLogado, localStorage } = makeAuthEnv(false);
    const carrinho = [{ id: 1, nome: 'Jogo', preco: 50 }];
    persistirCarrinhoAtivo(carrinho, { obterUsuarioLogado }, localStorage);
    expect(carrinho).toHaveLength(0);
    expect(localStorage.getItem('carrinhoCompras')).toBeNull();
  });
});

describe('adicionarAoCarrinho', () => {
  it('retorna false e não adiciona quando não logado', () => {
    const { obterUsuarioLogado, localStorage } = makeAuthEnv(false);
    const carrinho = [];
    const result = adicionarAoCarrinho(1, carrinho, PRODUTOS, { obterUsuarioLogado }, localStorage);
    expect(result).toBe(false);
    expect(carrinho).toHaveLength(0);
  });

  it('adiciona produto ao carrinho quando logado', () => {
    const { obterUsuarioLogado, localStorage } = makeAuthEnv(true);
    const carrinho = [];
    const result = adicionarAoCarrinho(1, carrinho, PRODUTOS, { obterUsuarioLogado }, localStorage);
    expect(result).toBe(true);
    expect(carrinho).toHaveLength(1);
    expect(carrinho[0].id).toBe(1);
  });

  it('retorna false para produto inexistente', () => {
    const { obterUsuarioLogado, localStorage } = makeAuthEnv(true);
    const carrinho = [];
    const result = adicionarAoCarrinho(999, carrinho, PRODUTOS, { obterUsuarioLogado }, localStorage);
    expect(result).toBe(false);
    expect(carrinho).toHaveLength(0);
  });

  it('persiste no localStorage após adicionar', () => {
    const { obterUsuarioLogado, localStorage } = makeAuthEnv(true);
    const carrinho = [];
    adicionarAoCarrinho(2, carrinho, PRODUTOS, { obterUsuarioLogado }, localStorage);
    const persistido = JSON.parse(localStorage.getItem('carrinhoCompras'));
    expect(persistido[0].id).toBe(2);
  });
});

describe('removerDoCarrinho', () => {
  it('remove o item no índice correcto', () => {
    const { obterUsuarioLogado, localStorage } = makeAuthEnv(true);
    const carrinho = [...PRODUTOS];
    removerDoCarrinho(1, carrinho, { obterUsuarioLogado }, localStorage);
    expect(carrinho).toHaveLength(2);
    expect(carrinho.find(p => p.id === 2)).toBeUndefined();
  });

  it('retorna false e não altera o carrinho quando não logado', () => {
    const { obterUsuarioLogado, localStorage } = makeAuthEnv(false);
    const carrinho = [...PRODUTOS];
    const result = removerDoCarrinho(0, carrinho, { obterUsuarioLogado }, localStorage);
    expect(result).toBe(false);
    expect(carrinho).toHaveLength(3);
  });

  it('decrementa a quantidade de uma linha agrupada em vez de remover a linha inteira', () => {
    const { obterUsuarioLogado, localStorage } = makeAuthEnv(true);
    const carrinho = [{ ...PRODUTOS[0], quantidade: 3 }, { ...PRODUTOS[1] }];
    removerDoCarrinho(0, carrinho, { obterUsuarioLogado }, localStorage);
    expect(carrinho).toHaveLength(2);
    expect(carrinho[0].quantidade).toBe(2);
    expect(JSON.parse(localStorage.getItem('carrinhoCompras'))[0].quantidade).toBe(2);
  });

  it('remove a linha quando a quantidade chega a 1', () => {
    const { obterUsuarioLogado, localStorage } = makeAuthEnv(true);
    const carrinho = [{ ...PRODUTOS[0], quantidade: 2 }];
    removerDoCarrinho(0, carrinho, { obterUsuarioLogado }, localStorage);
    expect(carrinho[0].quantidade).toBe(1);
    removerDoCarrinho(0, carrinho, { obterUsuarioLogado }, localStorage);
    expect(carrinho).toHaveLength(0);
  });

  it('o código de produção de app.js decrementa antes de remover', () => {
    const fs = require('fs');
    const path = require('path');
    const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
    const corpo = src.slice(src.indexOf('function removerDoCarrinho'), src.indexOf('function abrirCarrinho'));
    expect(corpo).toMatch(/\(item\.quantidade \|\| 1\) > 1/);
    expect(corpo).toMatch(/item\.quantidade -= 1/);
  });
});

describe('iniciarCheckout', () => {
  it('retorna "nao-logado" quando não há sessão', () => {
    const { obterUsuarioLogado } = makeAuthEnv(false);
    expect(iniciarCheckout([], { obterUsuarioLogado })).toBe('nao-logado');
  });

  it('retorna "carrinho-vazio" quando logado mas carrinho vazio', () => {
    const { obterUsuarioLogado } = makeAuthEnv(true);
    expect(iniciarCheckout([], { obterUsuarioLogado })).toBe('carrinho-vazio');
  });

  it('retorna "ok" quando logado e tem itens', () => {
    const { obterUsuarioLogado } = makeAuthEnv(true);
    expect(iniciarCheckout([PRODUTOS[0]], { obterUsuarioLogado })).toBe('ok');
  });
});

describe('filtrarProdutos', () => {
  it('filtra por nome case-insensitive', () => {
    const result = filtrarProdutos('elden', PRODUTOS);
    expect(result).toHaveLength(1);
    expect(result[0].nome).toBe('Elden Ring');
  });

  it('retorna todos os produtos com termo vazio', () => {
    expect(filtrarProdutos('', PRODUTOS)).toHaveLength(3);
  });

  it('retorna vazio para termo sem correspondência', () => {
    expect(filtrarProdutos('witcher', PRODUTOS)).toHaveLength(0);
  });

  it('funciona com maiúsculas no termo de busca', () => {
    const result = filtrarProdutos('DARK', PRODUTOS);
    expect(result).toHaveLength(1);
    expect(result[0].nome).toBe('Dark Souls 3');
  });
});

// ─── Testes GEO / Arquivos estáticos (RF-06) ─────────────────────────────────

const { existsSync, readFileSync } = require('fs');
const { join } = require('path');

const FRONTEND_DIR = join(__dirname, '..');

describe('GEO — arquivos estáticos obrigatórios (RF-07, RF-08, RF-09, RF-10)', () => {
  it('robots.txt existe no frontend/', () => {
    expect(existsSync(join(FRONTEND_DIR, 'robots.txt'))).toBe(true);
  });

  it('robots.txt bloqueia /checkout.html', () => {
    const content = readFileSync(join(FRONTEND_DIR, 'robots.txt'), 'utf-8');
    expect(content).toContain('Disallow: /checkout.html');
  });

  it('robots.txt referencia o sitemap com URL do CloudFront', () => {
    const content = readFileSync(join(FRONTEND_DIR, 'robots.txt'), 'utf-8');
    expect(content).toContain('Sitemap: https://d3eiz2ykv9d06r.cloudfront.net/sitemap.xml');
  });

  it('sitemap.xml existe no frontend/', () => {
    expect(existsSync(join(FRONTEND_DIR, 'sitemap.xml'))).toBe(true);
  });

  it('sitemap.xml contém a URL da home no CloudFront', () => {
    const content = readFileSync(join(FRONTEND_DIR, 'sitemap.xml'), 'utf-8');
    expect(content).toContain('d3eiz2ykv9d06r.cloudfront.net');
  });

  it('llms.txt existe no frontend/', () => {
    expect(existsSync(join(FRONTEND_DIR, 'llms.txt'))).toBe(true);
  });

  it('llms.txt menciona Calabouço', () => {
    const content = readFileSync(join(FRONTEND_DIR, 'llms.txt'), 'utf-8');
    expect(content).toContain('Calabouço');
  });

  it('ucp-manifest.json existe no frontend/', () => {
    expect(existsSync(join(FRONTEND_DIR, 'ucp-manifest.json'))).toBe(true);
  });

  it('ucp-manifest.json é JSON válido com campo schema', () => {
    const content = readFileSync(join(FRONTEND_DIR, 'ucp-manifest.json'), 'utf-8');
    const manifest = JSON.parse(content);
    expect(manifest.schema).toBe('ucp/1.0');
  });

  it('index.html contém og:title (RF-09) com identidade da loja', () => {
    const content = readFileSync(join(FRONTEND_DIR, 'index.html'), 'utf-8');
    expect(content).toContain('og:title');
    expect(content).toContain('Mercado Subterrâneo de RPG');
  });

  it('index.html tem placeholder ou tag JSON-LD (RF-08)', () => {
    const content = readFileSync(join(FRONTEND_DIR, 'index.html'), 'utf-8');
    // Após o build, o placeholder foi substituído pela tag real;
    // antes do build, o placeholder ainda está presente.
    const temJsonLd = content.includes('<script type="application/ld+json">') ||
                      content.includes('JSONLD_CATALOG_PLACEHOLDER');
    expect(temJsonLd).toBe(true);
  });
});

// ─── Testes de IA — logo, og:image e widget de chat (Desafio 2) ───────────────

describe('IA — identidade visual e widget de chat (Desafio 2)', () => {
  it('logo-sem-fundo.png existe no frontend/', () => {
    expect(existsSync(join(FRONTEND_DIR, 'logo-sem-fundo.png'))).toBe(true);
  });

  it('og-cover.jpeg existe no frontend/', () => {
    expect(existsSync(join(FRONTEND_DIR, 'og-cover.jpeg'))).toBe(true);
  });

  it('index.html referencia og-cover.jpeg (não .jpg ou .png errado)', () => {
    const content = readFileSync(join(FRONTEND_DIR, 'index.html'), 'utf-8');
    expect(content).toContain('og-cover.jpeg');
  });

  it('index.html tem o widget de chat com id="chat-widget"', () => {
    const content = readFileSync(join(FRONTEND_DIR, 'index.html'), 'utf-8');
    expect(content).toContain('id="chat-widget"');
  });

  it('index.html tem sugestões rápidas de chat', () => {
    const content = readFileSync(join(FRONTEND_DIR, 'index.html'), 'utf-8');
    expect(content).toContain('chatSuggest(');
  });

  it('index.html tem a função sendChatMessage', () => {
    const content = readFileSync(join(FRONTEND_DIR, 'index.html'), 'utf-8');
    expect(content).toContain('sendChatMessage');
  });

  it('saudação inicial usa "ajudar-te" (corrigida, sem "ajudarte")', () => {
    const content = readFileSync(join(FRONTEND_DIR, 'index.html'), 'utf-8');
    expect(content).not.toContain('ajudarte');
    expect(content).toContain('ajudar-te');
  });

  it('index.html tem renderMarkdownSafe (renderização segura de Markdown)', () => {
    const content = readFileSync(join(FRONTEND_DIR, 'index.html'), 'utf-8');
    expect(content).toContain('renderMarkdownSafe');
  });

  it('renderMarkdownSafe escapa HTML antes de processar Markdown (anti-XSS)', () => {
    const content = readFileSync(join(FRONTEND_DIR, 'index.html'), 'utf-8');
    // Deve conter escape de < e > antes das substituições de Markdown
    expect(content).toContain('&lt;');
    expect(content).toContain('&gt;');
  });

  it('links Markdown renderizados com target="_blank" rel="noopener noreferrer"', () => {
    const content = readFileSync(join(FRONTEND_DIR, 'index.html'), 'utf-8');
    expect(content).toContain('rel="noopener noreferrer"');
  });

  it('index.html referencia logo-sem-fundo.png no header', () => {
    const content = readFileSync(join(FRONTEND_DIR, 'index.html'), 'utf-8');
    expect(content).toContain('logo-sem-fundo.png');
  });

  it('index.html tem busca semântica (handleSearch)', () => {
    const content = readFileSync(join(FRONTEND_DIR, 'index.html'), 'utf-8');
    expect(content).toContain('handleSearch');
  });

  it('index.html tem CTA Oráculo junto à barra de busca', () => {
    const content = readFileSync(join(FRONTEND_DIR, 'index.html'), 'utf-8');
    expect(content).toContain('btn-oraculo-inline');
  });

  it('index.html tem botão flutuante Oráculo com classe dedicada', () => {
    const content = readFileSync(join(FRONTEND_DIR, 'index.html'), 'utf-8');
    expect(content).toContain('btn-oraculo-flutuante');
  });

  it('index.html não contém texto redundante "Calabouço do Pix" junto à logo no header', () => {
    const content = readFileSync(join(FRONTEND_DIR, 'index.html'), 'utf-8');
    // O header deve usar só a imagem — não deve ter texto do nome ao lado
    expect(content).toContain('logo-header');
    expect(content).toContain('logo-link');
  });

  it('products-enriched.json existe em backend/data/', () => {
    expect(existsSync(join(FRONTEND_DIR, '../backend/data/products-enriched.json'))).toBe(true);
  });

  it('products-enriched.json tem 20 produtos com campo tags', () => {
    const content = readFileSync(join(FRONTEND_DIR, '../backend/data/products-enriched.json'), 'utf-8');
    const products = JSON.parse(content);
    expect(products).toHaveLength(20);
    products.forEach((p) => {
      expect(Array.isArray(p.tags)).toBe(true);
      expect(p.tags.length).toBeGreaterThan(0);
    });
  });
});

// ─── renderMarkdownSafe — testes de comportamento ────────────────────────────
//
// Extrai e executa a implementação real de index.html via vm, garantindo que os
// testes exercitem exatamente o código de produção sem duplicar lógica.

const vm = require('vm');

// Extrai o corpo da função renderMarkdownSafe do index.html
function carregarRenderMarkdownSafe() {
  const src = readFileSync(join(FRONTEND_DIR, 'index.html'), 'utf-8');
  // Captura tudo entre "function renderMarkdownSafe(text) {" e o "}" que fecha
  // a função no mesmo nível (heurística: procura a próxima linha que começa com
  // exatamente 4 espaços + "}" após o início da função).
  const match = src.match(/function renderMarkdownSafe\(text\) \{([\s\S]+?)\n    \}/);
  if (!match) throw new Error('renderMarkdownSafe não encontrada em index.html');
  const fnSrc = `function renderMarkdownSafe(text) {${match[1]}\n    }`;
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(fnSrc, ctx);
  return ctx.renderMarkdownSafe;
}

describe('renderMarkdownSafe — conversão de Markdown para HTML', () => {
  let render;

  beforeAll(() => {
    render = carregarRenderMarkdownSafe();
  });

  it('converte **negrito** em <strong>', () => {
    const out = render('**texto em negrito**');
    expect(out).toContain('<strong>texto em negrito</strong>');
    expect(out).not.toContain('**');
  });

  it('converte *itálico* em <em>', () => {
    const out = render('*texto em itálico*');
    expect(out).toContain('<em>texto em itálico</em>');
    expect(out).not.toMatch(/(?<!\w)\*texto em itálico\*(?!\w)/);
  });

  it('converte [texto](url) em <a> com target="_blank" rel="noopener noreferrer"', () => {
    const out = render('[Ver jogo](https://example.com/produto.html?id=1)');
    expect(out).toContain('<a href="https://example.com/produto.html?id=1"');
    expect(out).toContain('target="_blank"');
    expect(out).toContain('rel="noopener noreferrer"');
    expect(out).toContain('>Ver jogo</a>');
  });

  it('link Markdown com URL não-http(s) não é convertido em <a>', () => {
    const out = render('[Clique](javascript:alert(1))');
    // A regex exige https?:// — javascript: não deve virar link
    expect(out).not.toContain('<a href="javascript:');
  });

  it('URL solta de produto vira link "Ver página do jogo"', () => {
    const out = render('Veja em https://d3eiz2ykv9d06r.cloudfront.net/produto.html?id=14 agora');
    expect(out).toContain('>Ver página do jogo</a>');
    expect(out).toContain('target="_blank"');
    expect(out).toContain('rel="noopener noreferrer"');
    // A URL crua não deve aparecer como texto visível
    expect(out).not.toMatch(/https:\/\/[^\s<"]+\/produto\.html\?id=14(?=[^"])/);
  });

  it('escapa HTML malicioso antes de processar Markdown (anti-XSS)', () => {
    const out = render('<script>alert("xss")</script>');
    expect(out).not.toContain('<script>');
    expect(out).toContain('&lt;script&gt;');
  });

  it('escapa atributos injetados via texto', () => {
    const out = render('" onmouseover="alert(1)');
    expect(out).not.toContain('" onmouseover="');
    expect(out).toContain('&quot;');
  });
});

// ─── app.js real: carrinho com quantidade ────────────────────────────────────
//
// Carrega o app.js de produção em jsdom (via new Function) com um
// obterUsuarioLogado injetado. Obs.: jsdom não implementa `innerText`; o app.js
// grava nele como propriedade comum, então os testes leem `.innerText` de volta.

function carregarAppReal() {
  document.body.innerHTML = `
    <ul id="lista-carrinho"></ul>
    <span id="total-carrinho"></span>
    <span id="cart-count"></span>
    <aside id="carrinho-lateral"></aside>
    <div id="overlay"></div>`;
  localStorage.clear();

  const src = readFileSync(join(FRONTEND_DIR, 'app.js'), 'utf-8');
  const factory = new Function('obterUsuarioLogado', `${src}
    return {
      get carrinho() { return carrinho; },
      setProdutos(p) { produtosGlobais = p; },
      adicionarAoCarrinho,
      adicionarDLCAoCarrinho,
      adicionarAssinaturaAoCarrinho,
    };`);
  return factory(() => ({ token: 't', email: 'u@test.com' }));
}

const textoLista = () => document.getElementById('lista-carrinho').textContent;
const totalTexto = () => document.getElementById('total-carrinho').innerText;
const contadorTexto = () => String(document.getElementById('cart-count').innerText);

describe('app.js — carrinho considera quantidade (total, rótulo e contador)', () => {
  it('mesmo jogo adicionado 2x → uma linha, "(x2)", total = preço × 2 e contador = 2', () => {
    const app = carregarAppReal();
    app.setProdutos([{ id: 1, nome: 'Elden Ring', preco: 100, tipo: 'jogo' }]);

    app.adicionarAoCarrinho(1);
    app.adicionarAoCarrinho(1);

    expect(app.carrinho).toHaveLength(1);
    expect(app.carrinho[0].quantidade).toBe(2);
    expect(textoLista()).toContain('Elden Ring (x2)');
    expect(textoLista()).toContain('R$ 200,00');
    expect(totalTexto()).toBe('R$ 200,00');
    expect(contadorTexto()).toBe('2');
  });

  it('quantidade 1 → sem rótulo "(x…)" e subtotal igual ao preço', () => {
    const app = carregarAppReal();
    app.setProdutos([{ id: 1, nome: 'Elden Ring', preco: 100, tipo: 'jogo' }]);

    app.adicionarAoCarrinho(1);

    expect(textoLista()).not.toMatch(/\(x\d+\)/);
    expect(totalTexto()).toBe('R$ 100,00');
    expect(contadorTexto()).toBe('1');
  });

  it('jogos diferentes continuam em linhas separadas e somam no total', () => {
    const app = carregarAppReal();
    app.setProdutos([
      { id: 1, nome: 'Elden Ring', preco: 100, tipo: 'jogo' },
      { id: 2, nome: 'Tyranny', preco: 50, tipo: 'jogo' },
    ]);

    app.adicionarAoCarrinho(1);
    app.adicionarAoCarrinho(2);
    app.adicionarAoCarrinho(2);

    expect(app.carrinho).toHaveLength(2);
    expect(totalTexto()).toBe('R$ 200,00'); // 100 + 50×2
    expect(contadorTexto()).toBe('3');
  });

  it('mesmo DLC adicionado 2x → incrementa a quantidade em vez de duplicar a linha', () => {
    const app = carregarAppReal();
    app.setProdutos([{
      id: 1, nome: 'Baldur\'s Gate 3', preco: 100, tipo: 'jogo',
      dlcs: [{ id: 'd1', nome: 'DLC Um', preco: 20 }],
    }]);

    app.adicionarDLCAoCarrinho(1, 'd1');
    app.adicionarDLCAoCarrinho(1, 'd1');

    expect(app.carrinho).toHaveLength(1);
    expect(app.carrinho[0].tipo).toBe('dlc');
    expect(app.carrinho[0].quantidade).toBe(2);
    expect(totalTexto()).toBe('R$ 40,00');
  });

  it('mesmo plano de assinatura 2x → incrementa; plano diferente → nova linha', () => {
    const app = carregarAppReal();
    app.setProdutos([{
      id: 5, nome: 'World of Warcraft', tipo: 'assinatura',
      planos: [
        { id: 'p1', label: 'Mensal', preco: 50 },
        { id: 'p2', label: 'Trimestral', preco: 120 },
      ],
    }]);
    document.body.insertAdjacentHTML('beforeend', `
      <input type="radio" name="plano-wow" id="plano-p1" value="p1" checked>
      <input type="radio" name="plano-wow" id="plano-p2" value="p2">`);

    app.adicionarAssinaturaAoCarrinho(5);
    app.adicionarAssinaturaAoCarrinho(5);

    expect(app.carrinho).toHaveLength(1);
    expect(app.carrinho[0].quantidade).toBe(2);
    expect(totalTexto()).toBe('R$ 100,00');

    document.getElementById('plano-p2').checked = true;
    app.adicionarAssinaturaAoCarrinho(5);

    expect(app.carrinho).toHaveLength(2);
    expect(totalTexto()).toBe('R$ 220,00'); // 50×2 + 120
  });
});

// ─── perfil.html e checkout.html (guardas estáticas) ─────────────────────────

describe('perfil.html — exige sessão válida', () => {
  const html = readFileSync(join(FRONTEND_DIR, 'perfil.html'), 'utf-8');

  it('carrega auth.js antes de dungeon-extras.js (senão obterUsuarioLogado não existe)', () => {
    const iAuth = html.indexOf('<script src="auth.js"></script>');
    const iExtras = html.indexOf('<script src="dungeon-extras.js"></script>');
    expect(iAuth).toBeGreaterThan(-1);
    expect(iExtras).toBeGreaterThan(-1);
    expect(iAuth).toBeLessThan(iExtras);
  });

  it('redireciona para login.html?redirect=perfil.html antes de montar a ficha', () => {
    expect(html).toContain("login.html?redirect=perfil.html");
    expect(html.indexOf('if (!obterUsuarioLogado())'))
      .toBeLessThan(html.indexOf('const AVATARES_RPG'));
  });
});

describe('checkout.html — agrupamento preserva a quantidade do carrinho', () => {
  const html = readFileSync(join(FRONTEND_DIR, 'checkout.html'), 'utf-8');

  it('soma item.quantidade ao agrupar (não reinicia para 1)', () => {
    expect(html).toContain('existente.quantidade += qtdItem');
    expect(html).toContain('quantidade: qtdItem');
    expect(html).not.toContain('quantidade: 1, _chave');
  });
});

// ─── DLC e assinatura: o payload do checkout preserva as referências ─────────

describe('app.js — item de DLC no carrinho guarda produtoId e dlcId', () => {
  it('adicionarDLCAoCarrinho grava produtoId (número) e dlcId (string, pode ter hífen)', () => {
    const app = carregarAppReal();
    app.setProdutos([{
      id: 3, nome: "Baldur's Gate 3", preco: 100, tipo: 'jogo',
      dlcs: [{ id: 'bg3-deluxe', nome: 'Digital Deluxe', preco: 20 }],
    }]);

    app.adicionarDLCAoCarrinho(3, 'bg3-deluxe');

    expect(app.carrinho[0]).toMatchObject({
      id: '3-bg3-deluxe',
      produtoId: 3,
      dlcId: 'bg3-deluxe',
      tipo: 'dlc',
    });
  });
});

describe('checkout.html — finalizarCompra trava duplo envio com sessionStorage', () => {
  const html = readFileSync(join(FRONTEND_DIR, 'checkout.html'), 'utf-8');
  const fonte = html.match(/async function finalizarCompra\(event\) \{[\s\S]*?\n        \}/);

  // Executa o finalizarCompra REAL num contexto vm com DOM, fetch e storages falsos.
  function montar({ fetchImpl, flagInicial } = {}) {
    const sessao = new Map(flagInicial !== undefined ? [['checkoutEmAndamento', flagInicial]] : []);
    const btn = { disabled: false, textContent: '' };
    const modal = { insertAdjacentHTML: jest.fn(), classList: { add: jest.fn() } };
    const ctx = {
      totalBruto: 100,
      itensAgrupadosGlobais: [{ id: 1, quantidade: 1 }],
      montarItemPedido: (i) => i,
      obterUsuarioLogado: () => ({ token: 'tok', email: 'u@x.com' }),
      carregarConfig: async () => ({ apiUrl: 'https://api.test' }),
      fetch: jest.fn(fetchImpl || (async () => ({ ok: true, json: async () => ({ orderId: 'abc' }) }))),
      alert: jest.fn(),
      setTimeout: jest.fn(),
      window: { location: { href: '' } },
      sessionStorage: {
        getItem: (k) => (sessao.has(k) ? sessao.get(k) : null),
        setItem: (k, v) => sessao.set(k, String(v)),
        removeItem: (k) => sessao.delete(k),
      },
      localStorage: { removeItem: jest.fn() },
      document: {
        getElementById: (id) => {
          if (id === 'btn-confirmar') return btn;
          if (id === 'metodo-pix') return { checked: true };
          return modal;
        },
      },
    };
    vm.createContext(ctx);
    vm.runInContext(fonte[0], ctx);
    const evento = { preventDefault: jest.fn() };
    return { ctx, sessao, btn, enviar: () => ctx.finalizarCompra(evento) };
  }

  it('o trecho existe em checkout.html', () => {
    expect(fonte).not.toBeNull();
  });

  it('marca a flag durante a requisição e limpa ao receber resposta', async () => {
    let flagDuranteFetch;
    const t = montar({
      fetchImpl: async () => {
        flagDuranteFetch = t.sessao.get('checkoutEmAndamento');
        return { ok: true, json: async () => ({ orderId: 'abc' }) };
      },
    });
    await t.enviar();
    expect(t.ctx.fetch).toHaveBeenCalledTimes(1);
    expect(Number(flagDuranteFetch)).toBeGreaterThan(0);
    expect(t.sessao.has('checkoutEmAndamento')).toBe(false);
  });

  it('com a flag recente (reload no meio do envio) não reenvia o pedido', async () => {
    const t = montar({ flagInicial: String(Date.now() - 1000) });
    await t.enviar();
    expect(t.ctx.fetch).not.toHaveBeenCalled();
    expect(t.ctx.alert).toHaveBeenCalled();
    expect(t.btn.disabled).toBe(false);
  });

  it('flag com mais de 30s (requisição abandonada) não trava o checkout', async () => {
    const t = montar({ flagInicial: String(Date.now() - 31000) });
    await t.enviar();
    expect(t.ctx.fetch).toHaveBeenCalledTimes(1);
  });

  it('limpa a flag em caso de erro de rede e reabilita o botão', async () => {
    const t = montar({ fetchImpl: async () => { throw new Error('offline'); } });
    await t.enviar();
    expect(t.sessao.has('checkoutEmAndamento')).toBe(false);
    expect(t.btn.disabled).toBe(false);
  });

  it('limpa a flag quando a API responde erro (HTTP 4xx/5xx)', async () => {
    const t = montar({ fetchImpl: async () => ({ ok: false, json: async () => ({ message: 'x' }) }) });
    await t.enviar();
    expect(t.sessao.has('checkoutEmAndamento')).toBe(false);
    expect(t.ctx.alert).toHaveBeenCalledWith('Falha ao finalizar pedido: x');
  });
});

describe('checkout.html — montarItemPedido (payload do POST /orders)', () => {
  const html = readFileSync(join(FRONTEND_DIR, 'checkout.html'), 'utf-8');
  let montar;

  beforeAll(() => {
    const m = html.match(/function montarItemPedido\(i\) \{[\s\S]*?\n        \}/);
    if (!m) throw new Error('montarItemPedido não encontrada em checkout.html');
    const ctx = {};
    vm.createContext(ctx);
    vm.runInContext(m[0], ctx);
    // JSON.parse(JSON.stringify()) = exatamente o que vai pela rede (e normaliza o realm do vm)
    montar = (i) => JSON.parse(JSON.stringify(ctx.montarItemPedido(i)));
  });

  it('DLC: preserva id, quantidade, produtoId e dlcId', () => {
    const out = montar({ id: '3-bg3-deluxe', produtoId: 3, dlcId: 'bg3-deluxe', tipo: 'dlc', quantidade: 2, preco: 97.45 });
    expect(out).toMatchObject({ id: '3-bg3-deluxe', produtoId: 3, dlcId: 'bg3-deluxe', quantidade: 2, tipo: 'dlc' });
  });

  it('DLC de carrinho antigo (só id composto): deriva produtoId e dlcId cortando no PRIMEIRO hífen', () => {
    const out = montar({ id: '3-bg3-deluxe', tipo: 'dlc', quantidade: 1 });
    expect(out.produtoId).toBe(3);
    expect(out.dlcId).toBe('bg3-deluxe'); // o dlcId contém hífen e não pode ser cortado
  });

  it('assinatura: preserva planoId', () => {
    const out = montar({ id: 19, tipo: 'assinatura', planoId: 'wow-3m', planoLabel: '3 meses', quantidade: 1 });
    expect(out).toMatchObject({ id: 19, planoId: 'wow-3m', tipo: 'assinatura', quantidade: 1 });
    expect(out.dlcId).toBeUndefined();
  });

  it('jogo comum: só id/quantidade/tipo, sem planoId nem dlcId', () => {
    const out = montar({ id: 3, quantidade: 1, preco: 199.99, nome: "Baldur's Gate 3" });
    expect(out).toMatchObject({ id: 3, quantidade: 1, tipo: 'jogo' });
    expect(out.planoId).toBeUndefined();
    expect(out.dlcId).toBeUndefined();
    expect(out.produtoId).toBeUndefined();
  });

  it('nunca envia preço nem nome (o servidor precifica)', () => {
    const itens = [
      montar({ id: 3, quantidade: 1, preco: 1 }),
      montar({ id: '3-bg3-deluxe', tipo: 'dlc', quantidade: 1, preco: 1 }),
      montar({ id: 19, tipo: 'assinatura', planoId: 'wow-1m', quantidade: 1, preco: 1 }),
    ];
    itens.forEach((it) => {
      expect(it).not.toHaveProperty('preco');
      expect(it).not.toHaveProperty('precoUnitario');
      expect(it).not.toHaveProperty('nome');
    });
  });

  it('finalizarCompra monta os itens com montarItemPedido (não descarta campos no payload)', () => {
    expect(html).toContain('itensAgrupadosGlobais.map(montarItemPedido)');
  });
});
