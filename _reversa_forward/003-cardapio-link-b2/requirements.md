# Requirements 003 — Cardápio por link, com arquivo guardado no Backblaze B2

Fontes: pedido do João em 2026-12-12; `src/conhecimento.js` (tipos, limites, busca), `src/contexto.js` (o que o agente recebe), `web/app.js` (aba Conhecimento), `worker/index.js` e `wrangler.jsonc` (variáveis do Worker), `rust/one-core/src/conhecimento.rs`, `db/migrations/0001_inicial.sql` (o item de conhecimento é um JSON, sem coluna por tipo), feature 001 (`_reversa_forward/001-agentes-reservas`).

## Problema 🟢
O agente do NicoChat não tem como mandar o cardápio ao cliente: o conhecimento guarda texto, tabela e documento, mas o documento fica dentro do painel (limite de 4 MB, só leitura de texto). Para enviar o cardápio no WhatsApp o agente precisa de um **link público**. Hoje a equipe teria de subir o arquivo em outro lugar e colar o endereço à mão, sem controle e sem histórico.

## Requisitos funcionais
- RF1 🟢 Novo tipo de item de conhecimento, `link`, com título, endereço público (`https://…`) e, opcionalmente, nome do arquivo, tipo (`application/pdf`, `image/jpeg`, `image/png`, `image/webp`) e tamanho. Serve para cardápio, tabela de preços em PDF e qualquer arquivo que o agente deva enviar.
- RF2 🟢 Cadastro manual: a equipe pode colar um link público já existente (sem upload). O link precisa ser `https`, sem usuário e senha, e passa por validação de formato.
- RF3 🟢 Envio de arquivo pelo painel: a equipe escolhe um PDF ou imagem; o servidor grava o arquivo no bucket do Backblaze B2 (API compatível com S3, endpoint `s3.us-east-005.backblazeb2.com`) e guarda o link público no item. Só PDF, JPEG, PNG e WebP; o conteúdo é conferido pelos primeiros bytes, não só pela extensão.
- RF4 🟢 Trocar o arquivo de um item (novo envio) substitui o link do mesmo item. O arquivo antigo **permanece no bucket** (o ciclo de vida do bucket é "manter todas as versões"), e o histórico registra o link antigo e o novo.
- RF5 🟢 O agente recebe os links em `GET /empresas/:id/contexto` (bloco `links`, com título e endereço) e na busca de conhecimento (`/conhecimento/buscar`), e o prompt pronto diz para enviar o link quando o cliente pedir o cardápio ou os preços. Cada ambiente pode ter o seu cardápio (ex.: "Cardápio Park Foz", "Cardápio Rock Falls") como itens separados.
- RF6 🟢 Aba Conhecimento do painel ganha "Adicionar link" e "Enviar arquivo", mostra o link clicável, o nome e o tamanho, e permite trocar ou excluir. Excluir o item **não** apaga o arquivo no bucket.
- RF7 🟢 Cadastrar, trocar e excluir link entram no Histórico com quem fez e o que mudou (como os demais itens de conhecimento).
- RF8 🟢 Se as variáveis do B2 não estiverem configuradas, o envio de arquivo responde com erro claro ("armazenamento de arquivos não configurado") e o cadastro manual de link continua funcionando.

## Requisitos não funcionais
- RNF1 🟢 As chaves do B2 (`keyID` e `applicationKey`) existem **só** como segredo do Worker (`CHATFLOW_B2_KEY_ID`, `CHATFLOW_B2_APP_KEY`) e o restante como variável (`CHATFLOW_B2_BUCKET`, `CHATFLOW_B2_ENDPOINT`, `CHATFLOW_B2_URL_PUBLICA`). Nunca em repositório, log, histórico, resposta da API ou mensagem entre agentes. O João cadastra as chaves.
- RNF2 🟢 Assinatura das requisições ao B2 em JavaScript puro com Web Crypto (AWS Signature V4, `PUT` de objeto): funciona no Worker e no Node 18+, sem SDK e sem dependência nova.
- RNF3 🟢 Limites: arquivo de até 10 MB; no máximo 20 itens do tipo `link` por empresa; nome do arquivo no bucket gerado pelo servidor (`<empresa>/<AAAAMMDD>-<aleatório>.<ext>`), nunca o nome enviado pelo cliente, para evitar sobrescrita e caminhos inesperados.
- RNF4 🟢 O item de conhecimento continua sendo um JSON dentro da coluna `item` (sem migração de banco); itens antigos continuam válidos.
- RNF5 🟡 Paridade JS e Rust no que não depende de rede: tipo `link`, validação do endereço, contexto, busca e histórico. O **envio ao B2** existe só no JS/Worker; no binário Rust a rota de envio responde 501 ("envio de arquivo disponível só no Worker"). Os testes comparam os dois onde há paridade.
- RNF6 🟡 O bucket é público (qualquer pessoa com o link vê o arquivo): o painel avisa na tela que não se deve enviar documento sensível.

## Fora de escopo
Apagar arquivo do bucket (o ciclo de vida é "manter todas as versões"); criar o bucket ou as chaves no Backblaze; envio do cardápio pelo WhatsApp (o fluxo do NicoChat usa o link que o agente recebe); envio de vários arquivos de uma vez; pré-visualização do PDF no painel; remover o upload de documentos que já existe no Conhecimento (decisão do João em 2026-12-12: **fica como está**).

## Critérios de aceite
1. `npm test` verde, com testes novos para o tipo `link`, a validação do endereço, o contexto e o histórico; envio ao B2 testado contra um servidor S3 falso local, sem rede e sem chave real.
2. Régua JS x Rust sem diferenças nas rotas que têm paridade.
3. Enviar um PDF pelo painel grava o arquivo no bucket, mostra o link e o agente o recebe em `/contexto`.
4. Trocar o arquivo muda o link do item e o histórico mostra o link antigo e o novo.
5. Sem as variáveis do B2, o envio responde com erro claro e o link manual continua funcionando.
6. Nenhuma chave do B2 em arquivo do repositório, log, histórico ou resposta.

## Premissas no lugar de dúvidas
- [DÚVIDA] 🟡 Um cardápio por ambiente: adotado como itens separados do tipo `link`, sem campo "ambiente" (o título identifica).
- [DÚVIDA] 🟡 Endereço público do arquivo: `https://<bucket>.s3.us-east-005.backblazeb2.com/<chave>` por padrão, ou o valor de `CHATFLOW_B2_URL_PUBLICA` se o João usar domínio próprio ou CDN.
- [DÚVIDA] 🟡 Envio de arquivo no Rust: fica de fora nesta feature (501), porque o painel em produção roda no Worker; paridade total do envio só se o João decidir trocar a API para o binário Rust.
