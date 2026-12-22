# Regression watch: 008 MIA

Cenário legado sem extração `/reversa` das regras 🟢: os itens abaixo são observações sem peso de regressão até uma extração confirmar.

## Watch principal
(vazio)

## Observações
| ID | Origem | Regra esperada | Tipo | Sinal de violação |
|---|---|---|---|---|
| W001 | requirements RF2 | Empresa sem MIA ligada responde 404 em toda rota `/mia/*` (menos `/estado`) | presença | rota MIA responde 200 sem `mia_acesso.ativo` |
| W002 | requirements LGPD | Telefone nunca é guardado inteiro; texto cru é descartado | ausência | coluna ou log com telefone completo ou texto de mensagem |
| W003 | requirements RF1 | Só ADM liga/desliga, com reautenticação | presença | Gestor ou Equipe consegue `PUT /mia/acesso` |
| W004 | requirements RF11 | Equipe não vê conversas nem ações | ausência | `GET /mia/conversas` ou `/acoes` com 200 para Equipe |
| W005 | roadmap D8 | Rotas e respostas atuais não ganham campo da MIA | ausência | `mia` em `GET /empresas` |

## Histórico de re-extrações

## Arquivadas
