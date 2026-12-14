# Requisitos 005 — Cliente cancela ou altera a própria reserva pelo agente

Pedido (12/12/2026): o agente do NicoChat confirmou uma reserva no WhatsApp mas ela não aparecia no Mapa de Mesas; o João pediu também cancelar (cliente desmarca) e modificar a reserva. Feature feita **antes** do registro no Reversa; este documento é o registro retroativo. Commit `fd3d052`.

## Requisitos funcionais
- RF1 🟢 `GET /empresas/:id/reservas/minhas?contato=` lista as reservas ativas do telefone informado.
- RF2 🟢 `POST /empresas/:id/reservas/:rid/cancelar` cancela e libera a mesa.
- RF3 🟢 `POST /empresas/:id/reservas/:rid/alterar` muda data, horário, pessoas, mesa (`mesaId`) e observação.
- RF4 🟢 O telefone é a prova de posse: só vale se bater com o contato da reserva (9 últimos dígitos); senão a resposta é recusa, sem revelar a reserva.
- RF5 🟢 `GET /empresas/:id/disponibilidade?...&ignorar=<codigo>` não conta a própria reserva como ocupada, para permitir manter ou trocar de mesa.
- RF6 🟢 Alteração impossível (sem mesa, capacidade excedida) é recusada e a reserva fica como estava.
- RF7 🟢 Cancelar e alterar entram no Histórico, com desfazer onde já existia.
- RF8 🟢 Mapa de Mesas: detalhe da mesa com "Alterar reserva" e "Cancelar reserva".

## NicoChat (canal f321777, agente Nico ONE)
Funções em português: `listar_minhas_reservas`, `consultar_mesas_para_alterar`, `cancelar_reserva`, `alterar_reserva`, com sub-fluxos "ONE WF - ...". Regra do agente: listar pelo telefone do chat, dizer o que vai mudar e esperar o "sim" antes de cancelar ou alterar. Funções antigas (`search_company_knowledge`, `check_table_availability`, `book_table`) seguem em inglês.

## Premissas e dúvidas
- 🟡 Capacidade das mesas assumida 4 (o João informa a real).
- 🟡 Cancelar reserva já cancelada devolve 200 sem efeito (decisão aberta: 409?).
- 🟢 Paridade JS e Rust; testes de contrato na TASK-013 (`tests/api.test.js`, `tests/diferencial-rust.js`).
