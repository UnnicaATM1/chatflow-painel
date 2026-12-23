# MIA: como a conversa chegar ao painel em cerca de 20 minutos sem o cliente perder o agente

Estudo somente leitura (TASK-024, setor Teste e conexões API). Nada foi criado, editado, executado nem publicado no canal. Não li o valor da variável `one_chave` e não abri o conteúdo de nenhuma conversa de cliente.

Canal estudado: `f321777`, workspace 119255 (Unnica Flow).

## 1. O que foi lido (confirmado)

| Item | O que está lá |
|---|---|
| Fluxo vivo `ONE - Conversa (#one)` (`f321777s5215545`) | Início, GET `/empresas/{id}/contexto`, bloco do agente `Nico ONE` (`f321777n453400733`) e nada depois dele (`next_node_ns` vazio). |
| Bloco do agente | `idle_minutes: 1440` (24 h), `input_complete_timeout: 5`, agente `f321777ag174143`, modelo gpt-5.4. |
| Falha do ONE (rotas 0, 4 e 5 do GET) | Mensagem "ONE indisponível", depois um bloco de pergunta `silent_input` (espera 30 min) e volta ao GET. |
| Entrada | Palavra-chave `hot` ativa `#one,#park` (começa com), que dispara o fluxo `#one`. As outras duas (`PARK` e `ONE - teste`) estão inativas. Há também `#SAIR`, que limpa o histórico (`clear_all_value` e `ai_messages` vazio). A resposta padrão do canal é vazia: não aciona nenhum fluxo. |
| Gatilho existente | Só um: `message_sent_by_agent` ("Memória IA - msg do atendente"), que grava a fala do atendente humano em `ai_messages` com o prefixo `[AGENTE]`. |
| Fluxo de envio em rascunho `MIA - Enviar conversa ao painel` (`f321777s5285977`, status `editing`) | Lê `ai_messages`, só segue se houver mensagem nova do cliente, classifica com IA (`ai_task`), monta o JSON, faz POST `/empresas/{id}/mia/conversas` e, só com 2xx, grava até onde já enviou e apaga os temporários. Nenhum gatilho, palavra-chave ou bloco chama esse fluxo ainda. |
| Ferramentas de leitura disponíveis | `contact_list` (filtros por "última interação nas últimas 24 h", sem filtro de 20 minutos) e `contact_message_list` (mensagens de um contato, com `start_time`, `end_time` e `include_bot`). `channel_conversation_list` só traz conversas **encerradas**, com métricas e sem o texto. |

Por que hoje o cliente perde o agente se o tempo cair: ao fim do bloco do agente o fluxo termina. Depois disso, uma mensagem do cliente não casa com nenhuma palavra-chave e a resposta padrão é vazia. Só `#one` ou `#park` traz o agente de volta. É isso que o prazo de 24 h evita hoje.

## 2. Achados no rascunho que valem para qualquer opção

1. **Identificador instável (confirmado nos dois fluxos lidos).** O `id` da conversa é `usuario-` mais o início, e o início vem da variável `f321777v19905199`. Nos fluxos lidos nada grava essa variável, e o passo final ainda a apaga. Vazia, o início vira o instante do envio e cada envio gera um `id` novo. No painel isso seria uma conversa nova a cada 20 minutos, e não a mesma conversa com a data avançando. Hipótese: a variável pode ser preenchida em outro lugar que não li. Precisa ser conferida antes de ligar qualquer envio periódico.
2. **Marca do que já foi enviado.** O rascunho compara o começo da memória com a marca guardada. Se a memória for trocada por um resumo, a comparação falha, `desde` volta a 0 e o resumo inteiro é tratado como novo. O próprio código prevê isso (`ehResumo`), mas o resumo seria reenviado como mensagem do cliente: risco de texto repetido no painel. A observação no código ("ao sair do agente, o canal troca a memória por um resumo") é do autor do fluxo. Não confirmei no produto.
3. **Número de mensagens.** `mensagens` conta só o trecho novo, então o total da conversa no painel dependeria do painel somar.

## 3. Opção (a): inatividade de 20 minutos com retorno automático ao agente

**Passos**
1. Mudar `idle_minutes` de 1440 para 20 no bloco do agente.
2. Colocar blocos depois do agente: chamar o envio da MIA e esperar a próxima mensagem do cliente (pergunta `silent_input` com prazo longo, no mesmo molde do laço de falha que já existe).
3. Ao chegar mensagem, voltar ao GET de contexto e ao bloco do agente.

**Riscos**
- **Mensagem engolida (hipótese forte).** O `silent_input` guarda a resposta numa variável e não a entrega ao agente. A mensagem que acordou o laço pode não ser respondida. O bloco do agente tem o campo `custom_input_text`, que poderia receber essa variável. Precisa ser testado.
- **Perda de contexto.** Sair do agente troca a memória por um resumo (segundo o comentário do fluxo). O agente volta sem as falas literais, e a regra "se já existe uma resposta sua no histórico, não cumprimente" pode falhar: ele poderia se apresentar de novo no meio de uma reserva.
- **Laço.** Voltar ao agente passa de novo pelo GET de contexto. Se o ONE estiver fora, cai no laço de falha de 30 minutos. Isso já existe e é aceitável, mas cada reentrada gasta uma chamada.
- **Mensagem repetida.** Item 2 da seção anterior.
- **Custo.** Uma chamada de classificação de IA e um GET a mais a cada janela de 20 minutos de cada conversa ativa. O prazo curto também abre mais sessões do agente por conversa.
- **Mexe no fluxo vivo que atende todos os clientes**, e qualquer erro de ligação deixa o cliente sem resposta (o caso exato que se quer evitar).

**O que muda no fluxo vivo:** o bloco do agente (tempo), mais três a quatro blocos novos depois dele, mais a publicação. Não pode ser feito em silêncio.

**Como testar sem afetar clientes:** copiar o fluxo `#one` para um sub-fluxo de teste com palavra-chave própria (por exemplo `#teste20`), com `idle_minutes` curto (2 a 3 minutos), e usar um contato de teste marcado como testador (`contact_tester_set`) ou `sandbox_message_send`. Verificar: (1) a mensagem que acorda o laço é respondida; (2) o agente não se reapresenta; (3) o POST sai uma vez por janela; (4) a falha do ONE não gera laço infinito. Só depois mexer no fluxo vivo.

## 4. Opção (b): leitura periódica pela API, sem encerrar a sessão

**Passos**
1. Um agendador do lado do painel (cron do Worker, a cada 20 minutos) usa credencial da API do canal, guardada como segredo do ambiente e nunca em arquivo.
2. Lista os contatos com interação recente (`contact_list` só filtra "últimas 24 h"; o corte de 20 minutos tem que ser feito no painel, pela hora da última mensagem).
3. Para cada contato com atividade, lê as mensagens da janela com `contact_message_list` (`start_time` e `end_time`, `include_bot=1`) e monta a conversa.
4. Grava no mesmo `POST /mia/conversas`. O `id` da conversa fica sob controle do painel (por exemplo, contato mais início da sessão), o que resolve o item 1 da seção 2 sem depender de variável do canal.

**Riscos**
- **Cliente não perde o agente (confirmado por desenho):** o fluxo do agente e o bloco `idle_minutes: 1440` não são tocados.
- **Credencial:** é preciso uma chave da API do NicoChat acessível ao Worker (hipótese: a API pública tem os mesmos recursos que as ferramentas usadas aqui; não testei a API REST). Segredo só no ambiente.
- **Custo e limite de chamadas:** uma leitura por contato ativo por janela. Com poucos contatos por empresa é pequeno, mas há limite de taxa da API (não confirmado) e o painel precisa de uma credencial por workspace.
- **Classificação (desfecho, resumo, motivo):** hoje é feita por IA dentro do fluxo. Pela API o painel teria que classificar sozinho ou deixar sem classificação nas primeiras versões.
- **Dados pessoais:** a API devolve texto e telefone reais. O limpador do rascunho (corta e-mail e telefone do texto) teria que ser reproduzido no painel antes de gravar.
- **Mensagem repetida:** se a mesma janela for lida duas vezes. Resolve com id de mensagem e com a regra do painel de "reenviar o mesmo id avança a data".
- **Laço:** não há; o painel só lê.

**O que muda no fluxo vivo:** nada.

**Como testar sem afetar clientes:** só leitura. Com um contato de teste, rodar a leitura e conferir o JSON montado, sem gravar no painel (modo de ensaio), depois gravar numa empresa de teste do staging.

## 5. Opção (c) para registrar, não recomendada ainda: agendar o envio de dentro do fluxo

Usar a ação `schedule_flow` no início do fluxo `#one` para disparar o `MIA - Enviar conversa ao painel` 20 minutos depois, sem esperar o agente sair. Hipótese: disparar outro fluxo para o mesmo contato pode tirá-lo do bloco do agente (um contato só executa um fluxo por vez). Se isso acontecer, é exatamente o efeito de perder o agente. Não confirmei. Só vale testar na cópia de teste da seção 3. Se funcionar, é a opção que mais combina com o fluxo já feito, e a opção (a) deixaria de ser necessária.

## 6. Recomendação

**Seguir com a (b) como caminho principal e deixar a (a) como plano B.**

1. A (b) é a única que cumpre o pedido sem encostar no fluxo que atende clientes reais. O risco que se quer evitar (o cliente falar e ninguém responder) simplesmente não existe nela.
2. A (a) depende de três suposições que ainda não confirmei e que quebram o atendimento se estiverem erradas: a mensagem que acorda o laço ser entregue ao agente, o resumo de memória não fazer o agente se reapresentar, e a entrada voltar sem a palavra-chave.
3. O custo da (b) é de desenvolvimento do nosso lado (agendador e credencial no painel), e não de risco em produção.

**Confirmado:** estrutura do fluxo vivo e do rascunho, `idle_minutes` 1440, ausência de fluxo após o agente, gatilho único, palavras-chave ativas, e que o rascunho não está ligado a nada.

**Hipótese (não testado):** que a API pública entregue as mesmas leituras das ferramentas usadas aqui; limite de taxa; que a variável do início seja preenchida em algum lugar; troca da memória por resumo na saída do agente; efeito de `schedule_flow` sobre o agente; entrega da mensagem pelo `silent_input` ao agente.

## 7. Próximos passos sugeridos (decisão do Arquiteto e do João)

1. Conferir, só leitura, onde nasce `f321777v19905199`. Se ninguém grava, o id é instável em qualquer opção.
2. Decidir se o painel pode guardar uma chave da API do NicoChat por workspace. Sem isso, a (b) não anda.
3. Se a (b) for aprovada: montar o agendador no painel, testar em staging com contato de teste, antes de apontar para um canal real.
4. Se preferirem a (a) ou a (c): criar a cópia de teste do fluxo (`#teste20`) com ok do João antes de qualquer alteração. Nada disso foi feito neste estudo.
5. Depois da integração, a pedido do Arquiteto: conferir o staging com o roteiro da tela. Sem login de ADM, isso fica declarado como não verificado.

## 8. O que não foi feito

- Nada foi criado, editado, executado ou publicado no canal. Não chamei ferramentas de escrita nem de teste (`channel_sub_flow_*` de escrita, `sandbox_*`, `contact_*` de alteração).
- Não li mensagens de contatos e não li o valor de `one_chave`.
- Não testei a API REST do NicoChat nem o limite de chamadas.
- Não conferi o staging com o roteiro da tela (depende da integração e de login de ADM).

## 9. Validação do Arquiteto

- **Achado 1 da seção 2, esclarecido:** `f321777v19905199` é `mia_inicio`. Está sem gravação porque o rascunho ainda não foi ligado: a ligação prevista grava o início na entrada de `f321777s5215545`. É passo obrigatório da ligação. Sem ele, o início fica igual ao fim e um reenvio após falha viraria outra conversa.
- **Um envio por saída do agente é intencional:** cada envio leva só o trecho novo. Na opção (a), um cliente que volta depois de 20 minutos aparece como outra conversa no painel.
- **Troca da memória por resumo na saída do agente:** observada pelo Arquiteto em teste com contato falso, já apagado. Deixa de ser hipótese.
- **Opção (b):** segue como recomendação, condicionada a confirmar a API pública (TASK-025) e ao ok do João para guardar a chave.
