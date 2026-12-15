---
schema_version: 1
id: OPP-20261215-f6lp
display_number: 12
context: web-painel
verb: optimize
title: Mapa e abas buscam menos dados e não repetem o que já têm
target:
  files: [web/app.js]
  symbol: Mapa, Reservas, Conhecimento
smell: o Mapa baixa `/reservas` inteiro (todas as datas) a cada recarga e ainda `/mapa`; cada troca de aba refaz as chamadas; a lista de reservas cresce com o tempo
roi:
  confidence: yellow
  impact: a tela mais usada pela equipe e a que mais cresce com o uso
  cost: medium
  est_return: Mapa pede só reservas de hoje em diante (filtro no servidor) e as abas reaproveitam a última resposta enquanto revalidam
state: applied
traceability:
  soul: []
  specs: [_reversa_forward/006-mapa-nova-reserva/requirements.md]
---

Antes: `Mapa` em web/app.js faz `GET /empresas/:id/reservas` sem filtro. Proposta: parâmetro `a_partir_de=<data>` na lista (tocaria a API, JS e Rust) ou usar apenas o `/mapa`; cache simples por empresa e aba com revalidação ao voltar. Rede: não há teste de interface; exige prova por roteiro no navegador (criar reserva, nova reserva no mapa, cancelar) antes e depois, por isso 🟡. Depende da OPP-r7wk para o ganho no servidor.

## Aplicação em 2026-12-15 (TASK-016)

O Mapa consulta /reservas?a_partir_de=AAAA-MM-DD com o dia local de hoje. Para ações em uma data anterior, consulta apenas aquele dia. JS e Rust validam a data, devolvem 400 para valor vazio ou impossível e preservam ordem e campos. O limite é inclusivo e se combina com data por interseção. Sem filtros a lista continua completa. O diferencial executou 194 requisições com zero diferenças.

O filtro ocorre antes da projeção pública na API, depois da leitura do repositório. A redução é na resposta HTTP. A TASK-015 trata as consultas de mapa e disponibilidade. Reaproveitamento entre abas fica fora da TASK-016.
