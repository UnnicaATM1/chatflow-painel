# Plano: MIA com dados atualizados (onda de 2026-12-23)

Pedido do João: MIA mais atualizada (a cada 20 minutos) e botão de atualização com data e hora.
Já pronto no staging (`86e599a`): botão "Atualizar", "Última atualização" e nova busca a cada 20 minutos com a tela aberta.
Falta: a tela mostra quando ela buscou, e não quando chegaram dados novos.

## Contrato

`GET /empresas/{id}/mia/resumo` ganha um campo, sem mudar nenhum dos atuais:

- `ultimaRecebidaEm`: string ISO ou `null`.
- Valor: a maior `atualizada_em` de `mia_conversas` da empresa inteira, sem olhar período nem canal.
- `null` quando a empresa não tem conversa. Reenviar o mesmo id avança a data.
- Visível para quem já vê o resumo, inclusive a Equipe (é só uma data).
- Método do store: `miaUltimaRecebida(empresa)`, que devolve a string ou `null`, em SQL e em memória, com o mesmo resultado.
- Sem migração: a coluna já existe em `db/migrations/0010_mia.sql`. O Rust não tem MIA e fica fora.

## Regras para todos

- Trabalhar em worktree e branch próprios, criados a partir do commit deste plano na branch `feature-008-mia`:
  `git -C "C:/Claude Code/DESENVOLVIMENTOS/chatflow-task013" worktree add -b <branch> "C:/Claude Code/DESENVOLVIMENTOS/<pasta>" feature-008-mia`
- Não usar a pasta `Chat Flow Painel` para código (está atrasada e tem alterações alheias) nem editar dentro de `chatflow-task013`.
- Não fazer push, não publicar, não editar `HANDOFF.md`: a integração e o staging são do Arquiteto.
- Não mexer em produção, no fluxo publicado do canal, nem nas conversas de teste do banco. Aguardam o ok do João.
- Nenhuma chave, senha ou token em arquivo, log ou mensagem. Nunca escrever "NicoChat" em texto de tela: a marca é ChatFlow.
- Entregar o hash do commit, os arquivos alterados, o resultado dos testes e o que ficou sem verificar.
- Suíte mais rápida: três processos em paralelo com `node --test --test-concurrency=3 --test-shard=N/3`.

## Parte do Banco de dados (T002)

Branch `mia-ultima-banco`, pasta `chatflow-mia-banco`.

1. `miaUltimaRecebida` em `src/mia-sql.js` e `src/mia-memoria.js`.
2. Teste no nível do store, em memória e SQLite, em arquivo novo `tests/mia-ultima.test.js`: vazia devolve `null`; reenvio do mesmo id avança a data; outra empresa não interfere.
3. Depois, somente leitura: relatório em `docs/relatorio-pasta-principal.md` comparando as alterações não commitadas da pasta `Chat Flow Painel` com `origin/main`: o que já está contido, o que é único e o que recomenda fazer. Não descartar, mover nem commitar nada lá.

Aceite: testes novos passando nos dois modos, suíte completa sem falhas, nenhuma migração criada.

## Parte do Frontend e Backend (T001)

Branch `mia-ultima-tela`, pasta `chatflow-mia-tela`. Não precisa esperar o Banco para começar a tela; para testar a rota, trazer o commit do Banco para a branch.

1. `src/rotas-mia.js`: incluir `ultimaRecebidaEm` no `resumo`, dentro do `Promise.all` que já existe.
2. `web/mia.js`: ao lado de "Última atualização", mostrar "Últimos dados recebidos em DD/MM/AAAA HH:MM" com `p.fmt.instante`. Sem data, não mostrar o texto.
3. `web/mia.js`: com total zero e data preenchida, trocar "Ainda não chegaram conversas…" por "Nenhuma conversa neste período."
4. `tests/mia-api.test.js`: `null` sem conversas; preenchido após o envio; igual com período ou canal que não tenha conversas; Equipe também recebe o campo.
5. `docs/mia.md`: documentar o campo.

Aceite: campos atuais do `resumo` iguais, suíte completa sem falhas, tela conferida em navegador com dados falsos nos casos com data, sem data e período vazio.

## Parte de Teste e conexões API (T003)

Somente leitura no canal. Relatório em `docs/relatorio-mia-20-minutos.md`, na branch `mia-estudo-20min`, pasta `chatflow-mia-estudo`.

Pergunta: como fazer a conversa chegar ao painel em cerca de 20 minutos sem o cliente perder o agente?
Hoje o bloco do agente `f321777n453400733`, no fluxo `f321777s5215545` do canal `f321777`, só encerra após 24 horas de inatividade, e o cliente volta com `#one` ou `#park`.
O envio está em rascunho no fluxo `f321777s5285977`.

1. Comparar pelo menos: (a) inatividade de 20 minutos com retorno automático ao agente quando o cliente escreve; (b) leitura periódica das conversas pela API, sem encerrar a sessão.
2. Para cada opção: passos, riscos (laço, mensagem repetida, perda de contexto, custo), o que muda no fluxo vivo e como testar sem afetar clientes.
3. Fechar com uma recomendação. Separar o que foi confirmado do que é hipótese.
4. Não criar, editar, executar nem publicar nada no canal, e não ler o valor da variável `one_chave`. Se o conector não carregar, enviar falha em vez de supor.
5. Depois da integração, a pedido do Arquiteto: conferir o staging com o roteiro da tela.

## Fechamento

Branches integradas pelo Arquiteto, suíte sem falhas, staging no hash novo e campo conferido na resposta da rota. Sem login de ADM, isso fica declarado como não verificado.

## Segunda parte de Teste e conexões API (TASK-025)

Branch `mia-teste-tela`, pasta `chatflow-mia-teste`, criada a partir da `feature-008-mia` atual.

A. Confirmar pela documentação oficial pública, somente leitura, sem chave e sem chamar a API com dados reais. Relatório em `docs/relatorio-api-leitura-conversas.md`, com o endereço de cada fonte:
   1. a API REST lista contatos por última interação e lê as mensagens de um contato por período?
   2. qual é o limite de chamadas?
   3. a chave é por workspace ou por canal, e existe permissão só de leitura?
   4. estimativa de chamadas por rodada de 20 minutos com 10, 50 e 200 contatos ativos.
   O que a documentação não disser fica como "não confirmado".
B. Verificação repetível da tela da MIA em `scripts/verificar-tela-mia.mjs`: Chrome sem janela, `web/mia.js` real, dados falsos e relógio virtual, sem dependência nova, em menos de 1 minuto. Fora do `npm test`. Casos:
   1. botão "Atualizar" refaz a busca e muda a hora;
   2. não busca aos 19 minutos e busca depois dos 20;
   3. texto digitado não se perde na atualização;
   4. falha de rede mantém os números e avisa; ao trocar de empresa, não mostra números da anterior;
   5. "Últimos dados recebidos em" com data e sem data;
   6. período vazio com data preenchida mostra "Nenhuma conversa neste período.".
   Os casos 5 e 6 dependem da branch `mia-ultima-tela` (TASK-023): trazer o commit quando o T001 avisar.

Aceite: relatório com fontes, script saindo com código 0 quando tudo passa e diferente de 0 quando um caso falha (provar quebrando um caso de propósito, sem commitar a quebra).
