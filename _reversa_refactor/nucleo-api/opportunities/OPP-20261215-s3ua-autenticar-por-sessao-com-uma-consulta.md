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
state: applied
traceability:
  soul: []
  specs: [_reversa_sdd/sdd/acesso-workspaces.md]
---

Antes: src/nucleo.js linhas 55 a 92 (`autenticarAcesso` e `autenticar`). Proposta: métodos `sessaoComUsuario(hash)` e `acessoSessaoComMembro(hash)` que devolvem os dois registros juntos, mantendo a regra (sessão expirada ou usuário inativo recusa). Rede: `tests/usuarios-api.test.js`, `tests/acesso-api.test.js`, diferencial de usuários e de acesso. Cuidado: a lógica de camada fica em `permissoes.js` e `permissoes.rs`; esta mudança não toca nela.

## Aplicação em 2026-12-15 (TASK-015, item 3)

A autenticação lê a sessão com os dados públicos do usuário ou com o nome e o estado atual do membro. As empresas vêm na mesma instrução, em ordem. Uma sessão sem empresas continua visível ao verificador e a autenticação do iFrame continua recusando sessão sem membro ativo. Em Rust a leitura usa uma única trava do repositório em memória.

O Postgres mantém apenas o modelo de acesso por workspace. A consulta de sessão global continua retornando `null` nesse modo. Não houve migração de esquema nem alteração de permissões.

### Medição local com Miniflare

| GET /eu com uma empresa permitida | f54de07 | Após a mudança |
| --- | --- | --- |
| Usuário global | 3 first + 1 all | 1 all |
| Membro de workspace | 2 first + 2 all | 1 all |

As duas chamadas lógicas anteriores também liam empresas e, no fluxo global, credenciais. O contador registra chamadas ao D1, sem estimar linhas examinadas nem latência remota. Para repetir, execute `node _reversa_refactor/nucleo-api/transformations/OPP-20261215-d1e4/before-after/medir-d1.cjs $PWD.Path` na raiz. Para a linha de base, use o mesmo script com o caminho da revisão f54de07 como argumento.

Os testes de contrato em `tests/contrato-usuarios.test.js` e `tests/contrato-acesso.test.js` cobrem usuários e membros atualizados, empresas permitidas, sessão removida, expiração e reautenticação.
