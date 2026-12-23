# MIA — leitura de conversas pela API REST a cada 20 minutos

TASK-025 · Parte A · 23/12/2026 · Opção (b) do estudo da MIA · Canal de referência `f321777`

**Conclusão.** A API permite consultar mensagens por período. A listagem de contatos oferece filtros de 24 horas. Selecionar diretamente só os contatos dos últimos 20 minutos é **não confirmado**. Para dimensionar a rodada, importa quantos históricos o painel precisa consultar, inclusive os que voltarem vazios.

Pesquisa exclusivamente na documentação pública. Sem autenticação, acesso ao canal ou consultas a dados operacionais.

## 1. Contatos e mensagens

- **Contatos [1].** `GET /subscribers` aceita `is_interacted_in_last_24h=yes`. Para abranger a última mensagem do contato, do agente ou do bot, existe `is_last_message_in_last_24h=yes`. A lista aceita `page` de 1 a 1.000 e `limit` de 1 a 100. Filtro por intervalo arbitrário e ordenação pela última interação ficam como **não confirmado**.
- **Recorte local [1].** O esquema `BotUser` declara `last_interaction` e `last_message_at`. São candidatos para filtrar a lista no painel. A garantia de preenchimento e atualização para todos os tipos de mensagem é **não confirmado**.
- **Mensagens [1].** `GET /subscriber/chat-messages` identifica o contato por `user_ns` ou `user_id`. Aceita `start_time` e `end_time` em tempo Unix dentro do último mês. Uma janela de 20 minutos corresponde a 1.200 segundos. Usar `include_bot=1` para incluir respostas do bot, omitidas por padrão. O limite é de 1 a 100 itens por resposta. Paginação por página ou cursor e inclusão dos instantes exatos das bordas do período ficam como **não confirmado**.

## 2. Limite de chamadas

O padrão é **1.000 requisições por hora** [2]. O complemento Rate Limit API Extra é contratado por canal [3]. O limite efetivo de `f321777`, a divisão da cota entre chaves e eventuais limites por segundo ficam como **não confirmado**. Com três rodadas iguais por hora, 333 chamadas por rodada consomem 999 chamadas por hora, sem reservar capacidade para outras integrações.

## 3. Abrangência e permissões da chave

A criação exige escolher uma workspace e um fluxo [4]. O fluxo corresponde ao canal [5]. Para estas leituras, o acesso documentado é ao **canal selecionado dentro da workspace**. Ambos os endpoints exigem `Manage Flow` [1], escopo que também permite operações de escrita [5]. **Somente leitura — não confirmado** para esses dois endpoints.

## 4. Chamadas estimadas por rodada

Cenário de referência calculado com os limites de [1]. Aqui, cada contato ativo aparece na lista de 24 horas e tem seu histórico consultado uma vez. A conta considera `limit=100`, até 100 mensagens por contato no período, sem chamadas adicionais nem novas tentativas.

| Contatos consultados | Páginas da lista | Históricos | Total em 20 min | Três rodadas por hora |
| ---: | ---: | ---: | ---: | ---: |
| 10 | 1 | 10 | 1 + 10 = 11 | 33 |
| 50 | 1 | 50 | 1 + 50 = 51 | 153 |
| 200 | 2 | 200 | 2 + 200 = 202 | 606 |

Para uma lista com L contatos nas últimas 24 horas e H históricos consultados, o total básico é **máximo entre 1 e ⌈L/100⌉, mais H**. A primeira consulta também conta quando a lista está vazia.

Se apenas 10 contatos interagiram em 20 minutos, mas 400 aparecem em 24 horas e todos precisam ser consultados, são 4 + 400 = **404 por rodada**, ou **1.212 por hora**. Isso excede a cota padrão [2]. O custo real do canal é **não confirmado**.

**Recomendação.** Dimensionar pela quantidade de candidatos em 24 horas até validar um recorte local confiável. Prever tratamento para respostas com 100 mensagens, pois atingir o teto não garante que o histórico esteja completo.

## Fontes oficiais públicas

1. [Especificação OpenAPI, grupo Subscriber](https://app.nicochat.com/api-docs) · [Swagger interativo](https://app.nicochat.com/api#/Subscriber)
2. [Limites do NicoChat](https://docs.nicochat.com/faq/sao-limites-nicochat)
3. [Complementos avançados por canal](https://docs.nicochat.com/billing/complementos)
4. [Workspaces, seção Chaves de API](https://docs.nicochat.com/start/workspaces-espacos-trabalho)
5. [API, resumo dos endpoints e escopos](https://docs.nicochat.com/developers/api)
