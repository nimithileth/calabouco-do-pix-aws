/**
 * generate-jsonld.mjs
 *
 * Script de build (RF-08): lê scripts/products.json, gera um bloco JSON-LD
 * Schema.org ItemList com todos os produtos e injeta em frontend/index.html
 * substituindo o placeholder <!-- JSONLD_CATALOG_PLACEHOLDER -->.
 *
 * Uso: node scripts/generate-jsonld.mjs
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const STORE_URL = 'https://d3eiz2ykv9d06r.cloudfront.net';

const products = JSON.parse(
  readFileSync(join(__dirname, 'products.json'), 'utf-8')
);

// Gera ItemList com Product + Offer para cada produto do catálogo
// Produtos de assinatura (tipo: 'assinatura') usam o menor preço do plano
const itemListElement = products.map((produto, index) => {
  let price;
  if (produto.tipo === 'assinatura') {
    price = produto.planos[0].preco.toFixed(2);
  } else {
    price = produto.preco.toFixed(2);
  }

  const productUrl = `${STORE_URL}/produto.html?id=${produto.id}`;

  return {
    '@type': 'ListItem',
    position: index + 1,
    item: {
      '@type': 'Product',
      '@id': productUrl,
      name: produto.nome,
      description: produto.descricao,
      image: produto.imagem,
      url: productUrl,
      offers: {
        '@type': 'Offer',
        price,
        priceCurrency: 'BRL',
        availability: 'https://schema.org/InStock',
        url: productUrl,
      },
    },
  };
});

const jsonld = {
  '@context': 'https://schema.org',
  '@type': 'ItemList',
  name: 'Calabouço do Pix — Catálogo de Jogos RPG',
  url: `${STORE_URL}/index.html`,
  itemListElement,
};

const scriptTag = `<script type="application/ld+json">\n${JSON.stringify(jsonld, null, 2)}\n</script>`;

const indexPath = join(__dirname, '../frontend/index.html');
let html = readFileSync(indexPath, 'utf-8');

if (html.includes('<!-- JSONLD_CATALOG_PLACEHOLDER -->')) {
  html = html.replace('<!-- JSONLD_CATALOG_PLACEHOLDER -->', scriptTag);
} else if (html.includes('<script type="application/ld+json">')) {
  // Já injetado em run anterior — substituir o bloco existente
  html = html.replace(
    /<script type="application\/ld\+json">[\s\S]*?<\/script>/,
    scriptTag
  );
} else {
  // Fallback: injetar antes de </head>
  html = html.replace('</head>', `${scriptTag}\n</head>`);
}

writeFileSync(indexPath, html, 'utf-8');
console.log(`JSON-LD injetado em frontend/index.html (${itemListElement.length} produtos)`);
