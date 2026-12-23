# Relatório TASK-021 (setor Teste e conexões API): datas no padrão Brasil

> Registro histórico de 22/12/2026 · Commit avaliado `f29ab62`.

Staging com migração 0009 em ambiente de teste (`/api/versao`).

## Passou
- Staging publicado no commit da TASK-021 e com a migração 0009 (`/api/versao`).
- `/app/app.js` do staging contém o código novo: dias da semana, formatos dd/mm/aaaa, aaaa-mm-dd, 24h e 12h, e `criadaEm` na lista de Reservas, no detalhe e no Histórico.
- Rotas protegidas respondem 401 sem credencial.
- Regressão local de f29ab62 (T06, worktree descartável, sem push): `npm test` 400 passaram, 0 falharam. Cobre contexto com data e hora no fuso do negócio, formatos por empresa, instante da marcação imutável (memória, SQLite, D1, Postgres), reserva antiga sem criação preservada pela 0009 e fuso no Postgres. Diferencial JS x Rust: 200 requisições, 0 diferenças.

## Não verificado (falta login no staging)
Tela de Mapa e Reservas com dia da semana e 24h, Configuração salvando o formato, reserva nova mostrando o momento da marcação, reserva antiga sem `criadaEm` na tela e `/empresas/:id/contexto` real no fuso. Cobertos só por teste automatizado. Precisam de sessão ou chave de teste do staging, a cargo do João.

## Falhas devolvidas a outros setores
Nenhuma.
