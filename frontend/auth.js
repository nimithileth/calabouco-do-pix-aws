let appConfig = null;

const MSG_AUTH_PADRAO = 'Não foi possível concluir a operação agora. Confira os dados e tente novamente em instantes.';
const MSG_AUTH_REDE = 'Não foi possível conectar ao servidor. Verifique sua conexão e tente novamente.';

// Quantidade válida de uma linha do carrinho: inteiro entre 1 e 99 (limite por item do servidor).
// NaN, texto, 0 e negativos viram 1; fração é truncada; acima de 99 vira 99.
function normalizarQuantidade(valor) {
    const n = Math.floor(Number(valor));
    if (!Number.isFinite(n) || n < 1) return 1;
    return Math.min(n, 99);
}

// Lê o carrinho salvo. JSON corrompido ou que não seja array vira carrinho vazio e o valor
// ruim é removido do storage, para uma página não derrubar as outras a cada carregamento.
// Entradas que não são objetos (null, número, texto) são descartadas.
// (dungeon-extras.js tem uma cópia desta função para páginas sem auth.js.)
function lerCarrinhoSalvo() {
    const bruto = localStorage.getItem('carrinhoCompras');
    if (bruto === null) return [];
    try {
        const dados = JSON.parse(bruto);
        if (Array.isArray(dados)) {
            return dados.filter(i => i && typeof i === 'object' && !Array.isArray(i));
        }
    } catch (e) {
        console.error('carrinhoCompras corrompido no localStorage; tratado como vazio.');
    }
    localStorage.removeItem('carrinhoCompras');
    return [];
}

function traduzirErroCognito(mensagem) {
    if (!mensagem || typeof mensagem !== 'string') return MSG_AUTH_PADRAO;
    if (mensagem.includes('lowercase characters')) {
        return 'A senha precisa ter pelo menos uma letra minúscula.';
    }
    if (mensagem.includes('numeric characters')) {
        return 'A senha precisa ter pelo menos um número.';
    }
    if (mensagem.includes('not long enough') || mensagem.includes('length greater than or equal to')) {
        return 'A senha precisa ter no mínimo 6 caracteres.';
    }
    if (mensagem.includes('User already exists')) {
        return 'Já existe uma conta cadastrada com esse e-mail.';
    }
    if (mensagem.includes('Incorrect username or password')) {
        return 'E-mail ou senha incorretos.';
    }
    if (mensagem.includes('User does not exist')) {
        return 'Nenhuma conta encontrada com esse e-mail.';
    }
    if (mensagem.includes('Invalid email address format')) {
        return 'Digite um endereço de e-mail válido.';
    }
    if (mensagem.includes('uppercase characters')) {
        return 'A senha precisa ter pelo menos uma letra maiúscula.';
    }
    if (mensagem.includes('User is not confirmed')) {
        return 'Sua conta ainda não foi confirmada.';
    }
    if (mensagem.includes('attempts exceeded') || mensagem.includes('Too many')) {
        return 'Muitas tentativas seguidas. Aguarde um pouco e tente de novo.';
    }
    // Mensagem desconhecida: nunca mostra texto técnico cru ao usuário (o detalhe vai ao console).
    console.error('Erro de autenticação não mapeado:', mensagem);
    return MSG_AUTH_PADRAO;
}

// Chama o Cognito e devolve { res, data }. Falha de rede e resposta não-JSON viram erros com
// mensagem amigável; o detalhe técnico (sem e-mail/senha/token) só vai ao console.
async function chamarCognito(alvo, corpo) {
    let res;
    try {
        const cfg = await carregarConfig();
        res = await fetch(`https://cognito-idp.${cfg.region}.amazonaws.com/`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-amz-json-1.1',
                'X-Amz-Target': `AWSCognitoIdentityProviderService.${alvo}`,
            },
            body: JSON.stringify(corpo(cfg)),
        });
    } catch (err) {
        console.error(`Falha de rede/config ao chamar Cognito (${alvo}):`, err && err.name);
        throw new Error(MSG_AUTH_REDE);
    }
    let data = null;
    try {
        data = await res.json();
    } catch (err) {
        // Resposta não-JSON (proxy, página de erro): tratada abaixo como falha genérica.
        console.error(`Resposta não-JSON do Cognito (${alvo}), status`, res.status);
    }
    return { res, data };
}

async function carregarConfig() {
    if (appConfig) return appConfig;
    const res = await fetch('config.json');
    if (!res.ok) throw new Error('Falha ao carregar config.json');
    appConfig = await res.json();
    return appConfig;
}

function obterUsuarioLogado() {
    const token = localStorage.getItem('cognitoIdToken');
    const email = localStorage.getItem('cognitoUserEmail');
    if (!token || !email) return null;

    // Verifica expiração do token decodificando o payload JWT (sem verificar assinatura).
    // Tokens expirados causam 401 silencioso no checkout — melhor detectar aqui.
    try {
        const payloadB64 = token.split('.')[1];
        if (!payloadB64) throw new Error('JWT sem payload'); // não é um JWT: cai no catch (inválido)
        const payload = JSON.parse(atob(payloadB64.replace(/-/g, '+').replace(/_/g, '/')));
        if (payload.exp && Date.now() / 1000 > payload.exp) {
            // Token expirado: sem sessão válida (retorna null → o app pede novo login), mas o
            // token NÃO é apagado aqui. É assim que app.js/dungeon-extras.js distinguem
            // "expirou" (preserva o carrinho) de "logout / sem token" (limpa o carrinho).
            // Só limparSessaoECarrinho() (logout explícito) apaga token e carrinho juntos.
            return null;
        }
    } catch (_) {
        // JWT malformado: sessão inválida (retorna null → pede novo login). O token NÃO é
        // apagado, igual ao token expirado: app.js/dungeon-extras.js tratam "sem token no
        // storage" como logout e limpariam o carrinho. O token ruim é sobrescrito no próximo
        // login ou apagado por limparSessaoECarrinho().
        return null;
    }

    return { token, email };
}

// Logout: remove credenciais, carrinho e dados pessoais do navegador (computador compartilhado).
// Mantidos de propósito: calabouco_steam_reviews_v4 / calabouco_steam_votes_v4 (avaliações e votos
// da vitrine, conteúdo público simulado do site, não dado de conta). Não existe chave de
// verificação de idade no storage (o portão de idade é por clique, sem persistência).
const CHAVES_LOCAIS_LOGOUT = [
    'cognitoIdToken', 'cognitoAccessToken', 'cognitoRefreshToken', 'cognitoUserEmail',
    'carrinhoCompras', 'carrinho', 'cart', 'calabouco_cupom',
    'calabouco_perfil', 'calabouco_historico',
];
// oraculoAgenteSessao: id da conversa com o agente de compras (oraculo-agente.js).
// pedidoAguardandoPagamento: pedido do chat a pagar em checkout.html (pagamento-pedido.js).
const CHAVES_SESSAO_LOGOUT = ['checkoutEmAndamento', 'checkoutIdempotencyKey', 'oraculoAgenteSessao', 'pedidoAguardandoPagamento'];

// calabouco_dadosSalvos:<e-mail>: e-mails, endereços e cartões fictícios salvos (dados-salvos.js).
const PREFIXO_DADOS_SALVOS_LOGOUT = 'calabouco_dadosSalvos:';

function limparSessaoECarrinho() {
    CHAVES_LOCAIS_LOGOUT.forEach(k => localStorage.removeItem(k));
    CHAVES_SESSAO_LOGOUT.forEach(k => sessionStorage.removeItem(k));
    for (let i = (typeof localStorage.key === 'function' ? localStorage.length : 0) - 1; i >= 0; i--) {
        const chave = localStorage.key(i);
        if (chave && chave.startsWith(PREFIXO_DADOS_SALVOS_LOGOUT)) localStorage.removeItem(chave);
    }

    if (Array.isArray(window.carrinho)) {
        window.carrinho.length = 0;
    }
    if (typeof carrinho !== 'undefined' && Array.isArray(carrinho)) {
        carrinho = [];
    }
    if (typeof atualizarCarrinhoHTML === 'function') {
        atualizarCarrinhoHTML();
    }
}

function sairDaConta() {
    limparSessaoECarrinho();
    window.location.href = 'index.html';
}

function atualizarHeaderAuth() {
    const container = document.getElementById('auth-header-slot');
    if (!container) return;

    const user = obterUsuarioLogado();
    if (user) {
        // O e-mail vem do localStorage (adulterável): entra via textContent, nunca como HTML.
        container.textContent = '';
        const email = document.createElement('span');
        email.style.cssText = 'color: var(--text-muted); font-size: 13px;';
        email.textContent = `🧙 ${user.email}`;
        const btnSair = document.createElement('button');
        btnSair.type = 'button';
        btnSair.className = 'btn-remover';
        btnSair.style.cssText = 'border: 1px solid #444; padding: 5px 10px;';
        btnSair.textContent = 'Sair';
        btnSair.addEventListener('click', sairDaConta);
        container.append(email, ' ', btnSair);
    } else {
        container.innerHTML = `<a href="login.html" style="color: var(--neon-accent);">Entrar / Criar Conta</a>`;
    }
}

async function cadastrarUsuario(email, password) {
    const { res, data } = await chamarCognito('SignUp', (cfg) => ({
        ClientId: cfg.clientId,
        Username: email,
        Password: password,
        UserAttributes: [{ Name: 'email', Value: email }],
    }));

    if (!res.ok) throw new Error(traduzirErroCognito(data && (data.message || data.Message)));
    if (!data) throw new Error(MSG_AUTH_PADRAO);
    return data;
}

async function logarUsuario(email, password) {
    const { res, data } = await chamarCognito('InitiateAuth', (cfg) => ({
        AuthFlow: 'USER_PASSWORD_AUTH',
        ClientId: cfg.clientId,
        AuthParameters: {
            USERNAME: email,
            PASSWORD: password,
        },
    }));

    if (!res.ok) throw new Error(traduzirErroCognito(data && (data.message || data.Message)));

    if (!data) throw new Error(MSG_AUTH_PADRAO); // 2xx não-JSON (já registrado em chamarCognito)

    const idToken = data.AuthenticationResult && data.AuthenticationResult.IdToken;
    if (!idToken) {
        // 200 sem AuthenticationResult: o Cognito devolveu um desafio (ex.: NEW_PASSWORD_REQUIRED,
        // MFA) que este formulário não sabe resolver. Não grava sessão nem mostra o nome técnico.
        console.error('Login sem AuthenticationResult; desafio:', data.ChallengeName);
        throw new Error('Sua conta exige uma etapa extra de verificação (como trocar a senha) que ainda não é suportada aqui. Redefina sua senha ou fale com o suporte.');
    }
    localStorage.setItem('cognitoIdToken', idToken);
    localStorage.setItem('cognitoUserEmail', email);
    return idToken;
}

document.addEventListener('DOMContentLoaded', atualizarHeaderAuth);