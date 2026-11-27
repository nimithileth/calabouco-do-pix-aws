import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import { EventBridgeClient, PutEventsCommand } from "@aws-sdk/client-eventbridge";
import crypto from "node:crypto";

const docClient = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const ebClient = new EventBridgeClient({});

export const handler = async (event) => {
    try {
        const body = JSON.parse(event.body || "{}");

        if (!body.itens || body.itens.length === 0) {
            return {
                statusCode: 400,
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ message: "O carrinho está vazio." }),
            };
        }

        // Extrai o e-mail do utilizador autenticado através do token JWT do Cognito
        const userEmail = event.requestContext?.authorizer?.jwt?.claims?.email || "cliente@anonimo.com";
        const orderId = crypto.randomUUID();
        const createdAt = new Date().toISOString();

        const pedido = {
            orderId,
            userEmail,
            itens: body.itens,
            metodoPagamento: body.metodoPagamento || "cartao",
            totalBruto: body.totalBruto,
            desconto: body.desconto || 0,
            totalFinal: body.totalFinal,
            status: "PENDING",
            createdAt,
        };

        // 1. Grava o pedido no DynamoDB com estado PENDING (pendente)
        await docClient.send(new PutCommand({
            TableName: process.env.ORDERS_TABLE,
            Item: pedido,
        }));

        // 2. Publica o evento OrderCreated no EventBridge (comunicação assíncrona)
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

        // Devolve código HTTP 202 (pedido aceite para processamento em segundo plano)
        return {
            statusCode: 202,
            headers: { "Content-Type": "application/json" },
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
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ message: "Erro ao registrar o pedido." }),
        };
    }
};