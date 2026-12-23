# Plano: ajuste do espelho para o ambiente de teste (T002, TASK-030)

Base: `docs/relatorio-pasta-principal.md`. Branch `espelho-wrangler`, pasta `chatflow-espelho`, a partir da `feature-008-mia`. Valem as "Regras para todos" de `docs/plano-mia-atualizacao.md`.

1. Copiar da pasta principal, sem alterá-la, o ajuste de `scripts/espelhar-para-teste.mjs` e a asserção de `tests/espelhar-para-teste.test.js`.
2. Incorporar as instruções de `docs/espelho-teste.md`, corrigindo o que o script atual já faz.
3. Incluir os dois relatórios históricos da TASK-021, com data e commit no topo.
4. Não executar o espelho contra banco real, nem em simulação remota. Não tocar em `HANDOFF.md` nem no commit `72bf560`.

Aceite: testes do espelho e suíte completa sem falhas; pasta principal com as mesmas 6 alterações.
