import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import fs from "node:fs";

const docClient = DynamoDBDocumentClient.from(new DynamoDBClient({ region: "us-east-1" }));
const caminhoJson = new URL("./products.json", import.meta.url);
const produtos = JSON.parse(fs.readFileSync(caminhoJson, "utf-8"));

for (const produto of produtos) {
    await docClient.send(new PutCommand({
        TableName: "CalaboucoProducts",
        Item: produto,
    }));
    console.log(`Inserido: [${produto.id}] ${produto.nome}`);
}

console.log("Catálogo carregado com sucesso no DynamoDB!");