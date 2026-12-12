# Requisitos 004 — Tabela do Conhecimento sem resumir na tela

Pedido (12/12/2026): quando o Conhecimento mostrar uma tabela extensa, não resumir na tela; manter tudo visível.

- RF1: na aba Conhecimento, o item do tipo tabela mostra **todas** as linhas (hoje mostrava só 8 e "… e mais N linha(s)").
- RF2: o rodapé do item mostra o total real ("N linha(s) · M coluna(s)"), sem esconder nada.
- RF3: sem botão "ver mais", sem rolagem interna que oculte linhas: a página rola normalmente.
- RNF1: nenhuma mudança de API, de dados ou de Rust (a tela já recebia a tabela inteira de GET /conhecimento).
- Fora de escopo: a busca do agente segue limitada a 50 linhas por bloco (`parcial: true`); o texto longo (tipo texto) continua com prévia de 300 caracteres e o editor mostra tudo.
