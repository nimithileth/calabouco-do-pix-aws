import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, ScanCommand } from "@aws-sdk/lib-dynamodb";

const client = new DynamoDBClient({});
const docClient = DynamoDBDocumentClient.from(client);

export const handler = async () => {
    try {
        // Scan lê todos os itens da tabela de produtos
        const command = new ScanCommand({
            TableName: process.env.PRODUCTS_TABLE,
        });
        const response = await docClient.send(command);

        // Ordena pelo id numérico (1 a 20) igual ao products.json original
        const produtosOrdenados = (response.Items || []).sort((a, b) => a.id - b.id);

        return {
            statusCode: 200,
            headers: { "Content-Type": "application/json; charset=utf-8" },
            body: JSON.stringify(produtosOrdenados),
        };
    } catch (error) {
        console.error("Erro ao buscar produtos:", error?.message ?? "erro desconhecido");
        return {
            statusCode: 500,
            headers: { "Content-Type": "application/json; charset=utf-8" },
            body: JSON.stringify({ message: "Erro interno ao carregar o grimório de jogos." }),
        };
    }
};