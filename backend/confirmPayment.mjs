/**
 * confirmPayment.mjs — POST /orders/{orderId}/pagamento (Desafio 3, checkout conversacional).
 *
 * O agente de compras cria o pedido com status AGUARDANDO_PAGAMENTO (createOrder com
 * pagamentoPosterior: true). O pagamento acontece fora do modelo:
 *  - cartão: na página checkout.html?pedido=<id>. Os dados do cartão (fictícios) são validados e
 *    descartados no navegador: esta rota NÃO recebe número, validade nem CVV;
 *  - PIX: no botão "Confirmar pagamento via PIX" do card do chat.
 * Aqui o pagamento é simulado: o pedido passa para PENDING e o mesmo OrderCreated do checkout do
 * site é publicado. Daí em diante o fluxo é o do Desafio 1 (EventBridge → SQS → processOrder,
 * que gera as chaves e envia o e-mail).
 *
 * Idempotente: repetir a confirmação com o pedido já PENDING republica o evento (processOrder é
 * idempotente); com o pedido já CONFIRMED só devolve o status.
 */

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { publicarOrderCreated, STATUS_AGUARDANDO_PAGAMENTO } from "./createOrder.mjs";

const docClient = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const METODOS = new Set(["cartao", "pix"]);

const json = (statusCode, payload) => ({
    statusCode,
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(payload),
});

export const handler = async (event) => {
    try {
        const userEmail = event.requestContext?.authorizer?.jwt?.claims?.email;
        if (!userEmail) return json(401, { message: "Token inválido ou ausente." });

        const orderId = String(event.pathParameters?.orderId ?? "").toLowerCase();
        if (!UUID_RE.test(orderId)) return json(400, { message: "orderId inválido." });

        let body;
        try {
            body = JSON.parse(event.body || "{}");
            if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
        } catch {
            return json(400, { message: "Body inválido." });
        }
        // Whitelist: só o método. Qualquer outro campo (inclusive dados de cartão enviados por
        // engano) é ignorado e nunca é gravado nem logado.
        const { metodoPagamento } = body;
        if (!METODOS.has(metodoPagamento)) return json(400, { message: "Método de pagamento inválido." });

        const { Item: pedido } = await docClient.send(new GetCommand({
            TableName: process.env.ORDERS_TABLE,
            Key: { orderId },
        }));
        if (!pedido) return json(404, { message: "Pedido não encontrado." });
        if (pedido.userEmail !== userEmail) return json(403, { message: "Acesso negado." });
        if (pedido.metodoPagamento !== metodoPagamento) {
            return json(400, { message: "O método de pagamento não confere com o do pedido." });
        }

        if (pedido.status === "CONFIRMED") {
            return json(200, { orderId, status: "CONFIRMED", jaPago: true });
        }
        if (pedido.status !== STATUS_AGUARDANDO_PAGAMENTO && pedido.status !== "PENDING") {
            return json(409, { message: "Este pedido não pode ser pago." });
        }

        let pago = pedido;
        if (pedido.status === STATUS_AGUARDANDO_PAGAMENTO) {
            const pagoEm = new Date().toISOString();
            try {
                await docClient.send(new UpdateCommand({
                    TableName: process.env.ORDERS_TABLE,
                    Key: { orderId },
                    UpdateExpression: "SET #st = :pending, pagoEm = :pagoEm, pagamentoSimulado = :sim",
                    ConditionExpression: "#st = :aguardando",
                    ExpressionAttributeNames: { "#st": "status" },
                    ExpressionAttributeValues: {
                        ":pending": "PENDING",
                        ":aguardando": STATUS_AGUARDANDO_PAGAMENTO,
                        ":pagoEm": pagoEm,
                        ":sim": true,
                    },
                }));
            } catch (err) {
                // Duas confirmações ao mesmo tempo: a outra já passou o pedido adiante.
                if (err?.name !== "ConditionalCheckFailedException") throw err;
            }
            pago = { ...pedido, status: "PENDING", pagoEm, pagamentoSimulado: true };
        }

        const falha = await publicarOrderCreated(pago);
        if (falha) {
            console.error("Falha ao publicar OrderCreated após pagamento:", { orderId, ErrorCode: falha });
            return json(503, { message: "Pagamento registrado, mas o processamento atrasou. Tente confirmar de novo.", orderId });
        }
        return json(202, { orderId, status: "PENDING", message: "Pagamento confirmado (simulado). Pedido em processamento." });
    } catch (error) {
        console.error("Erro ao confirmar pagamento:", error?.message ?? "erro desconhecido");
        return json(500, { message: "Erro ao confirmar o pagamento." });
    }
};
