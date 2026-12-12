# Delta de dados — 003

Nenhuma tabela, coluna ou migração nova. O item de conhecimento é um JSON na coluna `item` (`db/migrations/0001_inicial.sql`).

Novo formato de item, tipo `link`:

```json
{ "titulo": "Cardápio Park Foz", "tipo": "link",
  "link": { "url": "https://…", "nome": "cardapio.pdf", "mime": "application/pdf", "tamanho": 1234567, "chave": "empresa_1/20261212-ab12cd34.pdf" },
  "criadoEm": "…", "atualizadoEm": "…" }
```

`nome`, `mime`, `tamanho` e `chave` só existem quando o arquivo foi enviado pelo painel. No link colado à mão há só `url` (e `nome` opcional).
