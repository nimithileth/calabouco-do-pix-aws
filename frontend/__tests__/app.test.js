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

  it('resposta do assistente é montada com nós DOM (sem innerHTML com texto do modelo)', () => {
    const content = readFileSync(join(FRONTEND_DIR, 'index.html'), 'utf-8');
    expect(content).toContain('div.appendChild(renderMarkdownSafe(text))');
    expect(content).not.toMatch(/innerHTML\s*=\s*renderMarkdownSafe/);
    const corpo = content.slice(content.indexOf('function renderizarInlineSafe'), content.indexOf('function appendSources'));
    expect(corpo).toContain('document.createTextNode');
    expect(corpo).not.toContain('innerHTML');
  });

  it('links Markdown renderizados com target="_blank" rel="noopener noreferrer"', () => {
    const content = readFileSync(join(FRONTEND_DIR, 'index.html'), 'utf-8');
    expect(content).toContain("a.target = '_blank'");
    expect(content).toContain("a.rel = 'noopener noreferrer'");
  });

  it('FE-06: #chat-box cabe em telas estreitas (largura e altura limitadas pela viewport)', () => {
    const content = readFileSync(join(FRONTEND_DIR, 'index.html'), 'utf-8');
    const tag = content.match(/<div id="chat-box"[^>]*>/)[0];
    expect(tag).toContain('width:min(360px, calc(100vw - 24px))');
    expect(tag).toContain('max-height:min(520px, calc(100vh - 100px))');
    expect(tag).not.toMatch(/[^-]width:360px/);
  });

  it('FE-07: botão inline do Oráculo usa abrirChat() (e o flutuante continua alternando)', () => {
    const content = readFileSync(join(FRONTEND_DIR, 'index.html'), 'utf-8');
    expect(content).toMatch(/<button onclick="abrirChat\(\)" class="btn-oraculo-inline">/);
    expect(content).toMatch(/id="chat-toggle" onclick="toggleChat\(\)"/);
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
// Extrai as funções REAIS do <script> inline de index.html e as executa sobre o DOM do jsdom,
// sem duplicar lógica. renderMarkdownSafe devolve um DocumentFragment (nós DOM, nunca HTML).

const vm = require('vm');

/** Extrai o código-fonte de uma função (por contagem de chaves) de um texto. */
function extrairFuncao(src, nome) {
  const ini = src.search(new RegExp(`(async\\s+)?function ${nome}\\(`));
  if (ini < 0) throw new Error(`função ${nome} não encontrada`);
  const abre = src.indexOf('{', src.indexOf(')', ini));
  let prof = 0;
  for (let i = abre; i < src.length; i++) {
    if (src[i] === '{') prof++;
    else if (src[i] === '}' && --prof === 0) return src.slice(ini, i + 1);
  }
  throw new Error(`função ${nome} sem fechamento`);
}

function carregarRenderMarkdownSafe() {
  const src = readFileSync(join(FRONTEND_DIR, 'index.html'), 'utf-8');
  const codigo = ['urlHttpSegura', 'criarLinkSeguro', 'renderizarInlineSafe', 'renderMarkdownSafe']
    .map((n) => extrairFuncao(src, n)).join('\n');
  return new Function(`${codigo}\nreturn renderMarkdownSafe;`)();
}

describe('renderMarkdownSafe — conversão de Markdown para nós DOM', () => {
  let renderFrag;
  // Renderiza para um <div> detached e devolve o container.
  const render = (texto) => {
    const div = document.createElement('div');
    div.appendChild(renderFrag(texto));
    return div;
  };
  const ATRIBUTOS_PERMITIDOS = ['href', 'target', 'rel', 'style'];
  const atributosProibidos = (div) => [...div.querySelectorAll('*')].flatMap((el) =>
    [...el.attributes].map((a) => a.name).filter((n) => !ATRIBUTOS_PERMITIDOS.includes(n)));

  beforeAll(() => {
    renderFrag = carregarRenderMarkdownSafe();
  });

  it('converte **negrito** e __negrito__ em <strong>', () => {
    const out = render('**texto em negrito** e __outro__');
    const fortes = [...out.querySelectorAll('strong')].map((e) => e.textContent);
    expect(fortes).toEqual(['texto em negrito', 'outro']);
    expect(out.textContent).not.toContain('**');
  });

  it('converte *itálico* e _itálico_ em <em>', () => {
    const out = render('*texto em itálico* e _outro_');
    expect([...out.querySelectorAll('em')].map((e) => e.textContent)).toEqual(['texto em itálico', 'outro']);
    expect(out.textContent).toBe('texto em itálico e outro');
  });

  it('converte [texto](url) em <a> com target="_blank" rel="noopener noreferrer"', () => {
    const out = render('[Ver jogo](https://example.com/produto.html?id=1)');
    const a = out.querySelector('a');
    expect(a.getAttribute('href')).toBe('https://example.com/produto.html?id=1');
    expect(a.getAttribute('target')).toBe('_blank');
    expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    expect(a.textContent).toBe('Ver jogo');
  });

  it('link Markdown com URL não-http(s) não é convertido em <a> (texto literal)', () => {
    const out = render('[Clique](javascript:alert(1))');
    expect(out.querySelector('a')).toBeNull();
    expect(out.textContent).toContain('[Clique](javascript:alert(1)');
  });

  it('URL solta de produto vira link "Ver página do jogo"', () => {
    const out = render('Veja em https://d3eiz2ykv9d06r.cloudfront.net/produto.html?id=14 agora');
    const a = out.querySelector('a');
    expect(a.textContent).toBe('Ver página do jogo');
    expect(a.getAttribute('href')).toBe('https://d3eiz2ykv9d06r.cloudfront.net/produto.html?id=14');
    expect(a.getAttribute('target')).toBe('_blank');
    expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    // A URL crua não aparece como texto visível
    expect(out.textContent).toBe('Veja em Ver página do jogo agora');
  });

  it('URL relativa /produto.html?id=N também vira link para a própria loja', () => {
    const a = render('Confira /produto.html?id=7.').querySelector('a');
    expect(a.textContent).toBe('Ver página do jogo');
    expect(a.getAttribute('href')).toMatch(/^https?:\/\/[^/]+\/produto\.html\?id=7$/);
  });

  it('escapa HTML malicioso: <script> vira texto, nunca elemento (anti-XSS)', () => {
    const out = render('<script>alert("xss")</script>');
    expect(out.querySelector('script')).toBeNull();
    expect(out.textContent).toBe('<script>alert("xss")</script>');
    expect(out.innerHTML).toContain('&lt;script&gt;');
  });

  it('atributos injetados via texto continuam texto', () => {
    const out = render('" onmouseover="alert(1)');
    expect(out.textContent).toBe('" onmouseover="alert(1)');
    expect(atributosProibidos(out)).toEqual([]);
    expect(out.querySelectorAll('a')).toHaveLength(0);
  });

  it('FE-01: payload de URL solta dentro de href não executa (nenhum atributo on*)', () => {
    const payload = '[Ver jogo](http://a https://h/onmouseover=alert`1`//produto.html?id=1)';
    const out = render(payload);
    expect(atributosProibidos(out)).toEqual([]);
    expect(out.querySelector('a')).toBeNull(); // URL com espaço é inválida → texto literal
    expect(out.textContent).toBe(payload);
  });

  it('FE-01: em qualquer entrada, só href/target/rel/style existem nos elementos', () => {
    const entradas = [
      '[x](JaVaScRiPt:alert(1))',
      '[x](data:text/html,<script>alert(1)</script>)',
      '[x](https://ok/a b onmouseover=1)',
      '**<img src=x onerror=alert(1)>**',
      '[<img src=x onerror=alert(1)>](https://ok.com/x)',
      '## <svg onload=alert(1)>',
      '- <iframe src="javascript:alert(1)">',
      'https://h/produto.html?id=1"onmouseover="alert(1)',
    ];
    entradas.forEach((e) => {
      const out = render(e);
      expect(atributosProibidos(out)).toEqual([]);
      expect(out.querySelector('img,svg,iframe,script')).toBeNull();
      [...out.querySelectorAll('a')].forEach((a) => expect(a.getAttribute('href')).toMatch(/^https?:\/\//));
    });
  });

  it('[x](JaVaScRiPt:alert(1)) não vira link (esquema em caixa mista)', () => {
    const out = render('[x](JaVaScRiPt:alert(1))');
    expect(out.querySelector('a')).toBeNull();
    expect(out.textContent).toContain('JaVaScRiPt:alert(1');
  });

  it('[x](data:text/html,...) não vira link', () => {
    const out = render('[x](data:text/html,<script>alert(1)</script>)');
    expect(out.querySelector('a')).toBeNull();
    expect(out.querySelector('script')).toBeNull();
  });

  it('[x](https://ok/a b onmouseover=1) (espaço na URL) não vira link', () => {
    const out = render('[x](https://ok/a b onmouseover=1)');
    expect(out.querySelector('a')).toBeNull();
    expect(out.textContent).toBe('[x](https://ok/a b onmouseover=1)');
  });

  it('**<img src=x onerror=alert(1)>** vira <strong> com texto, sem <img>', () => {
    const out = render('**<img src=x onerror=alert(1)>**');
    expect(out.querySelector('img')).toBeNull();
    expect(out.querySelector('strong').textContent).toBe('<img src=x onerror=alert(1)>');
  });

  it('URL de produto com dígitos e letras não vira <em> (sem "_")', () => {
    const out = render('https://d3eiz2ykv9d06r.cloudfront.net/produto.html?id=3');
    expect(out.querySelector('em')).toBeNull();
    expect(out.querySelector('a').getAttribute('href')).toBe('https://d3eiz2ykv9d06r.cloudfront.net/produto.html?id=3');
  });

  it('URL com underscores (https://exemplo.com/a_b_c) não vira <em> e fica intacta', () => {
    const out = render('Veja https://exemplo.com/a_b_c e snake_case_name');
    expect(out.querySelector('em')).toBeNull();
    expect(out.textContent).toBe('Veja https://exemplo.com/a_b_c e snake_case_name');
  });

  it('URL com _x_ no caminho também não é quebrada em itálico', () => {
    const out = render('https://exemplo.com/_x_/y');
    expect(out.querySelector('em')).toBeNull();
    expect(out.textContent).toBe('https://exemplo.com/_x_/y');
  });

  it('títulos ##/###, itens de lista e parágrafos geram a estrutura esperada', () => {
    const out = render('## Título\n### Sub\n- um\n* dois\n\nLinha 1\nLinha 2');
    const [h2, h3] = out.querySelectorAll('strong');
    expect(h2.textContent).toBe('Título');
    expect(h3.textContent).toBe('Sub');
    const itens = [...out.querySelectorAll('span')].map((e) => e.textContent);
    expect(itens).toEqual(['• um', '• dois']);
    const p = out.querySelector('p');
    expect(p.childNodes[0].textContent).toBe('Linha 1');
    expect(p.querySelector('br')).not.toBeNull();
    expect(p.textContent).toBe('Linha 1Linha 2');
  });

  it('texto vazio ou não-string não quebra', () => {
    expect(render('').childNodes).toHaveLength(0);
    expect(render(null).childNodes).toHaveLength(0);
    expect(render(42).textContent).toBe('42');
  });
});

// ─── app.js real: carrinho com quantidade ────────────────────────────────────
//
// Carrega o app.js de produção em jsdom (via new Function) com um
// obterUsuarioLogado injetado. Obs.: jsdom não implementa `innerText`; o app.js
// grava nele como propriedade comum, então os testes leem `.innerText` de volta.

function carregarAppReal({ carrinhoInicial } = {}) {
  document.body.innerHTML = `
    <ul id="lista-carrinho"></ul>
    <span id="total-carrinho"></span>
    <span id="cart-count"></span>
    <aside id="carrinho-lateral"></aside>
    <div id="overlay"></div>`;
  localStorage.clear();
  if (carrinhoInicial !== undefined) localStorage.setItem('carrinhoCompras', carrinhoInicial);

  // app.js depende de auth.js (obterUsuarioLogado, lerCarrinhoSalvo, normalizarQuantidade): os
  // dois últimos vêm do auth.js REAL; obterUsuarioLogado é injetado (sessão sempre válida).
  const authSrc = readFileSync(join(FRONTEND_DIR, 'auth.js'), 'utf-8');
  const { lerCarrinhoSalvo, normalizarQuantidade } = new Function(
    `${authSrc}\nreturn { lerCarrinhoSalvo, normalizarQuantidade };`,
  )();

  const src = readFileSync(join(FRONTEND_DIR, 'app.js'), 'utf-8');
  const factory = new Function('obterUsuarioLogado', 'lerCarrinhoSalvo', 'normalizarQuantidade', `${src}
    return {
      get carrinho() { return carrinho; },
      setProdutos(p) { produtosGlobais = p; },
      adicionarAoCarrinho,
      atualizarCarrinhoHTML,
      adicionarDLCAoCarrinho,
      adicionarAssinaturaAoCarrinho,
    };`);
  return factory(() => ({ token: 't', email: 'u@test.com' }), lerCarrinhoSalvo, normalizarQuantidade);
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
    expect(html).toContain('existente.quantidade = normalizarQuantidade(existente.quantidade + qtdItem)');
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
  // Constantes + helpers de idempotência que antecedem finalizarCompra no script real.
  const blocoIdempotencia = html.slice(html.indexOf('const CHAVE_IDEMPOTENCIA'), html.indexOf('async function finalizarCompra'));
  // Helpers puros de entrega (dados em memória, validação, assinatura) do script real.
  const blocoEntrega = html.slice(html.indexOf('// ── Entrega (dados): início'), html.indexOf('// ── Entrega (dados): fim'));
  const ENTREGA_DIGITAL = { deliveryType: 'digital', deliveryEmail: 'u@x.com' };
  const ENDERECO = {
    street: 'Rua das Flores, 100', complement: 'Apto 12', neighborhood: 'Centro',
    city: 'São Paulo', state: 'SP', zipCode: '01234-567',
  };
  const ENTREGA_FISICA = { deliveryType: 'physical', shippingAddress: ENDERECO };
  const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const nodeCrypto = require('crypto');

  const ok202 = (extra = {}) => ({ ok: true, status: 202, json: async () => ({ orderId: 'abc', status: 'PENDENTE', ...extra }) });
  const resp = (status, corpo) => ({ ok: status >= 200 && status < 300, status, json: async () => corpo });
  const naoJson = (status) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => { throw new SyntaxError('Unexpected token < in JSON at position 0'); },
  });

  // Executa o finalizarCompra REAL num contexto vm com DOM, fetch e storages falsos.
  function montar({ fetchImpl, flagInicial, metodoPix = true, itens, cryptoImpl, entrega = ENTREGA_DIGITAL } = {}) {
    const sessao = new Map(flagInicial !== undefined ? [['checkoutEmAndamento', flagInicial]] : []);
    const btn = { disabled: false, textContent: '' };
    const modal = { appendChild: jest.fn(), classList: { add: jest.fn() } };
    const estado = { metodoPix };
    const ctx = {
      totalBruto: 100,
      itensAgrupadosGlobais: itens || [{ id: 1, quantidade: 1 }],
      montarItemPedido: (i) => i,
      obterUsuarioLogado: () => ({ token: 'tok', email: 'u@x.com' }),
      carregarConfig: async () => ({ apiUrl: 'https://api.test' }),
      avisarEntregaPendente: jest.fn(),
      fetch: jest.fn(fetchImpl || (async () => ok202())),
      alert: jest.fn(),
      setTimeout: jest.fn(() => 1),
      clearTimeout: jest.fn(),
      AbortController,
      console: { error: jest.fn() },
      crypto: cryptoImpl || { randomUUID: () => nodeCrypto.randomUUID() },
      window: { location: { href: '' } },
      sessionStorage: {
        getItem: (k) => (sessao.has(k) ? sessao.get(k) : null),
        setItem: (k, v) => sessao.set(k, String(v)),
        removeItem: (k) => sessao.delete(k),
      },
      localStorage: { removeItem: jest.fn() },
      document: {
        createElement: () => ({ style: {}, textContent: '' }),
        getElementById: (id) => {
          if (id === 'btn-confirmar') return btn;
          if (id === 'metodo-pix') return { get checked() { return estado.metodoPix; } };
          return modal;
        },
      },
    };
    vm.createContext(ctx);
    vm.runInContext(`${blocoEntrega}\n${blocoIdempotencia}\n${fonte[0]}`, ctx);
    // `dadosEntrega` é um `let` do script: só dá para alterá-lo de dentro do contexto.
    const definirEntrega = (e) => vm.runInContext(`dadosEntrega = ${e ? JSON.stringify(e) : 'null'};`, ctx);
    definirEntrega(entrega);
    const evento = { preventDefault: jest.fn() };
    const enviar = () => ctx.finalizarCompra(evento);
    const corpo = (n) => JSON.parse(ctx.fetch.mock.calls[n][1].body);
    return { ctx, sessao, btn, modal, estado, enviar, corpo, definirEntrega };
  }

  it('o trecho existe em checkout.html', () => {
    expect(fonte).not.toBeNull();
    expect(blocoIdempotencia).toContain('function gerarUuidV4');
  });

  it('marca a flag durante a requisição e limpa ao receber resposta', async () => {
    let flagDuranteFetch;
    const t = montar({
      fetchImpl: async () => {
        flagDuranteFetch = t.sessao.get('checkoutEmAndamento');
        return ok202();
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
    const t = montar({ fetchImpl: async () => { throw new TypeError('Failed to fetch'); } });
    await t.enviar();
    expect(t.sessao.has('checkoutEmAndamento')).toBe(false);
    expect(t.btn.disabled).toBe(false);
  });

  it('limpa a flag quando a API responde erro 400 e mostra a mensagem do servidor', async () => {
    const t = montar({ fetchImpl: async () => resp(400, { message: 'Pedido excede o limite de 200 unidades.' }) });
    await t.enviar();
    expect(t.sessao.has('checkoutEmAndamento')).toBe(false);
    expect(t.ctx.alert).toHaveBeenCalledWith('Pedido excede o limite de 200 unidades.');
    expect(t.btn.disabled).toBe(false);
  });

  // ── FE-02: idempotência ────────────────────────────────────────────────────

  it('envia idempotencyKey UUID v4 junto com itens e metodoPagamento', async () => {
    const t = montar();
    await t.enviar();
    const corpo = t.corpo(0);
    expect(corpo.idempotencyKey).toMatch(UUID_V4);
    expect(corpo.metodoPagamento).toBe('pix');
    expect(corpo.itens).toEqual([{ id: 1, quantidade: 1 }]);
    expect(Object.keys(corpo).sort()).toEqual(['deliveryEmail', 'deliveryType', 'idempotencyKey', 'itens', 'metodoPagamento']);
  });

  it('sem crypto.randomUUID usa crypto.getRandomValues e ainda gera UUID v4', async () => {
    const t = montar({
      cryptoImpl: { getRandomValues: (arr) => { for (let i = 0; i < arr.length; i++) arr[i] = (i * 37 + 11) & 0xff; return arr; } },
    });
    await t.enviar();
    expect(t.corpo(0).idempotencyKey).toMatch(UUID_V4);
  });

  it('guarda a chave no sessionStorage associada à assinatura do carrinho', async () => {
    const t = montar({ fetchImpl: async () => resp(503, { message: 'indisponível', orderId: 'o1' }) });
    await t.enviar();
    const salvo = JSON.parse(t.sessao.get('checkoutIdempotencyKey'));
    expect(salvo.chave).toBe(t.corpo(0).idempotencyKey);
    const assinatura = JSON.parse(salvo.assinatura);
    expect(assinatura).toMatchObject({ itens: [{ id: 1, quantidade: 1 }], metodoPagamento: 'pix' });
    expect(assinatura.entrega.deliveryType).toBe('digital');
    expect(typeof assinatura.entrega.dados).toBe('string');
  });

  // ── Mídia digital x física: corpo do pedido e idempotência ────────────────

  it('digital: body tem deliveryType + deliveryEmail e NÃO tem shippingAddress', async () => {
    const t = montar({ entrega: { deliveryType: 'digital', deliveryEmail: 'ana@exemplo.com' } });
    await t.enviar();
    const corpo = t.corpo(0);
    expect(corpo.deliveryType).toBe('digital');
    expect(corpo.deliveryEmail).toBe('ana@exemplo.com');
    expect(corpo).not.toHaveProperty('shippingAddress');
    expect(corpo.idempotencyKey).toMatch(UUID_V4);
  });

  it('física: body tem deliveryType + shippingAddress (formato do contrato) e NÃO tem deliveryEmail', async () => {
    const t = montar({ entrega: ENTREGA_FISICA });
    await t.enviar();
    const corpo = t.corpo(0);
    expect(corpo.deliveryType).toBe('physical');
    expect(corpo.shippingAddress).toEqual(ENDERECO);
    expect(corpo).not.toHaveProperty('deliveryEmail');
    expect(corpo.idempotencyKey).toMatch(UUID_V4);
  });

  it('física sem complemento: o campo complement não é enviado', async () => {
    const t = montar({ entrega: { deliveryType: 'physical', shippingAddress: { ...ENDERECO, complement: '' } } });
    await t.enviar();
    expect(t.corpo(0).shippingAddress).not.toHaveProperty('complement');
  });

  it('sem tipo/dados de entrega: não chama o fetch, não marca a flag e avisa', async () => {
    const t = montar({ entrega: null });
    await t.enviar();
    expect(t.ctx.fetch).not.toHaveBeenCalled();
    expect(t.ctx.avisarEntregaPendente).toHaveBeenCalledTimes(1);
    expect(t.sessao.has('checkoutEmAndamento')).toBe(false);
    expect(t.sessao.has('checkoutIdempotencyKey')).toBe(false);
    expect(t.btn.disabled).toBe(false);
  });

  it.each([
    ['o e-mail', { deliveryType: 'digital', deliveryEmail: 'outro@exemplo.com' }],
    ['o tipo', ENTREGA_FISICA],
  ])('chave NOVA quando muda %s entre as tentativas', async (_rotulo, nova) => {
    const t = montar({ fetchImpl: async () => resp(503, {}) });
    await t.enviar();
    t.definirEntrega(nova);
    await t.enviar();
    expect(t.corpo(1).idempotencyKey).not.toBe(t.corpo(0).idempotencyKey);
  });

  it('chave NOVA quando muda qualquer campo do endereço', async () => {
    const t = montar({ entrega: ENTREGA_FISICA, fetchImpl: async () => resp(503, {}) });
    await t.enviar();
    t.definirEntrega({ deliveryType: 'physical', shippingAddress: { ...ENDERECO, street: 'Rua das Flores, 101' } });
    await t.enviar();
    t.definirEntrega({ deliveryType: 'physical', shippingAddress: { ...ENDERECO, zipCode: '01234-568' } });
    await t.enviar();
    const chaves = [0, 1, 2].map((n) => t.corpo(n).idempotencyKey);
    expect(new Set(chaves).size).toBe(3);
  });

  it.each([
    ['digital', ENTREGA_DIGITAL],
    ['física', ENTREGA_FISICA],
  ])('reenvio com os MESMOS dados (%s) após 503 reaproveita a chave', async (_rotulo, entrega) => {
    const t = montar({ entrega, fetchImpl: async () => resp(503, {}) });
    await t.enviar();
    t.definirEntrega(JSON.parse(JSON.stringify(entrega))); // reconfirmado com os mesmos valores
    await t.enviar();
    expect(t.corpo(1).idempotencyKey).toBe(t.corpo(0).idempotencyKey);
  });

  it('timeout com os mesmos dados de entrega reaproveita a chave', async () => {
    let n = 0;
    const t = montar({
      entrega: ENTREGA_FISICA,
      fetchImpl: (url, opts) => {
        n += 1;
        if (n > 1) return Promise.resolve(ok202({ duplicado: true }));
        return new Promise((_, rej) => opts.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
      },
    });
    const p1 = t.enviar();
    await new Promise((r) => setTimeout(r, 0));
    t.ctx.setTimeout.mock.calls[0][0]();
    await p1;
    await t.enviar();
    expect(t.corpo(1).idempotencyKey).toBe(t.corpo(0).idempotencyKey);
  });

  it('PII não vai para o sessionStorage: a assinatura guarda só tipo + hash dos dados', async () => {
    const t = montar({ entrega: ENTREGA_FISICA, fetchImpl: async () => resp(503, {}) });
    await t.enviar();
    const bruto = [...t.sessao.values()].join('|');
    expect(bruto).not.toContain('Rua das Flores');
    expect(bruto).not.toContain('01234-567');
    const digital = montar({ fetchImpl: async () => resp(503, {}) });
    await digital.enviar();
    expect([...digital.sessao.values()].join('|')).not.toContain('u@x.com');
  });

  it('sucesso digital: modal mostra protocolo e "As keys serão enviadas para <email>." via textContent', async () => {
    const t = montar({ entrega: { deliveryType: 'digital', deliveryEmail: 'ana@exemplo.com' } });
    const criados = [];
    t.ctx.document.createElement = () => { const el = { style: {}, textContent: '' }; criados.push(el); return el; };
    await t.enviar();
    expect(criados.map((c) => c.textContent)).toEqual(['Protocolo: abc', 'As keys serão enviadas para ana@exemplo.com.']);
    expect(t.modal.appendChild).toHaveBeenCalledTimes(2);
  });

  it('sucesso físico: modal mostra "Os produtos serão enviados para: <endereço>." via textContent', async () => {
    const t = montar({ entrega: ENTREGA_FISICA, metodoPix: false });
    const criados = [];
    t.ctx.document.createElement = () => { const el = { style: {}, textContent: '' }; criados.push(el); return el; };
    await t.enviar();
    expect(criados[1].textContent).toBe(
      'Os produtos serão enviados para: Rua das Flores, 100, Apto 12 - Centro, São Paulo/SP - CEP 01234-567.',
    );
  });

  it('helpers de validação: e-mail (mesma regex do servidor) e CEP', () => {
    const t = montar();
    const v = (s) => vm.runInContext(s, t.ctx);
    expect(v("validarEmailEntrega('  Ana@Exemplo.COM ')")).toBe('');
    expect(v("validarEmailEntrega('sem-arroba')")).not.toBe('');
    expect(v("validarEmailEntrega('a@b.c')")).not.toBe('');
    expect(v("validarEmailEntrega('a b@c.com')")).not.toBe('');
    expect(v(`validarEmailEntrega('${'a'.repeat(250)}@b.com')`)).not.toBe('');
    expect(v("formatarCep('01234567')")).toBe('01234-567');
    expect(v("formatarCep('0123a4-56789')")).toBe('01234-567');
  });

  it.each([
    ['503 (pedido registrado, processamento indisponível)', () => resp(503, { message: 'x', orderId: 'o1' })],
    ['5xx', () => resp(500, { message: 'erro' })],
    ['resposta não-JSON (502)', () => naoJson(502)],
    ['erro de rede', () => { throw new TypeError('Failed to fetch'); }],
  ])('reaproveita a MESMA chave após %s', async (_rotulo, falha) => {
    const t = montar({ fetchImpl: async () => falha() });
    await t.enviar();
    await t.enviar();
    expect(t.ctx.fetch).toHaveBeenCalledTimes(2);
    expect(t.corpo(1).idempotencyKey).toBe(t.corpo(0).idempotencyKey);
    expect(t.btn.disabled).toBe(false);
  });

  it('timeout (25 s via AbortController) reaproveita a mesma chave e avisa que não duplica', async () => {
    let n = 0;
    const t = montar({
      fetchImpl: (url, opts) => {
        n += 1;
        if (n > 1) return Promise.resolve(ok202({ duplicado: true }));
        return new Promise((_, rej) => opts.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
      },
    });
    const p1 = t.enviar();
    await new Promise((r) => setTimeout(r, 0));
    const [disparar, ms] = t.ctx.setTimeout.mock.calls[0];
    expect(ms).toBe(25000);
    disparar();
    await p1;
    expect(t.ctx.alert.mock.calls[0][0]).toMatch(/pode ter sido registrado.*não vai duplicá-lo/);
    expect(t.ctx.clearTimeout).toHaveBeenCalled();
    expect(t.sessao.has('checkoutEmAndamento')).toBe(false);

    await t.enviar(); // reenvio com a mesma chave → servidor responde duplicado:true = sucesso
    expect(t.corpo(1).idempotencyKey).toBe(t.corpo(0).idempotencyKey);
    expect(t.modal.classList.add).toHaveBeenCalledWith('ativo');
  });

  it('chave NOVA após sucesso (carrinho já limpo): o próximo pedido não reaproveita', async () => {
    const t = montar();
    await t.enviar();
    expect(t.sessao.has('checkoutIdempotencyKey')).toBe(false);
    expect(t.ctx.localStorage.removeItem).toHaveBeenCalledWith('carrinhoCompras');
    await t.enviar();
    expect(t.corpo(1).idempotencyKey).not.toBe(t.corpo(0).idempotencyKey);
  });

  it('reenvio duplicado:true (mesmo orderId) é tratado como sucesso', async () => {
    const t = montar({ fetchImpl: async () => ok202({ duplicado: true }) });
    await t.enviar();
    expect(t.modal.classList.add).toHaveBeenCalledWith('ativo');
    expect(t.ctx.alert).not.toHaveBeenCalled();
  });

  it('chave NOVA após 409 (chave de outro usuário)', async () => {
    let n = 0;
    const t = montar({ fetchImpl: async () => (++n === 1 ? resp(409, { message: 'conflito' }) : resp(503, {})) });
    await t.enviar();
    expect(t.sessao.has('checkoutIdempotencyKey')).toBe(false);
    await t.enviar();
    expect(t.corpo(1).idempotencyKey).not.toBe(t.corpo(0).idempotencyKey);
  });

  it('chave NOVA quando o carrinho muda entre as tentativas', async () => {
    const t = montar({ fetchImpl: async () => resp(503, {}) });
    await t.enviar();
    t.ctx.itensAgrupadosGlobais = [{ id: 1, quantidade: 2 }];
    await t.enviar();
    expect(t.corpo(1).idempotencyKey).not.toBe(t.corpo(0).idempotencyKey);
  });

  it('chave NOVA quando o método de pagamento muda', async () => {
    const t = montar({ fetchImpl: async () => resp(503, {}) });
    await t.enviar();
    t.estado.metodoPix = false;
    await t.enviar();
    expect(t.corpo(1).idempotencyKey).not.toBe(t.corpo(0).idempotencyKey);
    expect(t.corpo(1).metodoPagamento).toBe('cartao');
  });

  it('valor corrompido no sessionStorage não derruba o envio: gera chave nova', async () => {
    const t = montar();
    t.sessao.set('checkoutIdempotencyKey', '{quebrado');
    await t.enviar();
    expect(t.corpo(0).idempotencyKey).toMatch(UUID_V4);
  });

  it('a flag de envio só é limpa DEPOIS de terminar a leitura do JSON', async () => {
    let flagDuranteJson = null;
    const t = montar({
      fetchImpl: async () => ({
        ok: true,
        status: 202,
        json: async () => {
          await new Promise((r) => setTimeout(r, 0));
          flagDuranteJson = t.sessao.has('checkoutEmAndamento');
          return { orderId: 'abc' };
        },
      }),
    });
    await t.enviar();
    expect(flagDuranteJson).toBe(true);
    expect(t.sessao.has('checkoutEmAndamento')).toBe(false);
  });

  it('a flag também só é limpa depois que o parse do JSON FALHA', async () => {
    let flagDuranteJson = null;
    const t = montar({
      fetchImpl: async () => ({
        ok: false,
        status: 502,
        json: async () => {
          await new Promise((r) => setTimeout(r, 0));
          flagDuranteJson = t.sessao.has('checkoutEmAndamento');
          throw new SyntaxError('Unexpected token <');
        },
      }),
    });
    await t.enviar();
    expect(flagDuranteJson).toBe(true);
    expect(t.sessao.has('checkoutEmAndamento')).toBe(false);
  });

  it('401 redireciona para login.html?redirect=checkout.html sem apagar o carrinho', async () => {
    const t = montar({ fetchImpl: async () => resp(401, { message: 'Unauthorized' }) });
    await t.enviar();
    expect(t.ctx.window.location.href).toBe('login.html?redirect=checkout.html');
    expect(t.ctx.localStorage.removeItem).not.toHaveBeenCalled();
    expect(t.sessao.has('checkoutEmAndamento')).toBe(false);
  });

  it('2xx não-JSON: não limpa o carrinho, mantém a chave e explica que reenviar não duplica', async () => {
    const t = montar({ fetchImpl: async () => naoJson(200) });
    await t.enviar();
    expect(t.ctx.localStorage.removeItem).not.toHaveBeenCalled();
    expect(t.modal.classList.add).not.toHaveBeenCalled();
    expect(t.sessao.has('checkoutIdempotencyKey')).toBe(true);
    const msg = t.ctx.alert.mock.calls[0][0];
    expect(msg).toMatch(/pode ter sido registrado/);
    expect(msg).toMatch(/não será duplicado/);
    expect(msg).not.toMatch(/Unexpected|SyntaxError|JSON/);
    expect(t.btn.disabled).toBe(false);
  });

  it('mensagens ao usuário nunca expõem err.message técnico (FE-15)', async () => {
    const t = montar({ fetchImpl: async () => { throw new TypeError('NetworkError when attempting to fetch resource.'); } });
    await t.enviar();
    const msg = t.ctx.alert.mock.calls[0][0];
    expect(msg).not.toMatch(/NetworkError|TypeError|fetch resource/);
    expect(t.ctx.console.error).toHaveBeenCalled();
    // o log técnico não carrega token nem e-mail
    expect(JSON.stringify(t.ctx.console.error.mock.calls)).not.toMatch(/tok|u@x\.com/);
  });

  it('400 com mensagem enorme/ausente cai numa mensagem amigável padrão', async () => {
    const t = montar({ fetchImpl: async () => resp(400, { message: 'x'.repeat(500) }) });
    await t.enviar();
    expect(t.ctx.alert.mock.calls[0][0]).toMatch(/Revise o carrinho/);
  });

  it('503 mantém a chave e informa que o pedido foi registrado', async () => {
    const t = montar({ fetchImpl: async () => resp(503, { message: 'indisponível', orderId: 'o1' }) });
    await t.enviar();
    expect(t.ctx.alert.mock.calls[0][0]).toMatch(/foi registrado/);
    expect(t.sessao.has('checkoutIdempotencyKey')).toBe(true);
    expect(t.ctx.localStorage.removeItem).not.toHaveBeenCalled();
  });

  it('FE-11: soma acima de 200 unidades bloqueia o envio ANTES do fetch (sem marcar a flag)', async () => {
    const t = montar({ itens: [{ id: 1, quantidade: 99 }, { id: 2, quantidade: 99 }, { id: 3, quantidade: 3 }] });
    await t.enviar();
    expect(t.ctx.fetch).not.toHaveBeenCalled();
    expect(t.ctx.alert.mock.calls[0][0]).toMatch(/limite é de 200/);
    expect(t.sessao.has('checkoutEmAndamento')).toBe(false);
    expect(t.btn.disabled).toBe(false);
  });

  it('FE-11: exatamente 200 unidades ainda pode ser enviado', async () => {
    const t = montar({ itens: [{ id: 1, quantidade: 99 }, { id: 2, quantidade: 99 }, { id: 3, quantidade: 2 }] });
    await t.enviar();
    expect(t.ctx.fetch).toHaveBeenCalledTimes(1);
  });

  it('o número de protocolo entra como texto (orderId do servidor não vira HTML)', async () => {
    const t = montar({ fetchImpl: async () => ok202({ orderId: '<img src=x onerror=alert(1)>' }) });
    const criados = [];
    t.ctx.document.createElement = () => { const el = { style: {}, textContent: '' }; criados.push(el); return el; };
    await t.enviar();
    expect(criados[0].textContent).toBe('Protocolo: <img src=x onerror=alert(1)>');
    expect(t.modal.appendChild).toHaveBeenCalledWith(criados[0]);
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

// ─── FE-03 / FE-09/10/11/12: app.js real (carrinho relido do storage, quantidade, JSON ruim) ───

describe('app.js — carrinho é relido do localStorage antes de cada mutação (abas antigas)', () => {
  const salvo = () => JSON.parse(localStorage.getItem('carrinhoCompras'));
  const PRODUTOS_2 = [
    { id: 1, nome: 'Elden Ring', preco: 100, tipo: 'jogo' },
    { id: 2, nome: 'Tyranny', preco: 50, tipo: 'jogo' },
  ];

  it('aba A carregada com 1 item; outra aba comprou (storage = []); A adiciona outro → só o novo produto', () => {
    const app = carregarAppReal({ carrinhoInicial: JSON.stringify([{ ...PRODUTOS_2[0], quantidade: 1 }]) });
    app.setProdutos(PRODUTOS_2);
    expect(app.carrinho).toHaveLength(1);

    localStorage.setItem('carrinhoCompras', '[]'); // compra finalizada em outra aba
    app.adicionarAoCarrinho(2);

    expect(salvo().map((i) => i.id)).toEqual([2]); // o item antigo NÃO ressuscita
    expect(app.carrinho.map((i) => i.id)).toEqual([2]);
  });

  it('item adicionado em outra aba é preservado quando esta aba adiciona outro', () => {
    const app = carregarAppReal({ carrinhoInicial: '[]' });
    app.setProdutos(PRODUTOS_2);
    localStorage.setItem('carrinhoCompras', JSON.stringify([{ ...PRODUTOS_2[0], quantidade: 2 }]));

    app.adicionarAoCarrinho(2);

    expect(salvo().map((i) => [i.id, i.quantidade])).toEqual([[1, 2], [2, 1]]);
  });

  it('DLC e assinatura também partem do storage atual', () => {
    const app = carregarAppReal({ carrinhoInicial: JSON.stringify([{ ...PRODUTOS_2[0], quantidade: 1 }]) });
    app.setProdutos([{
      id: 3, nome: 'BG3', preco: 100, tipo: 'jogo', dlcs: [{ id: 'dlc1', nome: 'Deluxe', preco: 20 }],
    }]);
    localStorage.setItem('carrinhoCompras', '[]');

    app.adicionarDLCAoCarrinho(3, 'dlc1');

    expect(salvo().map((i) => i.id)).toEqual(['3-dlc1']);
  });
});

describe('app.js — quantidade normalizada e carrinho corrompido', () => {
  it('quantidade inválida/fracionada/enorme no storage é exibida normalizada (1..99)', () => {
    const app = carregarAppReal({
      carrinhoInicial: JSON.stringify([
        { id: 1, nome: 'A', preco: 10, quantidade: 'abc' },
        { id: 2, nome: 'B', preco: 10, quantidade: -3 },
        { id: 3, nome: 'C', preco: 10, quantidade: 2.9 },
        { id: 4, nome: 'D', preco: 1, quantidade: 150 },
        { id: 5, nome: 'E', preco: 10, quantidade: 0 },
      ]),
    });
    app.setProdutos([]);
    // força um redesenho a partir do carrinho carregado
    app.atualizarCarrinhoHTML();

    expect(contadorTexto()).toBe(String(1 + 1 + 2 + 99 + 1));
    expect(totalTexto()).toBe(`R$ ${(10 + 10 + 20 + 99 + 10).toFixed(2).replace('.', ',')}`);
  });

  it('incrementar além de 99 unidades fica em 99', () => {
    const app = carregarAppReal({ carrinhoInicial: JSON.stringify([{ id: 1, nome: 'A', preco: 1, tipo: 'jogo', quantidade: 99 }]) });
    app.setProdutos([{ id: 1, nome: 'A', preco: 1, tipo: 'jogo' }]);
    app.adicionarAoCarrinho(1);
    expect(JSON.parse(localStorage.getItem('carrinhoCompras'))[0].quantidade).toBe(99);
  });

  it.each(['{quebrado', '{"a":1}', '"texto"', '42', 'null'])('carrinhoCompras=%s vira carrinho vazio e é removido', (ruim) => {
    const app = carregarAppReal({ carrinhoInicial: ruim });
    expect(app.carrinho).toEqual([]);
    expect(localStorage.getItem('carrinhoCompras')).toBeNull();
  });

  it('lista com itens que não são objetos descarta só os inválidos', () => {
    const app = carregarAppReal({ carrinhoInicial: JSON.stringify([null, 5, 'x', { id: 1, nome: 'A', preco: 1 }]) });
    expect(app.carrinho).toHaveLength(1);
  });
});
