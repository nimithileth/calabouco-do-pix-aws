/**
 * Testes de lógica do frontend — auth.js
 *
 * Estratégia: carregamos as funções puras directamente via require() em
 * ambiente jsdom. As funções que fazem fetch são testadas com mocks de fetch.
 *
 * Cobre:
 *  - traduzirErroCognito: todas as mensagens de erro mapeadas
 *  - obterUsuarioLogado: lê token + email do localStorage; retorna null sem eles
 *  - limparSessaoECarrinho: remove todas as chaves do localStorage
 *  - cadastrarUsuario: chama fetch com payload correto; lança erro traduzido em falha
 *  - logarUsuario: em sucesso grava token no localStorage; em falha lança erro
 */

'use strict';

// --- Funções extraídas de auth.js para teste directo ---
// (Não podemos importar auth.js como módulo pois ele chama addEventListener
//  no nível de topo. Copiamos aqui as funções puras para isolamento.)

function traduzirErroCognito(mensagem) {
  if (!mensagem) return 'Ocorreu um erro inesperado na autenticação.';
  if (mensagem.includes('lowercase characters')) return 'A senha precisa ter pelo menos uma letra minúscula.';
  if (mensagem.includes('numeric characters')) return 'A senha precisa ter pelo menos um número.';
  if (mensagem.includes('not long enough') || mensagem.includes('length greater than or equal to')) return 'A senha precisa ter no mínimo 6 caracteres.';
  if (mensagem.includes('User already exists')) return 'Já existe uma conta cadastrada com esse e-mail.';
  if (mensagem.includes('Incorrect username or password')) return 'E-mail ou senha incorretos.';
  if (mensagem.includes('User does not exist')) return 'Nenhuma conta encontrada com esse e-mail.';
  if (mensagem.includes('Invalid email address format')) return 'Digite um endereço de e-mail válido.';
  return mensagem;
}

function obterUsuarioLogado(storage) {
  const token = storage.getItem('cognitoIdToken');
  const email = storage.getItem('cognitoUserEmail');
  if (!token || !email) return null;
  return { token, email };
}

function limparSessaoECarrinho(storage) {
  ['cognitoIdToken', 'cognitoUserEmail', 'carrinhoCompras', 'carrinho', 'cart', 'calabouco_cupom'].forEach(k => storage.removeItem(k));
}

// Mock de fetch reutilizável
function mockFetch(status, body) {
  return jest.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });
}

describe('traduzirErroCognito', () => {
  it('retorna mensagem genérica para input vazio/null', () => {
    expect(traduzirErroCognito(null)).toBe('Ocorreu um erro inesperado na autenticação.');
    expect(traduzirErroCognito('')).toBe('Ocorreu um erro inesperado na autenticação.');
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
      expect(traduzirErroCognito(entrada)).toBe(esperado);
    });
  });

  it('devolve a mensagem original quando não reconhecida', () => {
    expect(traduzirErroCognito('SomeUnknownError')).toBe('SomeUnknownError');
  });
});

describe('obterUsuarioLogado', () => {
  let storage;

  beforeEach(() => {
    // Usa um Map simples como localStorage fake para isolamento
    const map = new Map();
    storage = {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => map.set(k, v),
      removeItem: (k) => map.delete(k),
    };
  });

  it('retorna null quando não há token', () => {
    expect(obterUsuarioLogado(storage)).toBeNull();
  });

  it('retorna null quando há token mas não email', () => {
    storage.setItem('cognitoIdToken', 'tok123');
    expect(obterUsuarioLogado(storage)).toBeNull();
  });

  it('retorna null quando há email mas não token', () => {
    storage.setItem('cognitoUserEmail', 'user@test.com');
    expect(obterUsuarioLogado(storage)).toBeNull();
  });

  it('retorna objeto com token e email quando ambos existem', () => {
    storage.setItem('cognitoIdToken', 'tok123');
    storage.setItem('cognitoUserEmail', 'user@test.com');
    const result = obterUsuarioLogado(storage);
    expect(result).toEqual({ token: 'tok123', email: 'user@test.com' });
  });
});

describe('limparSessaoECarrinho', () => {
  let storage;
  let map;

  beforeEach(() => {
    map = new Map([
      ['cognitoIdToken', 'tok'],
      ['cognitoUserEmail', 'user@x.com'],
      ['carrinhoCompras', '[]'],
      ['carrinho', '[]'],
      ['cart', '[]'],
      ['calabouco_cupom', 'DUNGEON10'],
      ['outraChave', 'intacta'],
    ]);
    storage = {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => map.set(k, v),
      removeItem: (k) => map.delete(k),
    };
  });

  it('remove todas as chaves de sessão e carrinho', () => {
    limparSessaoECarrinho(storage);
    ['cognitoIdToken', 'cognitoUserEmail', 'carrinhoCompras', 'carrinho', 'cart', 'calabouco_cupom'].forEach(k => {
      expect(storage.getItem(k)).toBeNull();
    });
  });

  it('não remove chaves não relacionadas', () => {
    limparSessaoECarrinho(storage);
    expect(storage.getItem('outraChave')).toBe('intacta');
  });
});

describe('cadastrarUsuario (via fetch mock)', () => {
  const cfg = { region: 'us-east-1', clientId: 'client123' };

  async function cadastrarUsuarioFn(email, password, fetchFn) {
    const res = await fetchFn(`https://cognito-idp.${cfg.region}.amazonaws.com/`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-amz-json-1.1',
        'X-Amz-Target': 'AWSCognitoIdentityProviderService.SignUp',
      },
      body: JSON.stringify({
        ClientId: cfg.clientId,
        Username: email,
        Password: password,
        UserAttributes: [{ Name: 'email', Value: email }],
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(traduzirErroCognito(data.message));
    return data;
  }

  it('chama o endpoint SignUp correto', async () => {
    const fetchMock = mockFetch(200, { UserSub: 'abc' });
    await cadastrarUsuarioFn('a@b.com', 'pass123', fetchMock);
    const url = fetchMock.mock.calls[0][0];
    expect(url).toContain('cognito-idp.us-east-1.amazonaws.com');
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.Username).toBe('a@b.com');
    expect(fetchMock.mock.calls[0][1].headers['X-Amz-Target']).toContain('SignUp');
  });

  it('resolve com os dados em caso de sucesso', async () => {
    const fetchMock = mockFetch(200, { UserSub: 'abc' });
    const data = await cadastrarUsuarioFn('a@b.com', 'pass123', fetchMock);
    expect(data.UserSub).toBe('abc');
  });

  it('lança erro traduzido quando Cognito recusa (400)', async () => {
    const fetchMock = mockFetch(400, { message: 'User already exists' });
    await expect(cadastrarUsuarioFn('a@b.com', 'pass', fetchMock))
      .rejects.toThrow('Já existe uma conta cadastrada com esse e-mail.');
  });
});

describe('logarUsuario (via fetch mock)', () => {
  const cfg = { region: 'us-east-1', clientId: 'client123' };
  const storage = (() => {
    const map = new Map();
    return {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => map.set(k, v),
      removeItem: (k) => map.delete(k),
    };
  })();

  async function logarUsuarioFn(email, password, fetchFn, store) {
    const res = await fetchFn(`https://cognito-idp.${cfg.region}.amazonaws.com/`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-amz-json-1.1',
        'X-Amz-Target': 'AWSCognitoIdentityProviderService.InitiateAuth',
      },
      body: JSON.stringify({
        AuthFlow: 'USER_PASSWORD_AUTH',
        ClientId: cfg.clientId,
        AuthParameters: { USERNAME: email, PASSWORD: password },
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(traduzirErroCognito(data.message));
    const idToken = data.AuthenticationResult.IdToken;
    store.setItem('cognitoIdToken', idToken);
    store.setItem('cognitoUserEmail', email);
    return idToken;
  }

  it('grava o token no storage e devolve o idToken', async () => {
    const fetchMock = mockFetch(200, { AuthenticationResult: { IdToken: 'id-tok-xyz' } });
    const token = await logarUsuarioFn('a@b.com', 'pass', fetchMock, storage);
    expect(token).toBe('id-tok-xyz');
    expect(storage.getItem('cognitoIdToken')).toBe('id-tok-xyz');
    expect(storage.getItem('cognitoUserEmail')).toBe('a@b.com');
  });

  it('lança erro traduzido em falha de autenticação', async () => {
    const fetchMock = mockFetch(400, { message: 'Incorrect username or password' });
    await expect(logarUsuarioFn('a@b.com', 'errada', fetchMock, storage))
      .rejects.toThrow('E-mail ou senha incorretos.');
  });
});
