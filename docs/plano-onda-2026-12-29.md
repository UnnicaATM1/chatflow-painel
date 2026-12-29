# Onda de 29/12/2026: deixar o MIA Vigia pronto para ir ao ar

O teste real do Vigia espera duas chaves que só o João cadastra. Esta onda adianta tudo que não depende delas.

## Regras para todos

- Base: branch `feature-008-mia`, commit `ebeede3` ou mais novo. As pastas de trabalho agora ficam DENTRO do projeto (`Chat Flow Painel/chatflow-*`). Criar a sua com `git worktree add chatflow-<nome> -b <branch> feature-008-mia`.
- Commit local, sem push. Quem une e pede publicação é o T00.
- Proibido: gravar em banco remoto, publicar, ler ou imprimir chaves, abrir conversa de cliente, tocar em fluxos do ChatFlow.
- Texto de tela sempre "ChatFlow". Português com acentos.
- Suíte de testes em partes paralelas.

## Partes

| Setor | Parte | Aceite |
|---|---|---|
| T001 Frontend e Backend | Histórico: `mia_parametros_alterados` e `mia_vigia_alterado` legíveis (perguntas incluídas, removidas e mudadas; horário antes e depois), sem lista cortada. Texto do recurso "Base de conhecimento" (`web/app.js:797`) sem "lê pela API" | Teste novo, suíte verde, print com dados falsos |
| T002 Banco de dados | Ensaio LOCAL da subida da produção: banco na migração 0010 com dados inventados, aplicar 0011 a 0013, conferir contagens e chaves de API intactas; o código 0.3.1 continua funcionando com o banco em 0013 (volta atrás) | Relatório com comandos na ordem, resultado e como voltar |
| T003 Teste e API | Revisão independente de `chatflow/mia-vigia/`: conversa perdida, contada em dobro, duas cadeias, virada da meia-noite, painel e IA fora do ar | Defeitos com teste que falha antes da correção; não corrigir o fluxo, só relatar |
| T004 Tutoriais | Guia do ADM "Ligar o MIA Vigia em uma empresa": passos, onde colar cada chave, como saber que funcionou, erros comuns e lista para repetir em outra empresa | Conferido contra a tela do código; uma página; nenhum valor de chave |

## Contratos entre setores (não mudam nesta onda)

- API: `GET` e `PUT /empresas/{id}/mia/vigia` = `{ ativo, inicio, fim, dias, intervaloMin }`; rodada e fim como em `plano-mia-vigia.md`.
- Tabela `mia_vigia`: `empresa_id`, configuração, `proxima_em`, `rodada`, `rodada_ate`, `lido_ate`, `ultima_ok_em`.
- Evento do Histórico: `{ acao, antes, depois }`, como já é gravado. A parte do T001 muda só a exibição.
- Variáveis do canal: `mia_url`, `mia_empresa`, `mia_chave`, `mia_chave_conversas`, `mia_vigia_contatos` (`ninguem`, um contato ou `todos`).
