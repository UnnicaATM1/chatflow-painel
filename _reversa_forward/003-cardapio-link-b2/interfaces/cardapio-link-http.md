# Contrato HTTP — 003

- `POST /empresas/:id/conhecimento` aceita `{ tipo: 'link', titulo, link: { url, nome? } }` (cadastro manual). `url` precisa ser `https`, sem usuário e senha, até 500 caracteres.
- `PATCH /empresas/:id/conhecimento/:itemId` aceita `{ titulo?, link? }` em item do tipo `link`.
- `POST /empresas/:id/conhecimento/envio` com `{ titulo, arquivo: { nome, base64 }, itemId? }`: envia ao Backblaze B2 (PDF, JPEG, PNG ou WebP, até 10 MB) e cria o item `link`; com `itemId` troca o arquivo do item. Erros: 400 (tipo, tamanho, conteúdo), 403 (permissão), 503 (armazenamento não configurado), 502 (falha do B2, sem detalhe de credencial); no Rust, 501.
- `GET /empresas/:id/contexto` ganha `links: [{ titulo, url }]`.
- Variáveis do Worker: `CHATFLOW_B2_KEY_ID` e `CHATFLOW_B2_APP_KEY` (segredos), `CHATFLOW_B2_BUCKET`, `CHATFLOW_B2_ENDPOINT`, `CHATFLOW_B2_URL_PUBLICA` (opcional).
