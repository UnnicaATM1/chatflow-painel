# Como testar a MIA pela primeira vez (008)

Pré-requisitos: servidor local (`node src/server.js` com a configuração de demonstração) ou o staging, e um token ADM.

1. **Ver que está desligada.** `GET /empresas/empresa_1/mia/estado` responde `{ ativo: false, ... }`. `GET /empresas/empresa_1/mia/resumo` responde 404. No painel não há aba "MIA".
2. **Ligar (ADM).** No painel, Configuração, bloco "MIA", ou `PUT /empresas/empresa_1/mia/acesso { "ativo": true }` (pede a senha de novo). A aba "MIA" aparece.
3. **Enviar conversas de teste.** `POST /empresas/empresa_1/mia/conversas` com 3 ou 4 conversas (canais e desfechos variados, motivos e `textos` curtos), usando a **chave de API da empresa**.
4. **Conferir a tela.** Funil com as taxas, palavras mais faladas, canais, ranking de contatos mascarado, motivos de desistência e reclamação, histórico por dia.
5. **Ação de melhoria.** Em um motivo, criar a ação e marcar como feita.
6. **Perfis.** Entrar como Equipe: vê números e rankings, sem lista de conversas. Chave de outra empresa: 403.
7. **LGPD.** Apagar um contato (`POST /mia/contatos/apagar`) e ver as conversas dele sumirem. Conferir que o telefone inteiro não aparece em nenhuma resposta.
8. **Desligar.** Aba some, rotas voltam a 404, dados ficam guardados.

No NicoChat: criar, no fluxo da empresa, um nó de requisição HTTP `POST` para a rota do item 3, com o cabeçalho de autorização da chave da empresa, no fim da conversa. Detalhes em `docs/mia.md` (criado na entrega).
