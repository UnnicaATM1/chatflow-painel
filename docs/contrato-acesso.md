# Contrato F: membros, convites, sessões de acesso e tentativas (TASK-007)

Interface async IGUAL nos repositórios memória, SQLite, D1 e Postgres. `empresa` = id da empresa = workspace do ChatFlow.
`papel` no JS é `adm | gestor | equipe` (no Postgres a coluna se chama `camada`; conversão em `src/postgres/camadas.js`).
Datas são strings ISO. Nada daqui registra senha ou token em claro: só `senhaHash`/`tokenHash`. Toda consulta é filtrada por empresa.

## Vínculo com o NicoChat
- `workspaceIdPorNicochat(nicochatWorkspaceId)` -> id da empresa | null
- `empresaNicochatObter(empresa)` -> valor do vínculo | null
- `empresaNicochatDefinir(empresa, nicochatWorkspaceId|null)` -> `{ ok:true }` | `{ erro:'nicochat_em_uso' | 'nao_encontrado' }`
- `empresaCriar({... nicochatWorkspaceId})` aceita o vínculo (ausente preserva o existente).

## Membros (pré-cadastro por gestor ou adm; nasce sem senha = convidado)
- `membroCriar(empresa, { id?, email, nome, papel, senhaHash?, salt?, iteracoes? })` -> `{ id, email, nome, papel, ativo, temSenha }` | `{ erro:'email_duplicado' }` (e-mail em minúsculas, único por empresa)
- `membroPorEmail(empresa, email)` -> `{ id, email, nome, papel, ativo, temSenha, senhaHash, salt, iteracoes, ultimoLogin }` | null (só para a camada de rotas; nunca devolver as credenciais)
- `membroObter(empresa, id)` -> igual | null
- `membroListar(empresa)` -> `[{ id, email, nome, papel, ativo, temSenha }]` sem credenciais
- `membroAtualizar(empresa, id, { nome?, papel?, ativo? })` -> membro público | null
- `membroSenhaDefinir(empresa, id, { senhaHash, salt, iteracoes, nome? })` -> boolean (com `nome`, grava senha e nome na mesma operação)
- `membroNomeDefinir(empresa, id, nome)` -> membro público | null
- `membroLoginMarcar(empresa, id, iso)`; `membroRemover(empresa, id)` -> boolean (apaga sessões e tokens do membro)

## E-mails ADM (acesso total; a tabela só tem e-mails, nunca no código)
- `admEmailExiste(email)` -> boolean (e-mail em minúsculas)
- `admEmailAdicionar(email)` -> void (idempotente; usado por script e testes)
Um ADM sem pré-cadastro entra em qualquer workspace: a camada de rotas cria o membro `adm` convidado na hora (membroCriar) e segue o fluxo de convite.

## Tokens de convite e redefinição (uso único)
- `tokenSenhaCriar(empresa, { id?, membroId, tipo:'convite'|'redefinicao', tokenHash, expiraEm })` -> void
- `tokensSenhaInvalidar(empresa, membroId)` -> void (apaga os pendentes; chamar antes de emitir um novo)
- `tokenSenhaConsumir(tokenHash, agoraIso)` -> `{ workspaceId, membroId, tipo }` uma única vez, atômico; vencido, usado ou inexistente: `null`

## Sessões de acesso (opaco; só o hash)
- `acessoSessaoCriar(empresa, { tokenHash, membroId|null, email, papel, criadaEm, expiraEm })` -> void
- `acessoSessaoPorHash(tokenHash)` -> `{ workspaceId, membroId, email, nome, papel, criadaEm, expiraEm, reautenticadoEm }` | null (sessão expirada já volta `null`; `nome` é o nome de tratamento do membro, ou o e-mail se não houver membro)
- `acessoSessaoReautenticar(tokenHash, iso)`; `acessoSessaoRemover(tokenHash)`
- `acessoSessoesRemoverDoMembro(empresa, membroId, exceto = null)`; `acessoSessoesExpiradasRemover(agoraIso)`
As sessões e usuários globais antigos (`usuario*`, `sessao*`) continuam como estão; no Postgres seguem recusando com 501 (o fluxo novo não os usa).

## Tentativas de login (por empresa + e-mail)
- `tentativasLoginObter(empresa, email)` -> `{ n, ate }` | null (`ate` = número em milissegundos, como `tentativasAdmin`); `tentativasLoginRegistrar(empresa, email, { n, ate })`; `tentativasLoginLimpar(empresa, email)`
A regra (limite, bloqueio) fica na rota, como já é com `tentativasAdmin*`.

## Histórico com autor
O evento passado a `historicoRegistrar` pode trazer `usuarioEmail` e `usuarioNome` (cópia do momento). São guardados (Postgres: colunas `ator_email`, `ator_nome`; SQLite/D1: colunas novas `ator_email`, `ator_nome`) e `historicoListar/Obter` devolvem os mesmos campos. Sem eles, nada muda.

## Migrações
Postgres: já em `db/postgres/migrations` (0003). SQLite: `db/migrations/0007_acesso.sql`; D1: `src/d1/migrations/0007_acesso.sql` (empresas.nicochat_workspace_id UNIQUE, membros, adm_emails, tokens_senha, sessoes_acesso, tentativas_login, historico.ator_*).
