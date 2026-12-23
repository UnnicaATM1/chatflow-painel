# MIA: Modo Inteligente de Análise de conversas

Módulo opcional, por empresa. Sem ele ligado, nada muda: as rotas respondem 404 e a aba MIA não aparece, nem para o ADM.

## Ligar

Painel > empresa > **Configuração** > **Recursos desta empresa** > caixinha **MIA, análise de conversas** (só ADM), igual a Reservas e Base de conhecimento. Ligada, aparece a aba **MIA**, onde o ADM ajusta por quanto tempo guardar as conversas (30 a 730 dias, padrão 180) em **Ajustes da MIA**. Desligar mantém os dados até vencerem.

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
| Gestor | ver tudo, criar e concluir ações, apagar contato |
| Equipe | números, rankings e gráficos (sem conversas, resumos nem ações) |
| Chave da empresa | só enviar conversas |

## Limites desta versão

- Só SQLite, memória e D1 (Worker). No Postgres as rotas respondem 501.
- Os dados chegam por envio do ChatFlow (não há leitura automática da API deles).
- Classificar desfecho e motivo é tarefa do fluxo/IA do ChatFlow.
