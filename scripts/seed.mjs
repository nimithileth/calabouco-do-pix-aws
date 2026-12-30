import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import fs from "node:fs";

const docClient = DynamoDBDocumentClient.from(new DynamoDBClient({ region: "us-east-1" }));
const caminhoJson = new URL("./products.json", import.meta.url);
const produtos = JSON.parse(fs.readFileSync(caminhoJson, "utf-8"));

// Sem variável de ambiente, grava na tabela da stack original (Desafio 1+2).
// Para a stack do Desafio 3: PRODUCTS_TABLE=CalaboucoProducts-Desafio3 node seed.mjs
const tabela = process.env.PRODUCTS_TABLE || "CalaboucoProducts";
console.log(`Gravando o catálogo na tabela: ${tabela}`);

for (const produto of produtos) {
    await docClient.send(new PutCommand({
        TableName: tabela,
        Item: produto,
    }));
    console.log(`Inserido: [${produto.id}] ${produto.nome}`);
}

console.log("Catálogo carregado com sucesso no DynamoDB!");