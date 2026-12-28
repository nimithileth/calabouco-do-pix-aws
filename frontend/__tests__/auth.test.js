/**
 * Testes de lógica do frontend — auth.js (código REAL, não cópias)
 *
 * Estratégia: o auth.js de produção é lido do disco e executado via new Function no jsdom do
 * Jest (localStorage/sessionStorage/document reais; fetch é mockado em global.fetch).
 *
 * Cobre:
 *  - traduzirErroCognito: mensagens mapeadas e fallback amigável (nunca texto técnico cru)
 *  - obterUsuarioLogado: token + e-mail; expirado e malformado → null sem apagar nada
 *  - limparSessaoECarrinho: sessão, carrinho, dados pessoais e chaves do checkout
 *  - cadastrarUsuario / logarUsuario: payload, erros traduzidos, resposta não-JSON,
 *    desafio do Cognito sem AuthenticationResult e falha de rede (FE-15)
 */

'use strict';

const { readFileSync } = require('fs');
const { join } = require('path');

const SRC = readFileSync(join(__dirname, '..', 'auth.js'), 'utf-8');

function carregarAuth() {
  return new Function(`${SRC}
    return { traduzirErroCognito, obterUsuarioLogado, limparSessaoECarrinho, cadastrarUsuario,
             logarUsuario, normalizarQuantidade, lerCarrinhoSalvo };`)();
}

const b64url = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64')
  .replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const jwt = (payload) => `${b64url({ alg: 'none' })}.${b64url(payload)}.assinatura`;

const MSG_PADRAO = 'Não foi possível concluir a operação agora. Confira os dados e tente novamente em instantes.';
const MSG_REDE = 'Não foi possível conectar ao servidor. Verifique sua conexão e tente novamente.';

let auth;
let errSpy;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  auth = carregarAuth();
  errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  errSpy.mockRestore();
  delete global.fetch;
});

describe('traduzirErroCognito', () => {
  it('retorna mensagem amigável para input vazio/null/não-string', () => {
    expect(auth.traduzirErroCognito(null)).toBe(MSG_PADRAO);
    expect(auth.traduzirErroCognito('')).toBe(MSG_PADRAO);
    expect(auth.traduzirErroCognito({ stack: 'x' })).toBe(MSG_PADRAO);
  });

  const casos = [
    ['lowercase characters', 'A senha precisa ter pelo menos uma letra minúscula.'],
    ['numeric characters', 'A senha precisa ter pelo menos um número.'],
    ['not long enough', 'A senha precisa ter no mínimo 6 caracteres.'],
    ['length greater than or equal to', 'A senha precisa ter no mínimo 6 caracteres.'],
    ['User already exists', 'Já existe uma conta cadastrada com esse e-mail.'],
    ['Incorrect username or password', 'E-mail ou senha incorretos.'],
    ['User does not exist', 'Nenhuma conta encontrada com esse e-mail.'],
    ['Invalid email address format', 'Digite um endereço de e-mail válido.'],
  ];

  casos.forEach(([entrada, esperado]) => {
    it(`mapeia "${entrada}" corretamente`, () => {
      expect(auth.traduzirErroCognito(entrada)).toBe(esperado);
    });
  });

  it('mensagem desconhecida NÃO é repassada: vira texto amigável e o detalhe vai ao console', () => {
    const tecnica = 'java.lang.NullPointerException at com.amazonaws.Foo.bar(Foo.java:42)';
    expect(auth.traduzirErroCognito(tecnica)).toBe(MSG_PADRAO);
    expect(errSpy).toHaveBeenCalledWith('Erro de autenticação não mapeado:', tecnica);
  });
});

describe('normalizarQuantidade', () => {
  it.each([
    [1, 1], [5, 5], [99, 99], [100, 99], [5000, 99],
    [0, 1], [-4, 1], ['abc', 1], [NaN, 1], [undefined, 1], [null, 1], [Infinity, 1],
    [2.9, 2], ['3', 3], [0.5, 1],
  ])('normalizarQuantidade(%p) = %p', (entrada, esperado) => {
    expect(auth.normalizarQuantidade(entrada)).toBe(esperado);
  });
});

describe('obterUsuarioLogado (código real)', () => {
  it('retorna null quando não há token', () => {
    expect(auth.obterUsuarioLogado()).toBeNull();
  });

  it('retorna null quando há token mas não email, e vice-versa', () => {
    localStorage.setItem('cognitoIdToken', jwt({ exp: Date.now() / 1000 + 3600 }));
    expect(auth.obterUsuarioLogado()).toBeNull();
    localStorage.clear();
    localStorage.setItem('cognitoUserEmail', 'user@test.com');
    expect(auth.obterUsuarioLogado()).toBeNull();
  });

  it('retorna { token, email } com token válido', () => {
    const token = jwt({ exp: Date.now() / 1000 + 3600 });
    localStorage.setItem('cognitoIdToken', token);
    localStorage.setItem('cognitoUserEmail', 'user@test.com');
    expect(auth.obterUsuarioLogado()).toEqual({ token, email: 'user@test.com' });
  });

  it('token malformado → null, sem apagar token, e-mail nem carrinho', () => {
    localStorage.setItem('cognitoIdToken', 'abc');
    localStorage.setItem('cognitoUserEmail', 'user@test.com');
    localStorage.setItem('carrinhoCompras', '[{"id":1}]');
    expect(auth.obterUsuarioLogado()).toBeNull();
    expect(localStorage.getItem('cognitoIdToken')).toBe('abc');
    expect(localStorage.getItem('cognitoUserEmail')).toBe('user@test.com');
    expect(localStorage.getItem('carrinhoCompras')).toBe('[{"id":1}]');
  });
});

describe('limparSessaoECarrinho (código real)', () => {
  const PESSOAIS = [
    'cognitoIdToken', 'cognitoAccessToken', 'cognitoRefreshToken', 'cognitoUserEmail',
    'carrinhoCompras', 'carrinho', 'cart', 'calabouco_cupom', 'calabouco_perfil', 'calabouco_historico',
  ];

  beforeEach(() => {
    PESSOAIS.forEach((k) => localStorage.setItem(k, 'x'));
    localStorage.setItem('calabouco_steam_reviews_v4', '{}');
    localStorage.setItem('outraChave', 'intacta');
    sessionStorage.setItem('checkoutEmAndamento', '123');
    sessionStorage.setItem('checkoutIdempotencyKey', '{}');
    sessionStorage.setItem('outraSessao', 'intacta');
  });

  it('remove sessão, carrinho e dados pessoais do localStorage', () => {
    auth.limparSessaoECarrinho();
    PESSOAIS.forEach((k) => expect(localStorage.getItem(k)).toBeNull());
  });

  it('remove as chaves do checkout no sessionStorage', () => {
    auth.limparSessaoECarrinho();
    expect(sessionStorage.getItem('checkoutEmAndamento')).toBeNull();
    expect(sessionStorage.getItem('checkoutIdempotencyKey')).toBeNull();
  });

  it('não remove chaves não pessoais (avaliações da vitrine e chaves alheias)', () => {
    auth.limparSessaoECarrinho();
    expect(localStorage.getItem('calabouco_steam_reviews_v4')).toBe('{}');
    expect(localStorage.getItem('outraChave')).toBe('intacta');
    expect(sessionStorage.getItem('outraSessao')).toBe('intacta');
  });
});

describe('lerCarrinhoSalvo (código real)', () => {
  it('sem chave → []', () => {
    expect(auth.lerCarrinhoSalvo()).toEqual([]);
  });

  it.each(['{quebrado', '{"a":1}', '"x"', '7', 'null'])('valor ruim %s → [] e a chave é removida', (ruim) => {
    localStorage.setItem('carrinhoCompras', ruim);
    expect(auth.lerCarrinhoSalvo()).toEqual([]);
    expect(localStorage.getItem('carrinhoCompras')).toBeNull();
  });

  it('carrinho válido é devolvido sem alterar o storage', () => {
    const valor = JSON.stringify([{ id: 1, nome: 'A' }]);
    localStorage.setItem('carrinhoCompras', valor);
    expect(auth.lerCarrinhoSalvo()).toEqual([{ id: 1, nome: 'A' }]);
    expect(localStorage.getItem('carrinhoCompras')).toBe(valor);
  });
});

// ─── cadastrar / logar: fetch mockado (config.json primeiro, depois o Cognito) ────

const CONFIG = { ok: true, status: 200, json: async () => ({ region: 'us-east-1', clientId: 'client123' }) };
const cognito = (status, corpo) => ({ ok: status >= 200 && status < 300, status, json: async () => corpo });
const cognitoNaoJson = (status) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => { throw new SyntaxError('Unexpected token < in JSON at position 0'); },
});
const mockFetch = (...respostas) => {
  const fn = jest.fn();
  fn.mockResolvedValueOnce(CONFIG);
  respostas.forEach((r) => (r instanceof Error ? fn.mockRejectedValueOnce(r) : fn.mockResolvedValueOnce(r)));
  global.fetch = fn;
  return fn;
};
const erroDe = async (promessa) => {
  try {
    await promessa;
  } catch (e) {
    return e.message;
  }
  return null;
};

describe('cadastrarUsuario (código real, fetch mock)', () => {
  it('chama o endpoint SignUp com o payload correto', async () => {
    const fetchMock = mockFetch(cognito(200, { UserSub: 'abc' }));
    await auth.cadastrarUsuario('a@b.com', 'pass123');
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe('https://cognito-idp.us-east-1.amazonaws.com/');
    expect(init.headers['X-Amz-Target']).toBe('AWSCognitoIdentityProviderService.SignUp');
    expect(JSON.parse(init.body)).toMatchObject({ ClientId: 'client123', Username: 'a@b.com', Password: 'pass123' });
  });

  it('resolve com os dados em caso de sucesso', async () => {
    mockFetch(cognito(200, { UserSub: 'abc' }));
    expect((await auth.cadastrarUsuario('a@b.com', 'pass123')).UserSub).toBe('abc');
  });

  it('lança erro traduzido quando o Cognito recusa (400)', async () => {
    mockFetch(cognito(400, { message: 'User already exists' }));
    expect(await erroDe(auth.cadastrarUsuario('a@b.com', 'pass'))).toBe('Já existe uma conta cadastrada com esse e-mail.');
  });

  it('resposta não-JSON → mensagem amigável (sem "Unexpected token")', async () => {
    mockFetch(cognitoNaoJson(502));
    const msg = await erroDe(auth.cadastrarUsuario('a@b.com', 'pass'));
    expect(msg).toBe(MSG_PADRAO);
    expect(msg).not.toMatch(/Unexpected|JSON/);
  });

  it('200 não-JSON → mensagem amigável', async () => {
    mockFetch(cognitoNaoJson(200));
    expect(await erroDe(auth.cadastrarUsuario('a@b.com', 'pass'))).toBe(MSG_PADRAO);
  });

  it('falha de rede → mensagem amigável; o detalhe vai ao console sem e-mail/senha', async () => {
    mockFetch(new TypeError('Failed to fetch'));
    expect(await erroDe(auth.cadastrarUsuario('a@b.com', 'segredo123'))).toBe(MSG_REDE);
    expect(JSON.stringify(errSpy.mock.calls)).not.toMatch(/a@b\.com|segredo123/);
  });
});

describe('logarUsuario (código real, fetch mock)', () => {
  it('grava token e e-mail e devolve o idToken', async () => {
    const fetchMock = mockFetch(cognito(200, { AuthenticationResult: { IdToken: 'id-tok-xyz' } }));
    expect(await auth.logarUsuario('a@b.com', 'pass')).toBe('id-tok-xyz');
    expect(localStorage.getItem('cognitoIdToken')).toBe('id-tok-xyz');
    expect(localStorage.getItem('cognitoUserEmail')).toBe('a@b.com');
    expect(fetchMock.mock.calls[1][1].headers['X-Amz-Target']).toBe('AWSCognitoIdentityProviderService.InitiateAuth');
  });

  it('lança erro traduzido em falha de autenticação', async () => {
    mockFetch(cognito(400, { message: 'Incorrect username or password' }));
    expect(await erroDe(auth.logarUsuario('a@b.com', 'errada'))).toBe('E-mail ou senha incorretos.');
    expect(localStorage.getItem('cognitoIdToken')).toBeNull();
  });

  it('resposta não-JSON do Cognito → mensagem amigável e nenhuma sessão gravada', async () => {
    mockFetch(cognitoNaoJson(200));
    const msg = await erroDe(auth.logarUsuario('a@b.com', 'pass'));
    expect(msg).toBe(MSG_PADRAO);
    expect(msg).not.toMatch(/Unexpected|JSON|undefined|TypeError/);
    expect(localStorage.getItem('cognitoIdToken')).toBeNull();
  });

  it('erro HTTP não-JSON (502) → mensagem padrão amigável', async () => {
    mockFetch(cognitoNaoJson(502));
    expect(await erroDe(auth.logarUsuario('a@b.com', 'pass'))).toBe(MSG_PADRAO);
  });

  it('desafio NEW_PASSWORD_REQUIRED sem AuthenticationResult → mensagem amigável, sem sessão', async () => {
    mockFetch(cognito(200, { ChallengeName: 'NEW_PASSWORD_REQUIRED', Session: 'sessao-secreta' }));
    const msg = await erroDe(auth.logarUsuario('a@b.com', 'pass'));
    expect(msg).toMatch(/etapa extra de verificação/);
    expect(msg).not.toMatch(/NEW_PASSWORD_REQUIRED|sessao-secreta|undefined|TypeError|Cannot read/);
    expect(localStorage.getItem('cognitoIdToken')).toBeNull();
    expect(localStorage.getItem('cognitoUserEmail')).toBeNull();
    expect(JSON.stringify(errSpy.mock.calls)).not.toMatch(/sessao-secreta|a@b\.com/);
  });

  it('200 JSON sem AuthenticationResult nem desafio → mensagem amigável', async () => {
    mockFetch(cognito(200, {}));
    const msg = await erroDe(auth.logarUsuario('a@b.com', 'pass'));
    expect(msg).toMatch(/etapa extra de verificação/);
    expect(msg).not.toMatch(/undefined|Cannot read/);
  });

  it('mensagem desconhecida do Cognito não é repassada ao usuário', async () => {
    mockFetch(cognito(400, { message: 'InvalidParameterException: stack trace internals' }));
    expect(await erroDe(auth.logarUsuario('a@b.com', 'pass'))).toBe(MSG_PADRAO);
  });

  it('falha de rede → mensagem amigável', async () => {
    mockFetch(new TypeError('Failed to fetch'));
    expect(await erroDe(auth.logarUsuario('a@b.com', 'pass'))).toBe(MSG_REDE);
  });

  it('falha ao carregar config.json → mensagem amigável (não "Falha ao carregar config.json")', async () => {
    global.fetch = jest.fn().mockResolvedValueOnce({ ok: false, status: 404, json: async () => ({}) });
    const msg = await erroDe(auth.logarUsuario('a@b.com', 'pass'));
    expect(msg).toBe(MSG_REDE);
    expect(msg).not.toMatch(/config\.json/);
  });
});
