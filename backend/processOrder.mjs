import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import crypto from "node:crypto";

const docClient = DynamoDBDocumentClient.from(new DynamoDBClient({}));

export const handler = async (event) => {
    // RF-01: handler consome eventos do SQS.
    // O EventBridge serializa o envelope completo no body do record SQS.
    // Processa todos os registros do batch (batchSize=1 na CDK, mas o loop
    // garante corretude se o batchSize for aumentado no futuro).
    for (const record of event.Records) {
        const envelope = JSON.parse(record.body);
        const pedido = envelope.detail;

        console.log(`Processando pedido ${pedido.orderId}...`);

        // Uma chave por UNIDADE comprada (quantidade 3 → 3 chaves distintas), não por linha.
        // Tamanho: cada entrada pesa ~ 4 ("item") + 13 ("chaveAtivacao") + 17 ("PIX-XXXXXX-XXXXXX")
        // + nome (≤ ~120 B) + ~6 B de overhead ≈ 160 B. Com o teto de 200 unidades de createOrder
        // (MAX_UNIDADES_POR_PEDIDO) são ~32 KB, bem abaixo do limite de 400 KB por item do DynamoDB.
        // Idempotência: as chaves só são gravadas pelo UpdateCommand condicional abaixo
        // (status ausente ou PENDING); reentrega do evento cai em ConditionalCheckFailed e as
        // chaves recém-geradas são descartadas.
        const chavesGeradas = (pedido.itens || []).flatMap((item) => {
            const qtd = Math.max(1, Number(item.quantidade) || 1);
            return Array.from({ length: qtd }, () => ({
                item: item.nome,
                chaveAtivacao: `PIX-${crypto.randomBytes(3).toString("hex").toUpperCase()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
            }));
        });

        try {
            // Escrita atômica com ConditionExpression para garantir idempotência.
            // Se o pedido já foi confirmado (status = CONFIRMED), a condição falha
            // e o ConditionalCheckFailedException é capturado abaixo sem relançar.
            // Sem try/catch para falhas reais de DynamoDB: a exceção sobe para o SQS,
            // que aplica retry e, após maxReceiveCount=3, move para a DLQ.
            await docClient.send(new UpdateCommand({
                TableName: process.env.ORDERS_TABLE,
                Key: { orderId: pedido.orderId },
                UpdateExpression: "SET #st = :status, chaves = :chaves, processedAt = :processedAt",
                ConditionExpression: "attribute_not_exists(#st) OR #st = :pending",
                ExpressionAttributeNames: { "#st": "status" },
                ExpressionAttributeValues: {
                    ":status": "CONFIRMED",
                    ":chaves": chavesGeradas,
                    ":processedAt": new Date().toISOString(),
                    ":pending": "PENDING",
                },
            }));

            console.log(`Pedido ${pedido.orderId} confirmado com sucesso!`);
        } catch (err) {
            if (err.name === "ConditionalCheckFailedException") {
                // Pedido já confirmado — mensagem duplicada do SQS (at-least-once delivery).
                // Tratar como idempotência: não relançar, não mover para DLQ.
                console.log(`Pedido ${pedido.orderId} já estava CONFIRMED — mensagem duplicada ignorada.`);
                continue;
            }
            // Falha real (rede, throttle, etc.) — propaga para o SQS fazer retry → DLQ
            throw err;
        }
    }
};
