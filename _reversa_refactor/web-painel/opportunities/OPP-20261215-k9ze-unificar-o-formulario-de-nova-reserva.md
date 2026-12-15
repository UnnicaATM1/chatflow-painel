---
schema_version: 1
id: OPP-20261215-k9ze
display_number: 13
context: web-painel
verb: restructure
title: Unificar o formulário de nova reserva e a edição de reserva que hoje existem em três lugares
target:
  files: [web/app.js]
  symbol: NovaReserva, Mapa (nova reserva), LinhaReserva, AcoesReserva
smell: a mesma lógica de data, horário, pessoas, consulta de disponibilidade e envio está escrita em `NovaReserva` (aba Reservas), no modo nova reserva do `Mapa` e em `LinhaReserva`/`AcoesReserva`; cada ajuste precisa ser repetido
roi:
  confidence: red
  impact: a feature 006 repetiu o padrão; o risco é uma tela ficar com regra diferente da outra
  cost: medium
  est_return: um hook compartilhado (`useReservaForm`) e menos de 150 linhas a menos
state: proposed
traceability:
  soul: []
  specs: [_reversa_forward/006-mapa-nova-reserva/requirements.md]
---

Sem teste de interface, a confiança é 🔴: antes de transformar é preciso uma rede de caracterização (roteiro automatizado no navegador, por exemplo com o Chrome já usado nesta sessão, ou testes de componente). Só então extrair. Não muda API.
