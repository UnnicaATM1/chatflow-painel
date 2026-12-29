# Ensaio local da subida da produção (0.3.1 → 0.3.2)

Data: 29/12/2026 · TASK-043 · branch `ensaio-producao` (sobre `feature-008-mia`, `6656511`).
Tudo local: D1 em memória (Miniflare), dados inventados (`ensaio_a`, `ensaio_b`, contatos `h-c1`…). Nenhum banco remoto, nenhuma chave real, nenhum arquivo do projeto alterado além do script e deste relatório.

## O que foi ensaiado

Script: `scripts/ensaio-subida-producao.cjs <pasta do código 0.3.1> [pasta do código novo]`. O código 0.3.1 é a worktree `chatflow-v031` (commit `6fa849b`, `package.json` 0.3.1). As migrações 0001 a 0010 são idênticas nas duas versões (conferido byte a byte).

| Fase | O que faz | Resultado |
|---|---|---|
| 1 | Banco em 0010 pelo código 0.3.1; 2 empresas, 4 reservas, MIA ligada com 3 conversas e 1 ação | 2 empresas, 4 reservas, 4 históricos, 3 conversas, 1 acesso MIA, 1 ação |
| 2 | Aplica 0011, 0012 e 0013 do código novo, nesta ordem | 5 tabelas novas criadas (`mia_apagados`, `mia_parametros`, `mia_parametros_seq`, `mia_respostas`, `mia_vigia`) |
| 3 | Compara contagens e uma impressão digital (SHA-256) de `empresas` (inclui a coluna `chave` e `workspace_id`), `reservas`, `mia_conversas` e `mia_acesso` (inclui o sal) | Idênticas; tabelas novas vazias |
| 4 | **Volta atrás**: código 0.3.1 sobre o banco em 0013 | Lista e cria reserva, cancela, grava conversa da MIA, lê o funil, aplica retenção, lê empresa e histórico, exclui empresa: tudo 200/OK |
| 5 | Código novo usa Vigia, parâmetros, respostas e contato apagado | Grava e lê |
| 6 | Volta atrás com as tabelas novas **cheias** | Código 0.3.1 lê, aplica retenção e exclui a empresa; a cascata limpa as 6 tabelas, sem sobra |

Saída final: `ENSAIO COMPLETO: tudo conferido` (exit 0).

## Para repetir

```
git worktree add --detach chatflow-v031 6fa849b      # código 0.3.1
git worktree add chatflow-mia-ensaio -b ensaio-producao feature-008-mia
# junction de node_modules para uma pasta com dependências instaladas
node scripts/ensaio-subida-producao.cjs ../chatflow-v031
```

## Ordem na produção (comandos para o João, NÃO executados aqui)

1. Antes de tudo, exportar um backup do D1: `npx wrangler d1 export chatflow-prod --remote --output backup-pre-0013.sql` (guardar fora do repositório).
2. Aplicar as migrações pendentes **antes** de publicar o Worker novo: `npx wrangler d1 migrations apply chatflow-prod --remote` (usa `migrations_dir = src/d1/migrations`; aplica 0011, 0012 e 0013 em ordem, cada uma só tabelas novas).
3. Conferir: `npx wrangler d1 execute chatflow-prod --remote --command "SELECT name FROM sqlite_master WHERE name LIKE 'mia_%' ORDER BY name"` deve listar as 5 tabelas novas, além de `mia_acesso`, `mia_conversas`, `mia_termos`, `mia_acoes` (as de 0010).
4. Só então publicar o Worker 0.3.2.
5. Primeira conferência do app: abrir o painel, listar uma empresa, abrir a tela da MIA.

## Como voltar

- **Só o código** (o caso comum): republicar o Worker 0.3.1 (`6fa849b`). O banco pode ficar em 0013: o ensaio (fases 4 e 6) prova que o 0.3.1 funciona com as tabelas novas vazias ou cheias e que excluir empresa continua limpando tudo, porque as chaves estrangeiras têm `ON DELETE CASCADE`.
- **O banco não precisa voltar.** As três migrações são aditivas (nenhuma tabela ou coluna antiga muda); por isso não existe passo de desfazer. Se, mesmo assim, fosse necessário, restaurar o backup do passo 1 perde o que foi gravado depois dele, então só como último recurso.
- Dados que o código novo gravou nas tabelas novas (Vigia, parâmetros, respostas, contatos apagados) ficam guardados e voltam a ser usados quando o Worker novo for publicado de novo. Observação: com o 0.3.1 no ar, um pedido de "apagar contato" feito antes não é mais respeitado pela busca (o 0.3.1 não consulta `mia_apagados`).

## Limites do ensaio (não verificado)

- É D1 local do Miniflare, não o D1 real: o `d1 migrations apply` remoto, o tempo das migrações e a tabela `d1_migrations` não foram exercitados.
- O Worker publicado (bundle) não foi testado; o ensaio usa o repositório D1 e o núcleo das rotas dos dois códigos.
- Não houve dados reais; volume de produção não medido (as migrações só criam tabelas vazias, então o custo esperado é desprezível).
- Suíte completa não rodada (fica com o T00).

## Validação do T00 (29/12/2026)

- Ensaio repetido pelo T00: `ENSAIO COMPLETO`, exit 0.
- `d1_migrations` da produção lida (só SELECT): 0001 a 0010 registradas e nenhuma tabela nova presente. O `migrations apply` deve encontrar exatamente 0011, 0012 e 0013.
