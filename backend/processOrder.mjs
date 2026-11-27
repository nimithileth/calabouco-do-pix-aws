import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import crypto from "node:crypto";

const docClient = DynamoDBDocumentClient.from(new DynamoDBClient({}));

export const handler = async (event) => {
    // O EventBridge entrega os dados do pedido dentro de event.detail
    const pedido = event.detail;
    console.log(`Processando pedido ${pedido.orderId} de ${pedido.userEmail}...`);

    // Gera chaves fictícias de ativação para cada jogo comprado
    const chavesGeradas = (pedido.itens || []).map((item) => ({
        item: item.nome,
        chaveAtivacao: `PIX-${crypto.randomBytes(3).toString("hex").toUpperCase()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
    }));

    // Atualiza o pedido no DynamoDB de PENDING para CONFIRMED
    await docClient.send(new UpdateCommand({
        TableName: process.env.ORDERS_TABLE,
        Key: { orderId: pedido.orderId },
        UpdateExpression: "SET #st = :status, chaves = :chaves, processedAt = :processedAt",
        ExpressionAttributeNames: { "#st": "status" }, // "status" é palavra reservada no DynamoDB
        ExpressionAttributeValues: {
            ":status": "CONFIRMED",
            ":chaves": chavesGeradas,
            ":processedAt": new Date().toISOString(),
        },
    }));

    console.log(`Pedido ${pedido.orderId} confirmado com sucesso!`);
};