# Impacto no legado: 008 MIA

Data: 2026-12-22. Cenário: legado com âncora greenfield (`prd.md` + specs em `sdd/`; não há `architecture.md`/`domain.md`).
Política de edição (`allowLegacyEdits: true`, lida da pasta principal): src/**, web/**, db/migrations/**, tests/**, docs/**, HANDOFF.md liberados. Nada fora da lista foi tocado (`db/postgres/**` e `rust/**` intactos).

| Arquivo afetado | Componente | Tipo | Severidade | Justificativa |
|---|---|---|---|---|
| db/migrations/0010_mia.sql, src/d1/migrations/0010_mia.sql | Banco | delta-de-dados | MEDIUM | 4 tabelas novas `mia_*`; nenhuma tabela existente muda |
| src/mia.js, src/mia-sql.js, src/mia-memoria.js, src/rotas-mia.js | Núcleo | componente-novo | LOW | módulo lateral |
| src/nucleo.js | Despachante | regra-nova | LOW | 1 import, 1 elo no `||` do despachante, 2 nomes no contexto (`reautenticado`, `exigirReautenticacao`); rotas atuais não mudam |
| src/repositorio.js, src/sqlite/repositorio.js, src/d1/repositorio.js | Stores | componente-novo | LOW | operações `mia*` espalhadas no store; cascata na exclusão de empresa em memória |
| web/mia.js | Painel | componente-novo | LOW | tela nova |
| web/app.js, web/index.html, src/node/servidor.js | Painel | regra-nova | LOW | aba MIA condicional, ponte, rótulos do histórico, `<script>` e tipo do arquivo |
| tests/sqlite.test.js, tests/contrato-a.test.js | Testes | regra-alterada | LOW | número da última migração 9→10 (como na 0009) |

## Preservadas
Rotas, respostas e tabelas atuais; `GET /empresas` sem campo novo (teste `rotas atuais seguem iguais`); `permissoes.js` e `permissoes.rs`; `empresas.modulos`; Rust e Postgres.

## Modificadas
Só a constante "última migração" em 2 testes.
