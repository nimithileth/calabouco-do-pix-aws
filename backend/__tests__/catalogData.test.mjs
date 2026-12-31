/**
 * Integridade dos dados do catálogo (arquivos reais, sem mocks).
 *
 * O chatbot (chatRag) e a busca (semanticSearch) leem backend/data/catalog-embeddings.json,
 * que é uma CÓPIA gerada de scripts/products.json. Se a cópia perder um campo ou divergir,
 * o chat passa a responder com preço errado ou "N/A". Estes testes travam isso.
 *
 * Caso real que motivou: a assinatura (WoW) não tem `preco`, só `planos[]`; o gerador de
 * embeddings removia `planos`, e o WoW sumia do ranking "mais barato" e do prompt.
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = dirname(fileURLToPath(import.meta.url));
const lerJson = (rel) => JSON.parse(readFileSync(join(AQUI, rel), 'utf-8'));

const produtos = lerJson('../../scripts/products.json');
const embeddings = lerJson('../data/catalog-embeddings.json');
const porId = new Map(embeddings.map((e) => [e.id, e]));

// Mesma regra do chatRag (detectPriceIntent / buildSystemPrompt)
const precoEfetivo = (p) => p.preco ?? p.planos?.[0]?.preco ?? null;

describe('catalog-embeddings.json × scripts/products.json', () => {
  it('tem exatamente os mesmos produtos (ids)', () => {
    expect(embeddings.map((e) => e.id).sort((a, b) => a - b))
      .toEqual(produtos.map((p) => p.id).sort((a, b) => a - b));
  });

  it('nome e preço de cada produto são idênticos ao catálogo fonte', () => {
    produtos.forEach((p) => {
      const e = porId.get(p.id);
      expect(e.nome).toBe(p.nome);
      expect(precoEfetivo(e)).toBe(precoEfetivo(p));
    });
  });

  it('WoW (id 19, assinatura): `planos` presente e IDÊNTICO ao de products.json', () => {
    const fonte = produtos.find((p) => p.id === 19);
    const e = porId.get(19);

    expect(fonte.tipo).toBe('assinatura');
    expect(e.planos).toBeDefined();
    expect(e.planos).toEqual(fonte.planos);
    expect(e.planos.length).toBeGreaterThan(0);
  });

  it('todo produto tem preço efetivo numérico (nenhum cai em "N/A" no prompt do chat)', () => {
    embeddings.forEach((e) => {
      const preco = precoEfetivo(e);
      expect(typeof preco).toBe('number');
      expect(Number.isFinite(preco)).toBe(true);
    });
  });

  it('todos os vetores têm a mesma dimensão (vetor dummy de outro tamanho zeraria o cosseno)', () => {
    const dims = new Set(embeddings.map((e) => e.embedding.length));
    expect(dims.size).toBe(1);
  });

  it('o catálogo vetorizado não carrega dlcs (pesado e sem uso na busca/chat)', () => {
    embeddings.forEach((e) => expect(e.dlcs).toBeUndefined());
  });
});

describe('metadados auditados na Steam (scripts/catalog-metadata.mjs)', () => {
  const enriquecido = lerJson('../data/products-enriched.json');

  it('todo produto tem modos, estilo de combate e tags como lista de palavras (não string concatenada)', () => {
    [produtos, enriquecido, embeddings].forEach((lista) => lista.forEach((p) => {
      expect(Array.isArray(p.modos) && p.modos.length > 0).toBe(true);
      expect(typeof p.estiloDeCombate).toBe('string');
      expect(p.tags.length).toBeGreaterThan(3);
      p.tags.forEach((t) => expect(t).not.toMatch(/,/));
    }));
  });

  it('Skyrim, Oblivion, Avowed e Veilguard são só single-player', () => {
    [6, 7, 11, 20].forEach((id) => {
      expect(produtos.find((p) => p.id === id).modos).toEqual(['single-player']);
    });
  });

  it('Dark Souls e Elden Ring são ação em tempo real (nunca "por turnos")', () => {
    [15, 16, 17, 18].forEach((id) => {
      const p = produtos.find((x) => x.id === id);
      expect(p.estiloDeCombate).toMatch(/tempo real/);
      expect(p.estiloDeCombate).not.toMatch(/turno/);
    });
  });

  it('Baldur\'s Gate 1 e 2 são tempo real com pausa; BG3 e os Divinity são por turnos', () => {
    [1, 2].forEach((id) => expect(produtos.find((p) => p.id === id).estiloDeCombate).toBe('tempo real com pausa'));
    [3, 4, 5].forEach((id) => expect(produtos.find((p) => p.id === id).estiloDeCombate).toBe('por turnos'));
    enriquecido.filter((p) => [1, 2].includes(p.id)).forEach((p) => {
      expect(p.mecanicasPrincipais.join(' ')).not.toMatch(/em turnos/);
    });
  });
});

describe('scripts/generate-embeddings.mjs', () => {
  const fonte = readFileSync(join(AQUI, '../../scripts/generate-embeddings.mjs'), 'utf-8');

  it('não remove `planos` ao montar o registro (só `dlcs`)', () => {
    expect(fonte).not.toMatch(/planos:\s*_\w+/);
    expect(fonte).toMatch(/dlcs:\s*_d/);
  });
});
