# Repositório Postgres (TASK-005, etapas D e E)

`src/postgres/repositorio.js` implementa a mesma interface async dos repositórios memória, SQLite e D1, sobre o
esquema de `db/postgres/migrations` (Postgres 17 no Supabase). Nada foi aplicado em banco real: tudo roda local,
no PGlite (Postgres em WASM, com `btree_gist`).

## Como usar

- `CHATFLOW_BANCO=postgres` e `CHATFLOW_POSTGRES_URL=<url de conexão>` (só por ambiente; a URL nunca é registrada).
- Opcionais: `CHATFLOW_POSTGRES_POOL_MAX` (padrão 10) e `CHATFLOW_POSTGRES_ARQUIVOS` (pasta dos anexos, padrão
  `./chatflow-anexos`). Os anexos do conhecimento ficam **fora do banco** (a tabela recusa base64); a pasta serve a um
  único servidor com disco persistente. Para vários servidores, injete outro bucket (`put`, `get`, `delete`, forma do
  R2), por exemplo o Storage do Supabase.
- `pg` é carregado sob demanda e está só em `devDependencies` (como `@electric-sql/pglite`). Para publicar o modo
  Postgres, mova `pg` para `dependencies`. O Worker não importa `src/postgres/`.
- As migrações são aplicadas à mão (Supabase). O servidor não migra sozinho.

## Desenho

- Transação real (`BEGIN`/`COMMIT`) por operação; `store.transacao(fn)` agrupa várias. Escritas abrem
  `SERIALIZABLE` (várias operações leem, decidem e gravam: mesclar JSON, checar reserva ativa antes de remover mesa,
  contar itens do conhecimento); leituras abrem `REPEATABLE READ READ ONLY`. Um teste confere o primeiro comando de
  cada transação. O PGlite tem uma conexão só, então ele não prova a disputa real (ver "Não verificado").
- Risco conhecido herdado do D1: se o núcleo chama `empresaProximoId` e `empresaCriar` em chamadas separadas, dois
  pedidos podem escolher o mesmo `empresa_N`, e `empresaCriar` é um upsert que sobrescreve. O isolamento SERIALIZABLE
  não cobre isso (são duas transações). Fica para o núcleo.
- O banco decide o conflito: `EXCLUDE` de sobreposição de mesas (23P01), gatilho do código de reserva emitido uma vez
  (23505), gatilhos que recusam UPDATE, DELETE e TRUNCATE no histórico. Se duas transações disputam, a operação é
  refeita do começo (até 5 tentativas, para 23P01, 23505, 40001 e 40P01) e a segunda enxerga a primeira.
- A interface do código fala "empresa" (`empresaId`); o SQL fala `workspace_id`. Toda consulta filtra por workspace.
- Camadas: `src/postgres/camadas.js` é o **ponto único** de conversão papel do código <-> `membros.camada`
  (`adm`, `gestor`, `equipe`; `superadmin` e `admin` ainda são aceitos na entrada).
- NicoChat: `workspaceIdPorNicochat(id)` (busca pela coluna `workspaces.nicochat_workspace_id`, UNIQUE e anulável),
  `empresaNicochatDefinir(id, nicochatId|null)` e `empresaCriar({ nicochatWorkspaceId })`. Recriar uma empresa preserva o vínculo.
- Convite e redefinição: `membroCriar` sem senha cria o membro convidado; `tokenSenhaCriar` e `tokenSenhaConsumir`
  (uso único, atômico, com validade) sobre `tokens_senha`.
- Membros: `membroCriar`, `membroListar`, `membroRemover` por workspace (e-mail em minúsculas, único por workspace).

## Migração 0007 (proposta, a revisar)

`db/postgres/migrations/0007_ordem_json_tentativas.sql` é **nova**; 0001 a 0006 não foram editadas. Ela existe porque o
contrato do repositório pede três coisas que o esquema original não tinha:

1. `ordem` (identity) em `workspaces` e `reservas`: as listagens saem na ordem de criação, como nos outros modos.
   Sem isso, um UPDATE embaralha a ordem física.
2. `json` no lugar de `jsonb` em `agente`, `modulos`, `chave`, `historico.evento`, `idempotencia.resposta` e
   `conhecimento.item`: `jsonb` reordena as chaves do objeto, e o contrato (e as baterias de teste) exigem a ordem
   gravada. `->>` e `#>` continuam valendo (o `chave_hash` gerado e o CHECK do base64 foram recriados).
3. Tabela `tentativas_admin` (linha única global, igual ao SQLite e ao D1), com RLS ligado como nas demais.

## O que não existe neste modo

- **Usuários globais e sessões** (`usuario*`, `sessao*`, contrato E): o modelo do Postgres é por workspace
  (`membros`, senha por workspace, `sessoes.workspace_id`), e o contrato E é global (e-mail único em tudo, lista de
  empresas por usuário). Hoje: leituras devolvem `null`/`[]` (login e sessão `s1_` não autenticam; os tokens do
  ambiente continuam valendo) e escritas respondem erro com `codigo: 501`. Falta decidir o modelo e adaptar
  `src/rotas-sessao.js` e `src/nucleo.js`.
- `usuarioEmail` no evento de histórico é gravado em `historico.ator_email` quando existir; hoje o núcleo só envia
  nome e id.

## Testes

- `node --test tests/postgres.test.js`: isolamento entre workspaces (reservas, mesas, histórico, conhecimento,
  idempotência, membros), RLS ligado e forçado em todas as tabelas e negado a `anon`/`authenticated`, histórico só de
  inserção, transação desfeita, sobreposição pelo banco, nova tentativa em conflito e anexos no bucket.
- `tests/contrato-a.test.js` e `tests/api.test.js` incluem o modo postgres (`abrirPostgres` em
  `tests/auxiliar/postgres.cjs`). Para rodar **toda** a `api.test.js` sobre o Postgres: `CHATFLOW_BANCO=postgres node --test
  --test-force-exit tests/api.test.js` (os testes que sobem `src/server.js` como processo filho seguem em memória).

## Não verificado (limites do PGlite)

- O PGlite roda como superusuário e numa única conexão: **FORCE RLS não é exercitado como um papel de aplicação**.
  O papel da `CHATFLOW_POSTGRES_URL` precisa ter `BYPASSRLS` (ou ser o `service_role`) e os `GRANT`s de tabela; sem
  isso, em Supabase ele lê zero linhas. O teste só prova que o RLS está ligado/forçado e que `anon` e `authenticated`
  são negados.
- Concorrência real entre conexões (a corrida de `reservaCriar` entre dois processos) e o pool do `pg`:
  `src/postgres/driver-pg.js` não foi exercitado contra um servidor Postgres.
- SSL, `sslmode` e o pooler do Supabase (modo transação não aceita `SET TRANSACTION` fora do `BEGIN`; aqui ele vem
  logo depois do `BEGIN`, mas confirme com o pooler escolhido).
- `inicializar.js` com `CHATFLOW_BANCO=postgres` não foi subido (não há URL).

## Migração D1 -> Postgres (etapa F)

`scripts/d1-para-postgres.mjs --origem <export.sql|export.json> [--gravar] [--backup-dir <pasta>]`. Só local: nunca
foi executado contra o D1 nem contra um Postgres de verdade.

- **Origem**: arquivo do `wrangler d1 export` (SQL, carregado num SQLite em memória) ou JSON `{ tabela: [linhas] }`
  (`exportarD1()`). **Destino**: só `CHATFLOW_POSTGRES_URL` (`--url` é recusado; a URL não é registrada).
- **Dry-run por padrão**: roda tudo, inclusive a conferência, numa transação e a desfaz. `--gravar` grava e antes salva
  um backup JSON de todas as tabelas do destino (`destino-antes-<carimbo>.json`, permissão 600, contém hashes de senha e
  chaves de API: proteja ou apague).
- **Tudo ou nada**: uma transação; se a contagem de qualquer tabela divergir da origem (limitada às workspaces
  migradas), nada é gravado e a saída é 1. **Idempotente**: `ON CONFLICT DO NOTHING`; a segunda rodada insere 0.
- **Mapeamento**: `empresas` -> `workspaces`; `ambientes`/`mesas` pelo nome do ambiente (ids novos); `reservas`
  (id e código mantidos) e `reservas_codigos` (códigos de reservas excluídas não voltam); `historico` mantém o `seq`
  (a sequência continua depois do maior); `usuarios` + `usuario_empresas` -> um `membros` por empresa (mesma senha,
  camada `adm`/`gestor`/`equipe`; o 1º mantém o id do usuário, os demais `<id>:<empresa>`); todo usuário `adm` entra em
  `adm_emails`.
- **Não migra**: sessões (todos entram de novo), `chatflow_revisao`, anexos do R2 (o relatório avisa quantos itens os
  referenciam; copie o bucket à parte para `CHATFLOW_POSTGRES_ARQUIVOS` ou outro bucket), senha de adm sem empresa
  (sem membro não há onde guardá-la), usuário não adm sem empresa.
- **Destino precisa estar limpo para as workspaces migradas**: linhas a mais (ou `seq` do histórico ocupado) fazem a
  conferência falhar.
- Teste: `tests/d1-para-postgres.test.js` (Miniflare D1 -> PGlite): contagens iguais, a leitura pelo repositório
  Postgres igual à do D1, idempotência, divergência, JSON e SQL de origem.

## Cadastro dos e-mails ADM e anonimização (LGPD)

- `scripts/adm-emails.mjs [--gravar]` insere em `adm_emails` os e-mails de `CHATFLOW_ADM_EMAILS` (vírgulas), lida só
  na hora da execução; o banco vem de `CHATFLOW_POSTGRES_URL`. Dry-run por padrão (transação desfeita). Imprime só
  contagens (recebidos, inválidos, repetidos, novos, já existiam); erros do banco são repassados apenas com o código,
  porque a mensagem original pode citar o valor. Nenhum e-mail fica em arquivo, argumento, log ou teste (o teste usa
  `@example.invalid`). Quem rodar deve evitar deixar a variável no histórico do shell.
- **Anonimização LGPD: só documentada, nada implementado.** O histórico é só de inserção (o banco recusa UPDATE e
  DELETE), então a anonimização de reservas antigas (`nome_cliente`, `contato`, `observacao`) e dos autores
  (`historico.ator_email`/`ator_nome`) precisa de um procedimento próprio, aprovado pelo João: uma função
  administrativa que desative o gatilho de forma controlada e auditada, ou guardar esses dados fora do `evento`.
  Lembrar que as cópias em backup (inclusive o `destino-antes-*.json` desta migração) mantêm o dado até expirarem.

## Contrato F nos 4 repositórios (TASK-007)

`docs/contrato-acesso.md` está implementado em memória (`src/repositorio.js`), SQLite e D1 (SQL compartilhado em
`src/acesso.js`, tabelas de `db/migrations/0007_acesso.sql` e `src/d1/migrations/0007_acesso.sql`, idênticas) e Postgres
(`src/postgres/repositorio.js`, tabelas `membros`, `tokens_senha`, `sessoes`, `tentativas_login`, `adm_emails`).
`tests/contrato-acesso.test.js` roda os mesmos testes nos 4 modos. **A 0007 do D1 e do SQLite precisa ser aplicada antes de
publicar** o código novo (o `empresaCriar` e o histórico já usam as colunas `nicochat_workspace_id` e `ator_*`).
No SQLite/D1 as sessões novas ficam em `sessoes_acesso` (as tabelas `sessoes` e `usuarios` antigas continuam como estão).

## Workspace com várias empresas (TASK-009, migração 0008)

`docs/contrato-acesso.md` versão 2. A migração `0008_workspaces.sql` existe nos três bancos (`db/migrations`,
`src/d1/migrations`, `db/postgres/migrations`) e preserva os dados:

- **Postgres:** a tabela antiga `workspaces` (que era a empresa) vira `empresas`; `workspace_id` vira `empresa_id` nas tabelas de
  negócio (ambientes, mesas, reservas, reservas_codigos, idempotencia, conhecimento, historico); nasce a `workspaces` nova.
  `membros`, `tokens_senha`, `sessoes` e `tentativas_login` são recriadas por workspace, e `membro_empresas` guarda as empresas
  que cada gestor ou equipe vê (FK composta: a empresa tem de ser do mesmo workspace). RLS e FORCE valem nas tabelas novas.
- **Dados antigos:** cada empresa com `nicochat_workspace_id` vira (ou entra em) o workspace de mesmo id (nome = o id);
  empresa sem vínculo fica com `workspace_id` nulo (legado). Membros de empresa legado são removidos junto com seus tokens e
  sessões; gestor e equipe passam a ver a empresa onde estavam; o adm não tem linhas em `membro_empresas` (vê todas).
- `nicochat_workspace_id` deixa de ser único e fica só de compatibilidade (`empresaNicochatDefinir` cria o workspace e liga a empresa).
- `scripts/d1-para-postgres.mjs` exige a origem com a 0008 aplicada; usuários antigos viram um membro por (workspace, e-mail).
- Testes: `tests/contrato-acesso.test.js` (4 modos), `tests/migracao-workspaces.test.js` (SQLite e PGlite, com dados antigos).
