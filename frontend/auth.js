let appConfig = null;

function traduzirErroCognito(mensagem) {
    if (!mensagem) return 'Ocorreu um erro inesperado na autenticação.';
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
    return mensagem;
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
        // JWT malformado: sessão inválida. Remove só as credenciais; nunca mexe no carrinho.
        localStorage.removeItem('cognitoIdToken');
        localStorage.removeItem('cognitoUserEmail');
        return null;
    }

    return { token, email };
}

function limparSessaoECarrinho() {
    localStorage.removeItem('cognitoIdToken');
    localStorage.removeItem('cognitoUserEmail');
    localStorage.removeItem('carrinhoCompras');
    localStorage.removeItem('carrinho');
    localStorage.removeItem('cart');
    localStorage.removeItem('calabouco_cupom');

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
    const cfg = await carregarConfig();
    const res = await fetch(`https://cognito-idp.${cfg.region}.amazonaws.com/`, {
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

async function logarUsuario(email, password) {
    const cfg = await carregarConfig();
    const res = await fetch(`https://cognito-idp.${cfg.region}.amazonaws.com/`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/x-amz-json-1.1',
            'X-Amz-Target': 'AWSCognitoIdentityProviderService.InitiateAuth',
        },
        body: JSON.stringify({
            AuthFlow: 'USER_PASSWORD_AUTH',
            ClientId: cfg.clientId,
            AuthParameters: {
                USERNAME: email,
                PASSWORD: password,
            },
        }),
    });

    const data = await res.json();
    if (!res.ok) throw new Error(traduzirErroCognito(data.message));

    const idToken = data.AuthenticationResult.IdToken;
    localStorage.setItem('cognitoIdToken', idToken);
    localStorage.setItem('cognitoUserEmail', email);
    return idToken;
}

document.addEventListener('DOMContentLoaded', atualizarHeaderAuth);