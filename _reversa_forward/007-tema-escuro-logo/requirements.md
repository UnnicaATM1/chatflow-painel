# Requisitos 007 — Tema escuro e logo menor

Pedido (14/12/2026, João): incluir a versão escura (fundo azul escuro da referência) e diminuir a logo em 50%.

- RF1 🟢 Botão "Tema escuro"/"Tema claro" ao lado de "Sair" alterna `data-theme` entre `light` e `dark` (tokens já existentes em `web/tokens.css`: fundo `#020e1a`, cartões `#0a1726`).
- RF2 🟢 A escolha fica gravada no navegador (`localStorage`, chave `chatflow-tema`) e é aplicada antes da primeira pintura, sem piscar.
- RF3 🟢 A logo da barra superior passa de 48 px para 24 px de altura.
- RNF 🟢 Sem mudança de API, dados ou Rust; as cores da tela usam variáveis, então o escuro vale em todas as abas.
- Dúvida 🟡: a tela de login ainda não tem o botão de tema (usa a escolha já gravada).
