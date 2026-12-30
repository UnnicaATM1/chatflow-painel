# 🔄 Handoff de Turno — ChatFlow Painel
> Última atualização: 2026-12-29 — por: Claude Code

## 📊 Status

<!-- STATUS_START -->
design-system: 65%
telas-referencia: 100%
frontend: 88%
backend: 96%
planejamento-tela-01: 100%
api-rust: 97%
worker-sites: 97%
usuarios-camadas: 92%
cardapio-link: 85%
reversa-docs: 90%
mia-analise: 95%
geral: 85%
<!-- STATUS_END -->

Regras deste bloco, sempre seguir:
- Uma linha por área/módulo relevante do projeto (adicione ou remova linhas
  conforme as pastas reais do projeto — não force áreas que não existem).
- Formato fixo: `nome-da-area: numero%` — sem texto extra na linha, para
  permitir leitura automática por ferramentas externas.
- `geral` é sempre a última linha e reflete o progresso real do projeto como
  um todo, não uma média simples das áreas.
- Atualize os percentuais toda vez que uma pendência relevante for concluída
  ou criada — nunca deixe desatualizado por mais de uma sessão de trabalho.

## 📍 Onde paramos

MIA (feature 008) publicada em produção em 22/12/2026: versão 0.3.1, commit `6fa849b`, migrações 0009 e 0010 aplicadas no D1 `chatflow-prod`. O ADM liga por empresa em Configuração > Recursos desta empresa. A Park Foz (`empresa_1`) já está com a MIA ligada.
Envio das conversas montado em RASCUNHO no canal `f321777`: fluxo `f321777s5285977` "MIA - Enviar conversa ao painel" e tarefa de IA `f321777at1068143`. Testado em 23/12/2026 com contato falso: 5 envios aceitos em produção, desfecho e motivo certos, sem reenvio quando não há mensagem nova. Não publicado nem ligado ao fluxo de conversa `f321777s5215545`.
No staging desde 23/12/2026, aba MIA: com a chave cadastrada, "Atualizar" busca as conversas novas na hora (ADM e Gestor) e repete sozinha a cada 20 minutos com a tela aberta. Sem chave, só recarrega os números. Contato apagado não volta na busca (migração `0011_mia_apagados`, só tabela nova). Falta produção e falta provar com conversas reais. Também no staging: correções de tela da TASK-031 e mesa bloqueada identificada no Mapa (TASK-033). 546 testes e 21 casos de tela no Chrome, com dados falsos, passaram.
Perguntas por empresa no staging (23/12/2026): na aba MIA, ADM e Gestor escrevem até 10 perguntas; o painel entrega o texto pronto ao fluxo e mostra as respostas (migração `0012_mia_parametros`, só tabelas novas). A Equipe deixou de ver controles do Gestor na aba MIA; em produção (0.3.1) esse defeito continua até a próxima publicação.
Horário do MIA Vigia no staging (23/12/2026): em Ajustes da MIA, ADM e Gestor ligam a leitura automática e escolhem dias, intervalo e horário (padrão 16h às 2h). Migração `0013_mia_vigia`, só tabela nova. Fluxo montado em RASCUNHO no canal `f321777` em 24/12/2026: "MIA Vigia" (`f321777s5290613`) e "MIA Vigia - conversa" (`f321777s5290611`), código em `chatflow/mia-vigia/`. Provado só com dados inventados; faltam as chaves, o teste com o painel e o ok do João para publicar (Revisão 4 do plano). 776 testes JS.
No staging desde 29/12/2026 (`a2c2b9e`, sem migração nova): o Vigia não perde mais conversas com a IA ou a plataforma fora do ar, com a fila cheia ou com mais de 800 contatos (TASK-044, já no rascunho do canal); "Atualizar" relê a leitura automática (TASK-046); empresas excluídas voltam a aparecer no Histórico (TASK-047); guia do ADM em `docs/tutoriais/adm-ligar-mia-vigia.md`; ensaio da subida da produção em `docs/ensaio-producao-0.3.2.md`. O fluxo corrigido rodou no canal em 29/12/2026 com contato falso (já apagado): sem chave na Empresa 1 do staging, o painel recusou e ele agendou nova tentativa em 20 minutos. Leitura e envio reais seguem sem prova, à espera das duas chaves.
Senha única entre teste e produção (TASK-048, 29/12/2026): só no teste, `src/senha-producao.js` confere a senha na produção quando a cópia local não bate e atualiza a cópia; o campo do nome saiu da tela de teste. A senha antiga vale no teste até a nova ser usada lá uma vez. Conta que só existe na produção não é criada no teste. Rust não tem essa conferência.
Guia visual para usuários em `docs/guia-visual/index.html` (6 telas e 4 vídeos, dados falsos; refazer com `scripts/gerar-guia-visual.mjs`). Só enviar a clientes depois do fluxo do Vigia no ar e da versão nova em produção. No staging `80a42af`, a linha técnica da aba Conhecimento aparece só para o ADM (TASK-041).
Os textos da tela dizem ChatFlow; o nome NicoChat fica só no código interno. Passaram os 432 testes JS. Aba MIA não conferida com login real de ADM em produção. Rust e Postgres não têm a MIA (Postgres responde 501). Guia: `docs/mia.md`.

## ✅ Pendências ativas

- [ ] TASK-048, conferência do João: entrar no painel de teste com a senha do oficial, pela tela normal e por dentro do ChatFlow (no teste, a senha da tela normal vale nas duas; na produção ainda são dois cadastros separados: decidir se unifica).
- [ ] Acesso: a rota de contexto de acesso revela se um e-mail existe. Decidir se responde igual nos dois casos.
- [ ] LGPD, decisão do João: apagar um contato limpa só a MIA; nome e contato da reserva continuam no Histórico mesmo depois de excluir a reserva, e não há caminho para apagar.
- [ ] MIA (008): o envio pelo fluxo (`f321777s5285977`, rascunho) volta a ser o caminho principal. Falta ler os parâmetros da empresa, testar no staging e publicar com o ok do João.
- [ ] MIA (008), Vigia: com as chaves preenchidas e a leitura automática ligada na Empresa 1 do staging, testar com contato falso (`mia_vigia_contatos` = código dele). Depois, com ok do João: produção 0.3.2, `mia_url` de produção, `mia_chave` com a MESMA chave que já está em `one_chave` (cada empresa tem uma só `k1_`: gerar outra derruba o atendimento; se for trocar, atualizar os dois campos juntos), publicar os dois fluxos e `mia_vigia_contatos` = `todos`. Se der certo, repetir nas outras empresas.
- [ ] MIA (008), Vigia: no teste real, conferir se o ChatFlow atualiza `last_message_at` a cada mensagem do cliente. Se atrasar mais de 5 minutos, a fala nova fica de fora da leitura (não corrigido, depende da plataforma).
- [ ] MIA (008), Vigia: antes de trocar para `todos`, definir o contato técnico real que roda o fluxo e como ele é iniciado.
- [ ] MIA (008), Vigia no canal `f321777`: o João preenche `mia_chave` e `mia_chave_conversas`. Ao final, apagar pela tela os fluxos "TESTE MIA Vigia" (`f321777s5287769`, `f321777s5287771`, publicados e parados) e os quatro "APAGAR - rascunho antigo MIA Vigia". Variáveis sem uso: `mia_vigia_estado`, `_resposta`, `_conversa`, `_envio`, `_log`, `_proxima`.
- [ ] MIA (008), fase 2: botão "Atualizar" aciona a análise por `send-sub-flow`. Antes, provar com contato falso que o cliente continua com o agente (H1 em `docs/estudo-mia-acionar-analise.md`).
- [ ] MIA (008): a chave `CHATFLOW_CONVERSAS_CHAVES` NÃO deve ser cadastrada por enquanto. Decisão do João (23/12/2026): quem resume e classifica é a IA do fluxo no ChatFlow. Busca direta e fluxo juntos contam em dobro.
- [ ] MIA (008): publicar em produção as perguntas por empresa, o botão "Atualizar", o horário do Vigia, as migrações 0011, 0012 e 0013 e as correções de tela (subir a versão, ex. 0.3.2), só com pedido do João.
- [ ] MIA (008): apagar de `chatflow-prod` as 5 conversas de teste da `empresa_1` (`conversa_id` começa com `f321777u1120603767-`), com o ok do João.
- [ ] MIA (008): o João confere a aba com login de ADM e revisa as 6 premissas em `_reversa_forward/008-mia-modo-inteligente-analise/questions.md`.
- [ ] MIA fase 2: Postgres (precisa liberar `db/postgres/migrations/**`), leitura automática da API do NicoChat, classificação por IA, exportação.
- [ ] Validar no iFrame de teste o formato salvo por empresa e a marcação em uma reserva antiga e outra nova.
- [ ] Validar no navegador o Mapa em datas passadas e futuras, as ações da mesa e a revalidação do painel após recarregar.
- [ ] Reativar a reserva F325E7X7 (R54, 13/12 20:15) na aba Reservas e conferir no Histórico as mudanças de teste (F325E7X7, D27GG6YD).
- [ ] Testar no WhatsApp real do João cancelar e alterar reserva (o sandbox usa telefone falso).
- [ ] Revisar o contraste do tema escuro nas abas Configuração, Conhecimento e Histórico; decidir com o João a tela separada de todas as reservas (feature 006).
- [ ] Renomear as funções antigas do NicoChat para português (`search_company_knowledge`, `check_table_availability`, `book_table`) ajustando as instruções do agente.
- [ ] Decidir: cancelar reserva já cancelada devolve 200 sem efeito; manter ou mudar para 409.
- [ ] Reconciliar a pasta local `C:\Claude Code\DESENVOLVIMENTOS\Chat Flow Painel` (atrás da `origin/main`, com alterações antigas não commitadas): comparar e descartar o que já está em `main` antes de voltar a trabalhar nela; usar worktree enquanto isso.
- [ ] TASK-012 (B2 no staging) e TASK-014 (iFrame do NicoChat) aguardam ações do João (chaves e teste no NicoChat).
- [ ] Refatorar `src/nucleo.js` (842 linhas) e `web/app.js` (cerca de 1600 linhas), terminar a tabela declarativa de rotas JS e Rust (OPP-t8zr) e medir a lentidão do D1.
- [ ] Capacidade real das mesas (hoje 4): alterar para mais pessoas é recusado acima disso. O João informa a capacidade.
- [ ] 003 cardápio por link: o João cadastra `CHATFLOW_B2_KEY_ID`, `CHATFLOW_B2_APP_KEY`, `CHATFLOW_B2_BUCKET`, `CHATFLOW_B2_ENDPOINT` (secrets do Worker, staging primeiro; ver `docs/cardapio-link-b2.md`); depois testar envio real de PDF no staging e o agente do NicoChat mandando o link (o `/contexto` já traz `links`; o fluxo do NicoChat pode precisar de um passo que envie o endereço).
- [ ] 004 tabela completa: conferir no staging com uma tabela longa; texto longo (tipo texto) ainda mostra prévia de 300 caracteres na lista (decisão do João).
- [ ] TASK-011: corrigir a localização da instalação local do Wrangler e revisar a fixação da conta e a cobertura do texto livre. Validar o dry-run remoto com o João após a correção.
- [ ] TASK-010 (ambiente de teste, sem commit): o João define no painel da Cloudflare `CHATFLOW_AMBIENTE=teste` e `CHATFLOW_URL_PRODUCAO` no app de teste, e `CHATFLOW_URL_TESTE` na produção, e inclui a origem do NicoChat em `CHATFLOW_FRAME_ANCESTORS` do teste; conferir no iFrame real, e listar a origem do outro ambiente em `CHATFLOW_CORS_ORIGENS` de cada app para a comparação de versões funcionar.
- [ ] TASK-009 (workspace com várias empresas, JS e Rust prontos, sem commit): o João testa no iFrame do NicoChat (workspace 119255 com 3 empresas) e só então se aplica a migração `0008_workspaces` no banco real (nada foi aplicado no Supabase nem no D1 real); depois de aplicada, criar o workspace 119255 pelo painel (aba Workspaces) ou deixar a migração ligar a empresa que já tem o vínculo. Falta ainda: Mailer real e o domínio do NicoChat em `CHATFLOW_FRAME_ANCESTORS` (TASK-007).
- [ ] TASK-007: o João informa o domínio do NicoChat (`CHATFLOW_FRAME_ANCESTORS`), configura o Mailer real e testa a URL dentro do iFrame; só então aplicar migrações 0006/0007 no banco real (nada foi aplicado no Supabase).
- [ ] Lentidão da API no Sites: cada leitura leva de 1 a 1,8 s (medido em 2026-11-26 em reservas, mapa e estrutura). Medir onde o tempo é gasto no D1 (hipótese não verificada: várias consultas em sequência por pedido) e reduzir.
- [ ] NicoChat, conversa (visto no WhatsApp real em 2026-11-27): (a) data: a correção está no `/contexto` e só vale após publicar; é lida no `#one` e, com sessão de 24 h, pode ficar velha depois da meia-noite; (b) "6 pessoas" guardadas: os parâmetros passaram a `memory: 0`, falta provar em conversa real; (c) saudação repetida: segue em aberto.
- [ ] Reserva pelo chat: nome acima de 80, contato acima de 40 ou observação acima de 300 caracteres dão 400 depois da publicação; o agente diz que não confirmou e ninguém é avisado. Opção: o resultado de falha mostrar o erro para o agente encurtar e tentar uma vez (cuidado: com data válida a nova tentativa grava reserva real).
- [ ] NicoChat, decisão do João: se o agente padrão do canal `f124625` continua sendo o "Unnica ChatFlow" (atende contatos reais) ou se cada empresa terá canal próprio com o ONE como padrão. Avaliar também enviar as mesas com descrição no `/contexto`, para responder sobre locais antes da consulta de disponibilidade.
- [ ] Refactor restante do `src/nucleo.js` (rotas de empresa, agente, reservas e conhecimento ainda dentro de `tratar()`): rodar `/reversa-refactor` de novo no contexto `nucleo-api`.
- [ ] TASK-004: validar login com João no domínio e testar criação, reabertura e limpeza de uma empresa e reserva de homologação.
- [ ] Bloqueante antes de clientes reais ou do NicoChat: rotacionar `CHATFLOW_TOKEN_CLIENTE`, `CHATFLOW_TOKEN_INTEGRACAO` e `CHATFLOW_ADMIN_SENHA` para valores fortes e distintos. Com a mesma senha, a credencial da equipe também pode confirmar a exclusão de empresas.
- [ ] Homologar HTTPS, proxy, volume SQLite, encerramento e recuperação após kill -9 em contêiner e restauração conjunta do banco e dos anexos conforme `docs/publicacao-producao.md`
- [ ] Definir com o João o objetivo do projeto (app novo, protótipo ou só o design system) e a stack
- [ ] Conferir tipografia e espaçamento do design system com o front-end real (valores são leituras visuais dos prints)
- [ ] Validar o plano da tela 01, os breakpoints propostos e as referências ausentes de conversa preenchida, histórico móvel e apagamentos
- [ ] Após definir stack e escopo, implementar o estado vazio desktop/celular da tela 01 usando `docs/plano-01-atendimento-conversas.md`

- [ ] Combinar com a equipe de integração o contrato final da API e a emissão/rotação dos tokens
- [ ] Revisar premissas 🟡 de `_reversa_sdd/prd.md` (duração 90 min, métricas, LGPD)

- [ ] Homologar no painel A&B/Atendimento as rotas de gestão de ambientes e mesas e de exclusão definitiva, incluindo 409 com os códigos de reserva ativos
- [ ] Front A&B/Atendimento: validar modo escuro e layout móvel

- [ ] Usuários no site: confirmar com o João se os usuários de cada empresa já foram criados e, com `CHATFLOW_TOKEN_INTEGRACAO` forte, deixar os tokens do env só como acesso de emergência. Eventos feitos por token do env ainda usam o rótulo `X-Operador`.
- [ ] Usuários: limite de tentativas de login é em memória por isolate (tabela `login_falhas` no D1 não foi feita) e não há recuperação de senha por e-mail; no Rust os usuários ficam só em memória

- [ ] Configurar HTTPS e chaves de API por empresa no deploy, com o token global de chat desativado
- [ ] Exclusão de empresa: trocar a senha do administrador por algo forte (a atual tem 6 caracteres; o bloqueio de 5 erros / 15 min mitiga, mas é fraca) e, quando houver contas, trocar a senha única por login real de administrador; avaliar "restaurar empresa excluída" a partir do instantâneo gravado no histórico

- [ ] LGPD: a reserva também guarda a observação, que pode trazer dado de saúde (alergia, acessibilidade) e é copiada no histórico. A reserva agora guarda nome e contato do cliente (e o histórico copia esses dados): definir prazo de retenção, base legal e como apagar a pedido do titular antes de usar com clientes reais
- [ ] Busca no conhecimento é por palavras (sem IA): se o catálogo crescer ou as perguntas fugirem das palavras cadastradas, avaliar busca semântica
- [ ] Base de conhecimento: separar os arquivos no R2 para o D1 e extrair texto de PDF, Word e Excel

- [ ] NicoChat, PARK FOZ, próximos testes: pergunta em espanhol; envio de link depois de preencher os marcadores no site; data atual (`data_hora_atual` sem valor); busca no conhecimento (depois de cadastrar itens); mesas só se a empresa passar a usar reservas. Observado: o agente escreveu "R$ 25 por dia" no estacionamento, e o site diz "por carro". Conferir se o mapeamento `$` para `one_ctx` pode ser removido. Na tela, apagar os 4 "Fluxos de Função" antigos e `ONE TESTE - leitura de variaveis (temporario)` da pasta ONE (superados; o MCP não apaga fluxo)
- [ ] NicoChat com várias empresas. DECIDIDO pelo João em 2026-11-26: o padrão é a opção A (um canal por empresa, mesmo fluxo, cada canal com seu `one_empresa` e `one_chave`). A opção B (um canal) fica como alternativa para cliente multissetor: bloco de intenção no fluxo identifica o assunto e aciona o agente do setor; prever troca de setor no meio da conversa, recarregando o contexto, e GET e functions usando o par id/chave do setor. A definir: se cada setor é uma empresa no site (id e chave próprios) ou uma divisão dentro da empresa (não existe hoje). Não usar token de integração no NicoChat. Confirmar os ids na aba API
- [ ] TAREFA NA FILA (pedido do João em 2026-11-26; planejar antes de codar): **Workspaces no painel do site**, mantendo o mesmo painel e a estrutura de empresas.
  - Hierarquia: workspace (um por cliente) com uma ou várias empresas; cada empresa mantém agente, reservas, conhecimento e chave próprios.
  - O superadmin adiciona quantas workspaces precisar e dá nome a cada uma.
  - Logo de cada workspace definida nas Configurações.
  - Sugestões a confirmar: admin e equipe só enxergam a própria workspace (isolamento testado na API, em JS e Rust); migrar as empresas atuais sem perder dados nem chaves; logo só PNG, JPG ou WebP, com limite de tamanho e sem SVG, guardada no R2.
  - A definir: quem troca a logo (só superadmin ou também o admin); se a logo do cliente aparece ao lado ou no lugar da logo ChatFlow; se um usuário pode acessar mais de uma workspace.
- [ ] TAREFA NA FILA (pedido do João em 2026-11-26; começar só depois dos testes de comunicação com o NicoChat): **Bloqueio de reservas**, valendo para todas as camadas (equipe, admin e superadmin).
  - Na aba Configuração, opções para bloquear reservas: por 1h; hoje; até as xx:xx; ou data personalizada (ao escolher a data, abrir também o campo "até qual horário").
  - O menu de opções deve ser personalizável conforme o negócio e as regras de reserva de cada empresa.
  - O bloqueio deve refletir no mapa de mesas, mudando a cor para vermelho.
  - No menu que abre à direita ao clicar na mesa (onde já ficam as informações), incluir um campo de texto para descrição/observação.
  - Sugestões a confirmar (não vieram no pedido): o bloqueio também valer na API (disponibilidade e criação de reserva, para o agente do NicoChat não oferecer mesa bloqueada), permitir desbloquear antes do prazo, registrar no Histórico e manter JS e Rust paritários.
  - A definir antes de implementar: o bloqueio vale para a empresa toda, por ambiente e/ou por mesa.


- [ ] Medir a vazão do D1 sob contenção da revisão global e acompanhar as lacunas documentadas em `docs/atomicidade.md`.

- [ ] Rust (decisão do João: o ONE deve ser todo em Rust; a stack em Node foi escolha minha sem confirmar, o projeto não tinha stack definida): TASK-007 com o T01, fase 1 = só a API em `rust/` (crates one-core, one-store, one-node), guiada por `docs/migracao-rust.md`. Premissas assumidas porque o João não respondeu ao escopo: painel em Rust (Leptos/Dioxus) só na fase 2 com OK dele; o JavaScript atual segue intocado e rodando o teste do NicoChat; a versão Rust só substitui quando passar nos testes de contrato HTTP (os 51 testes de `tests/` viram independentes da implementação). Confirmar com o João: alcance (API só ou API e painel), e se o destino final é o Worker do Sites (workers-rs)

- [ ] Rust: decidir com o João se o binário Rust passa a ser a API do teste com o NicoChat (hoje só o JavaScript roda). Fase 2 (painel em Rust, WebAssembly com Leptos ou Dioxus) muda o design system e só começa com o OK do João. Depois: adaptador Worker (`workers-rs`), D1/R2 no `one-store`, e desligar o JavaScript. Falta um teste de carga de verdade e de longa duração no binário Rust.

- [ ] Definir validade e teto de idempotência para o uso do NicoChat e planejar limpeza periódica no D1

## 🧠 Aprendizados importantes

- Ao sair do bloco do agente, o canal troca `ai_messages` por um resumo único e acumulado ("- **User**: ..."). O envio da MIA guarda o já analisado em `mia_anterior` e a IA separa a parte nova; nesse caso `mensagens` vai 0.
- Variável JSON do canal com texto simples dentro é lida como vazia em `js_function`: lista devolvida por tarefa de IA vai em variável de texto (`mia_palavras`).
- Marca: nenhum texto visível no painel usa NicoChat, sempre ChatFlow (decisão do João, 22/12/2026). No código interno pode ficar.

- A 0009 guarda o instante da marcação com o deslocamento do fuso original. Reservas anteriores mantêm criadaEm nulo.

- O campo criadaEm de reservas já inclui o deslocamento do negócio. Exibir sua hora original e manter os valores de API em ISO.

- A autenticação lê sessão, identidade e empresas permitidas numa instrução. O Postgres só mantém sessões de workspace.

- O filtro de sobreposição usa inicio < fimJanela e fim > inicioJanela, preservando a ordem de criação.

- TASK-016 reduz a resposta de /reservas após a leitura do repositório. Os links imutáveis de vendor e bundle usam os 12 primeiros dígitos do SHA-256 com LF.
- Espelho D1: o dump SQL inclui o esquema. Para recuperar no mesmo banco de staging, use Time Travel; para importar o arquivo, use um D1 vazio de recuperação.

- Permissões: toda decisão de camada vive em `src/permissoes.js` e `rust/one-core/src/permissoes.rs` (mudou um, mude o outro e rode o diferencial) (`podeFazer(papel, 'ação')`); não escreva `papel === 'equipe'` nem listas de papéis no núcleo. Módulos novos de rotas ficam em `src/` (não em subpasta) para o teste "núcleo sem Node" varrer o arquivo.

- Usuários: token de sessão `s1_…` (só o hash fica guardado), PBKDF2-SHA256 100000 iterações por `crypto.subtle` em `src/usuarios.js` (o teto do Workers); equipe e admin reautenticam por 5 min para PATCH de empresa e módulos; excluir empresa usa a senha do próprio usuário. Em Python no Windows, gravar arquivo com `open(..., 'w')` troca LF por CRLF e quebra o teste "núcleo sem Node": use `newline=''`.

- O Worker usa os bindings `DB` e `BUCKET` do Sites. Com os dois ausentes, o modo local usa memória. O rate limit continua por isolate com D1.
- D1 não tem transação interativa: o repositório calcula os efeitos e envia um batch cuja primeira instrução avança uma revisão global só se ela não mudou (CHECK nomeado reverte o lote); em conflito repete até 40 vezes. Limite conhecido: escritas simultâneas de empresas diferentes disputam a mesma revisão.
- Reserva "ativa" para remover mesa ou ambiente = confirmada com fim maior que agora no relógio de parede da empresa (fuso de negócio). `ambienteId` do Contrato A é o nome do ambiente. A migração 0002 recria a tabela reservas e os gatilhos; novas migrações começam em 0003.
- O `reservaId` público é um código por empresa. `reservas_codigos` preserva os códigos emitidos após exclusão da empresa. O UUID interno fica fora do HTTP.

- Backup e restauração do SQLite precisam incluir o banco e seu diretório "<arquivo-sqlite>.arquivos/".
- SQLite usa uma fila por arquivo no processo Node para evitar bloquear o loop enquanto uma transação assíncrona aguarda a limpeza ou o histórico.
- Design system foi montado a partir de 9 telas do Hotel Demonstração (Atendimento, Gestão, Operação, A&B) e do PDF de 10/11/2026; nada veio do código-fonte.
- Paleta: moldura navy, trabalho claro, ciano (`brand-500`) só para ação; fontes Inter (UI), JetBrains Mono (números) e Fraunces (documentos).
- Tela 01 mostra três painéis no desktop (1440×900) e alternância Conversas/Histórico em painel compacto no celular (360×780).
- Logo real da TopBar: `web/logo-chatflow.png` (original ChatFlow, não alterar; texto "Painel" abaixo, alinhado à direita). A marca Kendji ONE foi descontinuada; o produto é ChatFlow Painel.

- Domínio MVP em `src/` (Node puro, memória): agentes e reservas isolados por empresa, reserva idempotente por chave; testes: `node --test tests/dominio.test.js` (não passar a pasta).

- API HTTP em `src/api.js` (Node puro): GET/PATCH `/empresas/:id/agente`, POST `/empresas/:id/reservas` (header Idempotency-Key), GET `/empresas/:id/mapa`; tokens Bearer por papel via env CHATFLOW_TOKEN_CHAT/CLIENTE/INTEGRACAO; rodar `node src/server.js`; testes `node --test tests/dominio.test.js tests/api.test.js`.

- Front em `web/` servido pela própria API em `/app/` (React UMD + bundle do design system copiado; não editar a cópia sem sincronizar com `ChatFlow-Design-System/`). Login por chave (sessionStorage). Telas: Reservas, Mapa de mesas, Configuração, Agentes. Testado no navegador com Empresa 1.

- Fluxo de reserva do agente: GET `/empresas/:id/disponibilidade?data&horario&pessoas` devolve mesas livres por ambiente (capacidade suficiente, janela de 90 min); depois POST `/empresas/:id/reservas` com `mesaId` (opcional) e Idempotency-Key. Se a mesa foi tomada, a resposta `indisponivel` já traz a disponibilidade atualizada. A tela Reservas tem "+ Nova reserva" manual com o mesmo fluxo.

- Edição de reserva: PATCH `/empresas/:id/reservas/:rid` (pessoas, data, horário, mesaId ou status confirmada/cancelada) e DELETE (cancela, libera a mesa; reserva fica na lista como Cancelada). Conflito devolve 409 com a disponibilidade. Na tela: − e + de pessoas, Editar (data, horário, pessoas e mesa), Cancelar e Reativar.
- Testes: rodar com `node --test --test-force-exit tests/dominio.test.js tests/api.test.js`; sem a flag, uma asserção falha deixa o servidor de teste aberto e o processo trava.

- Histórico de modificações (`src/historico.js`, só acrescenta): registra criação, edição, cancelamento, reativação, desfazer, edição de mesa e de campo do agente, com papel, operador, hora e antes/depois (só campos alterados). `GET /empresas/:id/historico?entidade=&id=` (equipe) e `POST /empresas/:id/historico/:seq/desfazer` (reservas). Desfazer confere campo a campo se houve mudança posterior; reenvio idempotente não gera evento duplicado. Na tela: aba Histórico, com campo "Seu nome" no login.

- Config do agente (`src/agentes.js`): 5 campos de texto livre com limite de caracteres: descricao 1000, personalidade (Personalidade e Objetivo da IA) 2000, habilidades 22000, produtos (Informações sobre Produtos e Serviços) 22000, restricoes 2000. Antes habilidades, produtos e restrições eram listas; agora são texto. `PATCH /empresas/:id/agente` aceita `{campos:{...}}` (tudo ou nada: permissão, tipo e limite são checados antes de gravar) e ainda `{campo,valor}`. Um evento de histórico por campo alterado. Restrições liberada para a equipe da empresa (`editavelPor`); por padrão, campo sem `editavelPor` é só da integração. Na tela: caixas que crescem com o texto, contador n / limite, um botão Salvar alterações para tudo.

- Nome da empresa é editável (Configuração → Nome da empresa, `PATCH /empresas/:id`, 1 a 60 caracteres, único entre as empresas, vai para o histórico). O agente ganhou o campo `nome` (Nome do agente, 100 caracteres), primeiro do bloco que o chat lê; o chat deve usá-lo para se apresentar.

- Decisão do João: cada empresa (antes chamada de loja) é independente, com agente, reservas e chave de API próprios, e podem existir quantas empresas forem precisas. Criar empresa: `POST /empresas {nome}` (botão "+ Nova empresa"); nasce com agente vazio e sem ambientes (criar em Configuração: `POST /empresas/:id/ambientes`, `POST /empresas/:id/mesas`).
- Chave de API por empresa (`k1_…`): `POST /empresas/:id/api/chave` gera ou gira (só equipe de integração; aparece uma vez; só o hash fica), `DELETE` revoga, `GET /empresas/:id/api` mostra status. A chave só acessa as rotas da própria empresa e só as do chat (ler agente, disponibilidade, criar reserva); qualquer outra rota devolve 403. A aba API do painel tem endereços, exemplo de curl e **Testar conexão** (4 checagens só de leitura, mostra o JSON que o chat recebe). Segredo nunca vai para o histórico.

- O termo "loja" foi trocado por "empresa" em tudo: tela, código, testes e API. Rotas `/empresas/...` e ids `empresa_1`, `empresa_2`... O prefixo antigo `/lojas` e os ids `L1` foram removidos, sem alias: qualquer cliente da API que use o contrato antigo recebe 404.
- Excluir empresa: `POST /empresas/:id/excluir {senha, confirmarNome}` (equipe da empresa ou integração; a chave de API da própria empresa não consegue). A senha do administrador vem da variável de ambiente `CHATFLOW_ADMIN_SENHA`; sem ela a exclusão fica desativada (503). Nunca gravar a senha em código, teste ou HANDOFF. 5 senhas erradas bloqueiam novas tentativas por 15 min; cada tentativa negada vai para o histórico. Exclusão é irreversível e apaga reservas e chave; o evento `excluida` guarda um instantâneo completo (agente, ambientes, mesas, reservas) e `GET /historico/excluidas` lista o resumo. Ids de empresa e de reserva nunca são reaproveitados.

- Recursos por empresa (`modulos`): `reservas` e `conhecimento`, ligáveis na criação (`POST /empresas {nome, modulos}`) e depois em Configuração (`PATCH /empresas/:id/modulos`). Desligado, a aba some e a API responde 404 `recurso "..." não habilitado para esta empresa`; os dados ficam guardados. `GET /empresas/:id/recursos` (aceita a chave da empresa) diz ao sistema de conversa o que existe e os endereços. Empresa sem mesas (ex.: oficina com tabela de preços) usa só agente e conhecimento.
- Base de conhecimento (`src/conhecimento.js`): itens `texto` (até 50.000 caracteres), `tabela` (até 20 colunas, 1.000 linhas, 500 caracteres por célula) e `documento` (.txt, .md, .csv, .pdf, .docx, .xlsx até 4 MB; o conteúdo é checado pelos primeiros bytes, nada de HTML/SVG). `GET /empresas/:id/conhecimento` devolve tudo de uma vez (a chave da empresa só lê); `.../conhecimento/:itemId` e `.../:itemId/arquivo` (anexo, `nosniff`, `CSP sandbox`). POST/PATCH/DELETE só para a equipe; tipo do item não muda. Tudo vai para o histórico (sem os bytes do arquivo). Na tela: aba Conhecimento com editor de tabela, colar de planilha (TAB, `;` ou `,`) e upload.
- Terminal do Windows (Git Bash) não envia UTF-8 em `curl -d` com acentos: o texto chega corrompido. Para semear dados de demonstração use um script Node, não `curl`.

- Desenho final da integração NicoChat (decisão do João): `#one` NÃO é gatilho de produção, só serve para disparar teste manual. TODA conversa nova do cliente começa chamando `GET /empresas/:id/contexto`; depois a IA do NicoChat aciona funções: `one_buscar_conhecimento` (`GET /empresas/:id/conhecimento/buscar?q=`) quando o cliente pergunta preço, horário, pagamento ou regra; `one_disponibilidade` e `one_reservar` quando quer mesa. A reserva guarda `nomeCliente` (até 80) e `contato` (até 40) vindos do contato do NicoChat; aparecem no Workspace, no mapa e no histórico (dado pessoal: ver LGPD nas pendências). A busca (`conhecimento.buscar`) ignora acento, maiúsculas e plural, devolve só as linhas de tabela e os parágrafos que casam, e responde catálogo quando a pergunta é genérica. O prompt só embute o conhecimento se ele couber em 6.000 caracteres; acima disso instrui a IA a usar a busca. `simular-conversa.js` roda uma conversa inteira contra o ONE (`--reservar` grava de verdade).
- Integração NicoChat (fluxo ONE, versão anterior com #one): `GET /empresas/:id/contexto` (aceita a chave da empresa) devolve numa chamada o agente, os recursos, a base de conhecimento e um `prompt` de sistema montado em `src/contexto.js` (sem travessões, regra do design system para prompts de agente). Pasta `nicochat/fluxos/ONE/` com fluxo, 3 functions e `simular-nicochat.js` (simula o fluxo contra a API; com `--reservar` grava uma reserva de teste; usa `process.exitCode`, nunca `process.exit`, porque o Node no Windows aborta com erro do libuv). A aba API gera as functions por empresa e mostra o prompt. Formato de importação do NicoChat ainda não conhecido: os JSON são neutros.

- Painel desacoplado da API: `web/config.js` define `window.CHATFLOW_CONFIG.apiBase` (vazio = mesma origem). O painel usa caminhos relativos (`tokens.css`, `app.js`, `logo-chatflow.png`), então roda em `/app/` e em qualquer pasta estática. `/app` sem barra quebraria os assets: o servidor deve redirecionar para `/app/`.

- Arquitetura de `src/` depois da TASK-005: tudo fora de `src/node/` é JavaScript padrão + Web API (um teste falha se aparecer `require(`, `node:`, `Buffer` ou `process.` lá). Serviços recebem o repositório (`store`) e usam só as funções dele, sempre com `await`. `criarStore()` devolve o repositório em memória; `addEmpresa(store, dados)` é async. `src/api.js` só reexporta `criarServidor`; `src/server.js` só importa `src/node/inicializar.js` (variáveis de ambiente, demo, `listen`). Os testes continuam em CommonJS e carregam o ESM com `require` (precisa de Node 20.19 ou mais novo; hoje 24).
- Datas: `inicio` e `fim` são minutos de relógio de parede. Para remover mesa ou ambiente, a reserva confirmada bloqueia a operação até `fim`, comparado com a hora local em `CHATFLOW_FUSO`.
- Nas rotas de gestão, `ambienteId` é o nome atual codificado na URL. Remover mesa desvincula reservas elegíveis com `mesaId: null` e registra o vínculo anterior. Excluir reserva definitivamente exige cancelamento, preserva o código emitido e registra o instantâneo sem o UUID interno.
- Teste ponta a ponta local: a porta 3456 costuma estar ocupada por outro servidor do ONE (versão antiga, de outra sessão); suba o seu em outra porta (`PORT=3911`) e mate só o PID que você iniciou.

- Régua de contrato: `tests/api.test.js` roda em processo (padrão) ou contra qualquer binário com `CHATFLOW_SERVIDOR='["comando","arg"]'` (array JSON, sem shell). `CHATFLOW_SEMENTE_ARQUIVO` (JSON com empresas iniciais) existe nos dois servidores só para isso. Testes marcados `INTERNO` ficam pulados no modo externo. Rust: `rust/README.md`.
- Rust: a API devolve JSON com a ordem das chaves do JavaScript (`serde_json` com `preserve_order`); eventos de histórico são montados com `evento()` para repetir a ordem de `{ ...a, ...b }`. `Map::remove` embaralha a ordem: use `shift_remove`. `dyn FonteCorpo` precisa de `Send + Sync` para o axum aceitar o handler.

- Rust: `Repositorio::empresa_obter` devolve cópia; por isso o conhecimento (documentos de até 4 MB) fica fora de `Empresa`, em `Estado.conhecimento`. Não coloque dados grandes dentro de `Empresa`. A prova de wasm exige `#[unsafe(no_mangle)]`, então o crate `one-wasm-prova` não herda o `unsafe_code = forbid` do workspace.
- Em Windows, o teste de carga lê a memória com `Get-Process`; matar processos por nome (`pkill`, `Stop-Process -Name`) pode derrubar o servidor de outra sessão: mate só o PID que você subiu.

## 🚫 Armadilhas conhecidas

- MIA Vigia: falha de IA ou de leitura costuma ser geral. Só conta contra a conversa se outra deu certo no meio; senão a fila inteira some numa queda.
- Cloudflare: o Worker recusa `redirect: 'error'` no fetch (TypeError) e o fetch do Node aceita. Chamada externa nova precisa de teste no miniflare, como `tests/mia-busca-miniflare.test.js`.
- Nesta máquina, várias suítes completas ao mesmo tempo esgotam a memória e testes estouram o tempo. Os setores rodam só os testes ligados à mudança; a suíte completa fica na integração.
- O exportador D1 para Postgres usa listas explícitas de colunas. Testar a transferência ao incluir campos novos.

- A consulta de contexto inclui o minuto atual. O diferencial executa cada par junto para reduzir divergências na virada do minuto.

- Uma sessão sem empresas precisa sobreviver ao JOIN. O iFrame continua exigindo membro ativo mesmo para ADM.

- O filtro por janela reduz as linhas retornadas. A economia de uma ida vem de reutilizar o layout na mesma requisição.

- A chave de teste do Worker vale só para empresa_1. Gere uma chave para a segunda empresa ao testar isolamento.
- No painel, não use `flex-basis` em filho direto de `.k1-stack` (é coluna: a largura vira altura e abre um vão); aplique só dentro de `.k1-row`. Os testes não pegam esse tipo de defeito, é preciso olhar a tela.
- NicoChat: nos campos do Agente de IA editados pelo MCP, referencie variáveis pelo ID (`{{f124625v19416131 :: $.nome}}`); com o nome, o texto não foi substituído no teste. Para ler campo interno use variável JSON (`array`, até 20.000); com `one_ctx` (Long JSON) o contexto não chegou ao agente
- NicoChat: nos 4 sub-fluxos ONE as rotas de status HTTP estavam sem destino (agente e blocos de sucesso soltos); corrigido e publicado em 2026-11-26. Depois de criar bloco `api`, conferir `linkDataArray` no modo live
- No workerd, responder antes de consumir um corpo recusado pode causar reset HTTP. O Worker descarta sob `waitUntil` com teto e sem armazenar os bytes excedentes.
- No Windows, os testes do servidor emitem os eventos de sinal por IPC, pois child.kill encerra o processo sem executar o manipulador.

- A revisão alterou a migração inicial. Arquivos criados com o rascunho anterior já marcam user_version=1 e exigem migração própria para receber o esquema revisado preservando dados.
- Vocabulário dos prints é de hotel (UH, Governança, enxoval); para restaurante trocar por mesa/salão/cozinha mantendo a estrutura.
- Não usar travessão em textos para cliente e prompts de agente (regra do README do design system).
- TopBar não implementa layout móvel no bundle; ChatFab não encaminha onClick nem fixa posição; EmptyState adiciona tracejado ausente no print.

## 🔗 Referências rápidas

- Design system: `C:\Claude Code\DESENVOLVIMENTOS\Kendji ONE\ChatFlow-Design-System\` (README.md, tokens.json, components/)
- Prints: `Prints-telas-ChatFlow-demo\desktop` e `\celular` (9 telas cada)
- PDF: `Referencia-de-telas-ChatFlow-Unnica.pdf`
- Plano tela 01: `docs/plano-01-atendimento-conversas.md` (versão completa com PDF e dados necessários; `docs/plano-tela-01.md` é a primeira versão)

## 📚 Histórico recente

TASK-015 item 3 (OPP-s3ua) local. GET /eu passou de quatro idas para uma no D1 local, tanto para usuário quanto para membro de workspace.
Passaram 393 testes JS, 56 Worker, 57 Worker D1 e 35 Rust. Diferenciais de API, usuários e acesso sem diferenças em 359 chamadas.
Item 2 e TASK-016 já estão na branch de trabalho. Sem push. T002 valida e publica em staging.

### Contexto anterior à TASK-016

2026-12-14: `main` e `staging` em `a96f5f0` (mais o commit do tema escuro, ver abaixo). Feito nesta sessão: reservas pelo agente (cancelar, alterar, trocar mesa; funções NicoChat em português `listar_minhas_reservas`, `consultar_mesas_para_alterar`, `cancelar_reserva`, `alterar_reserva`), testes de contrato (TASK-013), Mapa com próximas reservas sob demanda e "+ Nova reserva" escolhendo a mesa (feature 006), tema claro/escuro e logo a 24 px (007). Fase D do Reversa: features 005 a 007 registradas em `_reversa_forward/`, adendos, specs novas em `_reversa_sdd/sdd/` e `prd.md` atualizado. A reserva real F325E7X7 (R54, 13/12 20:15) foi cancelada por um teste e precisa ser reativada na aba Reservas.

Cloudflare: produção = branch `main` (app `chatflow-painel`, https://painel.unnicachatflow.com/app/); teste = branch `staging` (app `chatflow-painel-staging`, https://staging.unnicachatflow.com/app/). Push em cada branch publica sozinho e aplica migrações D1; o domínio fica em outra conta, ligado pelo Worker `chatflow-ponte`. Versão 0.2.0; a rota de versão exige login.

Modelo (2026-12-07): um `workspace_id` do NicoChat (teste 119255) vale para várias empresas, cada uma com chave e canal próprios; o app começa em branco. Acesso por camadas ADM, Gestor e Equipe, entrada pelo iFrame (`/app/?workspace_id=&user_email=`), convite com código visível uma vez. Contrato em `docs/contrato-acesso.md`. Migração `0008_workspaces` já está no D1 do staging; no banco real só depois do teste no iFrame (TASK-014, em revisão).

Cardápio B2 (003) e tabela completa (004) estão em `main`; o envio real ao Backblaze ainda não foi testado (TASK-012 bloqueada nas chaves `CHATFLOW_B2_*`; roteiro em `docs/roteiro-teste-b2-staging.md`). NicoChat: canal waapi `f321777`, agente Nico ONE; montagem em `nicochat/fluxos/ONE/README.md`.

TASK-011 (espelho de produção para teste): revisão de segurança aponta 2 problemas altos (conta Cloudflare sem validação no executor real; telefone em texto livre pode escapar da anonimização), em correção pelo T06.

- 2026-11-22 — TASK-003 (Banco): repositório D1 e anexos no R2 (Contrato C), testes Miniflare com concorrência, 151/151
- 2026-11-21 — TASK-001 (Banco): Contrato A em memória e SQLite, migração 0002 (mesa_id nulo), TASK-014 reconfirmada, backup e restauração com npm run
- 2026-11-21 — TASK-013: roteiro de produção, ambiente SQLite explícito e verificação local de persistência após reinício
- 2026-11-21 — TASK-010: docs de persistência (D1, R2, LGPD, id de reserva), limpeza de idempotência em SQL com testes e revisão do esquema e do repositório SQLite do T04
- 2026-11-15 — TASK-009: idempotência com validade e teto (JS e Rust), 5 testes novos no JS e 6 no Rust; memória sob carga estabilizada
- 2026-11-15 — TASK-008: one-core em wasm32 (prova executada no Node), CHATFLOW_FUSO no Rust, teste de carga (60 s, 5000 conexões, 0 erros) e achado de crescimento de memória por idempotência
- 2026-11-15 — TASK-007 fase 1: API do ONE em Rust (workspace `rust/`), régua de contrato HTTP independente da implementação, 34/34 JS e Rust, 109 requisições sem diferença
- 2026-11-15 — TASK-006: o corpo só é lido depois de autenticar (`req.lerCorpo(limite)` sob demanda; 413 com JSON no limite da rota; corpo não pedido é descartado, não guardado); 51 testes
- 2026-11-15 — TASK-005: ONE pronto para portar (ESM, plataforma injetável, núcleo `tratar`, adaptador Node, repositório com operações atômicas, datas sem fuso, testes de portabilidade); 48 testes, simulador do NicoChat verificado contra `node src/server.js`
- 2026-11-14 — TASK-001 reaberta pelo usuário: plano completo em `docs/plano-01-atendimento-conversas.md` (PDF, dados necessários, contratos a definir), validado pelo T001
- 2026-11-14 — TASK-001 parte 2: plano documental da tela 01 e verificação dos sete componentes citados; sem código ou mudanças no design system
- 2026-11-14 — TASK-001 parte 1: git init + .gitignore + commit inicial
- 2026-11-14 — HANDOFF.md criado (projeto só com design system e referências visuais)

### Contexto de continuidade registrado em 2026-12-07

Cloudflare (2026-12-05, branch `staging`): `wrangler.jsonc` criado; app `chatflow-painel-staging` ligado à branch `staging`, com D1 e R2 `chatflow-staging`. O comando de implantação aplica as migrações e publica. Pendente: conferir o build e o acesso, cadastrar segredos no painel, testar; só depois configurar produção e domínio.

DECISÃO DE MODELO (2026-12-07, João): um `workspace_id` do NicoChat (teste: 119255, Unnica Flow) vale para VÁRIAS empresas do ChatFlow (3 hoje). Cada empresa tem a própria chave de API e o próprio canal e número de WhatsApp no NicoChat; por ora só a empresa 1 está ligada, as empresas 2 e 3 entram quando forem montadas. O app deve começar EM BRANCO (sem semente de demonstração): o ADM cria a workspace e as empresas. **O código das TASKs 005 a 008 ainda trata workspace = empresa (vínculo único `nicochat_workspace_id` por empresa, membros por empresa); isso precisa mudar** (ver pendência no topo). Commit das TASKs 005 a 008 enviado a `main` (não publica o site; nada aplicado no Supabase nem no D1 real).

TASK-006 (camadas de acesso renomeadas, em `main`): superadmin virou `adm` e admin virou `gestor` (equipe fica); rótulos na tela ADM, Gestor e Equipe. Permissões iguais. Nomes antigos continuam aceitos nas rotas de usuário e viram os novos na leitura; migração `0006_papeis_adm_gestor.sql` (SQLite e D1) converte os usuários gravados e mantém sessões e liberações. JS, Rust, `web/` e docs alterados; o método do repositório `usuarioSuperadminsAtivos` manteve o nome (contrato do Banco). Linhas de Histórico antigas, imutáveis, podem guardar o papel antigo; a tela traduz. Verificação: `npm test` com `CHATFLOW_TESTE_OPERACAO=1` (206), worker (44) e worker D1 (45), cargo fmt/test, diferenciais 132 e 65 sem diferença.

TASK-007 (acesso pelo iFrame do NicoChat, em `main`; JS e Rust prontos, falta teste real no NicoChat): `/app/?workspace_id=…&user_email=…` abre a tela de acesso (e-mail travado, nome editável, senha, "esqueci minha senha"); API `/api/acesso/contexto|entrar|definir-senha|esqueci`, `PATCH /api/acesso/nome` e membros em `/empresas/:id/membros` (permissão `membros.gerir`); sessão `a1_` por cookie (exige cabeçalho `X-ChatFlow-Acesso: 1`) ou Authorization; Mailer nulo (`src/mailer.js`, `mailer.rs`) não envia nada; CSP `frame-ancestors` lê `CHATFLOW_FRAME_ANCESTORS`. Testes: `tests/acesso-api.test.js`, `tests/diferencial-acesso.js`, testes em `rust/one-core/src/nucleo/acesso.rs`. Contrato em `docs/contrato-acesso.md`.

TASK-008 (primeiro teste no NicoChat, em `main`; JS e Rust prontos): ao cadastrar membro (`POST /empresas/:id/membros`) e ao reemitir (`POST /empresas/:id/membros/:mid/convite`) a resposta traz `codigoConvite` e `codigoExpiraEm` UMA vez, só para quem tem `membros.gerir`; só o hash fica guardado, nunca vai a log, histórico ou listagem, e reemitir invalida o anterior; a tela de membros mostra o aviso com botão Copiar e botão "Gerar código" por linha. Vínculo: `GET/PUT /empresas/:id/nicochat` com `{workspace_id}` (só adm, não vale para sessão do iFrame; 409 se em uso; histórico `nicochat_vinculado`), campo "Workspace do NicoChat" na Configuração; novo método de repositório `empresaNicochatObter` nos 4 repositórios e no Rust. CORS agora lista PUT. Temporário: sair desse código visível quando o Mailer real existir.

TASK-009 (workspace com várias empresas, em `main`; JS e Rust prontos): um `workspace_id` do NicoChat vale para várias empresas, cada uma com a própria chave de API. Rotas novas: `GET/POST /workspaces`, `PATCH/DELETE /workspaces/:wid` (só ADM do painel), `POST /workspaces/:wid/empresas` (ADM do painel, ou ADM do iFrame só no próprio workspace; `POST /empresas` aceita `workspace_id`), membros em `/workspaces/:wid/membros[/:mid[/convite]]` com `empresas` (lista das empresas permitidas; adm vê todas; gestor só concede o que tem). `/api/acesso/*` recebe o id do workspace direto e a sessão carrega as empresas permitidas, que alimentam o seletor de empresas. As rotas `GET/PUT /empresas/:id/nicochat` saíram (o repositório mantém `empresaNicochatDefinir` só por compatibilidade, usada pela semente). Evento de membro vai ao histórico de cada empresa do membro, ou da primeira do workspace quando ele não tem nenhuma. A tela ganhou a aba Workspaces (ADM do painel), `workspaceId` na lista de empresas e as empresas permitidas na gestão de membros. O repositório JS (4 modos) é do T002 (contrato v2 em `docs/contrato-acesso.md`); o Rust (`rust/one-store`) foi atualizado aqui. Testes: `tests/acesso-api.test.js`, `tests/diferencial-acesso.js` (100 chamadas), `rust/one-core/src/nucleo/acesso.rs`.

TASK-010 (ambiente de teste, sem commit; JS e Rust prontos): variáveis `CHATFLOW_AMBIENTE` (`producao` é o padrão, ou `teste`), `CHATFLOW_URL_PRODUCAO` (usada no teste) e `CHATFLOW_URL_TESTE` (usada na produção), lidas no Worker (`env`), no Node e no Rust, sem domínio no código. A URL é saneada (só http ou https, sem usuário, senha, consulta ou fragmento). Rota `GET /api/ambiente`: devolve `{ambiente}`, com `urlProducao` só no teste e `urlTeste` só para ADM autenticado na produção. Credencial inválida nessa rota conta no limite de chaves inválidas. A tela mostra a tarja vermelha fixa e não fechável em todas as telas do teste (inclusive a de acesso), com o botão Voltar para produção, e na produção o link Ambiente de teste só para ADM. Os links levam `workspace_id` (e `user_email` quando há) e navegam na própria janela, nunca levam token. Sessão ao trocar de ambiente: cada ambiente tem origem, banco e sessão próprios, então a sessão não passa de um para o outro e a troca pede o login de novo (no iFrame, o e-mail vem preenchido pela URL e só a senha é pedida). Foi a escolha menos arriscada: nada de credencial na URL. O script de espelho é da TASK-011 (T002). Versionamento (acréscimo do João): `GET /api/versao` pública devolve `{versao, commit, dataCommit, migracao, ambiente}`, com CORS pela `CHATFLOW_CORS_ORIGENS`. O Worker grava os dados no build (`scripts/build-worker.mjs`, módulo virtual `chatflow:versao`, calculado por `src/node/versao.js`), e o Node e o Rust calculam ao iniciar com a mesma regra: número do `package.json`, commit de `WORKERS_CI_COMMIT_SHA` ou, como alternativa, `git rev-parse` (só vale o git da própria pasta do projeto), data do commit e última migração de `src/d1/migrations`. O que não se sabe vale `desconhecido`, nunca inventado. A tela mostra o rodapé `v0.1.0 · abc1234` em todas as telas, e a tarja do teste e o item do ADM na produção comparam com o outro ambiente (consulta direta de navegador ao `/api/versao` do outro lado, por isso a `CHATFLOW_CORS_ORIGENS` de cada app precisa listar a origem do outro). Falha na consulta mostra `não foi possível comparar as versões`. REGRA DE PROCESSO: todo push na `main` sobe o número `version` do `package.json`, e a produção só deve ser promovida a partir do commit que já passou pelo teste, que a comparação da tarja confirma. Testes: `tests/api.test.js` (4 testes `ambiente:` e 3 `versao:`), `tests/diferencial-rust.js` (137 chamadas), `rust/one-core`.

Último trabalho (2026-11-27): **reserva pela conversa do NicoChat com nome, telefone e observação**. Site (commitado e enviado para `main`, **ainda sem publicar**): campo `observacao` na reserva (uma linha, até 300), em nova reserva, edição, lista, mapa, API, histórico e desfazer; migração `0005_reserva_observacao` (SQLite e D1); `/contexto` troca `{{data_hora_atual}}`; Rust paritário (corrigido: o Rust não registrava no histórico a mudança que só apagava um campo). Verificação: `npm test` (202), `api.test.js` em SQLite (65), contra o binário Rust (43, 22 internos pulados), worker (44), worker D1 (45), cargo test/clippy/fmt, diferenciais 132 e 65 sem diferença; tela local conferida pelo conteúdo da página. NicoChat **já publicado**: ver "Reserva pela conversa" em `nicochat/fluxos/ONE/README.md`. Antes, no mesmo dia: a descrição das mesas passou a valer no NicoChat (testada em sandbox; `one_reservas` chega como `1`; `idle_minutes` do bloco do `#one` em 1440); o site publicado estava na `main` 7dbbc41.

Estado que continua valendo: feature 002 (usuários por camada), o menu "Estrutura de Negócio" e a camada de permissões (`src/permissoes.js` e `permissoes.rs`, matriz em `tests/permissoes.test.js`) estão em `main`. O site antigo em `chatflow-painel.joaolopes.chatgpt.site` (plugin Sites/Codex) foi substituído pelo Cloudflare.
NicoChat (workspace 119255, canal web `f124625`): a PARK FOZ funciona em sandbox. Hotword `start_with #one` (`f124625k559029`), sub-fluxo `f124625s5116871`, variáveis `one_agente` (`f124625v19416131`), `one_empresa_nome` (`f124625v19416133`) e `one_reservas` (`f124625v19416199`), agente Nico ONE (gpt-5.4). Montagem em `nicochat/fluxos/ONE/README.md`. Gerar nova chave em `one_chave` antes de cliente real (a atual passou pelo chat). Faltam no texto do agente os valores de `{{data_hora_atual}}`, `{{link_ingressos}}`, `{{link_site}}`, `{{link_instagram}}` e `{{endereco_parque}}`; conhecimento com 0 itens; busca no conhecimento e reserva sem prova de ponta a ponta (disponibilidade provada em 2026-11-27). Apagar na tela o contato de teste `f124625u1076588481`.
