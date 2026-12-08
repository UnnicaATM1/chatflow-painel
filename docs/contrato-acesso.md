# Contrato F, versão 2: workspace com várias empresas (TASK-009)

Interface async IGUAL nos repositórios memória, SQLite, D1 e Postgres. Substitui a versão 1 (TASK-007), em que workspace = empresa.
Datas ISO; `ate` das tentativas em ms. `papel` = `adm | gestor | equipe` (no Postgres a coluna é `camada`, ver `src/postgres/camadas.js`).
Nada registra senha ou token em claro: só `senhaHash`/`tokenHash`.

## Modelo
- **workspace**: id = workspace_id do NicoChat (texto, ex.: o de teste) + nome. É a unidade de login: membros, senha, convites, tokens, sessões e tentativas são POR WORKSPACE.
- **empresa**: continua como hoje (agente, ambientes, mesas, reservas, chave de API, canal NicoChat, histórico). Ganha `workspaceId` (anulável só para legado). Todo dado de negócio continua isolado por `empresa_id`.
- **membro**: pertence a um workspace; e-mail único por workspace; `adm` enxerga todas as empresas do workspace; `gestor` e `equipe` só as listadas em `membro_empresas`.
- **Legado**: empresa com `workspaceId = null` só é vista pelo adm global (e-mail em `adm_emails`) e pelos tokens do ambiente. A camada de rotas decide; o repositório só filtra o que lhe pedem.
- Postgres: a tabela `workspaces` DEIXA de ser a empresa. A migração 0008 renomeia a antiga para `empresas` (colunas de negócio `workspace_id` -> `empresa_id`) e cria a nova `workspaces`.

## Workspaces
- `workspaceCriar({ id, nome })` -> `{ id, nome }` | `{ erro:'workspace_existente' }`
- `workspaceObter(id)` -> `{ id, nome }` | null; `workspaceListar()` -> lista; `workspaceRenomear(id, nome)` -> workspace | null
- `workspaceRemover(id)` -> `{ ok:true }` | `{ erro:'workspace_com_empresas' }` (só vazio de empresas; remove membros, tokens, sessões)
- `empresaListarDoWorkspace(workspaceId)` -> empresas (mesma forma de `empresaListar`)
- `empresaWorkspaceDefinir(empresa, workspaceId|null)` -> `{ ok:true }` | `{ erro:'nao_encontrado' | 'workspace_inexistente' }`. Mover empresa de workspace remove as permissões dela em `membro_empresas`.
- `empresaCriar({... workspaceId})` aceita o vínculo (ausente preserva).
- Compatibilidade: `workspaceIdPorNicochat(id)` -> id do workspace se existir, senão null (antes devolvia empresa). `empresaNicochatDefinir(empresa, id|null)` continua: cria o workspace se não existir (nome = id) e liga a empresa; `null` desliga. Rota antiga pode virar compatibilidade.

## Membros (todas as funções recebem `workspace`, não empresa)
- `membroCriar(workspace, { id?, email, nome, papel, empresas?, senhaHash?, salt?, iteracoes? })` -> `{ id, email, nome, papel, ativo, temSenha, empresas }` | `{ erro:'email_duplicado' | 'empresa_fora_do_workspace' }`
- `membroPorEmail(workspace, email)` -> membro + `senhaHash, salt, iteracoes, ultimoLogin` | null
- `membroObter(workspace, id)`, `membroListar(workspace)` (sem credenciais; `empresas` = ids permitidas, vazio para adm)
- `membroAtualizar(workspace, id, { nome?, papel?, ativo?, empresas? })` -> membro | null | `{ erro:'empresa_fora_do_workspace' }`
- `membroEmpresasDefinir(workspace, id, empresaIds)` -> `{ ok:true }` | `{ erro:'nao_encontrado' | 'empresa_fora_do_workspace' }` (substitui a lista)
- `membroSenhaDefinir(workspace, id, { senhaHash, salt, iteracoes, nome? })`, `membroNomeDefinir(workspace, id, nome)`, `membroLoginMarcar(workspace, id, iso)`, `membroRemover(workspace, id)`
- `admEmailExiste(email)`, `admEmailAdicionar(email)`

## Tokens, sessões e tentativas (por workspace)
- `tokenSenhaCriar(workspace, { id?, membroId, tipo, tokenHash, expiraEm })`, `tokensSenhaInvalidar(workspace, membroId)`
- `tokenSenhaConsumir(tokenHash, agoraIso)` -> `{ workspaceId, membroId, tipo }` | null (atômico, uso único, hash único global)
- `acessoSessaoCriar(workspace, { tokenHash, membroId|null, email, papel, criadaEm, expiraEm })`
- `acessoSessaoPorHash(tokenHash)` -> `{ workspaceId, membroId, email, nome, papel, empresas, criadaEm, expiraEm, reautenticadoEm }` | null. `empresas` = ids permitidas resolvidos na hora da leitura: adm = todas do workspace; gestor/equipe = as listadas que ainda existem no workspace.
- `acessoSessaoReautenticar`, `acessoSessaoRemover`, `acessoSessoesRemoverDoMembro(workspace, membroId, exceto)`, `acessoSessoesExpiradasRemover(agoraIso)`
- `tentativasLoginObter(workspace, email)`, `tentativasLoginRegistrar(workspace, email, { n, ate })`, `tentativasLoginLimpar(workspace, email)`

## Histórico
Evento com `usuarioEmail`/`usuarioNome` (ator) e `empresaId` como hoje.

## Migração 0008 (SQLite: `db/migrations`, D1: `src/d1/migrations`, Postgres: `db/postgres/migrations`)
Preserva tudo. Para cada empresa com `nicochat_workspace_id`: cria o workspace com esse id (nome = o id) e liga a empresa. Empresas sem vínculo ficam `workspace_id NULL` (legado). Os membros existentes passam ao workspace da sua empresa e ganham a linha em `membro_empresas` (gestor/equipe); membros de empresa sem workspace não têm como entrar e são removidos (relatar a contagem). `tokens_senha`, `sessoes_acesso` e `tentativas_login` MIGRAM com o membro para o workspace dele (sessões e tokens válidos continuam válidos; nada é esvaziado). Sessão sem membro (adm sem pré-cadastro) segue o workspace da sua empresa; se a empresa não tem workspace, a sessão é removida (relatar a contagem). `nicochat_workspace_id` fica só como coluna de compatibilidade. Empresa legado (`workspaceId` nulo) continua listada por `empresaListar` com `workspaceId: null`: a camada de rotas a mostra só ao adm e aos tokens do ambiente.
