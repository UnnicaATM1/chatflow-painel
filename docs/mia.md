# MIA: Modo Inteligente de Análise de conversas

Módulo opcional, por empresa. Sem ele ligado, nada muda: as rotas de dados respondem 404 e a aba MIA não aparece, nem para o ADM.

## Ligar

Painel > empresa > **Configuração** > **Recursos desta empresa** > caixinha **MIA, análise de conversas** (só ADM), igual a Reservas e Base de conhecimento. Ligada, aparece a aba **MIA**, onde o ADM ajusta por quanto tempo guardar as conversas (30 a 730 dias, padrão 180) em **Ajustes da MIA**. Desligar mantém os dados até vencerem.

## Parâmetros da análise

O fluxo do ChatFlow lê as perguntas logo antes de analisar a conversa. Usa `instrucao` como uma única variável da IA e envia as respostas junto com o desfecho, o motivo e o resumo. As perguntas não entram em `/contexto`. Com a MIA desligada, as três rotas abaixo respondem 404.

### GET /empresas/{id}/mia/parametros

ADM e Gestor recebem `{ parametros, instrucao, versao }` com a lista completa na ordem salva. A chave da empresa recebe só os ativos. A Equipe recebe 403. A instrução traz uma linha por item ativo com ID, pergunta e formato, seguida das regras de privacidade e de um exemplo de JSON. Sem itens ativos, é uma string vazia. A IA deve omitir o que não foi mencionado.

### PUT /empresas/{id}/mia/parametros

ADM e Gestor enviam a lista inteira na ordem desejada. Equipe e chave da empresa recebem 403. Exemplo para uma empresa sem perguntas anteriores:

```json
{"parametros":[{"nome":"Área externa","pergunta":"O cliente pediu mesa na área externa?","tipo":"sim_nao","opcoes":[],"ativo":true}]}
```

- Até 10 itens por empresa. Nome de 1 a 40 caracteres e pergunta de 1 a 300. Tipos `sim_nao`, `opcoes` e `texto`. Só `opcoes` recebe de 2 a 10 alternativas de 1 a 40 caracteres, sem repetição mesmo com diferença de maiúsculas.
- Sem `id`, o servidor cria um identificador estável, como `p1`, que não reutiliza. Mantenha os IDs dos itens existentes. **Omitir um item da lista exclui o item e todas as respostas dele.** Use `ativo: false` para preservar o histórico.
- Sucesso retorna 200 com o mesmo formato do GET do ADM, incluindo IDs e inativos. Alterações geram o evento `mia_parametros_alterados` com a lista anterior e a nova. Salvar sem mudanças não gera evento.
- Envie também a `versao` recebida no GET. Se outra pessoa mudou a lista depois disso, a resposta é 409 com “As perguntas foram alteradas por outra pessoa. Recarregue antes de salvar.” e nada é gravado. Sem `versao`, não há essa conferência. A chave da empresa não recebe `versao`.
- Formato ou limites inválidos e IDs repetidos ou desconhecidos retornam 400 sem gravar. Alterar tipo ou opções de um item já respondido retorna 409 com “Este item já tem respostas. Crie outro no lugar.” Nome, pergunta, ordem e ativação podem mudar.

### GET /empresas/{id}/mia/respostas

ADM, Gestor e Equipe consultam os totais com os filtros `de`, `ate`, `canal` e `desfecho`. A chave da empresa recebe 403. A lista `parametros` inclui itens inativos com respostas no período. Cada item traz `id`, `nome`, `tipo` e `respondidas`. Para sim ou não e listas, `valores` contém pares de `valor` e `n`. Para texto, só ADM e Gestor recebem `ultimas` com até 10 pares de `valor` e `dia`. A Equipe vê apenas a contagem nesse tipo.

## MIA Vigia e leitura automática

O painel calcula os horários no fuso da empresa. Quem executa a leitura é o fluxo MIA Vigia no ChatFlow. Sem o fluxo em execução, ativar o Vigia no painel não inicia leituras. Com a MIA desligada na empresa, as quatro operações abaixo retornam 404.

### GET e PUT /empresas/{id}/mia/vigia

ADM e Gestor podem consultar e salvar a configuração. Equipe e chave da empresa recebem 403 nas duas operações. O exemplo mostra o corpo do PUT e os valores padrão quando ainda não há configuração.

```json
{
  "ativo": false,
  "inicio": "16:00",
  "fim": "02:00",
  "dias": [1, 2, 3, 4, 5, 6, 7],
  "intervaloMin": 20
}
```

- `ativo` liga ou desliga a leitura. `inicio` e `fim` usam `HH:MM`. Horários iguais retornam 400 com “O início e o fim não podem ser iguais”.
- `dias` contém pelo menos um dia, sem repetição, de 1 (segunda-feira) a 7 (domingo). Se o fim for anterior ao início, a janela atravessa a meia-noite. Vale o dia da abertura. Com `dias: [5]`, das 16:00 às 02:00, a janela começa na sexta e inclui a madrugada de sábado.
- `intervaloMin` aceita 20, 30 ou 60 minutos.

O GET inclui dois horários em ISO. `ultimaLeituraEm` indica quando o painel recebeu o último `fim` com sucesso ou `null` se ainda não recebeu nenhum. `proximaLeituraEm` é `null` com o Vigia desligado ou logo após uma alteração da configuração.

Somente uma alteração real limpa a `proximaEm` guardada e gera o evento de auditoria `mia_vigia_alterado`, com os valores anteriores e novos. Repetir o PUT com a mesma configuração preserva o agendamento e não gera evento.

### POST /empresas/{id}/mia/vigia/rodada

O fluxo envia `{}`. Somente a chave da empresa pode chamar esta rota e a de fim. ADM, Gestor e Equipe recebem 403. A resposta 200 sempre inclui todos os campos abaixo, com `null` no que não se aplica.

| Campo | Significado |
| --- | --- |
| `executar` | Indica se o fluxo deve ler as conversas agora. |
| `reagendar` | Indica se o fluxo deve agendar outra chamada. |
| `rodada` | Código aleatório da execução, usado para informar o fim. |
| `desde`, `desdeUnix` | Início da leitura em ISO e o mesmo instante em segundos Unix. |
| `ate` | Limite final da leitura desta rodada. |
| `proximaEm`, `proximaLocal` | Próxima chamada em ISO e no fuso da empresa em `AAAA-MM-DD HH:MM:SS`. |
| `esperaMin` | Minutos inteiros até `proximaEm`, arredondados para cima e enviados como texto, por exemplo `"20"`. O mínimo é `"1"`. O fluxo aguarda esse número de minutos antes da próxima chamada. Se `reagendar` for `false`, o valor é `null`. |
| `instrucao` | Mesma instrução de análise de `/mia/parametros`. |

1. **Trava de agendamento.** Se a chamada chegar mais de 60 segundos antes do horário guardado, o painel devolve `executar: false` e `reagendar: false`, sem gravar nada. O mesmo vale para uma chamada a menos de 55 segundos do início da última rodada, para a leitura final não se repetir. Em chamadas simultâneas, a gravação condicional permite que só uma receba `executar: true`.
2. **Dentro da janela com o Vigia ligado.** O painel libera a execução e calcula a próxima chamada somando o intervalo ao horário atual. Se passar do fechamento, agenda a leitura final para o fechamento. Essa leitura ainda pode começar até 5 minutos depois do fim. A próxima chamada fica para a abertura seguinte.
3. **Fora da janela ou com o Vigia desligado.** Salvo a tolerância da leitura final com o Vigia ligado, o painel devolve `executar: false`, `reagendar: true` e a próxima abertura em `proximaEm`. Com o Vigia desligado, essa regra vale mesmo dentro do horário. Por exemplo, se a janela diária vai das 16:00 às 02:00 e a chamada chega às 20:00, o fluxo recebe a abertura das 16:00 do dia seguinte.

A leitura começa no `ate` da última rodada concluída com sucesso. Na primeira vez, começa um intervalo antes do horário atual. O limite retroativo é de 24 horas. Na abertura, o fluxo também lê o que chegou fora do horário, respeitando esse limite.

Se a configuração mudar várias vezes durante a chamada, a rota retorna 503 com “A configuração está mudando agora. Tente de novo.” e nada é reservado. Em erro de rede ou 5xx, o fluxo não deve encerrar: a vez pode já ter sido gravada. Ele espera o intervalo configurado e chama de novo.

### POST /empresas/{id}/mia/vigia/fim

O fluxo envia `rodada` com o código recebido em texto e `ok` com o valor booleano `true` ou `false`. Se faltar algum campo ou o tipo estiver incorreto, a rota retorna 400. Ao aceitar a confirmação, retorna 200 com `{ ok }`.

- Com `ok: true`, o painel registra em `ultimaLeituraEm` o instante em que recebeu a confirmação. A rodada seguinte usa como `desde` o `ate` da rodada concluída, respeitando o limite de 24 horas.
- Repetir o `fim` com `ok: true` para a mesma rodada já concluída retorna 200 sem alterar dados nem horários.
- Com `ok: false`, o ponto de leitura não avança. A próxima rodada relê o período, respeitando o limite de 24 horas.
- Rodada desconhecida ou substituída retorna 409 sem gravar.

## Buscar conversas do canal

> **Busca direta suspensa.** Não cadastre a chave por enquanto. O fluxo é a única fonte da análise. A rota abaixo permanece no código.

Escolha uma única forma de entrada por empresa. **Não combine a busca com o envio pelo fluxo na mesma empresa.** Os identificadores podem ser diferentes e a mesma conversa pode contar duas vezes.

Só o João configura o segredo `CHATFLOW_CONVERSAS_CHAVES` em cada ambiente. O valor é um objeto JSON que associa cada ID de empresa à chave do seu canal. JSON inválido, chave vazia ou empresa ausente equivalem a busca desligada. A chave não vai para banco, logs, respostas ou tela. Consulte o [guia de configuração](tutoriais/adm-ligar-busca-da-mia.md).

`GET /empresas/{id}/mia/estado` informa em `buscaLigada` se há chave configurada. Com o Vigia ativo, `buscaLigada` é `false` mesmo com chave configurada. O campo não valida a chave na plataforma. A MIA também precisa estar ativa.

`POST /empresas/{id}/mia/buscar` recebe `{ "pagina": 1 }`. ADM e Gestor podem buscar. Cada chamada lê e grava uma página.

| HTTP | Resultado |
| --- | --- |
| 200 | `pagina`, `proxima` (número ou `null`), `contatos`, `recebidas`, `criadas` e `atualizadas` |
| 400 | `pagina` ausente ou fora dos inteiros de 1 a 10 |
| 403 | Equipe ou chave de ingestão |
| 404 | MIA desligada |
| 409 | A leitura automática está ligada nesta empresa. A busca direta fica desligada para não contar em dobro. |
| 409 | A busca de conversas ainda não está ligada nesta empresa. |
| 502 | O ChatFlow recusou a chave desta empresa. |
| 503 | Muitas buscas seguidas. Tente de novo em alguns minutos. |
| 503 | Esta empresa acabou de ser atualizada. Tente de novo em 2 minutos. |
| 502 | Não foi possível buscar as conversas agora. Inclui indisponibilidade ou espera superior a 10 segundos por chamada ou a 25 segundos na página. |

A tela segue `proxima` até receber `null` ou completar 10 páginas de 20 contatos. Com 20 contatos na página 10, a resposta indica `proxima: 11` para a tela avisar que pode haver mais contatos. A rota rejeita a página 11 com HTTP 400 sem consultar a plataforma. São até 200 contatos por busca, com até 5 leituras simultâneas. A ordem da lista não é garantida. Uma nova busca começa na primeira página. A cota padrão é de 1.000 chamadas por hora. Uma busca cheia usa cerca de 210 chamadas e pode usar mais se houver várias páginas de mensagens. Em caso de 503, a tela interrompe a busca e recarrega os dados já gravados.

Para contatos com interação nas últimas 24 horas, a leitura começa à meia-noite de ontem no fuso da empresa. Cada dia com fala do cliente gera uma conversa por contato. Comandos como `#one` não contam. Repetir a busca atualiza o mesmo ID por contato e dia. A MIA conta palavras sem guardar o texto original. A busca **não classifica o desfecho**. Registra `em_andamento`, sem motivo nem resumo.

A rota recusa a página 1 a menos de 2 minutos do último início de busca da mesma empresa, mesmo que a anterior tenha falhado. As páginas 2 a 10 e as outras empresas não entram no limite. O controle fica na memória e vale por instância do Worker: é uma proteção parcial, porque outra instância ou um reinício não conhece a busca anterior.

Com a busca ligada, o clique em **Atualizar** do ADM ou Gestor consulta o canal mesmo com dados recentes. O botão fica desabilitado durante a busca. Depois, mostra **Atualizado agora** e permanece desabilitado por 2 minutos, inclusive em caso de erro.

A cada 20 minutos, com a aba visível, a atualização automática primeiro recarrega os números e lê o novo valor de `ultimaRecebidaEm`. Só consulta a plataforma se esse valor for `null` ou indicar que a última conversa foi recebida há pelo menos 20 minutos. Também exige que tenham passado pelo menos 20 minutos desde o fim da última busca nessa tela, mesmo que ela tenha falhado ou não tenha retornado conversas.

## Como o ChatFlow envia os dados

Um nó **Requisição HTTP** no fim do fluxo (ao concluir, desistir ou reclamar), com a chave `k1_…` da empresa (aba API) no cabeçalho `Authorization: Bearer <chave>`:

`POST {URL do painel}/empresas/{id da empresa}/mia/conversas`

```json
{ "conversas": [ {
  "id": "id-da-conversa-no-chatflow",
  "canal": "whatsapp",
  "inicio": "2026-12-20T15:00:00Z",
  "fim": "2026-12-20T15:12:00Z",
  "mensagens": 12,
  "desfecho": "concluiu",
  "motivo": "Preço",
  "resumo": "Cliente pediu pizza grande e pagou no pix",
  "contato": "+55 11 90000-0000",
  "respostas": {"p1":"sim"},
  "textos": ["quero uma pizza grande", "pago no pix"]
} ] }
```

- `canal`: whatsapp, instagram, messenger, web ou outro. `desfecho`: concluiu, desistiu, reclamou ou em_andamento.
- `motivo` (até 120) e `resumo` (até 500) vêm do fluxo ou da IA do ChatFlow; o painel não adivinha.
- Até 50 conversas por envio, corpo até 512 KB. Reenviar o mesmo `id` atualiza a conversa (use para mudar o desfecho depois).
- Palavras: envie `textos` (até 20 textos de 2000 caracteres; só as palavras são contadas, o texto é descartado na hora) ou `termos` já contados: `[{ "termo": "pizza", "n": 3 }]`.
- Erro de validação (400) aponta a posição e nada do lote é gravado.

### Respostas enviadas pelo fluxo

Em cada conversa, `respostas` aceita um objeto por ID de pergunta ou o texto desse JSON, com ou sem cercas de código. Ao reenviar o mesmo ID de conversa, um objeto válido substitui as respostas anteriores. **`{}` apaga todas as respostas daquela conversa.** Isso inclui a resposta de uma pergunta já desligada, se a mesma conversa for reenviada. Campo ausente, nulo, vazio ou ilegível preserva as anteriores.

- `sim_nao` aceita sim e não com variações de caixa e acento, além de booleanos. Grava `sim` ou `nao`.
- `opcoes` preserva a grafia cadastrada. A comparação aceita variações de caixa e acento, distinguindo alternativas como “Sofá” e “Sofa”.
- `texto` guarda até 200 caracteres. A análise do valor inteiro, antes do corte, descarta respostas com e-mail ou sequência de pelo menos 8 dígitos, mesmo separados por pontos, espaços, traços ou parênteses.

Um ID desconhecido ou inativo ou um valor inválido descarta apenas aquela resposta. A conversa continua válida. O POST inclui `respostasIgnoradas` somente se alguma conversa do lote trouxe o campo `respostas`. A contagem pode ser zero. JSON ilegível conta como uma ignorada. Se o valor de `respostas` vier como texto, o limite é de 20.000 caracteres. Acima disso, é tratado como ilegível.

## O que fica guardado (LGPD)

- Nunca o telefone inteiro: só um hash com sal da empresa (para contar pessoas) e os 4 últimos dígitos (para exibir `…1234`).
- Nunca o texto das mensagens: ficam as contagens, o motivo, o resumo e as respostas validadas. Ao vencer a retenção ou apagar um contato, as respostas das conversas removidas também são apagadas.
- Conversas vencidas (retenção da empresa) são apagadas nos envios seguintes.
- Pedido de exclusão: aba MIA > **Apagar dados de um contato** (Gestor ou ADM), ou `POST .../mia/contatos/apagar {"contato":"+55..."}`.
- Excluir a empresa apaga a MIA junto. O ambiente de teste não recebe dados da MIA ao espelhar a produção.

## Quando chegaram os últimos dados

`GET /empresas/{id}/mia/resumo` devolve também `ultimaRecebidaEm`: texto ISO com a atualização mais recente entre todas as conversas da empresa, ou `null` se não houver nenhuma. Ela não depende do período nem do canal escolhidos, e reenviar o mesmo id avança a data. Quem já vê o resumo vê o campo, inclusive a Equipe. A tela mostra "Últimos dados recebidos em DD/MM/AAAA HH:MM" ao lado de "Última atualização", que é só quando o painel foi buscar. Sem data, o texto some. Com data e nenhuma conversa no período, a tela diz "Nenhuma conversa neste período."

## Quem vê o quê

| Camada | Pode |
|---|---|
| ADM | ligar e desligar a MIA, configurar retenção e Vigia e usar os recursos do Gestor. Não inicia nem encerra rodadas pela API |
| Gestor | consultar e configurar o Vigia, gerenciar parâmetros, ler respostas e conversas, ver números, criar e concluir ações e apagar contato. Não inicia nem encerra rodadas pela API |
| Equipe | números, rankings, gráficos e contagens de respostas (sem acesso ao Vigia, textos das respostas, conversas, resumos nem ações) |
| Chave da empresa | enviar conversas, ler os parâmetros ativos com a instrução e iniciar e encerrar rodadas do Vigia. Não consulta nem altera a configuração |

## Limites desta versão

- Só SQLite, memória e D1 (Worker). No Postgres as rotas respondem 501.
- Classificar desfecho e motivo é tarefa do fluxo/IA do ChatFlow.
