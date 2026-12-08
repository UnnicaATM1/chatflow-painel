# Espelho do D1 de produção para teste

O João executa este procedimento no próprio terminal. O script lê `chatflow-prod` e destina a cópia a `chatflow-staging`. A gravação substitui dados existentes no teste e encerra as sessões do acesso por workspace. Consulte o [plano de homologação](plano-ambiente-teste.md).

**Situação da TASK-011** — Os 16 testes locais passaram com SQLite em memória e um dublê do Wrangler. A execução remota segue pendente. A instalação local do Wrangler 4 atual pode falhar na etapa de localização do executável, pois o pacote não exporta o caminho que o script tenta resolver. A revisão também apontou limites na validação da conta e na busca de dados em texto livre. [Manifesto do Wrangler](https://github.com/cloudflare/workers-sdk/blob/main/packages/wrangler/package.json)

## Comandos

Use o Node.js 24 e o Wrangler autenticado na conta correta. Execute na raiz do projeto com o `wrangler.jsonc` revisado. Para uma gravação, escolha um período sem alterações no teste e guarde o ponto de recuperação descrito abaixo.

```powershell
# 1. Dry-run padrão. Mostra as contagens previstas e as atuais do teste.
node scripts/espelhar-para-teste.mjs --destino chatflow-staging

# 2. Gravação com anonimização, opção recomendada após conferir o dry-run.
node scripts/espelhar-para-teste.mjs --destino chatflow-staging --gravar

# 3. Modo completo, alternativa à etapa 2.
# Confira o dry-run no mesmo modo antes de gravar.
node scripts/espelhar-para-teste.mjs --destino chatflow-staging --completo
node scripts/espelhar-para-teste.mjs --destino chatflow-staging --gravar --completo
```

O dry-run exporta a origem para um arquivo temporário local e executa consultas de migrações e contagens no teste. A gravação do banco exige `--gravar`. O relatório compara as contagens previstas com as do destino antes e depois da importação. O dry-run descreve os efeitos no condicional e deixa a última coluna sem contagem de gravação.

## Dados copiados

| Grupo | Resultado no teste |
| --- | --- |
| `workspaces`, `empresas`, `ambientes`, `mesas` | Substituídos. O registro da chave de API da empresa inclui o hash. |
| `reservas`, `reservas_codigos`, `historico` | Substituídos. Os códigos de reservas já emitidos vêm junto. |
| `conhecimento` | Texto, tabelas e metadados de documentos são copiados. Os arquivos do R2 ficam fora da cópia. |
| `membros`, `membro_empresas` | Substituídos. Vão os dados dos membros, os vínculos e os hashes das senhas com seus parâmetros. Assim membros com senha definida podem fazer novo login no teste. |
| `sessoes_acesso`, `tentativas_login`, `tokens_senha` | Ficam vazias após a gravação. Convites e redefinições pendentes não são transferidos. |

`adm_emails`, `usuarios`, `usuario_empresas`, `sessoes`, `tentativas_admin` e `idempotencia` ficam fora da cópia. A exclusão das empresas antigas do teste apaga por cascata registros locais de `usuario_empresas` e `idempotencia`. A rotina mantém o esquema e o registro de migrações do destino.

O relatório conta os itens de conhecimento com referência a anexo. A cópia transfere a referência, sem transferir nem verificar o objeto no bucket de teste. O download depende de um objeto correspondente no R2 de teste.

## Anonimização e LGPD

Por padrão, o script troca nome, contato e observação nas colunas de reserva e nos campos reconhecidos dentro do JSON do histórico. A troca percorre objetos e listas aninhados. Um evento inválido ou que não seja um objeto JSON interrompe o modo anonimizado antes de gravar. A conferência adicional procura valores originais recolhidos nos campos reconhecidos. Para valores curtos, ela compara o valor inteiro. Dados que só aparecem em outros campos ou em texto livre sem correspondência com os campos reconhecidos podem permanecer. Os dados dos membros e o conteúdo do conhecimento são copiados sem essa revisão.

`--completo` conserva os dados pessoais de clientes nas tabelas copiadas, incluindo contatos e observações. Use somente se houver finalidade e base legal para o tratamento no ambiente de teste. Restrinja o acesso aos dados e defina por quanto tempo ficam no teste e nos backups. As exclusões da tabela acima e a lacuna do R2 continuam valendo.

## Trava do destino

Passe `--destino chatflow-staging` uma vez, com o nome exato em `env.staging.d1_databases[0].database_name` no `wrangler.jsonc`. A trava recusa nome diferente, espaço a mais, diferença de caixa, destino ausente, destino repetido e argumentos desconhecidos. Produção aceita apenas a exportação. Os comandos para o teste passam `--env staging`.

O script exige `database_id` presentes e distintos e passa o caminho absoluto do `wrangler.jsonc` do projeto a cada comando. Ele usa a conta selecionada pelo Wrangler, então confirme que ela corresponde ao projeto. Se aparecer `RECUSADO`, confira o comando, o arquivo de configuração e a conta antes de repetir o dry-run. Se o destino esperado continuar recusado, envie apenas a mensagem sanitizada ao T002, sem dumps, chaves ou dados pessoais.

Se as migrações divergirem, alinhe o esquema de staging pelo procedimento de homologação e repita o dry-run. Se a origem não trouxer o histórico das migrações, o dry-run avisa e a gravação é recusada.

## Backup e restauração

`--gravar` guarda o export anterior do teste em `backups/espelho-teste-antes-<data>.sql`. Mantenha `backups/`, já ignorada pelo Git, em local de acesso restrito. Para mudar a pasta, use `--backup-dir` com um caminho entre aspas se houver espaços. O script recusa aspas no valor, caracteres de controle, metacaracteres de shell e caminhos que começam com hífen. O script tenta apagar os temporários no encerramento normal. Após uma interrupção abrupta, verifique se ficaram arquivos `backups/.espelho-*.sql`. O dump temporário da origem pode conter dados pessoais mesmo no dry-run.

Se a importação falhar ou as contagens divergirem, o script tenta repor as tabelas que controla. A restauração inclui `usuario_empresas` e `idempotencia`, removidas por cascata na importação. O script compara as contagens com o backup antes de informar sucesso. Para recuperar todo o estado do D1 de teste no mesmo banco, o procedimento recomendado é guardar o bookmark imediatamente antes de `--gravar`.

```powershell
npx wrangler d1 time-travel info chatflow-staging --env staging

# Se precisar recuperar o estado anterior, informe o bookmark que você guardou.
$bookmark = Read-Host 'Bookmark do staging antes da gravação'
npx wrangler d1 time-travel restore chatflow-staging --env staging --bookmark $bookmark
```

Confirme no prompt que o banco é `chatflow-staging`. O Time Travel sobrescreve o D1 de teste com o ponto escolhido e depende da janela de retenção. Ao final, confira o acesso, as empresas e as reservas. [Time Travel do D1](https://developers.cloudflare.com/d1/reference/time-travel/)

Se precisar restaurar **a partir do arquivo SQL**, use um D1 vazio reservado para recuperação de teste, criado na conta correta. O dump inclui o esquema e pode colidir com tabelas e registros de um D1 já populado.

```powershell
$backupEspelho = Read-Host 'Caminho do backup em backups/espelho-teste-antes-<data>.sql'
npx wrangler d1 execute chatflow-staging-recuperacao --remote --file $backupEspelho
```

Use `chatflow-staging-recuperacao` somente se esse for o nome do D1 vazio que você verificou. Depois de validar o banco recuperado, aponte o binding `DB` de `env.staging` para ele e publique somente staging. A restauração do D1 não restaura objetos do R2. [Importação e exportação do D1](https://developers.cloudflare.com/d1/best-practices/import-export-data/)
