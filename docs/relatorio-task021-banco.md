# Relatório TASK-021, setor Banco de dados

> Registro histórico de 22/12/2026 · Commit avaliado `f29ab62`.

Validação da migração 0009 (formatos por empresa e instante da marcação `criadaEm`). Nada foi aplicado em banco real.

## O que foi conferido

Worktree `chatflow-task013`, branch `task-013-testes-reservas`, cabeça `f29ab62`. Commits da task: `d39a16e` (banco), `b428135` (Rust), `b1b5664` e `f97cd5a` (contexto e painel), `42c82be` e `f29ab62` (testes de banco e Postgres).

A migração 0009 é idêntica nos três lugares (`db/migrations`, `src/d1/migrations`, `db/postgres/migrations`):

- `ALTER TABLE reservas ADD COLUMN criada_em TEXT;` (nula; texto ISO com deslocamento UTC).
- `ALTER TABLE empresas ADD COLUMN formatos TEXT NOT NULL DEFAULT '{"data":"dd/mm/aaaa","hora":"24h"}';` (padrão Brasil).

## Testes rodados (em `f29ab62`)

| Suíte | Resultado |
| --- | --- |
| `CHATFLOW_TESTE_OPERACAO=1 npm test` (inclui SQLite, D1 em memória, Postgres via PGlite, transferência D1 para Postgres) | 399 passaram, 0 falharam, 1 cancelado por timeout de 20 s |
| Teste cancelado: "Node SQLite: PID exclusivo e checkpoint em SIGTERM..." | Passa isolado (1/1, 18,8 s). É sensível a carga da máquina e não toca a 0009 |
| `npm run test:worker` | 56 passaram, 0 falharam |
| `npm run test:worker:d1` | 57 passaram, 0 falharam |
| Diferencial JS x Rust (`diferencial-rust`) | 200 requisições, 0 diferenças |
| `diferencial-acesso` | 100 chamadas, 0 diferenças |
| `diferencial-usuarios` | 65 chamadas, 0 diferenças |

## A 0009 é aditiva

- Só adiciona colunas. Nada é removido nem renomeado, e nenhum dado existente muda.
- `criada_em` é nula: reservas antigas continuam válidas, e `criadaEm` sai nulo para elas (o painel trata o nulo).
- `formatos` tem DEFAULT constante: empresas existentes ganham o padrão Brasil sem backfill.
- O código atual de produção continua funcionando depois da migração. As leituras `SELECT * FROM empresas` passam por `lerEmpresa`, que mapeia colunas por nome e ignora a nova. Os INSERTs listam colunas explicitamente e a `formatos` tem default.

## Limites do que foi verificado

- Nada foi rodado contra o D1 do staging nem de produção. O D1 foi validado só em Miniflare. A aplicação da 0009 no staging real fica para quem tem a conta Cloudflare.
- O Postgres foi validado só em PGlite, sem Supabase real.

## Riscos para a migração em produção

1. **Ordem de deploy.** Aplicar a 0009 no D1 antes de publicar o Worker novo. O código novo grava `criada_em`, e sem a coluna o INSERT da reserva falha. O inverso (migração antes do código antigo) é seguro.
2. **Reversão.** Para voltar atrás basta publicar o Worker anterior. As colunas podem ficar, porque o código antigo as ignora.
3. **Fuso.** `criada_em` guarda o texto com o deslocamento original, e não muda se o fuso da empresa mudar. O Postgres usa TEXT para ficar igual ao D1 e ao SQLite. Se um dia virar `timestamptz`, a transferência precisará converter.
4. **Espelho para o teste** (`scripts/espelhar-para-teste.mjs`): ele exige `d1_migrations` no export. Depois da 0009 em produção, o espelho passa a levar as duas colunas, e a anonimização não precisa de ajuste, pois não há dado pessoal nelas.
