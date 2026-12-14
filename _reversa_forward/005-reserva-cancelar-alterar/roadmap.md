# Roadmap 005

Abordagem: rotas novas no núcleo (`src/nucleo.js`, `rust/one-core`), filtro `ignorar` na disponibilidade, ações no Mapa (`web/app.js`) e funções/sub-fluxos no NicoChat. Sem migração de banco.

- D1 🟢 Telefone como prova (9 últimos dígitos) em vez de token por cliente.
- D2 🟢 Função separada `consultar_mesas_para_alterar` (usa `ignorar`) para o agente não achar que a própria mesa está ocupada.
- D3 🟡 Capacidade real das mesas pendente.

Marcos: M1 rotas e tela (`fd3d052`); M2 funções NicoChat e testes no sandbox (listar, alterar horário, trocar mesa, recusar 6 pessoas, cancelar); M3 testes de contrato (TASK-013, `375f2d4`).
