# Investigação 008

## Alternativas avaliadas

1. **Guardar como `empresas.modulos.mia`.** Rejeitada: o Rust lê esse JSON e `MODULOS_PADRAO` é comum aos repositórios; mexer ali arrisca o que funciona. A tabela `mia_acesso` separa tudo.
2. **Puxar as conversas direto da API do NicoChat.** Adiada: exigiria guardar a chave do NicoChat por workspace no painel, mais superfície de segredo e de falha. O envio pelo fluxo usa a chave da empresa que já existe.
3. **Guardar as mensagens cruas e analisar depois.** Rejeitada: peso de LGPD e de armazenamento sem necessidade. O resumo, o desfecho e a contagem de termos respondem tudo que foi pedido.
4. **Classificar com IA no painel.** Adiada: custo, chave de modelo e risco de erro. O fluxo do NicoChat já sabe se a pessoa concluiu, desistiu ou reclamou.
5. **Rota única pesada com todos os agregados.** Rejeitada para palavras e motivos (tamanho e custo); `resumo` junta o que é barato (funil, canais, usuários, série) e o resto tem rota própria.

## Padrões do projeto que a MIA segue

- Despachante `rotasX(c)` que devolve `null` quando a rota não é dele (`src/rotas-usuarios.js`).
- Operações SQL compartilhadas entre SQLite e D1 (`src/acesso.js`, `operacoesAcessoSql`) e versão em memória idêntica.
- Migração idêntica em `db/migrations` e `src/d1/migrations`, conferida por teste.
- Auditoria por `registrar` do histórico, sem dado sensível.
- Núcleo sem Node: nada de `node:*` em `src/*.js`.

## Pontos de atenção encontrados

- `scripts/espelhar-para-teste.mjs` e `tests/d1-para-postgres.test.js` enumeram migrações ou tabelas (R1 e R2).
- `web/app.js` não tem teste de interface; a aba nova é conferida pelo roteiro de navegador.
- Permissões em `src/permissoes.js` espelham `permissoes.rs`; por isso a MIA tem a sua tabela de níveis própria (D7).
