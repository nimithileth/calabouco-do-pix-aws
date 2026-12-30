/**
 * agentProxy.mjs — Lambda da rota POST /agent (Desafio 3, checkout conversacional).
 *
 * Ponte entre o chat do Oráculo (frontend) e o agente de compras Strands hospedado no
 * Amazon Bedrock AgentCore Runtime (pasta agent/).
 *
 * Fluxo:
 *  1. API Gateway valida o ID token do Cognito (JWT authorizer) antes de chegar aqui.
 *  2. Valida a mensagem (1–500 chars) e o id de sessão do navegador.
 *  3. runtimeSessionId = SHA-256(sub do usuário + sessão do navegador): a sessão do AgentCore
 *     (microVM + histórico da conversa) fica presa ao usuário; outro usuário que envie o mesmo
 *     sessionId cai numa sessão diferente.
 *  4. InvokeAgentRuntime com { prompt, sessionId, user.email, accessToken }. O token é repassado
 *     para o agente chamar POST /orders como o próprio cliente (o API Gateway valida de novo).
 *  5. Devolve { response, order, sources } ao frontend.
 *
 * Nunca loga mensagem, token ou e-mail: só o nome do erro.
 */

import { BedrockAgentCoreClient, InvokeAgentRuntimeCommand } from "@aws-sdk/client-bedrock-agentcore";
import crypto from "node:crypto";

// Uma retentativa no máximo: o API Gateway corta em 30 s.
const client = new BedrockAgentCoreClient({ maxAttempts: 2 });

const MAX_MENSAGEM = 500;
const MAX_RESPOSTA = 4000;
const SESSAO_RE = /^[A-Za-z0-9-]{16,100}$/;
const CONTROLE_RE = /[\x00-\x1F\x7F]/g;

const MSG_INDISPONIVEL = "O Oráculo está meditando. Tente novamente em instantes.";

const json = (statusCode, payload) => ({
    statusCode,
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(payload),
});

/** Só os campos que o frontend usa nos cards de produto. */
function limparFontes(sources) {
    if (!Array.isArray(sources)) return [];
    return sources
        .filter((s) => s && typeof s === "object")
        .slice(0, 5)
        .map((s) => ({
            id: s.id,
            nome: typeof s.nome === "string" ? s.nome : "",
            preco: typeof s.preco === "number" ? s.preco : null,
            imagem: typeof s.imagem === "string" ? s.imagem : null,
            url: typeof s.url === "string" ? s.url : null,
        }));
}

function limparPedido(order) {
    if (!order || typeof order !== "object" || Array.isArray(order)) return null;
    const chaves = Array.isArray(order.chaves)
        ? order.chaves
            .filter((c) => c && typeof c === "object")
            .slice(0, 50)
            .map((c) => ({ item: String(c.item ?? ""), chave: String(c.chave ?? "") }))
        : undefined;
    const texto = (v) => (typeof v === "string" ? v.slice(0, 300) : undefined);
    return {
        orderId: texto(order.orderId),
        numero: texto(order.numero),
        tipo: order.tipo === "fisica" ? "fisica" : "digital",
        status: texto(order.status),
        emailStatus: texto(order.emailStatus),
        produto: texto(order.produto),
        email: texto(order.email),
        metodo_pagamento: texto(order.metodo_pagamento),
        totalFinal: typeof order.totalFinal === "number" ? order.totalFinal : null,
        ...(order.tipo === "fisica"
            ? { endereco: texto(order.endereco), destinatario: texto(order.destinatario) }
            : { chaves: chaves ?? [] }),
    };
}

export const handler = async (event) => {
    const claims = event.requestContext?.authorizer?.jwt?.claims ?? {};
    if (!claims.email || !claims.sub) {
        return json(401, { message: "Token inválido ou ausente." });
    }

    const agentRuntimeArn = process.env.AGENT_RUNTIME_ARN;
    if (!agentRuntimeArn) {
        return json(503, { message: "Agente de compras não configurado." });
    }

    let body;
    try {
        body = JSON.parse(event.body || "{}");
        if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
    } catch {
        return json(400, { message: "Body inválido." });
    }

    const mensagem = typeof body.message === "string" ? body.message.replace(CONTROLE_RE, "").trim() : "";
    if (!mensagem) return json(400, { message: "Campo 'message' é obrigatório." });
    if (mensagem.length > MAX_MENSAGEM) {
        return json(400, { message: `Mensagem não pode ter mais de ${MAX_MENSAGEM} caracteres.` });
    }
    if (typeof body.sessionId !== "string" || !SESSAO_RE.test(body.sessionId)) {
        return json(400, { message: "sessionId inválido." });
    }

    // HTTP API (payload 2.0) entrega os headers em minúsculas.
    const authorization = event.headers?.authorization ?? event.headers?.Authorization ?? "";
    const accessToken = authorization.replace(/^Bearer\s+/i, "").trim();

    const runtimeSessionId = crypto.createHash("sha256").update(`${claims.sub}:${body.sessionId}`).digest("hex");

    const payload = {
        prompt: mensagem,
        sessionId: runtimeSessionId,
        user: { email: claims.email },
        accessToken,
    };

    try {
        const res = await client.send(new InvokeAgentRuntimeCommand({
            agentRuntimeArn,
            runtimeSessionId,
            qualifier: "DEFAULT",
            contentType: "application/json",
            accept: "application/json",
            payload: new TextEncoder().encode(JSON.stringify(payload)),
        }));

        const bruto = res?.response ? await res.response.transformToString() : "";
        let dados;
        try {
            dados = JSON.parse(bruto);
        } catch {
            dados = null;
        }
        if (!dados || typeof dados !== "object" || typeof dados.response !== "string") {
            console.error("Resposta inesperada do agente:", { statusCode: res?.statusCode ?? null });
            return json(502, { message: MSG_INDISPONIVEL });
        }

        return json(200, {
            response: dados.response.slice(0, MAX_RESPOSTA),
            order: limparPedido(dados.order),
            sources: limparFontes(dados.sources),
        });
    } catch (err) {
        const nome = err?.name || "Error";
        console.error("Falha ao invocar o agente:", nome);
        if (nome === "ThrottlingException" || nome === "ServiceQuotaExceededException") {
            return json(429, { message: "Muitas mensagens seguidas. Aguarde um instante." });
        }
        return json(502, { message: MSG_INDISPONIVEL });
    }
};
