# Plano: tutoriais de uso do ChatFlow Painel (T004, TASK-029)

Valem as "Regras para todos" de `docs/plano-mia-atualizacao.md`. Branch `tutoriais-uso`, pasta `chatflow-tutoriais`, só arquivos novos em `docs/tutoriais/`.

Público: Gestor e Equipe de um restaurante ou hotel, sem conhecimento técnico. Frases curtas, passos numerados, português do Brasil com acentos. A marca é sempre ChatFlow. Sem dados reais de clientes, senhas ou chaves. Nomes de botões e abas iguais aos do código (`web/app.js`, `web/mia.js`), conferidos um a um.

1. `mia.md`: o que é a MIA, como ler cada número, o que significam "Última atualização" e "Últimos dados recebidos em", como criar uma ação de melhoria e como apagar os dados de um contato.
2. `reservas-e-mapa.md`: ver o mapa, criar, alterar e cancelar uma reserva, e o Histórico.
3. `conhecimento-e-agente.md`: cadastrar informações para o agente responder e enviar o cardápio por link.
4. `usuarios-e-acesso.md`: camadas ADM, Gestor e Equipe, e como entrar no painel.
5. `adm-ligar-busca-da-mia.md`, só para o João: como cadastrar o segredo `CHATFLOW_CONVERSAS_CHAVES` na Cloudflare, primeiro no app de teste e depois em produção, conforme `docs/plano-mia-botao-buscar.md`. Caminhos de menu só com base em documentação oficial, com o endereço da fonte. O que não der para confirmar fica marcado "a conferir".
6. `README.md`: índice.

O botão que busca conversas (TASK-027) ainda está em construção: deixar esse trecho marcado e ajustar quando ficar pronto.

Aceite: cada passo conferido no código, lista do que não foi possível confirmar e nenhuma alteração fora de `docs/tutoriais/`.
