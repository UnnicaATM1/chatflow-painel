# Adendo — Cancelar e alterar reserva pelo agente (feature 005)

Data: 2026-12-14. Rotas `GET /reservas/minhas`, `POST /reservas/:rid/cancelar` e `/alterar` (telefone como prova), filtro `ignorar` na disponibilidade e `mesaId` na alteração. Ações Alterar/Cancelar no Mapa. NicoChat: `listar_minhas_reservas`, `consultar_mesas_para_alterar`, `cancelar_reserva`, `alterar_reserva`. Spec: `sdd/reservas-cancelar-alterar.md`. Testes de contrato: TASK-013. Pendente: teste no WhatsApp real e capacidade real das mesas.
