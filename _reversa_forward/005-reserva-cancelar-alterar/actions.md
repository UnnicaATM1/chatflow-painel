# Actions 005

Resumo: 6 ações (registro retroativo).

| ID | Descrição | Dependências | Arquivo alvo | Confidência | Status |
|----|-----------|--------------|--------------|-------------|--------|
| T001 | Rotas `minhas`, `cancelar`, `alterar` em JS e Rust | — | `src/nucleo.js`, `rust/one-core/src/nucleo.rs` | 🟢 | [X] |
| T002 | Filtro `ignorar` na disponibilidade e `mesaId` na alteração | T001 | `src/reservas.js`, `rust/one-core/src/reservas.rs` | 🟢 | [X] |
| T003 | Ações Alterar/Cancelar no detalhe da mesa | T001 | `web/app.js` | 🟢 | [X] |
| T004 | Funções e sub-fluxos no NicoChat, agente atualizado | T001 | NicoChat (canal f321777) | 🟢 | [X] |
| T005 | Testes de contrato JS e diferencial Rust | T001 | `tests/api.test.js`, `tests/diferencial-rust.js` | 🟢 | [X] |
| T006 | Teste no WhatsApp real do João (telefone real) | T004 | — | 🟡 | [ ] |
