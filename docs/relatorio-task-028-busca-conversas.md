# Relatório do setor Teste e conexões API: busca de conversas da MIA (TASK-028)

Validação sobre o commit `967a2e8` (branch `mia-busca-tela`, integra o módulo do T002 e a rota e a tela do T004). Tudo com plataforma falsa e dados falsos: nenhuma chave real, nenhuma chamada ao canal.

## Entregue pelo setor

| Item | Onde | Resultado |
|---|---|---|
| Servidor falso da plataforma | `tests/auxiliar/plataforma-falsa.cjs` (branch `mia-busca-teste`) | Registra cada requisição; modos chave recusada, limite, erro, lento e redirecionamento; devolve mensagens da mais nova para a mais antiga |
| Ponta a ponta da rota | `tests/mia-busca-ponta.test.js` | 23 de 23 (memória e SQLite) |
| Varredura de segurança | `tests/mia-busca-seguranca.test.js` (T05) | 16 de 16; 13 mutações inseguras detectadas |
| Módulo (T002) | `tests/mia-busca.test.js` | 21 de 21 |
| Tela no Chrome sem janela | `scripts/verificar-tela-mia.mjs` (branch `mia-teste-tela`, `6e28d33`) | `--estrito` contra o `web/mia.js` do `967a2e8`: 13 de 13, 19 s |

Cobertura do ponta a ponta: busca duas vezes não duplica; outra empresa sem chave recebe 409 e não é afetada; Equipe e chave de ingestão recebem 403; chave recusada, erro, lento e redirecionamento viram 502; limite vira 503; mais de 100 mensagens do mesmo contato completam a janela sem laço; virada do dia no fuso; comandos ignorados; dia só com robô não vira conversa; a chave não aparece em nenhuma resposta; a plataforma falsa só viu GET com `Authorization`; 200 contatos fazem no máximo 10 listagens e 200 históricos; texto das mensagens não aparece em resposta nem no banco; página 11 recusada com 400.

## Revisão de segurança

Confirmado: só GET, `redirect: manual`, chave só no cabeçalho, erros com mensagem fixa, base fixa em https (parâmetro de base só por `criarContexto`, nunca por variável de ambiente), `buscaLigada` expõe só sim ou não, chave por empresa isolada.

Corrigido a pedido nosso pelo T002: limite de leituras por contato (3), orçamento de 80 chamadas por página, prazo total de 25 s, teto de 10 páginas, base só https (ou http local).

## Risco que permanece (decisão do Arquiteto)

1. **Sem limite por empresa no servidor.** A cota da plataforma é de 1.000 chamadas por hora, compartilhada com outras integrações do canal. Uma busca típica faz cerca de 210 chamadas, mas o teto de um pior caso é 80 por página, até 800 por busca. O bloqueio de 60 s é só da tela: duas pessoas ou duas abas passam por ele. Sugestão: intervalo mínimo por empresa na rota (por exemplo, uma busca completa a cada 5 minutos, com 503 e o texto de limite).
2. **Ordem e paginação das mensagens da plataforma não são documentadas.** O módulo não depende da ordem (provado com o falso), mas o comportamento real só se prova com a chave do João.
3. **Somente leitura da chave não confirmado:** o escopo `Manage Flow` também escreve. O nosso código só faz GET (provado por varredura e pelo falso).

## Sem verificar

- Chamada real à plataforma (aguarda o João cadastrar `CHATFLOW_CONVERSAS_CHAVES` no ambiente de teste).
- Rota autenticada no staging e tela com sessão real.
- Só Chrome do Windows.
- Suíte completa: não rodada por mim, por pedido do T00 (a máquina está sem memória). A suíte do T004 e a do T00 cobrem.
- A varredura não prova fluxo indireto por aliases nem valores reais.

## Atualização final (revisão do T004)

- **Defeito achado na revisão final:** o motor da Cloudflare recusa `redirect: 'error'` (TypeError em `new Request` e em `fetch`); toda busca real daria 502. O módulo passou a `redirect: 'manual'` (`d23d93f`). Os testes anteriores usavam o fetch do Node, que aceita o valor, e por isso não pegaram.
- **Prova nova dentro do motor:** `tests/mia-busca-miniflare.test.js` (`267ca02`, 4 de 4): resposta normal, 302 sem seguir e sem chave no erro, Authorization só na base esperada, e regressão que falha com `redirect: error`.
- **Varredura:** `a1aa0d6` exige `redirect: manual`; mutações error, follow e campo ausente falham. T004 rodou o arquivo completo: 16 de 16 (`084c633`).
- **Limite por empresa no servidor:** implementado pelo T004 (2 minutos entre inícios da página 1, 503); o ponta a ponta usa relógio falso e tem teste do limite (`bb570c5`).
- **Ainda sem verificar:** chamada real à plataforma (aguarda a chave do João) e staging autenticado.
