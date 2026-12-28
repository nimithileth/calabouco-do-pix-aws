import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, QueryCommand, GetCommand } from "@aws-sdk/lib-dynamodb";

const docClient = DynamoDBDocumentClient.from(new DynamoDBClient({}));

// Teto de segurança: evita laço longo se o DynamoDB seguir devolvendo LastEvaluatedKey.
const MAX_PAGINAS = 20;

export const handler = async (event) => {
    try {
        // RF-02: extrai userEmail exclusivamente do token JWT — nunca do cliente.
        const userEmail = event.requestContext?.authorizer?.jwt?.claims?.email;
        if (!userEmail) {
            return {
                statusCode: 401,
                headers: { "Content-Type": "application/json; charset=utf-8" },
                body: JSON.stringify({ message: "Token inválido ou ausente." }),
            };
        }

        const orderId = event.pathParameters?.orderId;

        if (orderId) {
            // GET /orders/{orderId} — devolve um pedido se pertencer ao usuário autenticado
            const { Item } = await docClient.send(new GetCommand({
                TableName: process.env.ORDERS_TABLE,
                Key: { orderId },
            }));

            if (!Item) {
                return {
                    statusCode: 404,
                    headers: { "Content-Type": "application/json; charset=utf-8" },
                    body: JSON.stringify({ message: "Pedido não encontrado." }),
                };
            }

            // Autorização por propriedade: pedido deve pertencer ao usuário autenticado
            if (Item.userEmail !== userEmail) {
                return {
                    statusCode: 403,
                    headers: { "Content-Type": "application/json; charset=utf-8" },
                    body: JSON.stringify({ message: "Acesso negado." }),
                };
            }

            return {
                statusCode: 200,
                headers: { "Content-Type": "application/json; charset=utf-8" },
                body: JSON.stringify(Item),
            };
        }

        // GET /orders — lista todos os pedidos do usuário via GSI.
        // Uma Query devolve no máximo 1 MB: segue LastEvaluatedKey até acabar, com teto de páginas.
        const Items = [];
        let exclusiveStartKey;
        for (let pagina = 0; pagina < MAX_PAGINAS; pagina++) {
            const resposta = await docClient.send(new QueryCommand({
                TableName: process.env.ORDERS_TABLE,
                IndexName: process.env.ORDERS_GSI_NAME,
                KeyConditionExpression: "userEmail = :email",
                ExpressionAttributeValues: { ":email": userEmail },
                ScanIndexForward: false, // mais recentes primeiro
                ...(exclusiveStartKey && { ExclusiveStartKey: exclusiveStartKey }),
            }));
            Items.push(...(resposta?.Items ?? []));
            exclusiveStartKey = resposta?.LastEvaluatedKey;
            if (!exclusiveStartKey) break;
        }

        return {
            statusCode: 200,
            headers: { "Content-Type": "application/json; charset=utf-8" },
            body: JSON.stringify(Items),
        };
    } catch (error) {
        // Loga apenas a mensagem de erro — nunca o objeto completo do SDK para
        // não vazar ARNs, nomes de tabela, stack traces ou metadados internos.
        console.error("Erro ao consultar pedidos:", error?.message ?? "erro desconhecido");
        return {
            statusCode: 500,
            headers: { "Content-Type": "application/json; charset=utf-8" },
            body: JSON.stringify({ message: "Erro interno ao consultar pedidos." }),
        };
    }
};
