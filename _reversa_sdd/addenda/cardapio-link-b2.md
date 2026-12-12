# Adendo — Cardápio por link (feature 003)

Data: 2026-12-12. Origem: `_reversa_forward/003-cardapio-link-b2/`.

- Conhecimento ganha o tipo `link` (`link: { url, nome?, mime?, tamanho?, chave? }`), sem migração (item é JSON). Limite de 20 por empresa; `url` só https, sem usuário e senha, até 500 caracteres.
- Rota nova `POST /empresas/:id/conhecimento/envio`: PDF, JPEG, PNG ou WebP até 10 MB (magic bytes), enviado ao Backblaze B2 (API S3, AWS SigV4 por Web Crypto, `src/armazenamento-b2.js`); chave de objeto gerada no servidor; com `itemId` troca o arquivo. 503 sem as variáveis `CHATFLOW_B2_*`; 502 se o B2 recusar. Só equipe/gestor/adm.
- `GET /empresas/:id/contexto` ganha `links` e a seção "Links para enviar ao cliente" no `prompt`; links saem da base de conhecimento do prompt. A busca devolve o link pelo título.
- Rust: paridade do tipo `link`, contexto e busca; a rota de envio responde 503 "armazenamento de arquivos não configurado" (premissa: envio só no Worker).
- Segredos do B2 só como secrets do Worker; nunca em log, histórico, resposta ou erro.
- Impacto: `src/conhecimento.js`, `src/contexto.js`, `src/nucleo.js`, `src/armazenamento-b2.js`, `src/node/inicializar.js`, `worker/index.js`, `web/app.js`, `rust/one-core/src/{conhecimento,contexto,nucleo}.rs`.
