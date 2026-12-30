import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import crypto from "node:crypto";
import {
    gerarChaveMidiaDigital,
    mascararEmail,
    montarEmailDigital,
    montarEmailFisico,
} from "./delivery.mjs";

const docClient = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const sesClient = new SESv2Client({});

const montarEmail = (pedido, chaves, opcoes) => (
    pedido.deliveryType === "digital"
        ? montarEmailDigital(pedido, chaves)
        : montarEmailFisico(pedido, opcoes)
);

/**
 * Envia o e-mail de entrega (melhor esforço) e grava emailStatus. Nunca lança:
 * falha do SES (sandbox, identidade não verificada, throttling, rede) não pode
 * enviar a mensagem do SQS para a DLQ nem desfazer a confirmação do pedido.
 */
async function enviarEmailEntrega(pedido, chaves) {
    let enviado = false;
    let erro = null;

    try {
        const sender = process.env.SENDER_EMAIL;
        if (!sender || !sender.trim()) {
            const e = new Error("SENDER_EMAIL ausente");
            e.name = "SenderEmailAusente";
            throw e;
        }
        const { to, subject, text } = montarEmail(pedido, chaves, { redigirEndereco: false });
        if (typeof to !== "string" || !to) {
            const e = new Error("destinatário ausente");
            e.name = "DestinatarioAusente";
            throw e;
        }
        await sesClient.send(new SendEmailCommand({
            FromEmailAddress: sender,
            Destination: { ToAddresses: [to] },
            Content: {
                Simple: {
                    Subject: { Data: subject, Charset: "UTF-8" },
                    Body: { Text: { Data: text, Charset: "UTF-8" } },
                },
            },
        }));
        enviado = true;
    } catch (err) {
        erro = err;
    }

    const emailStatus = enviado ? "sent" : "simulated_or_failed";

    if (enviado) {
        console.log(`Pedido ${pedido.orderId}: e-mail de entrega enviado. emailStatus: ${emailStatus}`);
    } else {
        // LGPD: só o nome do erro (a mensagem do SES pode conter o endereço). O conteúdo do e-mail
        // é logado para simulação, com destinatário mascarado e endereço redigido.
        // As chaves aparecem no corpo logado de propósito: são chaves mock.
        let simulado = null;
        try {
            const { to, subject, text } = montarEmail(pedido, chaves, { redigirEndereco: true });
            simulado = { to: mascararEmail(to), subject, text };
        } catch {
            simulado = null; // dados de entrega malformados: loga só o erro abaixo
        }
        console.warn(`Pedido ${pedido.orderId}: e-mail de entrega não enviado (simulado).`, {
            orderId: pedido.orderId,
            erro: erro?.name || "Error",
            email: simulado,
        });
    }

    try {
        await docClient.send(new UpdateCommand({
            TableName: process.env.ORDERS_TABLE,
            Key: { orderId: pedido.orderId },
            UpdateExpression: "SET emailStatus = :emailStatus, emailProcessedAt = :emailProcessedAt",
            ExpressionAttributeValues: {
                ":emailStatus": emailStatus,
                ":emailProcessedAt": new Date().toISOString(),
            },
        }));
    } catch (err) {
        console.warn(`Pedido ${pedido.orderId}: falha ao gravar emailStatus (${err?.name || "Error"}).`);
    }
}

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
        // deliveryType: "digital" → chave XXXX-XXXX-XXXX por unidade; "physical" → sem chaves;
        // ausente (pedido legado) → formato antigo PIX-XXXXXX-XXXXXX e sem e-mail.
        const chavesGeradas = pedido.deliveryType === "physical" ? [] : (pedido.itens || []).flatMap((item) => {
            const qtd = Math.max(1, Number(item.quantidade) || 1);
            return Array.from({ length: qtd }, () => ({
                item: item.nome,
                chaveAtivacao: pedido.deliveryType === "digital"
                    ? gerarChaveMidiaDigital()
                    : `PIX-${crypto.randomBytes(3).toString("hex").toUpperCase()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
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

        // Só chega aqui após a confirmação condicional (nunca em mensagem duplicada).
        if (pedido.deliveryType === "digital" || pedido.deliveryType === "physical") {
            await enviarEmailEntrega(pedido, chavesGeradas);
        }
    }
};
