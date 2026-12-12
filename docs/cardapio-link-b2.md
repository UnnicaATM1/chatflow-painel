# Cardápio por link (Backblaze B2)

Na aba **Conhecimento**, o botão **+ Cardápio / link** cadastra um item do tipo `link`: o endereço (https) de um arquivo que o agente envia ao cliente quando ele pede o cardápio ou a tabela de preços.

Há dois jeitos de preencher:

1. **Colar o endereço** de um arquivo que já está num armazenamento público.
2. **Enviar um arquivo** (PDF, JPG, PNG ou WebP, até 10 MB). O painel envia ao bucket do Backblaze B2, gera o endereço público e guarda como link. Para trocar o cardápio, edite o item e envie outro arquivo: o link muda e o histórico registra o endereço antigo e o novo.

O agente recebe os links em `GET /empresas/:id/contexto` (campo `links` e a seção "Links para enviar ao cliente" do `prompt`) e também pela busca (`/conhecimento/buscar?q=cardapio`).

## Configuração (uma vez por ambiente)

O envio de arquivo só funciona com quatro variáveis no Worker. Os dois segredos são cadastrados por quem administra o Cloudflare, nunca no repositório:

```
npx wrangler@4 secret put CHATFLOW_B2_KEY_ID        # keyID da chave de aplicação (staging: acrescente --env staging)
npx wrangler@4 secret put CHATFLOW_B2_APP_KEY       # applicationKey
npx wrangler@4 secret put CHATFLOW_B2_BUCKET        # nome do bucket
npx wrangler@4 secret put CHATFLOW_B2_ENDPOINT      # s3.us-east-005.backblazeb2.com
```

Opcional: `CHATFLOW_B2_URL_PUBLICA` (domínio próprio ou CDN). A chave de aplicação do Backblaze deve ter permissão de escrita só nesse bucket.

Sem as variáveis, o envio responde 503 ("armazenamento de arquivos não configurado") e o painel continua funcionando com links colados à mão.

## Limites e cuidados

- Até 20 links por empresa. Endereço só `https`, sem usuário e senha, até 500 caracteres.
- O bucket é **público**: quem tem o link abre o arquivo. Não envie documento sensível.
- O nome do objeto é gerado pelo servidor (`<empresa>/<AAAAMMDD>-<aleatório>.<ext>`); o nome enviado pelo usuário nunca vira caminho.
- Trocar o arquivo não apaga o anterior do bucket (o ciclo de vida do bucket é "manter todas as versões").
- O binário Rust não envia arquivos (responde 503 como "não configurado"); a produção roda no Worker.
- As chaves nunca aparecem em log, histórico, resposta da API nem mensagem de erro.
