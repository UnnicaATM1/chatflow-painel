---
schema_version: 1
id: OPP-20261215-t2gv
display_number: 10
context: nucleo-api
verb: modularize
title: Tirar de `tratar()` as rotas de empresa, agente, reservas e conhecimento
target:
  files: [src/nucleo.js]
  symbol: tratar
smell: `src/nucleo.js` tem 842 linhas e `tratar()` ainda concentra as rotas de empresa, agente, reservas e conhecimento (as de acesso, sessão e usuários já saíram em `rotas-*.js`)
roi:
  confidence: green
  impact: o HANDOFF lista isso como refactor restante; cada feature nova (cancelar, alterar, cardápio) engordou o arquivo
  cost: high
  est_return: arquivos por área com o mesmo comportamento; mais fácil achar e testar cada rota
state: proposed
traceability:
  soul: []
  specs: [_reversa_sdd/sdd/reservas-cancelar-alterar.md]
---

Continuação da OPP-20261125-a3k7 (já aplicada para usuários, sessão e acesso) e pré-requisito da OPP-20261125-t8zr (tabela declarativa de rotas JS x Rust). Rede: `tests/api.test.js` (85), diferencial JS x Rust e `tests/permissoes.test.js`. Regra: módulos novos ficam em `src/` (não em subpasta) para o teste "núcleo sem Node" varrer o arquivo.
