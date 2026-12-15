---
schema_version: 1
id: OPP-20261215-d1e4
display_number: 6
context: nucleo-api
verb: optimize
title: Ler a empresa em uma ida só ao D1, sem a checagem de revisão das leituras
target:
  files: [src/d1/repositorio.js]
  symbol: empresaObter, empresaListar, lerEmpresa, transacao
smell: toda leitura de empresa passa por `transacao` e faz 4 idas seguidas ao D1 (SELECT revisao, SELECT empresa, SELECT layout, SELECT revisao); `empresa()` é chamada por mapa, agente, disponibilidade e reservas
roi:
  confidence: yellow
  impact: hotpath: quase toda rota autenticada lê a empresa; a lentidão de 1 a 1,8 s por leitura registrada no HANDOFF casa com idas seriais ao D1
  cost: medium
  est_return: de 4 idas para 1 por leitura de empresa (empresa e layout em um `db.batch`, que é um instantâneo atômico), cortando o grosso da latência de leitura
state: proposed
traceability:
  soul: []
  specs: [_reversa_sdd/sdd/cadastro-mesas.md]
---

Antes observado: `store.empresaObter` e `empresaListar` estão na lista de leituras envolvidas em `transacao` (src/d1/repositorio.js, final do arquivo), e `lerEmpresa` faz mais um SELECT (layout) depois do SELECT da empresa. Transformação proposta: para leituras com `incluirConhecimento: false` (as da API do painel), buscar empresa e layout em um único `db.batch([...])` e devolver sem validar a revisão, porque o batch já é consistente. Manter `transacao` só onde há leitura de anexo no R2. Rede de segurança: `tests/d1.test.js`, `tests/api.test.js` e o worker D1 (`npm run test:worker:d1`) verdes antes e depois; medir idas ao D1 por requisição (contador no teste) antes de aplicar. Hipótese de ganho ainda não medida em produção.
