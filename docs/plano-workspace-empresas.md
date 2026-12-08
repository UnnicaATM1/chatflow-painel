# Plano: workspace com várias empresas (TASK-009)

Decisão do João em 2026-12-07. Contrato entre os setores Banco de dados (T002) e Frontend e Backend (T001).

## Decisão

Um `workspace_id` do NicoChat (teste: **119255**, Unnica Flow) vale para **várias empresas** do ChatFlow (3 hoje).
Cada empresa tem a **própria chave de API** e o **próprio canal e número de WhatsApp** no NicoChat. Por ora só a
empresa 1 está ligada ao NicoChat; as empresas 2 e 3 entram quando forem montadas.

O app começa **em branco**, sem semente de demonstração: o ADM cria a workspace e as empresas dentro dela.

## Por que mudar

O código das TASKs 005 a 008 trata workspace = empresa: `empresas.nicochat_workspace_id` é único e os membros ficam
por empresa. Ligar o 119255 a uma segunda empresa responde `409`.

## Contrato

1. **Workspaces:** tabela `workspaces` com `id` igual ao id do NicoChat (texto) e `nome`. `empresas` ganha
   `workspace_id`, anulável só para o legado.
2. **Por workspace:** membros, convites, tokens de senha, sessões e tentativas de login passam a ser POR WORKSPACE.
   A senha é por workspace (já pedido pelo João) e o e-mail é único por workspace.
3. **Empresas permitidas:** cada membro tem a lista de empresas que pode ver. `adm` vê todas as empresas da workspace;
   `gestor` e `equipe` só as listadas.
4. **Por empresa (não muda):** a chave de API e o canal do NicoChat.
5. **Rotas `/api/acesso/*`:** continuam recebendo `workspace_id`, agora o id da workspace direto, sem mapear para uma
   empresa. A sessão carrega a workspace e a lista de empresas permitidas.
6. **Painel:** depois do login, lista as empresas permitidas e deixa trocar de empresa.
7. **Criação:** o ADM cria a workspace e as empresas dentro dela pelo painel. A rota atual de vínculo
   `PUT /empresas/:id/nicochat` deixa de ser o caminho principal (pode virar compatibilidade ou sair).
8. **Migração:** preserva o que já existe. Para cada empresa com `nicochat_workspace_id`, cria a workspace com esse
   id e liga a empresa. Empresas sem vínculo ficam como legado, visíveis só ao `adm` e aos tokens do ambiente.
   Os tokens do ambiente e a chave da empresa continuam valendo.
9. **Sem semente por padrão:** `CHATFLOW_DEMO` continua opt-in.

## Divisão

**Banco de dados (T002)**
- Migrações `0008` em `db/migrations`, `src/d1/migrations` e `db/postgres/migrations`.
- Os 4 repositórios (memória, SQLite, D1, Postgres) e `docs/contrato-acesso.md` na versão 2.
- Testes de contrato e de isolamento, incluindo usuário com acesso a só uma de três empresas.
- Definir primeiro a interface do repositório e combinar com o T001.

**Frontend e Backend (T001, pode delegar ao T04)**
- Rotas, permissão por empresa e sessão.
- Tela de acesso, seletor de empresas, gestão de membros com empresas permitidas.
- Criação de workspace e de empresa pelo ADM.
- Paridade no Rust e nos diferenciais.

## O que não fazer

- Não gravar e-mail de pessoa nem token em arquivo, teste ou log.
- Não aplicar nada no Supabase nem no D1 real.
- Não commitar: o João pede o commit.

## Critério de aceite

- `CHATFLOW_TESTE_OPERACAO=1 npm test`, `npm run test:worker`, `npm run test:worker:d1`.
- `cargo fmt`, `clippy` e `test` em `rust/`; diferenciais (`diferencial-rust`, `diferencial-usuarios`, `diferencial-acesso`) com 0 diferenças.
- Tela local conferida (login, seletor de empresas, gestão de membros, criação pelo ADM).
- `HANDOFF.md` atualizado com bloco STATUS válido e a pendência do modelo removida.
- Relatório com os arquivos alterados e o que ficou sem verificar.
