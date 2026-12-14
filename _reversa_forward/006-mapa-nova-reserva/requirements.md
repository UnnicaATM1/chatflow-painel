# Requisitos 006 — Mapa de mesas: próximas sob demanda e nova reserva no mapa

Pedido (14/12/2026, João). Commit `a96f5f0`.

- RF1 🟢 A lista "Próximas reservas" não aparece sozinha: fica atrás do botão "Ver próximas reservas (N)", que mostra e esconde.
- RF2 🟢 O mapa abre na data e no horário da próxima reserva e destaca a mesa dela em laranja; clicar abre o detalhe.
- RF3 🟢 Botão "+ Nova reserva" no mapa: a equipe escolhe data e horário no mapa, informa pessoas, nome, contato e observação e toca numa mesa livre; "Confirmar reserva" grava (mesmo POST da aba Reservas, com chave de idempotência).
- RF4 🟢 No modo nova reserva, mesas ocupadas ou menores que o número de pessoas ficam desabilitadas; conflito (409) mostra mensagem e pede outra mesa.
- RF5 🟢 Editar e cancelar seguem no detalhe da mesa (feature 005).
- Fora de escopo 🟡: "telinha separada para ver tudo" (o João disse "não sei"); por ora valem o seletor de data do mapa e a aba Reservas.
- Só `web/app.js` e `web/index.html`; sem mudança de API, dados ou Rust.
