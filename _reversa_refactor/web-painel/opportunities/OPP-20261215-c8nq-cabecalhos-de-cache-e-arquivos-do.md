---
schema_version: 1
id: OPP-20261215-c8nq
display_number: 11
context: web-painel
verb: optimize
title: Cabeçalhos de cache e arquivos do painel menores (minificar e revalidar)
target:
  files: [worker/index.js, scripts/build-worker.mjs, web/index.html]
  symbol: painel (ativos estáticos)
smell: os arquivos de `/app/` saem sem `Cache-Control` nem `ETag`; `app.js` tem cerca de 140 KB sem minificar e `bundle.js` é cópia do design system; a cada abertura o navegador baixa tudo de novo
roi:
  confidence: yellow
  impact: primeira impressão e toda reabertura do painel; custo baixo porque o `esbuild` já está nas dependências de desenvolvimento
  cost: low
  est_return: `vendor/` e `bundle.*` com cache longo e revalidação por `ETag`; `index.html` sempre revalidado; `app.js` minificado no `build:worker`
state: applied
traceability:
  soul: []
  specs: [_reversa_sdd/sdd/ambiente-teste-versao.md]
---

Antes: src/nucleo.js e worker/index.js servem os arquivos com tipo e tamanho, sem cache (busca por Cache-Control não achou nada). Proposta: `ETag` por hash do conteúdo, `Cache-Control: public, max-age=31536000, immutable` para `vendor/*` e `no-cache` (revalida) para `index.html`, `app.js` e `bundle.*`; minificar `app.js` no `scripts/build-worker.mjs` com `esbuild` (já instalado). Rede: `npm run test:worker` e `tests/api.test.js` (varredura de rotas estáticas); conferir que o tema escuro e a busca seguem funcionando na tela. Atenção: minificar só a cópia embutida no Worker; o arquivo-fonte `web/app.js` continua legível e é o que se edita.

## Aplicação em 2026-12-15 (TASK-016)

Node, Worker e Rust respondem com ETag SHA-256 dos bytes servidos e 304 sem corpo quando If-None-Match corresponde. Vendor e bundle usam cache público imutável por um ano. O HTML inclui a versão de cada um na query, calculada pelos primeiros 12 dígitos hexadecimais do SHA-256 do texto com LF. O teste de links avisa a versão a atualizar quando o arquivo muda. Os demais arquivos revalidam com no-cache. O build minifica apenas a cópia de app.js embutida no Worker.
