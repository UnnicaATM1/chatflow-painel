# Plano: ambiente de teste visível ao ADM, com tarja vermelha e espelho do banco (TASK-010 e TASK-011)

Pedido do João em 2026-12-08. No NicoChat só existe o iFrame de produção (`https://painel.unnicachatflow.com/app/`).
O ADM precisa de um caminho dali para o ambiente de teste (`https://staging.unnicachatflow.com/app/`), que mostra uma
cópia dos dados de produção, deixa claro que é teste e volta à produção quando quiser.

## O que o João pediu

1. No painel de **produção**, só o perfil **ADM** vê um link para o ambiente de **teste**.
2. O teste mostra o espelho do banco de dados e das informações (APIs, conhecimentos etc.) de produção, para validar
   antes de subir.
3. No teste há sempre uma **tarja vermelha** dizendo que é teste.
4. No teste há um **botão para voltar** à produção.
5. Estando tudo certo no teste, a mudança sobe para produção (isso é o fluxo de git `staging` -> `main`, não um botão).

## Contrato entre os setores

**Variáveis de ambiente do Worker** (não são segredo, mas ficam no painel da Cloudflare, nunca fixas no código):
- `CHATFLOW_AMBIENTE`: `producao` (padrão quando ausente) ou `teste`.
- `CHATFLOW_URL_PRODUCAO`: URL do painel de produção (usada no teste, para o botão de voltar).
- `CHATFLOW_URL_TESTE`: URL do painel de teste (usada na produção, para o link do ADM).

**Rota** `GET /api/ambiente` (sem autenticação para o essencial, nada sensível):
- `{ "ambiente": "producao" | "teste" }`.
- `urlProducao` só aparece quando `ambiente = teste`, e `urlTeste` só aparece quando o chamador é ADM autenticado
  em produção. Nunca devolver as duas para quem não precisa.

**Tela (web/):**
- Em `teste`: tarja vermelha fixa no topo de TODAS as telas, incluindo a de acesso, com o texto "AMBIENTE DE TESTE" e
  um aviso curto de que os dados não são os reais; não pode ser fechada. Ao lado, o botão "Voltar para produção".
- Em `producao`, só para `adm`: um item no menu ou na Configuração, "Ambiente de teste", que abre `urlTeste`.
- Os dois links levam `workspace_id` (e `user_email`, quando houver) na URL, no mesmo formato do iFrame do NicoChat,
  e navegam na própria janela, porque a tela está dentro do iFrame do NicoChat. Ao voltar, a produção pode pedir
  o login de novo: registrar no relatório o que acontece com a sessão e escolher o menos arriscado.
- O iFrame do teste só abre dentro do NicoChat se `CHATFLOW_FRAME_ANCESTORS` do app de teste incluir a origem do
  NicoChat (o João informa).

**Espelho do banco (produção -> teste), script rodado pelo João, nunca por agente:**
- `scripts/espelhar-para-teste.mjs` exporta o D1 de produção (`wrangler d1 export ... --remote`), prepara e importa no
  D1 de teste, **somente** no D1 de teste. O destino é lido de argumento e a trava recusa qualquer nome que não seja o
  de teste (confere o nome no `wrangler.jsonc`, ambiente `staging`).
- Dry-run por padrão (mostra contagens por tabela e não grava); só grava com `--gravar`, e antes faz backup do teste
  em `backups/` (já ignorada pelo git).
- Copia: workspaces, empresas, ambientes, mesas, reservas, histórico, conhecimento, membros (com o hash da senha,
  assim o mesmo login funciona no teste) e membro_empresas.
- NÃO copia: sessões, tentativas de login e tokens de senha pendentes.
- Por padrão **anonimiza dados pessoais de clientes** (nome, contato e observação das reservas e os campos
  correspondentes copiados no histórico). Com `--completo` copia tudo, e o relatório avisa que passou dado pessoal
  real para o teste. O João decide qual usar.
- Os anexos do conhecimento ficam no R2: o script informa quantos são, mas só os copia se houver um caminho seguro
  e simples; senão registra a lacuna.
- Teste automatizado com dados sintéticos, sem tocar em D1 real.

## Versionamento (acréscimo do João em 2026-12-08)

Os dois ambientes mostram a versão em que estão, para o ADM ver se a produção (`main`) está na mesma versão do teste.

- **Identificação:** número da versão (campo `version` do `package.json`, que passa a ser subido a cada entrega para a
  produção), `commit` curto, data e hora do commit e a última migração do banco (ex.: `0008`).
- **De onde vem:** gravada em tempo de build por `scripts/build-worker.mjs` num arquivo gerado (não editado à mão).
  O commit vem da variável `WORKERS_CI_COMMIT_SHA` do build da Cloudflare, com `git rev-parse --short HEAD` como
  alternativa local; sem nenhum dos dois, vale `desconhecido`, nunca um valor inventado. No servidor Node vale a mesma
  lógica ao iniciar.
- **Rota:** `GET /api/versao`, pública (nada sensível): `{ versao, commit, dataCommit, migracao, ambiente }`.
  Com CORS liberado para a origem do outro ambiente (usa `CHATFLOW_CORS_ORIGENS`), para o ADM comparar.
- **Tela:**
  - Rodapé discreto em todas as telas dos dois ambientes com `v1.2.3 · abc1234`.
  - Na tarja vermelha do teste, a versão do teste e a da produção lado a lado, com o aviso "produção desatualizada" ou
    "produção na mesma versão". Se não conseguir consultar o outro ambiente, diz "não foi possível comparar" e não
    chuta.
  - Na produção, no item "Ambiente de teste" do ADM, a mesma comparação.
- **Regra de processo (vai para o HANDOFF):** todo push na `main` sobe o número da versão; a produção só deve ser
  promovida a partir do commit que já passou pelo teste, e a comparação acima mostra se isso aconteceu.
- Testes: a versão chega pela rota nos dois modos; sem variável de commit o valor é `desconhecido`; a comparação
  trata ausência e falha de rede.

## Divisão

**Frontend e Backend (T001, pode delegar ao T04), TASK-010**
- Variáveis, rota `/api/ambiente`, tarja vermelha, botão de voltar, link do ADM; Worker e servidor Node; paridade no
  Rust e nos diferenciais; testes; tela local conferida nos dois modos.

**Banco de dados (T002, pode delegar ao T02), TASK-011**
- `scripts/espelhar-para-teste.mjs` e seu teste, com as travas acima; documentação do uso em `docs/`.

## O que não fazer

- Não executar nada contra o D1 real nem contra o R2 real; não fazer push; o João pede commit e push.
- Não gravar e-mail de pessoa, token ou chave em arquivo, teste ou log.
- Não fixar domínios no código: tudo por variável.

## Aceite

- `CHATFLOW_TESTE_OPERACAO=1 npm test`, `npm run test:worker`, `npm run test:worker:d1`, `cargo fmt`, `clippy` e `test`,
  diferenciais com 0 diferenças.
- Tela local nos dois modos: produção com o link só para ADM; teste com a tarja vermelha e o botão de voltar.
- HANDOFF atualizado com STATUS válido; relatório com o que ficou sem verificar.
