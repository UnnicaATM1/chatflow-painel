# Actions 003 — Cardápio por link, com arquivo guardado no Backblaze B2

Resumo: 16 ações. Paralelizáveis `[//]`: 5. Maior cadeia de dependência: T001 → T003 → T005 → T007 → T008 → T010 → T012 → T014 → T016 (9 ações).

Sem commit nem push sem pedido do João. Nenhuma chave do Backblaze em arquivo, log, histórico, resposta ou mensagem. `.reversa/reversa-config.json` não é tocado.

Colunas: `ID | Descrição | Dependências | Paralelismo | Arquivo alvo | Confidência | Status`.

## Fase 1 — Núcleo (JS)

| ID | Descrição | Dependências | Paralelismo | Arquivo alvo | Confidência | Status |
|----|-----------|--------------|-------------|--------------|-------------|--------|
| T001 | Tipo `link` em `conhecimento.js`: validar endereço `https`, `LIM.links = 20`, `criar`, `editar`, `publica`, `resumo` e busca por título | — | | `src/conhecimento.js` | 🟢 | [X] |
| T002 | Testes do tipo `link` (criar, editar, endereço inválido, limite, histórico, busca, contexto) | T001 | [//] | `tests/api.test.js` | 🟢 | [X] |
| T003 | `contexto.js`: bloco `links` no retorno e seção "Links para enviar ao cliente" no prompt | T001 | | `src/contexto.js` | 🟢 | [X] |

## Fase 2 — Armazenamento B2

| ID | Descrição | Dependências | Paralelismo | Arquivo alvo | Confidência | Status |
|----|-----------|--------------|-------------|--------------|-------------|--------|
| T004 | Criar `armazenamento-b2.js`: AWS SigV4 por Web Crypto, `PUT` de objeto, `criarArmazenamento(config, { fetch })`, nunca devolve nem registra as chaves | — | [//] | `src/armazenamento-b2.js` | 🟡 | [X] |
| T005 | Teste do módulo com servidor S3 falso local: confere o cabeçalho `Authorization`, o hash do corpo e a URL; erro 403 vira erro sem vazar a chave | T004 | | `tests/armazenamento-b2.test.js` | 🟡 | [X] |
| T006 | `nucleo.js`: injetar `armazenamento`, rota `POST /empresas/:id/conhecimento/envio` (validar PDF/JPEG/PNG/WebP por magic bytes, 10 MB, chave gerada, criar ou trocar item), 503 sem configuração, histórico | T001, T004 | | `src/nucleo.js` | 🟡 | [X] |
| T007 | Testes da rota de envio (cria, troca com `itemId`, tipo proibido, arquivo grande, sem configuração, permissão da equipe, histórico com link antigo e novo) | T005, T006 | [//] | `tests/api.test.js` | 🟡 | [X] |
| T008 | Ler as variáveis no Node e no Worker e montar o armazenamento; documentar em `.env.example` | T006 | [//] | `src/node/inicializar.js`, `worker/index.js`, `.env.example` | 🟢 | [X] |

## Fase 3 — Painel

| ID | Descrição | Dependências | Paralelismo | Arquivo alvo | Confidência | Status |
|----|-----------|--------------|-------------|--------------|-------------|--------|
| T009 | Aba Conhecimento: "Adicionar link", "Enviar arquivo", lista do item `link` com endereço clicável, nome e tamanho, trocar arquivo, excluir, aviso do bucket público | T006 | | `web/app.js` | 🟡 | [X] |
| T010 | Conferência visual do painel (captura de tela) e do envio de ponta a ponta contra o S3 falso | T009 | | — | 🟡 | [X] |

## Fase 4 — Rust

| ID | Descrição | Dependências | Paralelismo | Arquivo alvo | Confidência | Status |
|----|-----------|--------------|-------------|--------------|-------------|--------|
| T011 | Rust: tipo `link` (validação, `publica`, `resumo`, busca) e `contexto` com `links` e a seção do prompt | T001, T003 | | `rust/one-core/src/conhecimento.rs`, `contexto.rs` | 🟡 | [X] |
| T012 | Rust: rota `.../conhecimento/envio` responde 501 com mensagem clara | T006 | [//] | `rust/one-core/src/nucleo.rs` | 🟡 | [X] |
| T013 | Régua JS x Rust (`tests/diferencial-rust.js`) com requisições do tipo `link` | T011, T012 | | `tests/diferencial-rust.js` | 🟡 | [X] |

## Fase 5 — Fechamento

| ID | Descrição | Dependências | Paralelismo | Arquivo alvo | Confidência | Status |
|----|-----------|--------------|-------------|--------------|-------------|--------|
| T014 | Rodar `npm test`, `cargo test` e a régua; corrigir o que falhar | T002, T007, T010, T013 | | — | 🟢 | [X] |
| T015 | Documentação: `docs/cardapio-link-b2.md` (variáveis, como cadastrar no Cloudflare, limites, aviso do bucket público) | T008 | [//] | `docs/cardapio-link-b2.md` | 🟢 | [X] |
| T016 | Atualizar `HANDOFF.md` (Onde paramos, pendências, status válido) e revalidar o bloco STATUS | T014, T015 | | `HANDOFF.md` | 🟢 | [ ] |
