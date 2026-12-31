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
  ])('token malformado (%s) → null, e nada é apagado (igual ao token expirado)', (_rotulo, token) => {
    const { dom, user } = obter({ cognitoIdToken: token, cognitoUserEmail: 'u@x.com', carrinhoCompras: CARRINHO });

    expect(user).toBeNull();
    const ls = dom.window.localStorage;
    // O token fica no storage: app.js/dungeon-extras.js leem "sem token" como logout e limpariam o carrinho.
    expect(ls.getItem('cognitoIdToken')).toBe(token);
    expect(ls.getItem('cognitoUserEmail')).toBe('u@x.com');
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

// ═════════════════════════════════════════════════════════════════════════════
// Correções FE-01..FE-15: páginas reais carregadas com TODOS os scripts, na ordem do HTML
// ═════════════════════════════════════════════════════════════════════════════

/**
 * Abre uma página real do disco e executa, na ordem em que aparecem no documento, os <script src>
 * locais e os <script> inline (como o navegador faria). `dom.__erros` junta os erros lançados
 * dentro de listeners (ex.: DOMContentLoaded), que o jsdom só reporta como evento "error".
 */
function abrirPaginaReal(arquivo, { storage = {}, session = {}, fetchImpl } = {}) {
  const erros = [];
  const dom = new JSDOM(ler(arquivo), {
    url: `https://loja.test/${arquivo}`,
    runScripts: 'outside-only',
    virtualConsole: new VirtualConsole(),
    beforeParse(window) {
      Object.entries(storage).forEach(([k, v]) => window.localStorage.setItem(k, v));
      Object.entries(session).forEach(([k, v]) => window.sessionStorage.setItem(k, v));
      window.fetch = fetchImpl || (async () => { throw new TypeError('sem rede nos testes'); });
      window.alert = () => {};
      window.addEventListener('error', (e) => erros.push(String(e.message)));
    },
  });
  const ctx = dom.getInternalVMContext();
  dom.window.document.querySelectorAll('script').forEach((s) => {
    if (s.type && s.type !== 'text/javascript') return; // JSON-LD
    const src = s.getAttribute('src');
    new vm.Script(src ? ler(src) : s.textContent, { filename: src || `${arquivo}#inline` }).runInContext(ctx);
  });
  dom.__erros = erros;
  return dom;
}

const logado = (extra = {}) => ({ cognitoIdToken: tokenValido(), cognitoUserEmail: 'u@x.com', ...extra });
const contador = (dom) => String(dom.window.document.getElementById('cart-count').innerText);
const carrinhoSalvo = (dom) => JSON.parse(dom.window.localStorage.getItem('carrinhoCompras'));

// ─── FE-01: XSS no chat (index.html real) ────────────────────────────────────

describe('FE-01 — index.html real: resposta do assistente nunca gera atributos de evento', () => {
  const PAYLOADS = [
    '[Ver jogo](http://a https://h/onmouseover=alert`1`//produto.html?id=1)',
    '[x](JaVaScRiPt:alert(1))',
    '[x](data:text/html,<script>alert(1)</script>)',
    '[x](https://ok/a b onmouseover=1)',
    '**<img src=x onerror=alert(1)>**',
  ];

  it.each(PAYLOADS)('appendMessage("assistant", %s) → só href/target/rel/style', (payload) => {
    const dom = abrirPaginaReal('index.html', { storage: logado() });
    dom.window.eval(`appendMessage('assistant', ${JSON.stringify(payload)})`);
    const msg = dom.window.document.querySelector('#chat-messages .chat-msg.assistant:last-child');
    const proibidos = [...msg.querySelectorAll('*')].flatMap((el) => [...el.attributes]
      .map((a) => a.name).filter((n) => !['href', 'target', 'rel', 'style'].includes(n)));
    expect(proibidos).toEqual([]);
    expect(msg.querySelector('img,script,svg,iframe')).toBeNull();
    expect(dom.__erros).toEqual([]);
  });

  it('mensagem do usuário continua texto puro', () => {
    const dom = abrirPaginaReal('index.html', { storage: logado() });
    dom.window.eval(`appendMessage('user', '<b>oi</b>')`);
    const msg = dom.window.document.querySelector('#chat-messages .chat-msg.user');
    expect(msg.textContent).toBe('<b>oi</b>');
    expect(msg.querySelector('b')).toBeNull();
  });
});

// ─── FE-03: abas antigas ──────────────────────────────────────────────────────

describe('FE-03 — carrinho relido do localStorage (app.js real em index.html)', () => {
  const ITEM1 = { id: 1, nome: 'Elden Ring', preco: 100, tipo: 'jogo', quantidade: 1 };
  const PRODUTOS = [
    { id: 1, nome: 'Elden Ring', preco: 100, tipo: 'jogo' },
    { id: 2, nome: 'Tyranny', preco: 50, tipo: 'jogo' },
  ];

  async function abaA({ cart = [ITEM1], token = tokenValido() } = {}) {
    const dom = abrirPaginaReal('index.html', {
      storage: { cognitoIdToken: token, cognitoUserEmail: 'u@x.com', carrinhoCompras: JSON.stringify(cart) },
    });
    await dispararDOMContentLoaded(dom);
    dom.window.eval(`produtosGlobais = ${JSON.stringify(PRODUTOS)}`);
    return dom;
  }

  it('aba A com 1 item; outra aba comprou (storage []); A adiciona outro → storage só com o novo', async () => {
    const dom = await abaA();
    expect(contador(dom)).toBe('1');

    dom.window.localStorage.setItem('carrinhoCompras', '[]'); // compra em outra aba
    dom.window.eval('adicionarAoCarrinho(2)');

    expect(carrinhoSalvo(dom).map((i) => i.id)).toEqual([2]);
    expect(contador(dom)).toBe('1');
  });

  it('item adicionado em outra aba não é perdido quando esta aba adiciona outro', async () => {
    const dom = await abaA({ cart: [] });
    dom.window.localStorage.setItem('carrinhoCompras', JSON.stringify([{ ...ITEM1, quantidade: 3 }]));
    dom.window.eval('adicionarAoCarrinho(2)');
    expect(carrinhoSalvo(dom).map((i) => [i.id, i.quantidade])).toEqual([[1, 3], [2, 1]]);
  });

  it('evento "storage" da chave carrinhoCompras atualiza o contador', async () => {
    const dom = await abaA();
    expect(contador(dom)).toBe('1');

    dom.window.localStorage.setItem('carrinhoCompras', JSON.stringify([
      { ...ITEM1, quantidade: 2 }, { id: 2, nome: 'Tyranny', preco: 50, quantidade: 3 },
    ]));
    dom.window.dispatchEvent(new dom.window.StorageEvent('storage', { key: 'carrinhoCompras' }));

    expect(contador(dom)).toBe('5');
    expect(dom.window.document.getElementById('total-carrinho').innerText).toBe('R$ 350,00');
  });

  it('evento "storage" de outra chave é ignorado', async () => {
    const dom = await abaA();
    dom.window.localStorage.setItem('carrinhoCompras', '[]');
    dom.window.dispatchEvent(new dom.window.StorageEvent('storage', { key: 'outraChave' }));
    expect(contador(dom)).toBe('1');
  });

  it('remover uma linha que outra aba já comprou não regrava o carrinho antigo', async () => {
    const dom = await abaA();
    dom.window.localStorage.setItem('carrinhoCompras', '[]');
    dom.window.eval('removerDoCarrinho(0)');
    expect(carrinhoSalvo(dom)).toEqual([]);
  });

  it('remover usa a linha que o usuário viu, mesmo se outra aba reordenou o carrinho', async () => {
    const dom = await abaA({ cart: [ITEM1, { id: 2, nome: 'Tyranny', preco: 50, quantidade: 1 }] });
    // outra aba removeu o item 1: agora o índice 0 do storage é o Tyranny
    dom.window.localStorage.setItem('carrinhoCompras', JSON.stringify([{ id: 2, nome: 'Tyranny', preco: 50, quantidade: 1 }]));
    dom.window.eval('removerDoCarrinho(1)'); // usuário clicou no Tyranny (índice 1 na tela antiga)
    expect(carrinhoSalvo(dom)).toEqual([]);
  });

  it('token EXPIRADO: carrinho salvo preservado após evento storage e a tela fica zerada', async () => {
    const dom = await abaA({ token: tokenExpirado() });
    dom.window.dispatchEvent(new dom.window.StorageEvent('storage', { key: 'carrinhoCompras' }));
    expect(JSON.parse(dom.window.localStorage.getItem('carrinhoCompras'))).toHaveLength(1);
    expect(contador(dom)).toBe('0');
  });

  it('SEM sessão: o carrinho não é persistido ao adicionar (exige login)', async () => {
    const dom = abrirPaginaReal('index.html');
    await dispararDOMContentLoaded(dom);
    dom.window.eval(`produtosGlobais = ${JSON.stringify(PRODUTOS)}`);
    dom.window.eval('adicionarAoCarrinho(2)');
    expect(dom.window.localStorage.getItem('carrinhoCompras')).toBeNull();
  });
});

// ─── FE-04: logout limpa dados pessoais (auth.js e dungeon-extras.js) ─────────

describe('FE-04 — os dois botões "Sair" apagam sessão, carrinho e dados pessoais', () => {
  const PESSOAIS_LOCAL = ['cognitoIdToken', 'cognitoUserEmail', 'carrinhoCompras', 'calabouco_perfil', 'calabouco_historico'];
  const botoes = [
    ['auth.js (#auth-header-slot)', (doc) => doc.querySelector('#auth-header-slot button')],
    ['dungeon-extras.js (a[href="#sair"])', (doc) => doc.querySelector('a[href="#sair"]')],
  ];

  async function paginaLogada() {
    const dom = abrirPaginaReal('index.html', {
      storage: logado({
        carrinhoCompras: CARRINHO,
        calabouco_perfil: '{"nome":"Fulano","avatar":"x"}',
        calabouco_historico: '[{"data":"01/01/2025","itens":1,"total":10}]',
        calabouco_steam_reviews_v4: '{"1":[]}',
      }),
      session: { checkoutEmAndamento: String(Date.now()), checkoutIdempotencyKey: '{"chave":"k","assinatura":"s"}' },
    });
    await dispararDOMContentLoaded(dom);
    return dom;
  }

  it.each(botoes)('clicar em Sair de %s remove as chaves pessoais', async (_nome, achar) => {
    const dom = await paginaLogada();
    const btn = achar(dom.window.document);
    expect(btn).not.toBeNull();
    PESSOAIS_LOCAL.forEach((k) => expect(dom.window.localStorage.getItem(k)).not.toBeNull());

    btn.click();

    PESSOAIS_LOCAL.forEach((k) => expect(dom.window.localStorage.getItem(k)).toBeNull());
    expect(dom.window.sessionStorage.getItem('checkoutEmAndamento')).toBeNull();
    expect(dom.window.sessionStorage.getItem('checkoutIdempotencyKey')).toBeNull();
    // preferência/conteúdo não pessoal permanece
    expect(dom.window.localStorage.getItem('calabouco_steam_reviews_v4')).toBe('{"1":[]}');
  });

  it('dungeon-extras.js não duplica a lógica: o "Sair" chama sairDaConta() do auth.js', () => {
    const extras = ler('dungeon-extras.js');
    expect(extras).toContain('sairDaConta();');
    expect(extras).not.toContain('removeItem("cognitoIdToken")');
    expect(extras).not.toContain('logoutUsuario');
  });

  it('carrinho.html também carrega auth.js antes de dungeon-extras.js (o "Sair" precisa dele)', () => {
    const html = ler('carrinho.html');
    expect(html.indexOf('<script src="auth.js"></script>')).toBeGreaterThan(-1);
    expect(html.indexOf('<script src="auth.js"></script>')).toBeLessThan(html.indexOf('<script src="dungeon-extras.js"></script>'));
  });
});

// ─── FE-05: CSS do carrinho lateral ───────────────────────────────────────────

describe('FE-05 — carrinho lateral fechado fica fora da tela em qualquer largura', () => {
  const css = ler('style.css');
  const regra = (seletor) => {
    const m = css.match(new RegExp(`(?:^|\\n)${seletor.replace(/\./g, '\\.')}\\s*\\{([^}]*)\\}`));
    return m ? m[1] : null;
  };

  it('a regra fechada usa translateX(100%) + visibility:hidden e não usa mais right:-400px', () => {
    const fechada = regra('.carrinho-lateral');
    expect(fechada).toMatch(/right:\s*0\s*;/);
    expect(fechada).toMatch(/transform:\s*translateX\(100%\)/);
    expect(fechada).toMatch(/visibility:\s*hidden/);
    expect(fechada).toMatch(/transition:[^;]*transform[^;]*visibility/);
    expect(css).not.toContain('-400px');
    expect(css).not.toMatch(/\.carrinho-lateral[^{]*\{[^}]*right:\s*-/);
  });

  it('a regra .ativo traz o painel de volta e o torna visível', () => {
    const ativa = regra('.carrinho-lateral.ativo');
    expect(ativa).toMatch(/transform:\s*translateX\(0\)/);
    expect(ativa).toMatch(/visibility:\s*visible/);
  });

  it('o CSS é aplicado no jsdom: fechado = hidden, aberto = visible', () => {
    const dom = new JSDOM(`<!doctype html><style>${css}</style><div class="carrinho-lateral" id="c"></div>`);
    const el = dom.window.document.getElementById('c');
    expect(dom.window.getComputedStyle(el).visibility).toBe('hidden');
    el.classList.add('ativo');
    expect(dom.window.getComputedStyle(el).visibility).toBe('visible');
  });

  it('em telas ≤600px o painel continua 100% de largura (e fechado segue fora da tela pelo transform)', () => {
    const mobile = css.match(/@media \(max-width: 600px\) \{[\s\S]*?\.carrinho-lateral \{\s*max-width: 100%;\s*\}/);
    expect(mobile).not.toBeNull();
  });

  it('nenhum JS posiciona o carrinho via style.right', () => {
    ['app.js', 'dungeon-extras.js', 'auth.js'].forEach((f) => {
      expect(ler(f)).not.toMatch(/carrinho-lateral[\s\S]{0,80}style\.right|style\.right[\s\S]{0,80}carrinho-lateral/);
    });
  });
});

// ─── FE-07: abrirChat ─────────────────────────────────────────────────────────

describe('FE-07 — abrirChat() abre (nunca fecha), foca o input e fecha o carrinho antes', () => {
  const abrir = () => abrirPaginaReal('index.html', { storage: logado() });
  const box = (dom) => dom.window.document.getElementById('chat-box');

  it('fechado → abre e foca #chat-input', () => {
    const dom = abrir();
    dom.window.eval('abrirChat()');
    expect(box(dom).style.display).toBe('flex');
    expect(dom.window.document.activeElement.id).toBe('chat-input');
  });

  it('já aberto → continua aberto (não alterna)', () => {
    const dom = abrir();
    dom.window.eval('abrirChat(); abrirChat()');
    expect(box(dom).style.display).toBe('flex');
  });

  it('o botão flutuante (toggleChat) continua alternando, inclusive depois de abrirChat', () => {
    const dom = abrir();
    dom.window.eval('abrirChat()');
    dom.window.eval('toggleChat()');
    expect(box(dom).style.display).toBe('none');
    dom.window.eval('toggleChat()');
    expect(box(dom).style.display).toBe('flex');
  });

  it('com o carrinho aberto, fecha o carrinho e abre o chat', () => {
    const dom = abrir();
    const doc = dom.window.document;
    dom.window.eval('abrirCarrinho()');
    expect(doc.getElementById('carrinho-lateral').classList.contains('ativo')).toBe(true);

    dom.window.eval('abrirChat()');

    expect(doc.getElementById('carrinho-lateral').classList.contains('ativo')).toBe(false);
    expect(doc.body.classList.contains('carrinho-aberto')).toBe(false);
    expect(box(dom).style.display).toBe('flex');
    expect(doc.activeElement.id).toBe('chat-input');
  });

  it('o botão inline do Oráculo chama abrirChat()', () => {
    const dom = abrir();
    expect(dom.window.document.querySelector('.btn-oraculo-inline').getAttribute('onclick')).toBe('abrirChat()');
  });
});

// ─── FE-08: Escape e foco no carrinho lateral ─────────────────────────────────

describe('FE-08 — Escape fecha o carrinho; foco vai ao ✖ e volta a quem abriu', () => {
  function pagina(arquivo = 'index.html') {
    const dom = abrirPaginaReal(arquivo, { storage: logado() });
    const doc = dom.window.document;
    const abridor = doc.createElement('button');
    abridor.id = 'abridor-teste';
    doc.body.appendChild(abridor);
    return { dom, doc, abridor, lateral: doc.getElementById('carrinho-lateral') };
  }
  const escape = (dom) => dom.window.document.dispatchEvent(
    new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

  it.each(['index.html', 'produto.html'])('%s: abrir foca o botão ✖, Escape fecha e devolve o foco', (arquivo) => {
    const { dom, doc, abridor, lateral } = pagina(arquivo);
    abridor.focus();
    expect(doc.activeElement).toBe(abridor);

    dom.window.eval('toggleCarrinho()');

    expect(lateral.classList.contains('ativo')).toBe(true);
    expect(doc.activeElement).toBe(lateral.querySelector('.btn-fechar'));
    expect(lateral.getAttribute('aria-hidden')).toBe('false');
    expect(doc.querySelector('.btn-abrir-carrinho').getAttribute('aria-expanded')).toBe('true');

    escape(dom);

    expect(lateral.classList.contains('ativo')).toBe(false);
    expect(doc.getElementById('overlay').classList.contains('ativo')).toBe(false);
    expect(doc.activeElement).toBe(abridor);
    expect(lateral.getAttribute('aria-hidden')).toBe('true');
    expect(doc.querySelector('.btn-abrir-carrinho').getAttribute('aria-expanded')).toBe('false');
  });

  it('fechar pelo toggle (✖ / overlay) também devolve o foco', () => {
    const { dom, doc, abridor } = pagina();
    abridor.focus();
    dom.window.eval('toggleCarrinho()');
    dom.window.eval('toggleCarrinho()');
    expect(doc.activeElement).toBe(abridor);
  });

  it('Escape com o carrinho fechado não faz nada (nem tira o foco)', () => {
    const { dom, doc, abridor, lateral } = pagina();
    abridor.focus();
    escape(dom);
    expect(lateral.classList.contains('ativo')).toBe(false);
    expect(doc.activeElement).toBe(abridor);
  });

  it('adicionar item com o carrinho já aberto não troca o elemento que recebe o foco ao fechar', () => {
    const { dom, doc, abridor } = pagina();
    abridor.focus();
    dom.window.eval('abrirCarrinho()');
    dom.window.eval('abrirCarrinho()'); // ex.: adicionar mais um item
    escape(dom);
    expect(doc.activeElement).toBe(abridor);
  });

  it('as páginas têm o botão ✖ e aria-hidden inicial no painel', () => {
    ['index.html', 'produto.html'].forEach((arquivo) => {
      const { lateral } = pagina(arquivo);
      expect(lateral.querySelector('.btn-fechar')).not.toBeNull();
      expect(lateral.getAttribute('aria-hidden')).toBe('true');
    });
  });
});

// ─── FE-09: carrinho.html agrupa por ID + plano ───────────────────────────────

describe('FE-09 — carrinho.html agrupa por ID + plano e normaliza quantidades', () => {
  function abrirCarrinhoHtml(storage) {
    return new JSDOM(ler('carrinho.html'), {
      url: 'https://loja.test/carrinho.html',
      runScripts: 'dangerously',
      virtualConsole: new VirtualConsole(),
      beforeParse(window) {
        Object.entries(storage).forEach(([k, v]) => window.localStorage.setItem(k, v));
      },
    });
  }
  const cards = (dom) => [...dom.window.document.querySelectorAll('.carrinho-item-card')];
  const qtds = (dom) => cards(dom).map((c) => c.querySelector('.qtd-controle span').textContent);

  it('dois itens de mesmo nome e ids diferentes ficam em linhas separadas e "+" preserva os ids', () => {
    const dom = abrirCarrinhoHtml({
      carrinhoCompras: JSON.stringify([
        { id: 1, nome: 'Edição Especial', preco: 10, quantidade: 1 },
        { id: 2, nome: 'Edição Especial', preco: 20, quantidade: 2 },
      ]),
    });
    expect(cards(dom)).toHaveLength(2);

    dom.window.document.querySelector('button[data-acao="mais"]').click();

    expect(carrinhoSalvo(dom).map((i) => [i.id, i.quantidade])).toEqual([[1, 2], [2, 2]]);
  });

  it('mesma assinatura (mesmo id) com planos diferentes → linhas separadas; mesmo plano soma', () => {
    const wow = (planoId, planoLabel) => ({ id: 19, nome: 'World of Warcraft', tipo: 'assinatura', preco: 50, planoId, planoLabel });
    const dom = abrirCarrinhoHtml({
      carrinhoCompras: JSON.stringify([wow('wow-1m', '1 mês'), wow('wow-3m', '3 meses'), wow('wow-1m', '1 mês')]),
    });
    expect(cards(dom)).toHaveLength(2);
    expect(qtds(dom)).toEqual(['2', '1']);
  });

  it('quantidade inválida/enorme é exibida normalizada (1..99) e "+" não passa de 99', () => {
    const dom = abrirCarrinhoHtml({
      carrinhoCompras: JSON.stringify([
        { id: 1, nome: 'A', preco: 1, quantidade: 'abc' },
        { id: 2, nome: 'B', preco: 1, quantidade: -2 },
        { id: 3, nome: 'C', preco: 1, quantidade: 500 },
      ]),
    });
    expect(qtds(dom)).toEqual(['1', '1', '99']);
    dom.window.document.querySelectorAll('button[data-acao="mais"]')[2].click();
    expect(carrinhoSalvo(dom)[2].quantidade).toBe(99);
  });

  it('nome com HTML é exibido como texto', () => {
    const dom = abrirCarrinhoHtml({ carrinhoCompras: JSON.stringify([{ id: 1, nome: '<img src=x onerror=alert(1)>', preco: 1 }]) });
    expect(dom.window.document.querySelector('.carrinho-item-card img')).toBeNull();
    expect(dom.window.document.querySelector('.carrinho-item-info h3').textContent).toBe('<img src=x onerror=alert(1)>');
  });
});

// ─── Helpers do checkout.html real: tipo de mídia + modal de entrega ─────────

const doc = (dom) => dom.window.document;
const porId = (dom, id) => doc(dom).getElementById(id);

function escolherTipoMidia(dom, tipo) {
  const radio = porId(dom, `midia-${tipo}`);
  radio.checked = true;
  radio.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
}

function preencherCampo(dom, nome, valor) {
  const campo = porId(dom, `entrega-${nome}`);
  campo.value = valor;
  campo.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

const clicarConfirmarModal = (dom) => porId(dom, 'btn-entrega-confirmar').click();
const clicarCancelarModal = (dom) => porId(dom, 'btn-entrega-cancelar').click();
const modalAberto = (dom) => !porId(dom, 'modal-entrega').hidden;
const teclar = (dom, key, alvo, extra = {}) => (alvo || doc(dom)).dispatchEvent(
  new dom.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra }),
);

const ENDERECO_OK = {
  street: 'Rua das Flores, 100', complement: 'Apto 12', neighborhood: 'Centro',
  city: 'São Paulo', state: 'SP', zipCode: '01234567',
};

function preencherEndereco(dom, e = ENDERECO_OK) {
  Object.entries(e).forEach(([nome, valor]) => preencherCampo(dom, nome, valor));
}

function confirmarDigital(dom, email = 'ana@exemplo.com') {
  escolherTipoMidia(dom, 'digital');
  preencherCampo(dom, 'email', email);
  clicarConfirmarModal(dom);
}

function confirmarFisica(dom, e = ENDERECO_OK) {
  escolherTipoMidia(dom, 'physical');
  preencherEndereco(dom, e);
  clicarConfirmarModal(dom);
}

// ─── FE-11: checkout.html (página real) ───────────────────────────────────────

describe('FE-11 — checkout.html normaliza quantidades e bloqueia mais de 200 unidades', () => {
  async function checkout(cart, opcoes = {}) {
    const dom = abrirPaginaReal('checkout.html', { storage: logado({ carrinhoCompras: JSON.stringify(cart) }), ...opcoes });
    // O jsdom já dispara o DOMContentLoaded sozinho após o parse; disparar de novo duplicaria o
    // resumo (o handler real soma em totalBruto), então só esperamos o handler terminar.
    await new Promise((r) => setTimeout(r, 25));
    return dom;
  }
  const grupos = (dom) => JSON.parse(dom.window.eval('JSON.stringify(itensAgrupadosGlobais)'));

  it('quantidade → inteiro 1..99 e o total usa a quantidade normalizada', async () => {
    const dom = await checkout([
      { id: 1, nome: 'A', preco: 10, quantidade: 'abc' },
      { id: 2, nome: 'B', preco: 10, quantidade: -3 },
      { id: 3, nome: 'C', preco: 10, quantidade: 2.9 },
      { id: 4, nome: 'D', preco: 1, quantidade: 500 },
      { id: 5, nome: 'E', preco: 10, quantidade: 0 },
    ]);
    expect(grupos(dom).map((g) => g.quantidade)).toEqual([1, 1, 2, 99, 1]);
    // checkout.html grava em innerText (o jsdom não o implementa e o guarda como propriedade comum)
    expect(dom.window.document.getElementById('total-resumo').innerText).toBe('R$ 149,00');
  });

  it('linhas repetidas do mesmo item somam, limitadas a 99', async () => {
    const dom = await checkout([{ id: 1, nome: 'A', preco: 1, quantidade: 60 }, { id: 1, nome: 'A', preco: 1, quantidade: 60 }]);
    expect(grupos(dom).map((g) => g.quantidade)).toEqual([99]);
  });

  it('mais de 200 unidades: alerta amigável e NENHUM fetch ao /orders', async () => {
    const chamadas = [];
    const dom = await checkout(
      [{ id: 1, nome: 'A', preco: 1, quantidade: 99 }, { id: 2, nome: 'B', preco: 1, quantidade: 99 }, { id: 3, nome: 'C', preco: 1, quantidade: 5 }],
      { fetchImpl: async (url) => { chamadas.push(url); throw new TypeError('x'); } },
    );
    const alertas = [];
    dom.window.alert = (m) => alertas.push(m);
    await dom.window.eval('finalizarCompra({ preventDefault() {} })');
    expect(alertas).toHaveLength(1);
    expect(alertas[0]).toMatch(/203 unidades.*limite é de 200/);
    expect(chamadas).toEqual([]);
  });

  it('fluxo real: envia idempotencyKey UUID v4 e, no sucesso, limpa carrinho e chave', async () => {
    const pedidos = [];
    const dom = await checkout([{ id: 1, nome: 'A', preco: 10, quantidade: 2 }], {
      fetchImpl: async (url, opts) => {
        if (String(url).includes('config.json')) return { ok: true, status: 200, json: async () => ({ apiUrl: 'https://api.test' }) };
        pedidos.push({ url, body: JSON.parse(opts.body), headers: opts.headers });
        return { ok: true, status: 202, json: async () => ({ orderId: '<b>ord-1</b>', status: 'PENDENTE' }) };
      },
    });
    confirmarDigital(dom); // o pedido só sai com tipo de mídia + destino confirmados
    await dom.window.eval('finalizarCompra({ preventDefault() {} })');

    expect(pedidos).toHaveLength(1);
    expect(pedidos[0].url).toBe('https://api.test/orders');
    expect(pedidos[0].body.idempotencyKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(pedidos[0].body.itens[0]).toMatchObject({ id: 1, quantidade: 2 });
    expect(pedidos[0].body.metodoPagamento).toBe('cartao');
    expect(dom.window.localStorage.getItem('carrinhoCompras')).toBeNull();
    expect(dom.window.sessionStorage.getItem('checkoutIdempotencyKey')).toBeNull();
    expect(dom.window.sessionStorage.getItem('checkoutEmAndamento')).toBeNull();
    const modal = dom.window.document.getElementById('modal-sucesso-cartao');
    expect(modal.classList.contains('ativo')).toBe(true);
    expect(modal.querySelector('b')).toBeNull(); // orderId do servidor entra como texto
    expect(modal.textContent).toContain('Protocolo: <b>ord-1</b>');
  });

  it('503 e depois novo clique: a segunda requisição reutiliza a MESMA chave (página real)', async () => {
    const chaves = [];
    const dom = await checkout([{ id: 1, nome: 'A', preco: 10, quantidade: 1 }], {
      fetchImpl: async (url, opts) => {
        if (String(url).includes('config.json')) return { ok: true, status: 200, json: async () => ({ apiUrl: 'https://api.test' }) };
        chaves.push(JSON.parse(opts.body).idempotencyKey);
        return { ok: false, status: 503, json: async () => ({ message: 'indisponível', orderId: 'o1' }) };
      },
    });
    confirmarDigital(dom);
    await dom.window.eval('finalizarCompra({ preventDefault() {} })');
    await dom.window.eval('finalizarCompra({ preventDefault() {} })');
    expect(chaves).toHaveLength(2);
    expect(chaves[1]).toBe(chaves[0]);
    expect(dom.window.document.getElementById('btn-confirmar').disabled).toBe(false);
  });

  it('carrinhoCompras corrompido: checkout não quebra, trata como vazio e remove o valor', async () => {
    const dom = abrirPaginaReal('checkout.html', { storage: logado({ carrinhoCompras: '{quebrado' }) });
    await dispararDOMContentLoaded(dom);
    expect(dom.__erros).toEqual([]);
    expect(dom.window.localStorage.getItem('carrinhoCompras')).toBeNull();
    expect(dom.window.document.getElementById('lista-resumo').children).toHaveLength(0);
  });
});

// ─── FE-12: carrinhoCompras corrompido em cada página/script real ─────────────

describe('FE-12 — carrinhoCompras="{quebrado" não derruba nenhuma página', () => {
  const RUIM = '{quebrado';

  it('index.html (app.js + dungeon-extras.js): carrega, contador 0 e valor ruim removido', async () => {
    let dom;
    expect(() => { dom = abrirPaginaReal('index.html', { storage: logado({ carrinhoCompras: RUIM }) }); }).not.toThrow();
    await dispararDOMContentLoaded(dom);
    expect(dom.__erros).toEqual([]);
    expect(contador(dom)).toBe('0');
    expect(dom.window.localStorage.getItem('carrinhoCompras')).toBeNull();
  });

  it('produto.html: carrega sem erro', async () => {
    let dom;
    expect(() => { dom = abrirPaginaReal('produto.html', { storage: logado({ carrinhoCompras: RUIM }) }); }).not.toThrow();
    await dispararDOMContentLoaded(dom);
    expect(dom.__erros).toEqual([]);
    expect(dom.window.localStorage.getItem('carrinhoCompras')).toBeNull();
  });

  it('perfil.html: ficha carrega com "0" na mochila e remove o valor ruim', async () => {
    const dom = abrirPaginaReal('perfil.html', {
      storage: logado({ carrinhoCompras: RUIM }),
      fetchImpl: async (url) => (String(url).includes('config.json')
        ? { ok: true, status: 200, json: async () => ({ apiUrl: 'https://api.test' }) }
        : { ok: true, status: 200, json: async () => [] }),
    });
    await dispararDOMContentLoaded(dom);
    expect(dom.__erros).toEqual([]);
    expect(dom.window.document.getElementById('stat-mochila').textContent).toBe('0');
    expect(dom.window.localStorage.getItem('carrinhoCompras')).toBeNull();
  });

  it('carrinho.html (inline + dungeon-extras): mostra a mochila vazia e remove o valor ruim', async () => {
    const dom = abrirPaginaReal('carrinho.html', { storage: logado({ carrinhoCompras: RUIM }) });
    await dispararDOMContentLoaded(dom);
    expect(dom.__erros).toEqual([]);
    expect(dom.window.document.getElementById('btn-ir-checkout').disabled).toBe(true);
    expect(dom.window.document.getElementById('lista-carrinho-pagina').textContent).toContain('Tua mochila está vazia');
    expect(dom.window.localStorage.getItem('carrinhoCompras')).toBeNull();
  });

  it('carrinho.html com JSON válido que não é array também vira vazio', async () => {
    const dom = abrirPaginaReal('carrinho.html', { storage: logado({ carrinhoCompras: '{"a":1}' }) });
    await dispararDOMContentLoaded(dom);
    expect(dom.__erros).toEqual([]);
    expect(dom.window.localStorage.getItem('carrinhoCompras')).toBeNull();
  });

  it('dungeon-extras.js sozinho (com auth.js): contador da mochila trata o valor ruim como vazio', async () => {
    const dom = criarPagina({
      html: '<header><div class="header-actions"><a class="dungeon-header-cart-btn" href="#">Mochila</a></div></header><main class="container"></main>',
      scripts: ['auth.js', 'dungeon-extras.js'],
      storage: logado({ carrinhoCompras: RUIM }),
    });
    const erros = [];
    dom.window.addEventListener('error', (e) => erros.push(e.message));
    await dispararDOMContentLoaded(dom);
    expect(erros).toEqual([]);
    expect(dom.window.localStorage.getItem('carrinhoCompras')).toBeNull();
  });

  it('JWT malformado: obterUsuarioLogado() é null e o carrinho continua no storage (index real)', async () => {
    const dom = abrirPaginaReal('index.html', {
      storage: { cognitoIdToken: 'abc', cognitoUserEmail: 'u@x.com', carrinhoCompras: CARRINHO },
    });
    await dispararDOMContentLoaded(dom);
    expect(dom.window.eval('obterUsuarioLogado()')).toBeNull();
    expect(dom.window.localStorage.getItem('carrinhoCompras')).toBe(CARRINHO);
    expect(dom.window.localStorage.getItem('cognitoIdToken')).toBe('abc');
  });

  it('JWT malformado no checkout: redireciona ao login sem apagar o carrinho', async () => {
    const dom = abrirPaginaReal('checkout.html', {
      storage: { cognitoIdToken: 'a.%%%.c', cognitoUserEmail: 'u@x.com', carrinhoCompras: CARRINHO },
    });
    await dispararDOMContentLoaded(dom);
    expect(dom.window.localStorage.getItem('carrinhoCompras')).toBe(CARRINHO);
  });
});

// ─── FE-15: login.html mostra mensagens amigáveis ─────────────────────────────

describe('FE-15 — login.html (código real) nunca mostra erro técnico do Cognito', () => {
  async function tentarLogin(respostaCognito) {
    const dom = abrirPaginaReal('login.html', {
      fetchImpl: async (url) => (String(url).includes('config.json')
        ? { ok: true, status: 200, json: async () => ({ region: 'us-east-1', clientId: 'c' }) }
        : respostaCognito()),
    });
    dom.window.document.getElementById('auth-email').value = 'a@b.com';
    dom.window.document.getElementById('auth-senha').value = 'Senha123';
    await dom.window.eval('enviarAuth({ preventDefault() {} })');
    const erro = dom.window.document.getElementById('auth-erro');
    return { dom, texto: erro.textContent, visivel: erro.style.display === 'block' };
  }

  it('resposta não-JSON do Cognito → mensagem amigável', async () => {
    const { texto, visivel, dom } = await tentarLogin(() => ({
      ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token < in JSON at position 0'); },
    }));
    expect(visivel).toBe(true);
    expect(texto).toMatch(/Não foi possível concluir a operação/);
    expect(texto).not.toMatch(/Unexpected|JSON|SyntaxError/);
    expect(dom.window.localStorage.getItem('cognitoIdToken')).toBeNull();
  });

  it('NEW_PASSWORD_REQUIRED sem AuthenticationResult → mensagem amigável', async () => {
    const { texto, visivel, dom } = await tentarLogin(() => ({
      ok: true, status: 200, json: async () => ({ ChallengeName: 'NEW_PASSWORD_REQUIRED', Session: 'abc' }),
    }));
    expect(visivel).toBe(true);
    expect(texto).toMatch(/etapa extra de verificação/);
    expect(texto).not.toMatch(/NEW_PASSWORD_REQUIRED|Cannot read|undefined|TypeError/);
    expect(dom.window.localStorage.getItem('cognitoIdToken')).toBeNull();
  });

  it('login com senha errada continua com a mensagem traduzida', async () => {
    const { texto } = await tentarLogin(() => ({
      ok: false, status: 400, json: async () => ({ message: 'Incorrect username or password.' }),
    }));
    expect(texto).toBe('E-mail ou senha incorretos.');
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// Mídia Digital x Mídia Física — checkout.html real (jsdom + scripts reais)
// ═════════════════════════════════════════════════════════════════════════════

describe('checkout.html — Mídia Digital x Mídia Física (código real)', () => {
  const CARRINHO_CHECKOUT = [{ id: 1, nome: 'A', preco: 10, quantidade: 1 }];

  async function abrirCheckout({ pedidos = [], status = 202 } = {}) {
    const dom = abrirPaginaReal('checkout.html', {
      storage: logado({ carrinhoCompras: JSON.stringify(CARRINHO_CHECKOUT) }),
      fetchImpl: async (url, opts) => {
        if (String(url).includes('config.json')) return { ok: true, status: 200, json: async () => ({ apiUrl: 'https://api.test' }) };
        pedidos.push(JSON.parse(opts.body));
        return { ok: status < 300, status, json: async () => ({ orderId: 'ord-1', status: 'PENDENTE' }) };
      },
    });
    await new Promise((r) => setTimeout(r, 25));
    dom.__pedidos = pedidos;
    return dom;
  }
  const enviar = (dom) => dom.window.eval('finalizarCompra({ preventDefault() {} })');
  const entregaEmMemoria = (dom) => JSON.parse(dom.window.eval('JSON.stringify(dadosEntrega)'));
  const resumo = (dom) => porId(dom, 'resumo-entrega');
  const erroDe = (dom, nome) => porId(dom, `erro-entrega-${nome}`);

  // ── Marcação e abertura do modal ──────────────────────────────────────────

  it('grupo "Tipo de mídia" (fieldset/legend) com dois radios e NENHUM marcado por padrão', async () => {
    const dom = await abrirCheckout();
    const grupo = porId(dom, 'grupo-midia');
    expect(grupo.tagName).toBe('FIELDSET');
    expect(grupo.querySelector('legend').textContent).toBe('Tipo de mídia');
    const rotulos = [...grupo.querySelectorAll('label')].map((l) => l.textContent.trim());
    expect(rotulos).toEqual(['Mídia Digital', 'Mídia Física']);
    expect(porId(dom, 'midia-digital').checked).toBe(false);
    expect(porId(dom, 'midia-physical').checked).toBe(false);
    expect(modalAberto(dom)).toBe(false);
    expect(resumo(dom).hidden).toBe(true);
  });

  it('selecionar "Mídia Digital" abre o modal acessível e foca o campo de e-mail', async () => {
    const dom = await abrirCheckout();
    escolherTipoMidia(dom, 'digital');
    expect(modalAberto(dom)).toBe(true);
    const dialogo = porId(dom, 'dialogo-entrega');
    expect(dialogo.getAttribute('role')).toBe('dialog');
    expect(dialogo.getAttribute('aria-modal')).toBe('true');
    expect(porId(dom, dialogo.getAttribute('aria-labelledby')).textContent).toBe('Entrega digital');
    const email = porId(dom, 'entrega-email');
    expect(email.type).toBe('email');
    expect(email.getAttribute('autocomplete')).toBe('email');
    expect(doc(dom).querySelector('label[for="entrega-email"]').textContent).toBe('E-mail para entrega das keys');
    expect(doc(dom).activeElement).toBe(email);
    expect(porId(dom, 'btn-entrega-confirmar').textContent).toBe('Confirmar');
    expect(porId(dom, 'btn-entrega-cancelar').textContent).toBe('Cancelar');
  });

  // ── Digital: validação e confirmação ──────────────────────────────────────

  it.each(['', 'sem-arroba', 'a@b', 'a@b.c', 'a b@c.com', `${'a'.repeat(250)}@b.com`])(
    'e-mail inválido (%j): mostra erro inline, não confirma e mantém o modal',
    async (invalido) => {
      const dom = await abrirCheckout();
      escolherTipoMidia(dom, 'digital');
      preencherCampo(dom, 'email', invalido);
      clicarConfirmarModal(dom);
      expect(modalAberto(dom)).toBe(true);
      expect(erroDe(dom, 'email').hidden).toBe(false);
      expect(erroDe(dom, 'email').textContent).toMatch(/e-mail/i);
      expect(porId(dom, 'entrega-email').getAttribute('aria-invalid')).toBe('true');
      expect(doc(dom).activeElement).toBe(porId(dom, 'entrega-email'));
      expect(entregaEmMemoria(dom)).toBeNull();
      expect(resumo(dom).hidden).toBe(true);
    },
  );

  it('e-mail válido: normaliza, fecha o modal, marca o radio, devolve o foco e mostra o resumo', async () => {
    const dom = await abrirCheckout();
    confirmarDigital(dom, '  Ana@Exemplo.COM ');
    expect(modalAberto(dom)).toBe(false);
    expect(porId(dom, 'midia-digital').checked).toBe(true);
    expect(doc(dom).activeElement).toBe(porId(dom, 'midia-digital'));
    expect(resumo(dom).hidden).toBe(false);
    expect(porId(dom, 'resumo-entrega-texto').textContent).toBe('Entrega digital: as keys serão enviadas para ana@exemplo.com');
    expect(resumo(dom).querySelector('button').textContent).toBe('Alterar');
    expect(entregaEmMemoria(dom)).toEqual({ deliveryType: 'digital', deliveryEmail: 'ana@exemplo.com' });
  });

  // ── Física: validação por campo ───────────────────────────────────────────

  it('"Mídia Física" monta os campos com label, autocomplete e select de 27 UFs', async () => {
    const dom = await abrirCheckout();
    escolherTipoMidia(dom, 'physical');
    const esperado = {
      street: 'address-line1', complement: 'address-line2', neighborhood: 'address-level3',
      city: 'address-level2', state: 'address-level1', zipCode: 'postal-code',
    };
    Object.entries(esperado).forEach(([nome, auto]) => {
      expect(porId(dom, `entrega-${nome}`).getAttribute('autocomplete')).toBe(auto);
      expect(doc(dom).querySelector(`label[for="entrega-${nome}"]`)).not.toBeNull();
    });
    const rotulos = ['Rua e número', 'Complemento (opcional)', 'Bairro', 'Cidade', 'Estado', 'CEP'];
    expect([...doc(dom).querySelectorAll('#campos-entrega .entrega-campo label')].map((l) => l.textContent)).toEqual(rotulos);
    // Fora dos campos: a caixa opcional "Salvar este endereço" (dados-salvos.js), desmarcada.
    expect(porId(dom, 'salvar-entrega').checked).toBe(false);
    const uf = porId(dom, 'entrega-state');
    expect(uf.tagName).toBe('SELECT');
    expect([...uf.options].slice(1).map((o) => o.value)).toEqual(
      'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '),
    );
    expect(doc(dom).activeElement).toBe(porId(dom, 'entrega-street'));
  });

  it('formulário físico vazio: erro em cada campo obrigatório (menos o complemento) e foco no primeiro', async () => {
    const dom = await abrirCheckout();
    escolherTipoMidia(dom, 'physical');
    clicarConfirmarModal(dom);
    expect(modalAberto(dom)).toBe(true);
    ['street', 'neighborhood', 'city', 'state', 'zipCode'].forEach((nome) => {
      expect(erroDe(dom, nome).hidden).toBe(false);
      expect(erroDe(dom, nome).textContent.length).toBeGreaterThan(5);
      expect(porId(dom, `entrega-${nome}`).getAttribute('aria-invalid')).toBe('true');
    });
    expect(erroDe(dom, 'complement').hidden).toBe(true);
    expect(doc(dom).activeElement).toBe(porId(dom, 'entrega-street'));
    expect(entregaEmMemoria(dom)).toBeNull();
  });

  it('foco vai para o PRIMEIRO campo inválido (não necessariamente o primeiro do formulário)', async () => {
    const dom = await abrirCheckout();
    escolherTipoMidia(dom, 'physical');
    preencherEndereco(dom, { ...ENDERECO_OK, city: 'X', zipCode: '123' });
    clicarConfirmarModal(dom);
    expect(doc(dom).activeElement).toBe(porId(dom, 'entrega-city'));
    expect(erroDe(dom, 'city').hidden).toBe(false);
    expect(erroDe(dom, 'zipCode').hidden).toBe(false);
    expect(erroDe(dom, 'street').hidden).toBe(true);
  });

  it.each([
    ['street curta', 'street', 'ab'],
    ['street longa', 'street', 'x'.repeat(121)],
    ['complemento longo', 'complement', 'x'.repeat(61)],
    ['bairro curto', 'neighborhood', 'a'],
    ['cidade curta', 'city', ' a '],
    ['UF fora da lista', 'state', 'XX'],
    ['CEP com poucos dígitos', 'zipCode', '1234-567'],
  ])('campo inválido: %s', async (_rotulo, nome, valor) => {
    const dom = await abrirCheckout();
    escolherTipoMidia(dom, 'physical');
    preencherEndereco(dom, { ...ENDERECO_OK, [nome]: valor });
    clicarConfirmarModal(dom);
    expect(modalAberto(dom)).toBe(true);
    expect(erroDe(dom, nome).hidden).toBe(false);
    expect(entregaEmMemoria(dom)).toBeNull();
  });

  it('CEP: máscara 12345-678 enquanto digita e só 8 dígitos', async () => {
    const dom = await abrirCheckout();
    escolherTipoMidia(dom, 'physical');
    preencherCampo(dom, 'zipCode', '0123a4567899');
    expect(porId(dom, 'entrega-zipCode').value).toBe('01234-567');
  });

  it('endereço válido com complemento vazio: confirma, fecha e mostra o endereço em uma linha', async () => {
    const dom = await abrirCheckout();
    confirmarFisica(dom, { ...ENDERECO_OK, complement: '' });
    expect(modalAberto(dom)).toBe(false);
    expect(porId(dom, 'midia-physical').checked).toBe(true);
    expect(doc(dom).activeElement).toBe(porId(dom, 'midia-physical'));
    expect(porId(dom, 'resumo-entrega-texto').textContent).toBe(
      'Entrega física: Rua das Flores, 100 - Centro, São Paulo/SP - CEP 01234-567',
    );
    expect(entregaEmMemoria(dom).shippingAddress).toEqual({
      street: 'Rua das Flores, 100', complement: '', neighborhood: 'Centro',
      city: 'São Paulo', state: 'SP', zipCode: '01234-567',
    });
  });

  it('endereço com complemento aparece no resumo', async () => {
    const dom = await abrirCheckout();
    confirmarFisica(dom);
    expect(porId(dom, 'resumo-entrega-texto').textContent).toBe(
      'Entrega física: Rua das Flores, 100, Apto 12 - Centro, São Paulo/SP - CEP 01234-567',
    );
  });

  // ── Cancelar, Escape, backdrop, Alterar, troca de tipo ────────────────────

  it('Cancelar sem dados confirmados: modal fecha, nenhum radio fica marcado e o foco volta ao radio', async () => {
    const dom = await abrirCheckout();
    escolherTipoMidia(dom, 'digital');
    preencherCampo(dom, 'email', 'ana@exemplo.com');
    clicarCancelarModal(dom);
    expect(modalAberto(dom)).toBe(false);
    expect(porId(dom, 'midia-digital').checked).toBe(false);
    expect(porId(dom, 'midia-physical').checked).toBe(false);
    expect(doc(dom).activeElement).toBe(porId(dom, 'midia-digital'));
    expect(entregaEmMemoria(dom)).toBeNull();
    expect(resumo(dom).hidden).toBe(true);
  });

  it('Escape cancela e devolve o foco ao radio', async () => {
    const dom = await abrirCheckout();
    escolherTipoMidia(dom, 'physical');
    teclar(dom, 'Escape', porId(dom, 'entrega-street'));
    expect(modalAberto(dom)).toBe(false);
    expect(porId(dom, 'midia-physical').checked).toBe(false);
    expect(doc(dom).activeElement).toBe(porId(dom, 'midia-physical'));
  });

  it('clique no fundo escuro cancela; clique dentro da caixa não', async () => {
    const dom = await abrirCheckout();
    escolherTipoMidia(dom, 'digital');
    porId(dom, 'dialogo-entrega').click();
    expect(modalAberto(dom)).toBe(true);
    porId(dom, 'modal-entrega').click();
    expect(modalAberto(dom)).toBe(false);
    expect(porId(dom, 'midia-digital').checked).toBe(false);
  });

  it('Tab/Shift+Tab ficam presos dentro do diálogo', async () => {
    const dom = await abrirCheckout();
    escolherTipoMidia(dom, 'digital');
    porId(dom, 'btn-entrega-confirmar').focus();
    teclar(dom, 'Tab', porId(dom, 'btn-entrega-confirmar'));
    expect(doc(dom).activeElement).toBe(porId(dom, 'entrega-email'));
    teclar(dom, 'Tab', porId(dom, 'entrega-email'), { shiftKey: true });
    expect(doc(dom).activeElement).toBe(porId(dom, 'btn-entrega-confirmar'));
  });

  it('cancelar a troca de tipo restaura o radio e o destino já confirmados', async () => {
    const dom = await abrirCheckout();
    confirmarDigital(dom);
    escolherTipoMidia(dom, 'physical');
    expect(modalAberto(dom)).toBe(true);
    clicarCancelarModal(dom);
    expect(porId(dom, 'midia-digital').checked).toBe(true);
    expect(porId(dom, 'midia-physical').checked).toBe(false);
    expect(entregaEmMemoria(dom)).toEqual({ deliveryType: 'digital', deliveryEmail: 'ana@exemplo.com' });
    expect(porId(dom, 'resumo-entrega-texto').textContent).toContain('ana@exemplo.com');
  });

  it('"Alterar" reabre o modal já preenchido (digital e física)', async () => {
    const dom = await abrirCheckout();
    confirmarDigital(dom);
    resumo(dom).querySelector('button').click();
    expect(modalAberto(dom)).toBe(true);
    expect(porId(dom, 'entrega-email').value).toBe('ana@exemplo.com');
    preencherCampo(dom, 'email', 'novo@exemplo.com');
    clicarConfirmarModal(dom);
    expect(porId(dom, 'resumo-entrega-texto').textContent).toContain('novo@exemplo.com');

    confirmarFisica(dom);
    resumo(dom).querySelector('button').click();
    expect(porId(dom, 'entrega-street').value).toBe('Rua das Flores, 100');
    expect(porId(dom, 'entrega-complement').value).toBe('Apto 12');
    expect(porId(dom, 'entrega-state').value).toBe('SP');
    expect(porId(dom, 'entrega-zipCode').value).toBe('01234-567');
  });

  it('trocar de tipo apaga os dados do tipo anterior', async () => {
    const dom = await abrirCheckout();
    confirmarDigital(dom);
    confirmarFisica(dom);
    expect(entregaEmMemoria(dom)).not.toHaveProperty('deliveryEmail');
    expect(porId(dom, 'midia-digital').checked).toBe(false);
    expect(porId(dom, 'resumo-entrega-texto').textContent).not.toContain('ana@exemplo.com');
    // voltar ao digital: o campo vem vazio e, ao confirmar, o endereço some
    escolherTipoMidia(dom, 'digital');
    expect(porId(dom, 'entrega-email').value).toBe('');
    preencherCampo(dom, 'email', 'outra@exemplo.com');
    clicarConfirmarModal(dom);
    expect(entregaEmMemoria(dom)).toEqual({ deliveryType: 'digital', deliveryEmail: 'outra@exemplo.com' });
    escolherTipoMidia(dom, 'physical');
    expect(porId(dom, 'entrega-street').value).toBe('');
  });

  // ── Envio ─────────────────────────────────────────────────────────────────

  it('sem tipo/dados: Confirmar Pagamento não chama o fetch, avisa (role=alert) e foca o grupo', async () => {
    const pedidos = [];
    const dom = await abrirCheckout({ pedidos });
    const antes = dom.window.sessionStorage.length;
    await enviar(dom);
    expect(pedidos).toEqual([]);
    const aviso = porId(dom, 'aviso-entrega');
    expect(aviso.getAttribute('role')).toBe('alert');
    expect(aviso.hidden).toBe(false);
    expect(aviso.textContent).toMatch(/Escolha o tipo de mídia/);
    expect(doc(dom).activeElement).toBe(porId(dom, 'midia-digital'));
    expect(dom.window.sessionStorage.length).toBe(antes);
    expect(porId(dom, 'btn-confirmar').disabled).toBe(false);
  });

  it('o aviso some depois de confirmar o destino', async () => {
    const dom = await abrirCheckout();
    await enviar(dom);
    confirmarDigital(dom);
    expect(porId(dom, 'aviso-entrega').hidden).toBe(true);
  });

  it('digital: o body leva deliveryType + deliveryEmail (sem shippingAddress) e a chave UUID', async () => {
    const dom = await abrirCheckout();
    confirmarDigital(dom);
    await enviar(dom);
    expect(dom.__pedidos).toHaveLength(1);
    const body = dom.__pedidos[0];
    expect(body).toMatchObject({ deliveryType: 'digital', deliveryEmail: 'ana@exemplo.com', metodoPagamento: 'cartao' });
    expect(body).not.toHaveProperty('shippingAddress');
    expect(body.idempotencyKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const modal = porId(dom, 'modal-sucesso-cartao');
    expect(modal.classList.contains('ativo')).toBe(true);
    expect(modal.textContent).toContain('Protocolo: ord-1');
    expect(modal.textContent).toContain('As keys serão enviadas para ana@exemplo.com.');
  });

  it('física + PIX: o body leva deliveryType + shippingAddress (sem deliveryEmail) e o modal PIX mostra o endereço', async () => {
    const dom = await abrirCheckout();
    porId(dom, 'metodo-pix').checked = true;
    confirmarFisica(dom);
    await enviar(dom);
    const body = dom.__pedidos[0];
    expect(body.metodoPagamento).toBe('pix');
    expect(body.deliveryType).toBe('physical');
    expect(body.shippingAddress).toEqual({
      street: 'Rua das Flores, 100', complement: 'Apto 12', neighborhood: 'Centro',
      city: 'São Paulo', state: 'SP', zipCode: '01234-567',
    });
    expect(body).not.toHaveProperty('deliveryEmail');
    const modal = porId(dom, 'modal-sucesso-pix');
    expect(modal.textContent).toContain(
      'Os produtos serão enviados para: Rua das Flores, 100, Apto 12 - Centro, São Paulo/SP - CEP 01234-567.',
    );
  });

  it('mudar o e-mail muda a chave; repetir os mesmos dados após 503 reaproveita a chave', async () => {
    const dom = await abrirCheckout({ status: 503 });
    confirmarDigital(dom, 'a@exemplo.com');
    await enviar(dom);
    await enviar(dom);
    expect(dom.__pedidos[1].idempotencyKey).toBe(dom.__pedidos[0].idempotencyKey);
    resumo(dom).querySelector('button').click();
    preencherCampo(dom, 'email', 'b@exemplo.com');
    clicarConfirmarModal(dom);
    await enviar(dom);
    expect(dom.__pedidos[2].idempotencyKey).not.toBe(dom.__pedidos[0].idempotencyKey);
  });

  it('os dados de entrega (PII) nunca vão para localStorage/sessionStorage', async () => {
    const dom = await abrirCheckout({ status: 503 });
    confirmarFisica(dom);
    await enviar(dom);
    const guardado = [dom.window.localStorage, dom.window.sessionStorage].map((s) => {
      const todos = [];
      for (let i = 0; i < s.length; i++) todos.push(`${s.key(i)}=${s.getItem(s.key(i))}`);
      return todos.join('\n');
    }).join('\n');
    expect(guardado).not.toContain('Rua das Flores');
    expect(guardado).not.toContain('01234-567');
    expect(guardado).not.toContain('Centro');
  });

  // ── Segurança de renderização ─────────────────────────────────────────────

  describe('XSS: texto digitado nunca vira HTML', () => {
    const IMG = '<img src=x onerror="window.__xss=1">';
    const SCRIPT = '"><script>window.__xss=1</script>';
    const contar = (dom) => ({
      img: doc(dom).querySelectorAll('img').length,
      script: doc(dom).querySelectorAll('script').length,
      todos: doc(dom).querySelectorAll('*').length,
    });

    it.each([IMG, SCRIPT])('endereço (rua, complemento, bairro, cidade) com %s', async (payload) => {
      const dom = await abrirCheckout();
      const antes = contar(dom);
      const e = { ...ENDERECO_OK, street: `Rua ${payload}`, complement: payload, neighborhood: payload, city: payload };
      confirmarFisica(dom, e);
      const linha = `Rua ${payload}, ${payload} - ${payload}, ${payload}/SP - CEP 01234-567`;
      expect(porId(dom, 'resumo-entrega-texto').textContent).toBe(`Entrega física: ${linha}`);
      await enviar(dom);

      expect(dom.window.__xss).toBeUndefined();
      expect(dom.__pedidos[0].shippingAddress).toMatchObject({
        street: `Rua ${payload}`, complement: payload, neighborhood: payload, city: payload,
      });
      const modal = porId(dom, 'modal-sucesso-cartao');
      expect(modal.textContent).toContain(`Os produtos serão enviados para: ${linha}.`);
      expect(modal.querySelector('img, script')).toBeNull();
      expect(doc(dom).querySelectorAll('img').length).toBe(antes.img);
      expect(doc(dom).querySelectorAll('script').length).toBe(antes.script);
    });

    it.each([
      ['img sem espaços', '<img/src=x/onerror=window.__xss=1>@a.com'],
      ['script', `${SCRIPT}@a.com`],
    ])('e-mail com %s (formato aceito pela regex)', async (_rotulo, email) => {
      const dom = await abrirCheckout();
      const antes = contar(dom);
      confirmarDigital(dom, email);
      expect(entregaEmMemoria(dom)).not.toBeNull(); // passou na validação, então é o caso que importa
      expect(porId(dom, 'resumo-entrega-texto').textContent).toBe(`Entrega digital: as keys serão enviadas para ${email.toLowerCase()}`);
      await enviar(dom);

      expect(dom.window.__xss).toBeUndefined();
      expect(dom.__pedidos[0].deliveryEmail).toBe(email.toLowerCase());
      expect(porId(dom, 'modal-sucesso-cartao').textContent).toContain(`As keys serão enviadas para ${email.toLowerCase()}.`);
      expect(doc(dom).querySelectorAll('img').length).toBe(antes.img);
      expect(doc(dom).querySelectorAll('script').length).toBe(antes.script);
    });

    it('e-mail com HTML e espaços é recusado (e o texto fica só no value do campo)', async () => {
      const dom = await abrirCheckout();
      const antes = contar(dom);
      escolherTipoMidia(dom, 'digital');
      preencherCampo(dom, 'email', IMG);
      clicarConfirmarModal(dom);
      expect(erroDe(dom, 'email').hidden).toBe(false);
      expect(erroDe(dom, 'email').textContent).not.toContain('<img');
      expect(doc(dom).querySelectorAll('img').length).toBe(antes.img);
    });

    it('"Alterar" reabre com o payload como value, sem criar elementos', async () => {
      const dom = await abrirCheckout();
      confirmarFisica(dom, { ...ENDERECO_OK, street: `Rua ${IMG}` });
      const antes = doc(dom).querySelectorAll('img').length;
      resumo(dom).querySelector('button').click();
      expect(porId(dom, 'entrega-street').value).toBe(`Rua ${IMG}`);
      expect(doc(dom).querySelectorAll('img').length).toBe(antes);
    });
  });

  // ── Estático: o código novo não usa APIs de HTML em string ─────────────────

  describe('código novo do checkout.html não monta HTML em string', () => {
    const html = ler('checkout.html');
    const bloco = (ini, fim) => html.slice(html.indexOf(ini), html.indexOf(fim));
    const trechos = {
      'Entrega (dados)': bloco('// ── Entrega (dados): início', '// ── Entrega (dados): fim'),
      'Entrega (UI)': bloco('// ── Entrega (UI): início', '// ── Entrega (UI): fim'),
      finalizarCompra: html.slice(html.indexOf('async function finalizarCompra'), html.indexOf('// ── Entrega (UI): início')),
    };

    it.each(Object.keys(trechos))('%s existe e é não vazio', (nome) => {
      expect(trechos[nome].length).toBeGreaterThan(200);
    });

    it.each(Object.keys(trechos))('%s: sem innerHTML, insertAdjacentHTML, outerHTML nem document.write', (nome) => {
      expect(trechos[nome]).not.toMatch(/innerHTML|insertAdjacentHTML|outerHTML|document\.write/);
    });

    it('os blocos de entrega não tocam em localStorage/sessionStorage', () => {
      expect(trechos['Entrega (dados)']).not.toMatch(/localStorage|sessionStorage/);
      expect(trechos['Entrega (UI)']).not.toMatch(/localStorage|sessionStorage/);
    });
  });
});
