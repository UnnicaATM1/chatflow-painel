---
schema_version: 1
id: OPP-20261215-s3ua
display_number: 8
context: nucleo-api
verb: optimize
title: Autenticar por sessão com uma consulta só (sessão e usuário juntos)
target:
  files: [src/nucleo.js, src/d1/usuarios.js, src/acesso.js]
  symbol: autenticar, autenticarAcesso
smell: cada requisição com sessão faz 2 idas seguidas ao D1 (`sessaoPorHash` e depois `usuarioObter`; no iFrame `acessoSessaoPorHash` e `membroObter`) antes de qualquer trabalho da rota
roi:
  confidence: yellow
  impact: toda rota do painel paga essa espera; é o piso de latência de qualquer tela
  cost: medium
  est_return: metade das idas na autenticação (JOIN de sessão com usuário ou membro em uma instrução)
state: proposed
traceability:
  soul: []
  specs: [_reversa_sdd/sdd/acesso-workspaces.md]
---

Antes: src/nucleo.js linhas 55 a 92 (`autenticarAcesso` e `autenticar`). Proposta: métodos `sessaoComUsuario(hash)` e `acessoSessaoComMembro(hash)` que devolvem os dois registros juntos, mantendo a regra (sessão expirada ou usuário inativo recusa). Rede: `tests/usuarios-api.test.js`, `tests/acesso-api.test.js`, diferencial de usuários e de acesso. Cuidado: a lógica de camada fica em `permissoes.js` e `permissoes.rs`; esta mudança não toca nela.
