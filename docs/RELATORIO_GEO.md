# Relatório GEO — Calabouço do Pix

## 1. `robots.txt`

**Localização:** `frontend/robots.txt`  
**URL pública:** `https://d3eiz2ykv9d06r.cloudfront.net/robots.txt`

```
User-agent: *
Allow: /
Disallow: /checkout.html
Disallow: /carrinho.html
Disallow: /perfil.html
Disallow: /login.html
Disallow: /api/

Sitemap: https://d3eiz2ykv9d06r.cloudfront.net/sitemap.xml
```

**Justificativa:** Libera indexação das páginas públicas (vitrine, produto, como-fiz) e bloqueia rotas transacionais e de autenticação que não têm valor de SEO e não devem ser indexadas.

---

## 2. `sitemap.xml`

**Localização:** `frontend/sitemap.xml`  
**URL pública:** `https://d3eiz2ykv9d06r.cloudfront.net/sitemap.xml`

Contém as duas páginas públicas estáticas (`index.html` e `produto.html`). As páginas de produto individuais são SPA com `?id=` — o JSON-LD do catálogo na home cobre a indexação estruturada de todos os produtos.

---

## 3. `llms.txt`

**Localização:** `frontend/llms.txt`  
**URL pública:** `https://d3eiz2ykv9d06r.cloudfront.net/llms.txt`

Markdown simples descrevendo o que a loja vende, categorias, regras públicas e onde encontrar os dados estruturados. Permite que LLMs e agentes de comércio descubram e entendam a loja sem executar JavaScript.

---

## 4. `ucp-manifest.json`

**Localização:** `frontend/ucp-manifest.json`  
**URL pública:** `https://d3eiz2ykv9d06r.cloudfront.net/ucp-manifest.json`

Manifesto UCP (Universal Commerce Protocol) com endpoints reais da API, fluxo de autenticação, contagem e moeda do catálogo.

---

## 5. JSON-LD Schema.org — `ItemList` com 20 produtos

**Localização:** `<script type="application/ld+json">` em `frontend/index.html`  
**Gerado por:** `scripts/generate-jsonld.mjs` em tempo de build

**Estrutura:**
```json
{
  "@context": "https://schema.org",
  "@type": "ItemList",
  "name": "Calabouço do Pix — Catálogo de Jogos RPG",
  "url": "https://d3eiz2ykv9d06r.cloudfront.net/index.html",
  "itemListElement": [
    {
      "@type": "ListItem",
      "position": 1,
      "item": {
        "@type": "Product",
        "@id": "https://d3eiz2ykv9d06r.cloudfront.net/produto.html?id=1",
        "name": "Baldur's Gate: Enhanced Edition",
        "offers": { "@type": "Offer", "price": "59.90", "priceCurrency": "BRL", "availability": "https://schema.org/InStock" }
      }
    }
  ]
}
```

**Validação:** Estrutura validada contra os requisitos do `validator.schema.org`:
- ✅ `@context`, `@type`, `name` presentes no ItemList
- ✅ Cada `ListItem` tem `position` e `item`
- ✅ Cada `Product` tem `name`, `image`, `description`, `url`, `offers`
- ✅ `Offer` tem `price`, `priceCurrency`, `availability`
- ✅ Sem campos inventados (`brand`, `sku`, `aggregateRating`, `gtin`)
- ✅ Preços em BRL correspondem exatamente ao `products.json`

---

## 6. Open Graph, Twitter Cards e Canonical

### `index.html` (home)

```html
<link rel="canonical" href="https://d3eiz2ykv9d06r.cloudfront.net/index.html" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="Calabouço do Pix" />
<meta property="og:title" content="Calabouço do Pix | RPGs e Jogos Serverless na AWS" />
<meta property="og:description" content="Loja de jogos RPG..." />
<meta property="og:image" content="https://d3eiz2ykv9d06r.cloudfront.net/og-cover.jpeg" />
<meta name="twitter:card" content="summary_large_image" />
```

A imagem `og-cover.jpeg` está incluída no bucket (entregue via `BucketDeployment`) e é acessível publicamente via CloudFront com OAC.

### `produto.html` (páginas de produto)

Meta tags Open Graph e Twitter Cards são injetadas dinamicamente em `dungeon-extras.js` quando o produto é renderizado, usando:
- `og:image` → URL do CDN público da Steam (acessível sem autenticação)
- `og:title` / `twitter:title` → nome oficial do produto
- `canonical` → URL absoluta com `?id=X`
