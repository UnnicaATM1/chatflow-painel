---
schema_version: 1
id: OPP-20261215-r7wk
display_number: 7
context: nucleo-api
verb: optimize
title: Mapa e disponibilidade só com as reservas da janela de horário, não com todas da empresa
target:
  files: [src/d1/repositorio.js, src/mapa.js, src/reservas.js, src/repositorio.js, src/sqlite, src/postgres, rust/one-store/src]
  symbol: reservaConfirmadas
smell: `reservaConfirmadas` devolve TODAS as reservas confirmadas da empresa (hoje e passadas) e o mapa/disponibilidade filtram em memória; custo cresce com o tempo de uso
roi:
  confidence: yellow
  impact: hotpath: mapa, disponibilidade e criação de reserva; o volume só aumenta, então a lentidão piora sozinha
  cost: medium
  est_return: trafegar apenas as reservas que encostam na janela de 90 min (usa o índice `reservas_ocupacao`), mantendo o resultado idêntico
state: proposed
traceability:
  soul: []
  specs: [_reversa_sdd/sdd/reservas.md]
---

Antes: `mapa()` em src/mapa.js chama `store.reservaConfirmadas(empresaId)` e usa `find` por mesa. Proposta: método novo `reservaConfirmadasNaJanela(empresa, inicio, fim, ignorarId)` nos quatro repositórios (memória, SQLite, D1, Postgres) e no `one-store` do Rust, com a janela `[i, i + DURACAO_MIN)`. Rede de segurança: testes de contrato do repositório (`tests/sqlite.test.js`, `tests/d1.test.js`, `tests/postgres.test.js`), `tests/api.test.js` e o diferencial JS x Rust (184 requisições) verdes. Exige paridade JS e Rust, por isso custo médio.
