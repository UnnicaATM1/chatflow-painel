---
schema_version: 1
id: OPP-20261215-p4dx
display_number: 14
context: web-painel
verb: modularize
title: Dividir `web/app.js` (1750 linhas, um arquivo) em um arquivo por tela
target:
  files: [web/app.js, web/index.html, worker/index.js, scripts/build-worker.mjs]
  symbol: IIFE principal
smell: um único arquivo com todas as telas (Reservas, Mapa, Configuração, Agentes, Conhecimento, Histórico, Usuários, API) dentro de uma função; difícil achar, e qualquer mudança invalida o cache do arquivo inteiro
roi:
  confidence: red
  impact: manutenção e cache granular; é o refactor restante do HANDOFF para a parte web
  cost: high
  est_return: um arquivo por tela carregado por `<script>` (sem bundler no painel), ou um único arquivo gerado pelo `esbuild` no `build:worker`
state: proposed
traceability:
  soul: []
  specs: [_reversa_forward/007-tema-escuro-logo/requirements.md]
---

Melhor depois das OPP-c8nq (cache e minificação) e OPP-k9ze (menos duplicação). Rede: roteiro de navegador completo, pois não há teste de interface (🔴). Ordem sugerida: primeiro a que tem menos acoplamento (Histórico, Usuários, API), por último o Mapa e as Reservas.
