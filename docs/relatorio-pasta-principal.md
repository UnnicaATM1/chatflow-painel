# TASK-022 · Parte 3 — Alterações da pasta principal

23/12/2026 · Chat Flow Painel · Comparação local, sem atualizar referências remotas.

**Recomendação para T002** — Preservar os seis arquivos. Integrar em uma branch baseada em `origin/main` apenas a correção do Wrangler com sua asserção, o guia revisado e os dois relatórios históricos. Conciliar as notas do handoff manualmente. Manter a pasta principal intacta durante a revisão.

## Base da comparação

A `main` local está em `72bf560`, um commit à frente e 41 atrás de `origin/main`. O ancestral comum é `1d258b3`. Há quatro arquivos modificados fora do índice (+28/−10), dois novos sem rastreamento e nada preparado para commit.

| Referência | Ponta | Relação com a TASK-021 |
| --- | --- | --- |
| `task-013-testes-reservas` | `f29ab62` | Versão examinada nos dois relatórios |
| `origin/main` | `6fa849b` | Contém `f29ab62` e os cinco commits anteriores da tarefa |
| `feature-008-mia` | `b469424` | Descende de `6fa849b` |
| `origin/staging` | `86e599a` | Descende de `6fa849b` |

Assim, as quatro pontas já incluem formatos por empresa, migração 0009, instante da reserva e testes da TASK-021. Nenhuma contém os dois relatórios nos caminhos abaixo. As quatro têm versões idênticas entre si do script, do teste e do guia do espelho. Os handoffs variam por ramo.

## O que preservar

| Arquivo na pasta principal | O que já existe e o que é exclusivo | Ação recomendada |
| --- | --- | --- |
| `scripts/espelhar-para-teste.mjs` (+6/−2) | A base do script é igual em HEAD e nas quatro pontas. Já há resolução pelo manifesto e validação da conta. Só a cópia local reconhece a entrada `node_modules/.bin` no PATH de `npm exec` e procura o pacote irmão, inclusive em cache. | Levar o ajuste junto com o teste. |
| `tests/espelhar-para-teste.test.js` (+1) | A base também é comum. A asserção local verifica o caminho do executável a partir de `.bin` dentro de um teste existente. | Preservar a asserção e repetir a suíte do espelho na integração. |
| `docs/espelho-teste.md` (+12/−3 contra HEAD, +14/−3 contra as quatro pontas) | O guia compartilhado cita 16 testes. HEAD local já citava 19 e detalhava anonimização. A edição registra 21, Wrangler 4.177.0 via `npm exec`, fontes independentes para a conta ativa e a esperada e o comando alternativo de simulação. | Incorporar as instruções e atualizar as ressalvas conforme o script. A simulação remota segue pendente. |
| `HANDOFF.md` (+9/−5) | As pendências de B2 e do espelho já aparecem nos ramos. São locais a divergência da main, o registro da verificação do Wrangler e as orientações para conciliar os relatórios e conferir a conta. | Aproveitar apenas fatos ainda atuais. Preservar o progresso de MIA e os percentuais do ramo de destino. |
| `docs/relatorio-task-021-staging.md` (novo) | Evidência de 22/12 em `f29ab62` sobre versão, painel servido, 401 e regressão de 400 testes. A validação autenticada ficou em aberto. | Arquivar com data e commit. Revalidar telas com sessão de teste antes de afirmar cobertura do staging atual. |
| `docs/relatorio-task021-banco.md` (novo) | Evidência da 0009 aditiva, compatibilidade, transferência, fuso e reversão. Registra 399 aprovações e um timeout que passou isolado, em execução distinta da anterior. D1 em Miniflare e Postgres em PGlite. | Preservar os limites da validação e a ordem de implantação como histórico. Evitar repetir a migração com base nesse documento. |

### Cuidados de integração

- O commit `2d5dc4c` já inclui a validação da conta esperada, a comparação dos nove últimos dígitos do telefone e a detecção de texto livre suspeito. O guia local ainda alerta genericamente sobre telefones reformatados. Descrever as verificações atuais e seus limites, mantendo a distinção entre testar o executável e acessar D1.
- O commit local `72bf560` está fora das seis alterações. Há sobreposição com o cardápio B2 de `29c512d` em `origin/main`. Dos 45 caminhos tocados pelo commit local, 24 coincidem com a ponta de `origin/main` e 21 diferem, incluindo quatro ausentes nela. Revisar separadamente os relatórios da TASK-014 e o roteiro B2, além de configurações locais. Evitar reaplicar o commit inteiro sobre código que já evoluiu.

## Verificação

Conferidos status, diferenças contra HEAD e as quatro pontas, histórico dos caminhos, ancestralidade e conteúdo dos dois arquivos novos. `git diff --check HEAD` passou para os rastreados, com avisos de conversão de LF para CRLF. Os resultados de testes citados são registros anteriores. Nesta análise não houve execução de suítes, acesso a bancos ou verificação de deploy.
