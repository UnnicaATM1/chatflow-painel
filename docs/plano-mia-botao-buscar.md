# Plano: botão que busca na hora o que os usuários estão falando (2026-12-23)

Pedido do João: "quero ter um botão para poder atualizar o que os usuários estão falando".
O botão "Atualizar" da aba MIA passa a buscar as conversas novas na plataforma e, em seguida, recarrega os números.
Valem as "Regras para todos" de `docs/plano-mia-atualizacao.md`.

## API de origem (documentação pública: https://app.nicochat.com/default-api-docs/api-docs.json)

- Base `https://app.nicochat.com/api`, cabeçalho `Authorization: Bearer <chave>`. Não usar o domínio `.com.br`: parte dos endereços dele redireciona, e a chave se perde no redirecionamento. Usar `redirect: 'error'` ou equivalente.
- `GET /subscribers?is_interacted_in_last_24h=yes&limit=20&page=N`: `data[]` com `user_ns`, `phone`, `last_interaction`. `limit` até 100.
- `GET /subscriber/chat-messages?user_ns=…&include_bot=1&start_time=<unix>&limit=100`: `data[]` com o esquema `ChatMsg`. `type`: `in` (cliente), `out` (robô), `agent` (atendente).
- Não documentado, tratar com cuidado: limite de chamadas, ordem das mensagens e formato exato das datas. A permissão exigida é "Manage Flow", que também escreve: o nosso código só pode fazer GET nesses dois endereços.

## Contrato

Segredo do Worker `CHATFLOW_CONVERSAS_CHAVES`: JSON `{ "<id da empresa>": "<chave do canal>" }`. Só o João cadastra. Nunca em banco, repositório, log, resposta ou tela. JSON inválido ou empresa ausente equivale a "sem chave", sem derrubar o app.

`GET /empresas/{id}/mia/estado` ganha `buscaLigada: boolean`.

`POST /empresas/{id}/mia/buscar`, corpo `{ "pagina": 1 }`:

| Situação | Resposta |
|---|---|
| ok | 200 `{ pagina, proxima: número ou null, contatos, recebidas, criadas, atualizadas }` |
| MIA desligada | 404, igual às outras rotas |
| Equipe ou chave de ingestão | 403 |
| sem chave cadastrada | 409 `{ erro: "A busca de conversas ainda não está ligada nesta empresa." }` |
| plataforma recusou a chave | 502 `{ erro: "O ChatFlow recusou a chave desta empresa." }` |
| limite de chamadas | 503 `{ erro: "Muitas buscas seguidas. Tente de novo em alguns minutos." }` |
| fora do ar ou sem resposta em 10 s | 502 `{ erro: "Não foi possível buscar as conversas agora." }` |

- ADM e Gestor podem buscar. Até 20 contatos por página, com poucas leituras ao mesmo tempo (no máximo 5). A tela segue `proxima` até `null`, com teto de 25 páginas.
- Uma conversa por contato por dia, no fuso da empresa: `id = "busca-<user_ns>-<AAAA-MM-DD>"`. Buscar de novo atualiza a mesma conversa, sem duplicar.
- A leitura começa à 00:00 de ontem no fuso da empresa, para nunca regravar um dia pela metade. Se vierem 100 mensagens, continuar lendo até completar a janela, sem laço infinito.
- Dia sem mensagem do cliente (`in`) não vira conversa. Ignorar comandos como `#one`.
- Campos: `inicio` e `fim` da primeira e da última mensagem do dia; `mensagens` = total do dia; `textos` = falas do cliente, que passam por `validarLote` (só as palavras são contadas); `contato` = telefone ou `user_ns`; `desfecho: "em_andamento"`; sem `motivo` e sem `resumo`.
- O texto das mensagens não é guardado nem devolvido, igual ao resto da MIA.
- Gravar por `store.miaIngerir`, com a mesma transformação de contato usada em `POST /mia/conversas`. Sem migração.

Limite conhecido: esta busca não classifica quem concluiu, desistiu ou reclamou. E não pode ser usada junto com o envio pelo fluxo na mesma empresa, porque a mesma conversa contaria duas vezes. Documentar em `docs/mia.md`.

## Divisão

**T002, Banco (TASK-026), branch `mia-busca-modulo`, pasta `chatflow-mia-busca`:** `src/mia-busca.js`, sem dependência de Node, com `fetch` recebido por parâmetro:
- `chaveDaEmpresa(json, empresaId)` devolve a chave ou `null`;
- `buscarPagina({ chave, pagina, agora, fuso, buscar })` devolve `{ proxima, contatos, conversas }`, com `conversas` prontas para `validarLote`, ou lança erro com `codigo` em `chave | limite | indisponivel`, sem a chave na mensagem.
- Testes em `tests/mia-busca.test.js`: virada do dia no fuso, mais de 100 mensagens, comandos, contato sem telefone, 401, 429, tempo esgotado e a chave ausente de todo erro.
- O lote de `validarLote` aceita 50 conversas: 20 contatos em 2 dias cabem.

**T001, Frontend e Backend (TASK-027), branch `mia-busca-tela`, pasta `chatflow-mia-busca-tela`, depois da TASK-023:**
- rota `mia/buscar`, `buscaLigada` no estado e leitura do segredo no Worker e no servidor local;
- em `web/mia.js`, para ADM e Gestor com `buscaLigada`, o botão "Atualizar" e a atualização de 20 minutos buscam e depois recarregam. Durante a busca: "Buscando conversas…". No fim: "N conversas novas ou atualizadas". Se a busca falhar, os números recarregam mesmo assim e o motivo aparece;
- sem `buscaLigada`, o botão continua como hoje; só o ADM vê o aviso "Para trazer as conversas na hora, falta cadastrar a chave desta empresa.";
- testes de rota em `tests/mia-api.test.js` para cada linha da tabela.

**T003, Teste (TASK-028), depois da TASK-025:** revisar a segurança (chave fora de log, erro, resposta e tela; só GET; isolamento entre empresas), criar um servidor falso da plataforma para o teste de ponta a ponta em `tests/mia-busca-ponta.test.js` e somar os casos do botão ao script da tela.

Aceite geral: buscar duas vezes não duplica; outra empresa não é afetada; suíte completa sem falhas. A chamada real só pode ser provada depois de o João cadastrar a chave no ambiente de teste.

## Revisão 1 do contrato: cota de chamadas

A cota padrão é de 1.000 chamadas por hora (relatório da TASK-025). O contrato anterior permitia até 525 por clique. Passa a valer:

- **Teto de 10 páginas por busca** (200 contatos, cerca de 210 chamadas), no lugar de 25. Se ainda houver `proxima`, a tela avisa: "Busquei os primeiros 200 contatos. Ainda há mais conversas."
- **A atualização automática só busca na plataforma se `ultimaRecebidaEm` tiver 20 minutos ou mais.** Se for mais recente, só recarrega os números. Assim, várias telas abertas não multiplicam as chamadas.
- **O clique no botão sempre busca**, mas fica desabilitado durante a busca e por 60 segundos depois dela, com o texto "Atualizado agora".
- Ao receber 503, a tela para de paginar, mostra o motivo e recarrega os números já gravados.
- A tela não promete tempo real: conversas acima do teto entram só se a pessoa estiver entre os primeiros contatos da lista. A ordem da lista não é documentada.

## Revisão 2: quem faz

A parte da rota e da tela (TASK-027) passa do T001 para o **T004**, com T08 e T09. Mesma branch `mia-busca-tela` e pasta `chatflow-mia-busca-tela`, criadas a partir da `feature-008-mia` atual, que já traz a TASK-023 e os tutoriais. Ao terminar, tirar os trechos "Em construção" de `docs/tutoriais/mia.md` e `docs/tutoriais/adm-ligar-busca-da-mia.md`.
