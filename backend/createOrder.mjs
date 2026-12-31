import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand, GetCommand } from "@aws-sdk/lib-dynamodb";
import { EventBridgeClient, PutEventsCommand } from "@aws-sdk/client-eventbridge";
import crypto from "node:crypto";
import { validarEntrega } from "./delivery.mjs";

const docClient = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const ebClient = new EventBridgeClient({});

// Id composto de DLC no carrinho: "<produtoId>-<dlcId>". O dlcId pode conter hífens
// (ex.: "3-bg3-deluxe"), então só o PRIMEIRO hífen separa o produto pai da DLC.
const ID_DLC_COMPOSTO = /^(\d+)-(.+)$/;

// Teto global de unidades por pedido (soma das quantidades já normalizadas de todas as linhas).
// processOrder gera uma chave por unidade; ver o cálculo de tamanho em processOrder.mjs.
export const MAX_UNIDADES_POR_PEDIDO = 200;

// Pedido criado pelo agente de compras que ainda não foi pago (ver confirmPayment.mjs).
export const STATUS_AGUARDANDO_PAGAMENTO = "AGUARDANDO_PAGAMENTO";

// Chave de idempotência opcional enviada pelo cliente: UUID (versões 1-8), vira o orderId.
const UUID_IDEMPOTENCIA = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const MSG_503 = "Pedido registrado, mas o processamento está temporariamente indisponível. Tente novamente em instantes.";

const respostaJson = (statusCode, payload) => ({
    statusCode,
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(payload),
});

const respostaErro400 = (message) => respostaJson(400, { message });

// Mesma normalização usada para gravar a linha: inteiro entre 1 e 99.
const normalizarQuantidade = (item) => Math.max(1, Math.min(99, Math.floor(Number(item?.quantidade) || 1)));

/**
 * Publica OrderCreated. Retorna null em sucesso ou o código do erro (sem PII) em falha:
 * exceção do SDK, FailedEntryCount > 0 ou ErrorCode em alguma entrada.
 */
export async function publicarOrderCreated(pedido) {
    try {
        const resp = await ebClient.send(new PutEventsCommand({
            Entries: [
                {
                    EventBusName: process.env.EVENT_BUS_NAME,
                    Source: "calabouco.orders",
                    DetailType: "OrderCreated",
                    Detail: JSON.stringify(pedido),
                },
            ],
        }));
        const entradaComErro = (resp?.Entries ?? []).find((e) => e?.ErrorCode);
        if (entradaComErro) return String(entradaComErro.ErrorCode);
        if (resp?.FailedEntryCount > 0) return "FailedEntryCount";
        return null;
    } catch (error) {
        return String(error?.name || "PutEventsError");
    }
}

/**
 * Classifica um item do carrinho e extrai as referências ao catálogo.
 * Só descobre O QUE o cliente quer comprar (jogo, DLC ou plano de assinatura):
 * preço, nome e rótulo do plano vêm sempre do catálogo, nunca do payload.
 *
 * Formatos aceitos:
 *  - jogo:       { id: 3 }
 *  - DLC:        { id: "3-bg3-deluxe" } ou { produtoId: 3, dlcId: "bg3-deluxe" }
 *  - assinatura: { id: 19, planoId: "wow-1m" }
 *
 * Retorna null para item que não seja um objeto.
 */
function interpretarItem(item) {
    if (!item || typeof item !== "object") return null;

    const composto = ID_DLC_COMPOSTO.exec(String(item.id ?? ""));

    if (item.dlcId != null || composto) {
        return {
            tipo: "dlc",
            produtoId: Number(item.produtoId ?? (composto ? composto[1] : item.id)),
            dlcId: String(item.dlcId ?? composto[2]),
        };
    }

    if (item.planoId != null) {
        return {
            tipo: "assinatura",
            produtoId: Number(item.produtoId ?? item.id),
            planoId: String(item.planoId),
        };
    }

    return { tipo: "jogo", produtoId: Number(item.id) };
}

/**
 * Resolve preço e dados da linha do pedido a partir do produto do catálogo.
 * Retorna { erro } quando a DLC/plano não existe nesse produto, ou
 * { linha, precoUnitario } com os campos que serão gravados no pedido.
 */
function precificarItem(produto, ref) {
    if (ref.tipo === "dlc") {
        const dlc = Array.isArray(produto.dlcs) ? produto.dlcs.find((d) => d.id === ref.dlcId) : undefined;
        if (!dlc) {
            return { erro: `DLC "${ref.dlcId.slice(0, 60)}" não encontrada no produto ${produto.id}.` };
        }
        return {
            precoUnitario: dlc.preco,
            linha: {
                id: `${produto.id}-${dlc.id}`,
                produtoId: produto.id,
                dlcId: dlc.id,
                nome: `${produto.nome} — ${dlc.nome}`,
                tipo: "dlc",
                planoLabel: null,
            },
        };
    }

    if (ref.tipo === "assinatura") {
        const plano = Array.isArray(produto.planos) ? produto.planos.find((p) => p.id === ref.planoId) : undefined;
        if (!plano) {
            return { erro: `Plano "${ref.planoId.slice(0, 60)}" não encontrado no produto ${produto.id}.` };
        }
        return {
            precoUnitario: plano.preco,
            linha: {
                id: produto.id,
                nome: produto.nome,
                tipo: "assinatura",
                planoId: plano.id,
                planoLabel: plano.label,
            },
        };
    }

    // Jogo comum. Assinatura não tem preço próprio (só planos[]): exige escolher um plano.
    if (produto.tipo === "assinatura") {
        return { erro: `${produto.nome} é uma assinatura: informe o planoId.` };
    }
    return {
        precoUnitario: produto.preco,
        linha: { id: produto.id, nome: produto.nome, tipo: "jogo", planoLabel: null },
    };
}

export const handler = async (event) => {
    try {
        // O e-mail vem só do JWT validado pelo API Gateway. Sem ele, o pedido não tem dono:
        // 401, sem fallback para um e-mail genérico (mesmo comportamento do getOrders).
        const userEmail = event.requestContext?.authorizer?.jwt?.claims?.email;
        if (!userEmail) {
            return respostaJson(401, { message: "Token inválido ou ausente." });
        }

        // JSON inválido (ou corpo que não é um objeto, como "null" ou um array) é erro do
        // cliente: 400, e não 500 do catch geral.
        let body;
        try {
            body = JSON.parse(event.body || "{}");
            if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
        } catch {
            return respostaErro400("Body inválido.");
        }

        // Chave de idempotência opcional: UUID válido (normalizada para minúsculas).
        let idempotencyKey = null;
        if (body.idempotencyKey !== undefined && body.idempotencyKey !== null) {
            if (typeof body.idempotencyKey !== "string" || !UUID_IDEMPOTENCIA.test(body.idempotencyKey)) {
                return respostaErro400("idempotencyKey inválida: deve ser um UUID.");
            }
            idempotencyKey = body.idempotencyKey.toLowerCase();
        }

        // Entrega (digital ou física): validada e normalizada antes de qualquer acesso ao DynamoDB.
        // Só os campos do tipo escolhido são gravados (whitelist).
        const validacaoEntrega = validarEntrega(body);
        if (!validacaoEntrega.ok) {
            return respostaErro400(validacaoEntrega.message);
        }
        const { entrega } = validacaoEntrega;

        // RF-03: aceita apenas itens com id+quantidade, metodoPagamento e codigoCupom
        // (DLC e assinatura também enviam dlcId/produtoId ou planoId para localizar o item).
        // Preço, desconto e total enviados pelo cliente são completamente ignorados.
        const { itens, metodoPagamento = "cartao", codigoCupom } = body;

        // Checkout conversacional (agente do Desafio 3): o pedido nasce AGUARDANDO_PAGAMENTO e só
        // segue para o EventBridge quando POST /orders/{id}/pagamento confirmar (confirmPayment.mjs).
        // Assim o número do cartão nunca passa pelo chat: o cliente paga na página da loja.
        if (body.pagamentoPosterior !== undefined && typeof body.pagamentoPosterior !== "boolean") {
            return respostaErro400("pagamentoPosterior inválido.");
        }
        const pagamentoPosterior = body.pagamentoPosterior === true;

        if (!Array.isArray(itens) || itens.length === 0) {
            return respostaErro400("O carrinho está vazio.");
        }

        // Limita o array a 50 itens para evitar payloads abusivos
        if (itens.length > 50) {
            return respostaErro400("O carrinho não pode ter mais de 50 itens.");
        }

        // Aceita apenas os métodos suportados. Qualquer outro valor (inclusive tipos
        // não-string) era tratado silenciosamente como cartão sem desconto.
        if (metodoPagamento !== "cartao" && metodoPagamento !== "pix") {
            return respostaErro400("Método de pagamento inválido.");
        }

        // Cupons reservados para implementação futura
        if (codigoCupom) {
            return respostaErro400("Cupons ainda não disponíveis.");
        }

        // Teto global de unidades, antes de qualquer leitura ou gravação.
        const totalUnidades = itens.reduce((soma, it) => soma + normalizarQuantidade(it), 0);
        if (totalUnidades > MAX_UNIDADES_POR_PEDIDO) {
            return respostaErro400(`Pedido excede o limite de ${MAX_UNIDADES_POR_PEDIDO} unidades.`);
        }

        // Busca preços oficiais no catálogo — nunca confia no cliente
        let totalCentavos = 0;
        const itensComPreco = [];

        for (const item of itens) {
            const ref = interpretarItem(item);

            // Id inválido (NaN, 0, negativo, não inteiro) nunca chega ao DynamoDB
            if (!ref || !Number.isInteger(ref.produtoId) || ref.produtoId <= 0) {
                return respostaErro400("Item inválido no carrinho.");
            }

            // Para DLC e assinatura, busca o produto PAI e localiza a DLC/plano dentro dele
            const { Item: produto } = await docClient.send(new GetCommand({
                TableName: process.env.PRODUCTS_TABLE,
                Key: { id: ref.produtoId },
            }));

            if (!produto) {
                return respostaErro400(`Produto ${ref.produtoId} não encontrado no catálogo.`);
            }

            const { erro, linha, precoUnitario } = precificarItem(produto, ref);
            if (erro) {
                return respostaErro400(erro);
            }

            // Dado corrompido no catálogo não é erro do cliente: cai no catch (500)
            if (!Number.isFinite(precoUnitario) || precoUnitario < 0) {
                throw new Error(`Preço inválido no catálogo para o produto ${produto.id}.`);
            }

            // Sanitiza quantidade: rejeita valores inválidos, negativos, zero ou absurdos.
            // Resultado sempre inteiro entre 1 e 99.
            const quantidade = normalizarQuantidade(item);
            // Dinheiro em centavos inteiros: evita acumular erro de ponto flutuante.
            totalCentavos += Math.round(precoUnitario * 100) * quantidade;

            itensComPreco.push({ ...linha, quantidade, precoUnitario });
        }

        // Desconto PIX (5%) calculado server-side, em centavos; só o resultado vira reais.
        const descontoCentavos = metodoPagamento === "pix" ? Math.round(totalCentavos * 5 / 100) : 0;
        const totalBruto = totalCentavos / 100;
        const desconto = descontoCentavos / 100;
        const totalFinal = (totalCentavos - descontoCentavos) / 100;

        const orderId = idempotencyKey ?? crypto.randomUUID();
        const createdAt = new Date().toISOString();

        const pedido = {
            orderId,
            userEmail,
            itens: itensComPreco,
            metodoPagamento,
            totalBruto,
            desconto,
            totalFinal,
            ...entrega,
            status: pagamentoPosterior ? STATUS_AGUARDANDO_PAGAMENTO : "PENDING",
            createdAt,
        };

        const respostaSucesso = (status, extra = {}) => respostaJson(202, {
            message: "Pedido recebido e enviado para processamento.",
            orderId,
            status,
            ...extra,
        });
        const respostaIndisponivel = (errorCode) => {
            // Só orderId e ErrorCode: nada de e-mail ou itens no log.
            console.error("Falha ao publicar OrderCreated:", { orderId, ErrorCode: errorCode });
            return respostaJson(503, { message: MSG_503, orderId });
        };

        // Grava no DynamoDB. A condição impede sobrescrever um pedido já existente com o mesmo orderId.
        try {
            await docClient.send(new PutCommand({
                TableName: process.env.ORDERS_TABLE,
                Item: pedido,
                ConditionExpression: "attribute_not_exists(orderId)",
            }));
        } catch (err) {
            if (err?.name !== "ConditionalCheckFailedException" || !idempotencyKey) throw err;

            // Chave já usada: só o dono do pedido pode reenviar; não vaza dados de outro usuário.
            const { Item: existente } = await docClient.send(new GetCommand({
                TableName: process.env.ORDERS_TABLE,
                Key: { orderId },
            }));
            if (!existente) throw err;
            if (existente.userEmail !== userEmail) {
                return respostaJson(409, { message: "Chave de idempotência já utilizada." });
            }
            if (existente.status === "PENDING") {
                // processOrder é idempotente: republicar é seguro.
                const falha = await publicarOrderCreated(existente);
                if (falha) return respostaIndisponivel(falha);
            }
            return respostaSucesso(existente.status, { duplicado: true });
        }

        // Pagamento posterior: nada de evento agora (sem chaves, sem e-mail até o pagamento).
        if (pagamentoPosterior) {
            return respostaSucesso(STATUS_AGUARDANDO_PAGAMENTO, { totalFinal, metodoPagamento });
        }

        // Publica evento OrderCreated no EventBridge.
        // LIMITAÇÃO ARQUITETURAL: a sequência PutCommand → PutEventsCommand não é atômica.
        // Se a publicação falhar, o pedido fica PENDING; respondemos 503 e um reenvio com a mesma
        // idempotencyKey republica o evento. Melhoria futura: Outbox Pattern (DynamoDB Streams).
        const falhaEvento = await publicarOrderCreated(pedido);
        if (falhaEvento) return respostaIndisponivel(falhaEvento);

        return respostaSucesso("PENDING");
    } catch (error) {
        // Só a mensagem: o objeto de erro do SDK carrega ARNs, nomes de tabela e metadados internos.
        console.error("Erro ao criar pedido:", error?.message ?? "erro desconhecido");
        return respostaJson(500, { message: "Erro ao registrar o pedido." });
    }
};
