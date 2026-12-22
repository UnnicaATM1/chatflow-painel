# Actions 008: MIA

Resumo: 16 ações em 5 fases. 5 paralelizáveis (`[//]`). Maior cadeia: T001 → T004 → T006 → T007 → T008 → T012 → T014 → T016.

Regra de ouro: nenhuma ação altera comportamento existente. Os acréscimos em arquivos atuais (T008, T010, T012) são de poucas linhas e cada uma tem um teste de regressão.

## Fase 1: Preparação

| ID | Descrição | Dependências | Paralelismo | Arquivo alvo | Confidência | Status |
|----|-----------|--------------|-------------|--------------|-------------|--------|
| T001 | Migração `0010_mia.sql` (tabelas `mia_*`), idêntica nas duas pastas | — | — | `db/migrations/0010_mia.sql`, `src/d1/migrations/0010_mia.sql` | 🟢 | [X] |
| T002 | Módulo puro `src/mia.js`: validação do lote, stopwords PT, contagem de termos, hash e máscara do contato, períodos, funil e taxas, níveis de acesso | — | [//] | `src/mia.js` | 🟢 | [X] |

## Fase 2: Testes

| ID | Descrição | Dependências | Paralelismo | Arquivo alvo | Confidência | Status |
|----|-----------|--------------|-------------|--------------|-------------|--------|
| T003 | Testes do módulo puro (validação, termos sem stopwords, máscara, períodos, taxas, nenhuma gravação de texto cru) | T002 | [//] | `tests/mia.test.js` | 🟢 | [X] |
| T004 | Contrato de store da MIA rodando em memória, SQLite e D1 (ligar, ingestão idempotente, agregados, retenção, apagar contato, CASCADE ao excluir empresa) | T001, T002 | — | `tests/mia-banco.test.js` | 🟢 | [X] |

## Fase 3: Núcleo

| ID | Descrição | Dependências | Paralelismo | Arquivo alvo | Confidência | Status |
|----|-----------|--------------|-------------|--------------|-------------|--------|
| T005 | Operações da MIA em memória, no mesmo contrato do SQL | T002 | [//] | `src/repositorio.js` (bloco novo, acréscimo) | 🟢 | [X] |
| T006 | Operações SQL compartilhadas e ligação nos stores SQLite e D1 (D1 agrega em uma ida com `batch`) | T001, T002 | — | `src/mia-sql.js`, `src/sqlite/repositorio.js`, `src/d1/repositorio.js` | 🟡 | [X] |
| T007 | Rotas `src/rotas-mia.js`: estado, acesso, ingestão, resumo, palavras, motivos, conversas, ações, apagar contato; níveis e 404 sem módulo; Postgres devolve 501 | T002, T005, T006 | — | `src/rotas-mia.js` | 🟢 | [X] |
| T008 | Uma linha no despachante de `nucleo.js` chamando `rotasMia(rota)`; auditoria via `registrar` | T007 | — | `src/nucleo.js` | 🟢 | [X] |

## Fase 4: Integração

| ID | Descrição | Dependências | Paralelismo | Arquivo alvo | Confidência | Status |
|----|-----------|--------------|-------------|--------------|-------------|--------|
| T009 | Testes de API da MIA e de regressão: empresa sem MIA com respostas idênticas, `GET /empresas` sem campo novo, perfis, chave de outra empresa, limites | T008 | [//] | `tests/mia-api.test.js` | 🟢 | [X] |
| T010 | Espelho para o teste e transferência para Postgres ignoram `mia_*`; ajustar só o que quebrar | T001 | [//] | `scripts/espelhar-para-teste.mjs`, `tests/espelhar-para-teste.test.js`, `tests/d1-para-postgres.test.js` | 🟡 | [X] |
| T011 | Tela `web/mia.js`: funil, palavras, canais, usuários, motivos, histórico, ações, filtros, tema escuro, estados vazios | T008 | [//] | `web/mia.js` | 🟡 | [X] |
| T012 | Ligar a tela: `<script>` no `index.html`, tipo do arquivo no servidor Node, aba "MIA" condicional e bloco ADM "Ligar MIA" em `app.js` | T011 | — | `web/index.html`, `web/app.js`, `src/node/servidor.js` | 🟡 | [X] |

## Fase 5: Polimento

| ID | Descrição | Dependências | Paralelismo | Arquivo alvo | Confidência | Status |
|----|-----------|--------------|-------------|--------------|-------------|--------|
| T013 | Documentação: `docs/mia.md` (como o NicoChat envia, campos, exemplos, LGPD) | T008 | [//] | `docs/mia.md` | 🟢 | [X] |
| T014 | Conferência no navegador local: ligar, enviar conversas de teste, ver a tela, perfis, tema escuro, desligar | T012 | — | — (evidência no relatório) | 🟡 | [X] |
| T015 | Regressão total: `npm test`, `npm run test:worker`, `npm run test:worker:d1`, diferenciais JS × Rust | T009, T010, T012 | — | — (evidência no relatório) | 🟢 | [X] |
| T016 | Atualizar `HANDOFF.md` (status, pendências, armadilhas) | T015 | — | `HANDOFF.md` | 🟢 | [X] |
