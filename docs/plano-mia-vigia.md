# MIA Vigia: leitura geral a cada 20 minutos, com horário configurável

Pedido do João (23/12/2026): um fluxo chamado MIA Vigia lê todas as conversas a cada 20 minutos, só o que chegou desde a última leitura, e para fora de um horário configurável. Exemplo dele: começa às 16h e termina às 2h da manhã.

## Desenho

Um contato técnico no ChatFlow roda o fluxo "MIA Vigia", que se reagenda. O fluxo pergunta ao painel se deve ler, lista os contatos ativos, analisa com a IA quem tem mensagem nova, envia a `POST /mia/conversas` e avisa o fim. Nenhum cliente entra nesse fluxo e o fluxo de atendimento não muda. O painel calcula todo o horário no fuso da empresa.

## Configuração (ADM e Gestor)

`GET` e `PUT /empresas/{id}/mia/vigia`

`{ ativo, inicio: "16:00", fim: "02:00", dias: [1..7], intervaloMin: 20 }`

- Padrão sem registro: desligado, 16:00 às 02:00, todos os dias, 20 min.
- `inicio` e `fim` em `HH:MM`. `fim` menor que `inicio` atravessa a meia-noite. Iguais: 400 ("O início e o fim não podem ser iguais").
- `dias`: 1 = segunda a 7 = domingo, sem repetição, ao menos um. Vale o dia em que a janela ABRE: sexta das 16h às 2h inclui a madrugada de sábado.
- `intervaloMin`: 20, 30 ou 60.
- O `GET` traz também `ultimaLeituraEm` (última rodada concluída com sucesso ou null) e `proximaLeituraEm` (ou null), em ISO.
- `PUT` de ADM ou Gestor; Equipe 403; chave `k1_` 403 nos dois. Auditoria `mia_vigia_alterado` (antes e depois), só quando muda.

## Rodada (só a chave `k1_` da empresa, usada pelo fluxo)

`POST /empresas/{id}/mia/vigia/rodada`, corpo `{}`. Resposta 200:

`{ executar, reagendar, rodada, desde, desdeUnix, ate, proximaEm, proximaLocal, instrucao }`

- `proximaEm` em ISO e `proximaLocal` em `AAAA-MM-DD HH:MM:SS` no fuso da empresa. `desdeUnix` em segundos. `instrucao` é a mesma de `/mia/parametros`.
- Dentro da janela e ligado: `executar: true`, `rodada` nova (código aleatório) e `proximaEm` = agora + intervalo. Se isso passar do fim, `proximaEm` = fim (leitura final). A rodada chamada até 5 min depois do fim ainda executa; a seguinte é a próxima abertura.
- Fora da janela ou desligado: `executar: false`, `reagendar: true`, `proximaEm` = próxima abertura. Assim há um só agendamento parado e nada dispara fora do horário.
- Trava: chamada mais de 60 s antes da `proximaEm` guardada = segunda cadeia. Resposta `executar: false, reagendar: false`, sem gravar nada. Salvar a configuração limpa a `proximaEm` guardada.
- `desde` = fim da última leitura concluída. Primeira vez: agora menos o intervalo. Nunca mais de 24 horas atrás. O que chegou fora do horário é lido na abertura.
- Duas chamadas ao mesmo tempo: só uma recebe `executar: true` (gravação condicional no banco).

`POST /empresas/{id}/mia/vigia/fim`, corpo `{ rodada, ok }`

- `ok: true` com a rodada atual: avança a leitura para o `ate` daquela rodada e grava `ultimaLeituraEm`. `ok: false`: não avança; a próxima relê.
- Rodada desconhecida ou velha: 409, sem gravar.

MIA desligada na empresa: 404 em todas, como nas demais rotas.

## Tela (Ajustes da MIA, ADM e Gestor)

Bloco "Leitura automática das conversas": ligado/desligado, "Começa às", "Termina às" (com "do dia seguinte" quando atravessa), dias da semana, intervalo, última e próxima leitura. Aviso: "Mudanças de horário valem a partir da próxima leitura." Nunca escrever "NicoChat".

## Banco (migração 0013, só tabela nova)

`mia_vigia`: `empresa_id` (chave, cascata), configuração, `proxima_em`, `rodada`, `rodada_ate`, `lido_ate`, `ultima_ok_em`. Memória, SQLite e D1.

## Fora desta entrega

Fluxo no ChatFlow (T00). A busca direta (`/mia/buscar`) e o Vigia não podem ficar ligados na mesma empresa, porque contam em dobro: com o Vigia ativo, `/mia/buscar` responde 409.

## Revisão 1 (lacunas apontadas pelo T003)

1. Repetir o `fim` da mesma rodada já concluída com `ok: true`: 200, sem mudar nada. Rodada desconhecida ou substituída: 409.
2. `ultimaLeituraEm` é o instante em que chegou o `fim` com sucesso. O `desde` da rodada seguinte usa o `ate` da rodada concluída.
3. Só uma alteração real da configuração limpa a `proximaEm` guardada. `PUT` idêntico não muda nada e não audita.
4. Desligado, mesmo dentro do horário: `proximaEm` é a próxima abertura (às 20h, amanhã às 16h).

## Revisão 2 (prova no ChatFlow, 23/12/2026)

- Agendar por data numa variável dá erro na plataforma. A resposta da rodada ganha `esperaMin`: minutos inteiros até `proximaEm`, arredondados para cima, mínimo 1 (texto, ex. `"20"`), e o fluxo usa esse valor.
- `/mia/estado` devolve `buscaLigada: false` com o Vigia ativo (proposta do T004, aceita).
- A tela avisa: ligar ou antecipar o horário só vale na próxima leitura marcada.

## Revisão 3 (prova publicada no ChatFlow, 24/12/2026)

- Publicado, o fluxo se reagenda sozinho com minutos FIXOS: marcado 1 min, acordou em 88 s, rodou de novo e parou no limite. Em rascunho não acorda.
- Com os minutos numa variável (`{{var}}`) não acordou em 3 min e não registrou erro (uma tentativa). Não usar.
- Por isso o fluxo guarda a hora da próxima leitura e dorme em passos fixos (60, 30, 20, 10, 5 ou 1 min), sempre o maior que cabe. Ao acordar antes da hora, só dorme de novo, SEM chamar a rodada: chamada adiantada é tratada como segunda cadeia e recebe `reagendar: false`.
- Cada despertar atrasa até uns 30 s, então o intervalo real fica um pouco acima do configurado.

## Revisão 4 (fluxo montado no canal do Park Foz, 24/12/2026)

- Em RASCUNHO no canal `f321777`: "MIA Vigia" (`f321777s5290613`), "MIA Vigia - conversa" (`f321777s5290611`) e a tarefa de IA `f321777at1070021`. Código em `chatflow/mia-vigia/`; `gerar.mjs` monta a definição. Depois de criar, trocar o destino dos 6 blocos "Acordar em N min" para o próprio fluxo.
- Limites do ChatFlow por execução: 30 blocos seguidos e 80 pontos (ações pesam). Por isso várias ações por bloco, 2 conversas na primeira leitura e 3 por continuação, a cada 1 min até esvaziar a fila. Ritmo de umas 40 conversas a cada 20 min; o excedente espera na fila (até 140; acima disso relê).
- O `fim` é enviado quando a lista de contatos fecha, antes de ler as conversas: a fila fica guardada no contato técnico e continua sozinha.
- Variável vazia volta como lista (`[]`), não como objeto; usar o tipo JSON (o Long JSON não gravou). Chaves nos blocos pelo código da variável: pelo nome não são trocadas pelo valor.
- Corrige a Revisão 3: em rascunho o fluxo TAMBÉM acorda, se o contato for de teste.
- Provado com contato falso e dados inventados: análise da IA, respostas às perguntas, laço, continuação automática, segunda cadeia parada e lista de 8 páginas. NÃO provado: gravação aceita pelo painel, leitura real de contatos e mensagens (faltam as chaves) e uma noite inteira.
- Trava: `mia_vigia_contatos` = `ninguem` (ninguém), um código de contato (só ele) ou `todos` (clientes reais, só com ok do João).
- Falhas: se o painel não aceitar o envio (fora do ar, chave recusada), a conversa não gasta tentativa e a fila pausa até a próxima rodada. Três falhas seguidas de qualquer tipo também pausam. Conversa recusada pelo conteúdo, ou sem análise da IA, sai após 3 tentativas.

### Roteiro do teste com as chaves

1. Primeiro as chaves e a leitura ligada, com horário que cubra o teste. Só depois iniciar o fluxo: com o Vigia desligado ele dorme até a próxima abertura.
2. São dois contatos falsos: um roda o fluxo (é ignorado na lista) e outro tem a conversa. `mia_vigia_contatos` recebe o código do segundo. Confirmar que ele aparece na lista de contatos da API; fila vazia não prova nada.
3. Para repetir antes da próxima leitura, mudar de verdade a configuração do horário. Salvar igual não libera a vez, e o fluxo para com `reagendar: false`, o que não é defeito.
