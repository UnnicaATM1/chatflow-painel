---
schema_version: 1
id: TRF-OPP-20261215-d1e4
opportunity: OPP-20261215-d1e4
context: nucleo-api
verb: optimize
state: applied
preservation:
  method: equivalence-proof
measurement:
  before: {idas_empresa: 4, idas_mapa: 9, ms_empresa: 400, ms_mapa: 935}
  after: {idas_empresa: 1, idas_mapa: 3, ms_empresa: 174, ms_mapa: 462}
changes: [CHG-001.diff]
---
Aplicada em src/d1/repositorio.js após gate aprovado. npm test 376/376 e medição repetida no projeto (1 ida por leitura de empresa, 3 no mapa).
Pendência de cobertura: `empresaListarDoWorkspace` usa o mesmo montador mas não entrou na prova de equivalência; incluir antes de aplicar.
