# Estudo: o botão "Atualizar" acionar a análise do fluxo (fase 2 dos parâmetros da MIA)

TASK-037, setor Teste e conexões API. Estudo somente de leitura da documentação oficial. Não foi feita nenhuma chamada à plataforma, não foi lido nenhum fluxo vivo nem conversa de cliente, e não há chave neste documento.

Pergunta: o botão listaria os contatos ativos e chamaria `POST /subscriber/send-sub-flow` (`user_ns`, `sub_flow_ns`) para cada um, rodando o fluxo de análise (`f321777s5285977`). Isso mexe na conversa de quem está dentro do agente de IA? Quais são os limites e a cota?

## 1. Confirmado na documentação

| Fato | Fonte |
|---|---|
| `POST /subscriber/send-sub-flow` recebe só `user_ns` e `sub_flow_ns` (ambos obrigatórios) e responde 200 (`ResponseOk`) ou 400 (`ResponseError`). Existem também as variantes por nome do fluxo e por `user_id` do canal. Escopo exigido: `Manage Flow`. | Swagger da API (`app.nicochat.com/api`, lido do arquivo salvo) |
| O mesmo escopo `Manage Flow` autoriza também escrever (criar e apagar contato, tags, campos, enviar mensagem). Não existe chave só de leitura nem só de envio de subfluxo. | Swagger e `docs/relatorio-api-leitura-conversas.md` |
| A API é `https://app.nicochat.com/api`, autenticação Bearer, resposta JSON. | docs.nicochat.com/developers/api |
| Cota padrão de 1000 requisições por hora, compartilhada por canal. | docs.nicochat.com (confirmada no relatório da TASK-025) |
| O bloco do agente de IA "insere na conversa um agente já configurado. A partir daí o agente assume a conversa até ela ser encerrada, transferida a um humano ou o próprio agente devolver o controle ao fluxo". | docs.nicochat.com/en/flows/etapa-acao |
| O agente só roda se um fluxo normal o invocar pelo bloco `ai_agent`. O tempo de inatividade (`idle_minutes`) e o agrupamento de mensagens ficam no bloco do fluxo, não no agente. | referência de autoria do agente (MCP, tópico `ai_agent`) |
| No canal estudado o bloco tem `idle_minutes: 1440`, e o fluxo `#one` termina depois do agente. | `docs/relatorio-mia-20-minutos.md` (TASK-024, leitura do canal) |
| A tarefa de IA (`ai_task`) roda uma rodada, sem conversar, e devolve saída tipada em variáveis. Funciona em fluxo normal e em workflow. | referência de autoria (tópico `flow_ai_task`) |
| Há uma ação própria para agendar outro fluxo (`schedule_flow`) e outra para disparar um workflow sem esperar (`trigger_workflow`). A referência diz que `trigger_workflow` não devolve o controle. | referência de autoria (tópico `flow_control`) |

## 2. NÃO consta na documentação (precisa de teste)

A documentação pública lida não diz o que acontece com um contato que está dentro do bloco do agente quando recebe um subfluxo por `send-sub-flow`. Tudo abaixo é hipótese, não fato:

| Hipótese | Por que importa | Como saber |
|---|---|---|
| H1. O subfluxo enviado substitui o ponto em que o contato está e **tira o contato do agente** (um contato executa um fluxo por vez). | Se verdadeira, o botão faria o cliente perder o agente: a próxima mensagem dele não casa com nenhuma palavra-chave e a resposta padrão do canal é vazia. É o risco que a TASK-024 já apontou para a opção (c). | Contato falso dentro do agente, enviar o subfluxo, mandar nova mensagem, ver se o agente responde. |
| H2. Ao sair do agente a memória do agente é trocada por um resumo (o comentário do fluxo do autor diz isso; **não confirmado no produto**). | O agente voltaria sem as falas literais e poderia se reapresentar no meio de uma reserva. | Comparar `ai_messages` do contato falso antes e depois. |
| H3. O subfluxo envia mensagem ao cliente se tiver bloco de mensagem. | O fluxo de análise não tem nenhum, mas qualquer bloco novo de mensagem chegaria ao cliente de verdade. | Conferir que o rascunho não contém bloco de mensagem e testar com contato falso. |
| H4. Se o contato está "pausado" ou fora do agente, o subfluxo roda normalmente e o contato fica como estava. | É o caso fácil. | Teste com contato fora do agente. |
| H5. O tempo de `idle_minutes` reinicia, ou não, quando o subfluxo roda. | Mudaria quando o agente expira. | Medir com `idle_minutes` curto em cópia de teste. |
| H6. `send-sub-flow` é assíncrono: a resposta 200 só diz que foi enfileirado. | O painel não saberia quando a análise terminou. O resultado chega pelo envio normal do fluxo, como o plano prevê. | Medir o tempo entre o 200 e o POST `/mia/conversas` do fluxo. |
| H7. Existe limite próprio de execuções simultâneas de fluxos por canal além da cota de 1000 por hora. | Vários contatos de uma vez podem ser descartados ou atrasados. | Disparar 3 contatos falsos em sequência e conferir se todos chegam. |

## 3. Limites e cota

- **Chamadas ao disparar:** uma por contato, mais a listagem dos contatos (a listagem traz 20 por página, pelo que já medimos na TASK-025/028). Para 200 contatos seriam cerca de 10 listagens mais 200 envios, ou seja, **cerca de 210 chamadas por clique**, igual ao teto que adotamos na Revisão 1 da busca direta. A cota de 1000 por hora é compartilhada por canal com as demais integrações; sem limite por empresa, vários cliques passam dela. A rota nova precisa do mesmo limite de 2 minutos entre inícios que a busca direta já tem.
- **Custo fora da cota de chamadas:** cada envio roda o fluxo inteiro, com uma tarefa de IA por contato (consumo de IA do plano do canal) e um POST de volta ao painel. Isso é mais caro por contato que a leitura direta, e **não está em nenhum número da documentação lida**.
- **Duplo envio:** se a busca direta (`/mia/buscar`) estiver ligada na mesma empresa, a conversa contaria duas vezes. O plano já proíbe as duas ligadas ao mesmo tempo; o botão da fase 2 teria que checar isso no servidor.
- **Escopo da chave:** `Manage Flow` também escreve. A chave do canal guardada para isso dá poder de apagar contatos e mandar mensagem. Mesma observação da busca direta; guardar só no segredo do Worker, nunca em arquivo ou log.
- **Dados pessoais:** o subfluxo roda dentro do canal, então o texto cru da conversa não passa pelo painel; vale o limpador do fluxo e as regras do plano (sem e-mail e sequência de 8 dígitos).

## 4. Recomendação

1. **Não programar a fase 2 antes de provar H1.** Se H1 for verdadeira, a fase 2 como desenhada não serve, porque tira o cliente do agente. Alternativa: manter o disparo por `schedule_flow` no início do `#one` (opção (c) do estudo de 20 minutos), que também depende de H1.
2. Sequência de prova, só em cópia de teste do canal e com contato marcado como testador (nunca em contato real; contato real exige o ok do João):
   1. Copiar `#one` para um subfluxo de teste com palavra-chave própria e `idle_minutes` curto.
   2. Contato falso A dentro do agente: enviar o subfluxo de análise de teste (sem bloco de mensagem) e mandar nova mensagem. Anotar: o agente responde? memória ficou? mensagem chegou ao cliente? tempo entre o 200 e o POST ao painel?
   3. Contato falso B fora do agente: confirmar H4.
   4. Três contatos falsos em sequência: H7.
3. Critério de aceite para seguir: A continua com o agente e o cliente não recebe mensagem extra. Se H1 for verdadeira, parar e voltar à leitura direta com a chave (já pronta, `docs/plano-mia-botao-buscar.md`) para classificar no painel.

## 5. O que este estudo não fez

Não chamou a plataforma, não leu fluxos vivos e não testou nenhuma das hipóteses. A pesquisa pública (docs.nicochat.com e a base de ajuda do produto-base) não trouxe texto sobre o efeito de `send-sub-flow` em contato dentro do agente nem sobre limites de execução de fluxo. Esses pontos só se resolvem com o teste da seção 4 ou com a resposta do suporte do produto.
