# Medição (Miniflare local, 15 repetições, mesma entrada)

Complexidade antes: O(1) idas ao D1 por leitura, mas com 4 idas seriais (revisão, empresa, layout, revisão). Depois: 1 ida (`db.batch`).

| Operação | Idas antes | Idas depois | ms antes | ms depois |
|---|---|---|---|---|
| empresaObter (sem conhecimento) | 4 | 1 | 400 | 174 |
| empresaListar (sem conhecimento) | 4 | 1 | 350 | 77 |
| GET /mapa | 9 | 3 | 935 | 462 |
| GET /agente | 4 | 1 | 404 | 172 |
| GET /disponibilidade | 9 | 3 | 932 | 465 |
| GET /reservas | 9 | 3 | 937 | 466 |

Limite: o Miniflare simula cerca de 100 ms por ida; em produção o ganho depende da latência real do D1, ainda não medida. O número que vale é o de idas.
