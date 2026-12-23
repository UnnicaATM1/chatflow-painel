# MIA: Modo Inteligente de Análise de conversas

Módulo opcional, por empresa. Sem ele ligado, nada muda: as rotas de dados respondem 404 e a aba MIA não aparece, nem para o ADM.

## Ligar

Painel > empresa > **Configuração** > **Recursos desta empresa** > caixinha **MIA, análise de conversas** (só ADM), igual a Reservas e Base de conhecimento. Ligada, aparece a aba **MIA**, onde o ADM ajusta por quanto tempo guardar as conversas (30 a 730 dias, padrão 180) em **Ajustes da MIA**. Desligar mantém os dados até vencerem.

## Buscar conversas do canal

Escolha uma única forma de entrada por empresa. **Não combine a busca com o envio pelo fluxo na mesma empresa.** Os identificadores podem ser diferentes e a mesma conversa pode contar duas vezes.

Só o João configura o segredo `CHATFLOW_CONVERSAS_CHAVES` em cada ambiente. O valor é um objeto JSON que associa cada ID de empresa à chave do seu canal. JSON inválido, chave vazia ou empresa ausente equivalem a busca desligada. A chave não vai para banco, logs, respostas ou tela. Consulte o [guia de configuração](tutoriais/adm-ligar-busca-da-mia.md).

`GET /empresas/{id}/mia/estado` informa em `buscaLigada` se há chave configurada. O campo não valida a chave na plataforma. A MIA também precisa estar ativa.

`POST /empresas/{id}/mia/buscar` recebe `{ "pagina": 1 }`. ADM e Gestor podem buscar. Cada chamada lê e grava uma página.

| HTTP | Resultado |
| --- | --- |
| 200 | `pagina`, `proxima` (número ou `null`), `contatos`, `recebidas`, `criadas` e `atualizadas` |
| 400 | `pagina` ausente ou fora dos inteiros de 1 a 10 |
| 403 | Equipe ou chave de ingestão |
| 404 | MIA desligada |
| 409 | A busca de conversas ainda não está ligada nesta empresa. |
| 502 | O ChatFlow recusou a chave desta empresa. |
| 503 | Muitas buscas seguidas. Tente de novo em alguns minutos. |
| 503 | Esta empresa acabou de ser atualizada. Tente de novo em 2 minutos. |
| 502 | Não foi possível buscar as conversas agora. Inclui indisponibilidade ou espera superior a 10 segundos por chamada ou a 25 segundos na página. |

A tela segue `proxima` até receber `null` ou completar 10 páginas de 20 contatos. Com 20 contatos na página 10, a resposta indica `proxima: 11` para a tela avisar que pode haver mais contatos. A rota rejeita a página 11 com HTTP 400 sem consultar a plataforma. São até 200 contatos por busca, com até 5 leituras simultâneas. A ordem da lista não é garantida. Uma nova busca começa na primeira página. A cota padrão é de 1.000 chamadas por hora. Uma busca cheia usa cerca de 210 chamadas e pode usar mais se houver várias páginas de mensagens. Em caso de 503, a tela interrompe a busca e recarrega os dados já gravados.

Para contatos com interação nas últimas 24 horas, a leitura começa à meia-noite de ontem no fuso da empresa. Cada dia com fala do cliente gera uma conversa por contato. Comandos como `#one` não contam. Repetir a busca atualiza o mesmo ID por contato e dia. A MIA conta palavras sem guardar o texto original. A busca **não classifica o desfecho**. Registra `em_andamento`, sem motivo nem resumo.

A rota recusa a página 1 a menos de 2 minutos do último início de busca da mesma empresa, mesmo que a anterior tenha falhado. As páginas 2 a 10 e as outras empresas não entram no limite. O controle fica na memória e vale por instância do Worker: é uma proteção parcial, porque outra instância ou um reinício não conhece a busca anterior.

Com a busca ligada, o clique em **Atualizar** do ADM ou Gestor consulta o canal mesmo com dados recentes. O botão fica desabilitado durante a busca. Depois, mostra **Atualizado agora** e permanece desabilitado por 60 segundos, inclusive em caso de erro.

A cada 20 minutos, com a aba visível, a atualização automática primeiro recarrega os números e lê o novo valor de `ultimaRecebidaEm`. Só consulta a plataforma se esse valor for `null` ou indicar que a última conversa foi recebida há pelo menos 20 minutos. Também exige que tenham passado pelo menos 20 minutos desde o fim da última busca nessa tela, mesmo que ela tenha falhado ou não tenha retornado conversas.

## Como o ChatFlow envia os dados

Um nó **Requisição HTTP** no fim do fluxo (ao concluir, desistir ou reclamar), com a chave `k1_…` da empresa (aba API) no cabeçalho `Authorization: Bearer <chave>`:

`POST {URL do painel}/empresas/{id da empresa}/mia/conversas`

```json
{ "conversas": [ {
  "id": "id-da-conversa-no-nicochat",
  "canal": "whatsapp",
  "inicio": "2026-12-20T15:00:00Z",
  "fim": "2026-12-20T15:12:00Z",
  "mensagens": 12,
  "desfecho": "concluiu",
  "motivo": "Preço",
  "resumo": "Cliente pediu pizza grande e pagou no pix",
  "contato": "+55 11 90000-0000",
  "textos": ["quero uma pizza grande", "pago no pix"]
} ] }
```

- `canal`: whatsapp, instagram, messenger, web ou outro. `desfecho`: concluiu, desistiu, reclamou ou em_andamento.
- `motivo` (até 120) e `resumo` (até 500) vêm do fluxo ou da IA do ChatFlow; o painel não adivinha.
- Até 50 conversas por envio, corpo até 512 KB. Reenviar o mesmo `id` atualiza a conversa (use para mudar o desfecho depois).
- Palavras: envie `textos` (até 20 textos de 2000 caracteres; só as palavras são contadas, o texto é descartado na hora) ou `termos` já contados: `[{ "termo": "pizza", "n": 3 }]`.
- Erro de validação (400) aponta a posição e nada do lote é gravado.

## O que fica guardado (LGPD)

- Nunca o telefone inteiro: só um hash com sal da empresa (para contar pessoas) e os 4 últimos dígitos (para exibir `…1234`).
- Nunca o texto das mensagens: só contagem de palavras, motivo e resumo curtos.
- Conversas vencidas (retenção da empresa) são apagadas nos envios seguintes.
- Pedido de exclusão: aba MIA > **Apagar dados de um contato** (Gestor ou ADM), ou `POST .../mia/contatos/apagar {"contato":"+55..."}`.
- Excluir a empresa apaga a MIA junto. O ambiente de teste não recebe dados da MIA ao espelhar a produção.

## Quando chegaram os últimos dados

`GET /empresas/{id}/mia/resumo` devolve também `ultimaRecebidaEm`: texto ISO com a atualização mais recente entre todas as conversas da empresa, ou `null` se não houver nenhuma. Ela não depende do período nem do canal escolhidos, e reenviar o mesmo id avança a data. Quem já vê o resumo vê o campo, inclusive a Equipe. A tela mostra "Últimos dados recebidos em DD/MM/AAAA HH:MM" ao lado de "Última atualização", que é só quando o painel foi buscar. Sem data, o texto some. Com data e nenhuma conversa no período, a tela diz "Nenhuma conversa neste período."

## Quem vê o quê

| Camada | Pode |
|---|---|
| ADM | tudo, inclusive ligar e desligar |
| Gestor | buscar conversas, ver tudo, criar e concluir ações, apagar contato |
| Equipe | números, rankings e gráficos (sem conversas, resumos nem ações) |
| Chave da empresa | só enviar conversas |

## Limites desta versão

- Só SQLite, memória e D1 (Worker). No Postgres as rotas respondem 501.
- Classificar desfecho e motivo é tarefa do fluxo/IA do ChatFlow.
