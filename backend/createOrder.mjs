import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand, GetCommand } from "@aws-sdk/lib-dynamodb";
import { EventBridgeClient, PutEventsCommand } from "@aws-sdk/client-eventbridge";
import crypto from "node:crypto";

const docClient = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const ebClient = new EventBridgeClient({});

// Id composto de DLC no carrinho: "<produtoId>-<dlcId>". O dlcId pode conter hífens
// (ex.: "3-bg3-deluxe"), então só o PRIMEIRO hífen separa o produto pai da DLC.
const ID_DLC_COMPOSTO = /^(\d+)-(.+)$/;

const respostaErro400 = (message) => ({
    statusCode: 400,
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ message }),
});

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
            return {
                statusCode: 401,
                headers: { "Content-Type": "application/json; charset=utf-8" },
                body: JSON.stringify({ message: "Token inválido ou ausente." }),
            };
        }

        // JSON inválido (ou corpo que não é um objeto, como "null" ou um array) é erro do
        // cliente: 400, e não 500 do catch geral.
        let body;
        try {
            body = JSON.parse(event.body || "{}");
            if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
        } catch {
            return {
                statusCode: 400,
                headers: { "Content-Type": "application/json; charset=utf-8" },
                body: JSON.stringify({ message: "Body inválido." }),
            };
        }

        // RF-03: aceita apenas itens com id+quantidade, metodoPagamento e codigoCupom
        // (DLC e assinatura também enviam dlcId/produtoId ou planoId para localizar o item).
        // Preço, desconto e total enviados pelo cliente são completamente ignorados.
        const { itens, metodoPagamento = "cartao", codigoCupom } = body;

        if (!Array.isArray(itens) || itens.length === 0) {
            return {
                statusCode: 400,
                headers: { "Content-Type": "application/json; charset=utf-8" },
                body: JSON.stringify({ message: "O carrinho está vazio." }),
            };
        }

        // Limita o array a 50 itens para evitar payloads abusivos
        if (itens.length > 50) {
            return {
                statusCode: 400,
                headers: { "Content-Type": "application/json; charset=utf-8" },
                body: JSON.stringify({ message: "O carrinho não pode ter mais de 50 itens." }),
            };
        }

        // Aceita apenas os métodos suportados. Qualquer outro valor (inclusive tipos
        // não-string) era tratado silenciosamente como cartão sem desconto.
        if (metodoPagamento !== "cartao" && metodoPagamento !== "pix") {
            return {
                statusCode: 400,
                headers: { "Content-Type": "application/json; charset=utf-8" },
                body: JSON.stringify({ message: "Método de pagamento inválido." }),
            };
        }

        // Cupons reservados para implementação futura
        if (codigoCupom) {
            return {
                statusCode: 400,
                headers: { "Content-Type": "application/json; charset=utf-8" },
                body: JSON.stringify({ message: "Cupons ainda não disponíveis." }),
            };
        }

        // Busca preços oficiais no catálogo — nunca confia no cliente
        let totalBruto = 0;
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
            const quantidade = Math.max(1, Math.min(99, Math.floor(Number(item.quantidade) || 1)));
            totalBruto += precoUnitario * quantidade;

            itensComPreco.push({ ...linha, quantidade, precoUnitario });
        }

        totalBruto = Number(totalBruto.toFixed(2));

        // Desconto calculado server-side
        const desconto = metodoPagamento === "pix"
            ? Number((totalBruto * 0.05).toFixed(2))
            : 0;
        const totalFinal = Number((totalBruto - desconto).toFixed(2));

        const orderId = crypto.randomUUID();
        const createdAt = new Date().toISOString();

        const pedido = {
            orderId,
            userEmail,
            itens: itensComPreco,
            metodoPagamento,
            totalBruto,
            desconto,
            totalFinal,
            status: "PENDING",
            createdAt,
        };

        // Grava no DynamoDB
        await docClient.send(new PutCommand({
            TableName: process.env.ORDERS_TABLE,
            Item: pedido,
        }));

        // Publica evento OrderCreated no EventBridge
        // LIMITAÇÃO ARQUITETURAL: a sequência PutCommand → PutEventsCommand não é atômica.
        // Se o EventBridge falhar após o DynamoDB gravar, o pedido fica em PENDING sem ser
        // processado. Melhoria futura: Outbox Pattern (gravar o evento no DynamoDB e usar
        // DynamoDB Streams para publicar de forma confiável) ou Transactional Outbox.
        await ebClient.send(new PutEventsCommand({
            Entries: [
                {
                    EventBusName: process.env.EVENT_BUS_NAME,
                    Source: "calabouco.orders",
                    DetailType: "OrderCreated",
                    Detail: JSON.stringify(pedido),
                },
            ],
        }));

        return {
            statusCode: 202,
            headers: { "Content-Type": "application/json; charset=utf-8" },
            body: JSON.stringify({
                message: "Pedido recebido e enviado para processamento.",
                orderId,
                status: "PENDING",
            }),
        };
    } catch (error) {
        // Só a mensagem: o objeto de erro do SDK carrega ARNs, nomes de tabela e metadados internos.
        console.error("Erro ao criar pedido:", error?.message ?? "erro desconhecido");
        return {
            statusCode: 500,
            headers: { "Content-Type": "application/json; charset=utf-8" },
            body: JSON.stringify({ message: "Erro ao registrar o pedido." }),
        };
    }
};
