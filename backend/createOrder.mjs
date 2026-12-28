import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand, GetCommand } from "@aws-sdk/lib-dynamodb";
import { EventBridgeClient, PutEventsCommand } from "@aws-sdk/client-eventbridge";
import crypto from "node:crypto";

const docClient = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const ebClient = new EventBridgeClient({});

export const handler = async (event) => {
    try {
        const body = JSON.parse(event.body || "{}");

        // RF-03: aceita apenas itens com id+quantidade, metodoPagamento e codigoCupom.
        // Preço, desconto e total enviados pelo cliente são completamente ignorados.
        const { itens, metodoPagamento = "cartao", codigoCupom } = body;

        if (!itens || itens.length === 0) {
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
            const { Item: produto } = await docClient.send(new GetCommand({
                TableName: process.env.PRODUCTS_TABLE,
                Key: { id: Number(item.id) },
            }));

            if (!produto) {
                return {
                    statusCode: 400,
                    headers: { "Content-Type": "application/json; charset=utf-8" },
                    body: JSON.stringify({ message: `Produto ${item.id} não encontrado no catálogo.` }),
                };
            }

            // Sanitiza quantidade: rejeita valores inválidos, negativos, zero ou absurdos.
            // Resultado sempre inteiro entre 1 e 99.
            const quantidade = Math.max(1, Math.min(99, Math.floor(Number(item.quantidade) || 1)));
            const precoUnitario = produto.preco;
            const subtotal = precoUnitario * quantidade;
            totalBruto += subtotal;

            itensComPreco.push({
                id: produto.id,
                nome: produto.nome,
                quantidade,
                precoUnitario,
                tipo: item.tipo || "jogo",
                planoLabel: item.planoLabel || null,
            });
        }

        totalBruto = Number(totalBruto.toFixed(2));

        // Desconto calculado server-side
        const desconto = metodoPagamento === "pix"
            ? Number((totalBruto * 0.05).toFixed(2))
            : 0;
        const totalFinal = Number((totalBruto - desconto).toFixed(2));

        const userEmail = event.requestContext?.authorizer?.jwt?.claims?.email || "cliente@anonimo.com";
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
        console.error("Erro ao criar pedido:", error);
        return {
            statusCode: 500,
            headers: { "Content-Type": "application/json; charset=utf-8" },
            body: JSON.stringify({ message: "Erro ao registrar o pedido." }),
        };
    }
};
