# Dúvidas assumidas como premissa — 003

Revise e corrija se alguma premissa não for o que você quer.

1. **Um cardápio por ambiente.** Cada cardápio é um item de conhecimento do tipo `link`, identificado pelo título (ex.: "Cardápio Park Foz", "Cardápio Rock Falls"). Não existe campo "ambiente".
2. **Endereço público do arquivo.** `https://<bucket>.s3.us-east-005.backblazeb2.com/<chave>`, ou o valor de `CHATFLOW_B2_URL_PUBLICA` se houver domínio próprio ou CDN.
3. **Envio de arquivo no binário Rust.** Fica de fora nesta feature (a rota responde 501). A produção roda no Worker em JavaScript.
4. **Arquivo antigo no bucket.** Ao trocar o cardápio, o arquivo anterior fica no bucket (o ciclo de vida é "manter todas as versões"). O painel não apaga nada no Backblaze.
5. **Upload de documentos do Conhecimento.** Fica como está (decisão de 12/12/2026). A remoção pode virar outra evolução.
