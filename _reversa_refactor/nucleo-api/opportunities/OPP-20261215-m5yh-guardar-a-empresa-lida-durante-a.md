---
schema_version: 1
id: OPP-20261215-m5yh
display_number: 9
context: nucleo-api
verb: optimize
title: Guardar a empresa lida durante a requisição para não buscar duas vezes
target:
  files: [src/nucleo.js, src/agentes.js, src/rotas-acesso.js]
  symbol: empresa, tratar
smell: a rota lê a empresa em `nucleo.js` (verificação de existência) e de novo em `agentes.js` (`empresa()` usada por mapa, disponibilidade e agente); hipótese de leitura duplicada, ainda não contada
roi:
  confidence: red
  impact: cada leitura duplicada custa as idas da OPP-d1e4; vale contar antes de mexer
  cost: low
  est_return: uma leitura de empresa por requisição
state: proposed
traceability:
  soul: []
  specs: [_reversa_sdd/sdd/agente-config.md]
---

Hipótese a confirmar contando chamadas de `store.empresaObter` por requisição (contador no teste). Se confirmada, um memo por requisição no contexto (nunca entre requisições, para não servir dado velho). Confiança 🔴 até haver a contagem. Vale depois da OPP-d1e4, que já muda o custo de cada leitura.
