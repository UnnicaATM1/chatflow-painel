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
state: applied
traceability:
  soul: []
  specs: [_reversa_sdd/sdd/reservas.md]
---

Antes: `mapa()` em src/mapa.js chama `store.reservaConfirmadas(empresaId)` e usa `find` por mesa. Proposta: método novo `reservaConfirmadasNaJanela(empresa, inicio, fim, ignorarId)` nos quatro repositórios (memória, SQLite, D1, Postgres) e no `one-store` do Rust, com a janela `[i, i + DURACAO_MIN)`. Rede de segurança: testes de contrato do repositório (`tests/sqlite.test.js`, `tests/d1.test.js`, `tests/postgres.test.js`), `tests/api.test.js` e o diferencial JS x Rust (184 requisições) verdes. Exige paridade JS e Rust, por isso custo médio.

## Aplicação em 2026-12-15 (TASK-015, item 2)

Mapa e disponibilidade consultam apenas confirmadas da empresa com início anterior ao fim da janela e fim posterior ao início. O código ignorado é opcional. A ordem anterior foi mantida para o mapa escolher a mesma reserva quando duas cruzam a janela. Criação, edição e reativação mantêm a consulta anterior.

Nas duas rotas JS o layout da verificação do módulo é reutilizado na mesma requisição. Em Miniflare cada GET passou de dois batches e um SELECT a um batch e um SELECT. Com 29 reservas anteriores e uma na janela, o SELECT passou de 30 linhas devolvidas para uma. A listagem geral permaneceu em três idas e 30 linhas. Não se mediram linhas examinadas pelo banco nem latência remota.

Reprodução na raiz com PowerShell: `node _reversa_refactor/nucleo-api/transformations/OPP-20261215-d1e4/before-after/medir-d1.cjs $PWD.Path`. Para a base, usar o mesmo script com o caminho da revisão 690ef91 como argumento.
