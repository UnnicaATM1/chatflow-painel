# Roadmap 003 — Cardápio por link, com arquivo guardado no Backblaze B2

Abordagem: delta pequeno sobre o Conhecimento existente. O item de conhecimento já é um JSON guardado inteiro na coluna `item` (`db/migrations/0001_inicial.sql`), então um **tipo novo `link`** entra sem migração. O envio ao Backblaze B2 é um módulo novo em JS puro (`src/armazenamento-b2.js`), sem SDK, que o núcleo recebe por injeção, como já acontece com `mailer` e `plat`. O painel (`web/app.js`) ganha "Adicionar link" e "Enviar arquivo" na aba Conhecimento. O Rust recebe o tipo `link` (paridade do que não depende de rede).

## Princípios aplicados
Sem `.reversa/principles.md`. Valem as regras do repositório: fora de `src/node/` só JS padrão e Web API (regra do Worker); JSON com a mesma ordem de chaves em JS e Rust; segredos nunca em repositório, log, histórico ou mensagem. Sem conflito.

## Decisões técnicas
- D1 🟢 Tipo `link` no conhecimento: `{ titulo, tipo: 'link', link: { url, nome?, mime?, tamanho?, chave? }, criadoEm, atualizadoEm }`. `url` é obrigatória e `https` (validada, sem usuário e senha, até 500 caracteres); `chave` é o nome do objeto no bucket quando o arquivo foi enviado pelo painel. Limite: 20 itens `link` por empresa.
- D2 🟢 Assinatura AWS Signature V4 por Web Crypto (`crypto.subtle`: SHA-256 e HMAC-SHA-256), `PUT` de objeto no estilo caminho (`https://<endpoint>/<bucket>/<chave>`), região `us-east-005` extraída do endpoint, `x-amz-content-sha256` com o hash do corpo, sem `UNSIGNED-PAYLOAD`. O módulo recebe `fetch` por parâmetro para os testes usarem um S3 falso, sem rede.
- D3 🟢 Configuração por variáveis do Worker: `CHATFLOW_B2_KEY_ID` e `CHATFLOW_B2_APP_KEY` (segredos), `CHATFLOW_B2_BUCKET`, `CHATFLOW_B2_ENDPOINT`, `CHATFLOW_B2_URL_PUBLICA` (opcional). Faltando qualquer uma das quatro obrigatórias, o armazenamento fica `null` e a rota de envio responde 503 com "armazenamento de arquivos não configurado". O Node lê as mesmas de `process.env` (`src/node/inicializar.js`).
- D4 🟢 Rota nova `POST /empresas/:id/conhecimento/envio` com `{ titulo, arquivo: { nome, base64 }, itemId? }`: valida (PDF, JPEG, PNG, WebP; magic bytes; 10 MB), gera a chave `<empresa>/<AAAAMMDD>-<aleatório>.<ext>`, envia ao B2 e cria o item `link` (ou, com `itemId`, troca o arquivo do item existente). Só equipe/gestor/adm (mesma regra de escrita do conhecimento). Resposta: o item público.
- D5 🟢 Rota existente `POST/PATCH /empresas/:id/conhecimento` passa a aceitar `tipo: 'link'` com `link: { url, nome? }` (cadastro manual, sem upload). Histórico igual aos demais itens de conhecimento; `resumo()` inclui `link.url`, `nome` e `chave`.
- D6 🟢 Contexto: `GET /empresas/:id/contexto` ganha `links: [{ titulo, url }]` e o prompt ganha a seção "Links para enviar ao cliente" com a instrução de enviar o endereço quando o cliente pedir o cardápio, a tabela de preços ou outro arquivo. A busca (`/conhecimento/buscar`) devolve itens `link` pelo título (como documento sem texto).
- D7 🟡 Rust (`rust/one-core/src/conhecimento.rs`, `contexto.rs`): tipo `link`, validação, `publica`, `resumo`, contexto e busca iguais ao JS. A rota `.../conhecimento/envio` responde 501 ("envio de arquivo disponível só no Worker"). Premissa registrada em `questions.md`.
- D8 🟡 Painel: aviso fixo "O bucket é público. Não envie documento sensível." ao lado do botão de envio. Para o arquivo antigo no bucket nada é apagado (ciclo de vida do bucket "manter todas as versões").

## Delta arquitetural
`src/conhecimento.js` (tipo `link`, validação do endereço, `publica`, `resumo`, busca); novo `src/armazenamento-b2.js`; `src/nucleo.js` (rota `envio`, injeção de `armazenamento`, limite do corpo); `src/contexto.js` (links e prompt); `src/node/inicializar.js` e `worker/index.js` (ler as variáveis e montar o armazenamento); `web/app.js` (aba Conhecimento); `rust/one-core/src/conhecimento.rs`, `contexto.rs` e `nucleo.rs` (rota 501). Sem mudança em `one-store` (o item é JSON).

## Delta de dados
Nenhuma tabela ou coluna nova. Itens antigos seguem válidos. Ver `data-delta.md`.

## Delta de contratos
`GET /empresas/:id/contexto` ganha `links`; `POST /empresas/:id/conhecimento` aceita `tipo: 'link'`; nova `POST /empresas/:id/conhecimento/envio`. Todas aditivas. Ver `interfaces/cardapio-link-http.md`.

## Plano de migração
Sem migração de banco. Publicação: staging primeiro; o João cadastra as quatro variáveis e as duas chaves do B2 no Cloudflare (`wrangler secret put`, no staging e depois na produção) antes de testar o envio. Sem as variáveis o painel continua funcionando e só o envio de arquivo avisa.

## Marcos
1. M1 — Núcleo: tipo `link`, validação, histórico, contexto e busca (JS) com testes.
2. M2 — Armazenamento B2: assinatura SigV4, rota de envio e testes com S3 falso.
3. M3 — Painel: aba Conhecimento com link e envio.
4. M4 — Rust: paridade do tipo `link` e contexto, rota de envio 501, régua JS x Rust.
5. M5 — Documentação (`docs/`), HANDOFF e `.env.example`.
