# Requisitos 008: MIA, o Modo Inteligente de Análise de conversas

Pedido (22/12/2026, João). Nome do módulo: **MIA** (Modo Inteligente de Análise). Âncoras: `_reversa_sdd/sdd/acesso-workspaces.md`, `_reversa_sdd/sdd/historico-auditoria.md`, `_reversa_sdd/sdd/agente-config.md`, `_reversa_sdd/prd.md`.

## Objetivo

Um módulo **opcional e anexável por empresa**, para vender como extra. O ADM (o João, com a senha mais alta) liga a MIA nas empresas que quiser; quem não tem o módulo não vê nada novo. A MIA recebe dados das conversas do NicoChat (marca white label da empresa, ligada ao workspace) e entrega análises que ajudam o cliente a melhorar o atendimento.

## Regra de ouro 🟢

**Nada do que funciona hoje pode mudar.** Reservas, mapa, agente, conhecimento, cardápio, acesso por workspace e todas as telas e rotas atuais continuam iguais. A MIA só **acrescenta**: rotas novas sob `/empresas/:id/mia/...`, tabelas novas (sem tocar nas atuais) e uma aba nova que só aparece quando o módulo está ligado.

## Requisitos funcionais

- RF1 🟢 **Liberação por empresa.** A MIA vem **desligada** para todas as empresas, inclusive as existentes. Só a camada ADM liga e desliga, com reautenticação, como já ocorre nas ações sensíveis. Ligar e desligar entra no histórico (quem, quando). Desligar **mantém os dados**.
- RF2 🟢 **Isolamento.** Empresa sem a MIA: as rotas da MIA respondem 404 ("módulo não habilitado") e a aba não aparece. Empresas e workspaces diferentes nunca veem dados umas das outras.
- RF3 🟡 **Entrada dos dados.** O NicoChat envia um **resumo por conversa** (não as mensagens cruas) para uma rota nova de ingestão, autenticada pelo token de integração que já existe. A ingestão é idempotente por empresa e id da conversa: reenviar atualiza, nunca duplica. Campos: id da conversa, canal (whatsapp, instagram, messenger, web, outro), início, fim, quantidade de mensagens, **desfecho** (`concluiu`, `desistiu`, `reclamou`, `em_andamento`), motivo (texto curto), resumo (texto curto), termos mais ditos, contato (identificador do contato). Ver [DÚVIDA 1].
- RF4 🟢 **Palavras mais faladas.** Ranking das palavras e expressões mais frequentes no período, sem palavras vazias do português ("de", "que", "para"...), com contagem. A pedido, dá para filtrar por canal e por desfecho.
- RF5 🟢 **Usuários.** Total de contatos distintos, novos e recorrentes, e o ranking de quem mais interagiu (contato mascarado: só os 4 últimos dígitos, nunca o telefone inteiro).
- RF6 🟢 **Canais.** Distribuição das conversas por canal, mostrando se há outro canal além do WhatsApp.
- RF7 🟢 **Funil.** Quantas pessoas entraram, concluíram o pedido, desistiram, reclamaram e seguem em andamento, com a taxa de cada uma sobre o total.
- RF8 🟢 **Motivos e ações.** Ranking dos motivos de desistência e de reclamação. Cada motivo abre a lista das conversas (com o resumo) para a equipe entender o porquê. O gestor pode registrar uma **ação de melhoria** ligada a um motivo (texto, responsável, aberta ou feita).
- RF9 🟢 **Histórico.** Série diária de conversas e mensagens (resumo do fluxo de mensagens), com período de 7, 30 ou 90 dias.
- RF10 🟢 **Tela da MIA.** Nova aba "MIA" no painel, com cartões (funil), gráficos simples em SVG, ranking de palavras, canais, motivos e histórico, filtro de período e de canal. Segue o design system e o tema escuro, e funciona no iFrame do NicoChat. Estados claros de "sem dados ainda".
- RF11 🟡 **Quem vê o quê.** ADM e Gestor veem tudo da empresa. Equipe vê os números e os rankings, mas **não** a lista de conversas nem os resumos. Ver [DÚVIDA 3].
- RF12 🟢 **Auditoria.** Ligar/desligar a MIA, criar e concluir ação de melhoria e exclusão de dados de um contato entram no histórico existente.

## Privacidade e LGPD 🟢

- Não guardar texto cru de mensagens. Guardar só o resumo, o motivo e os termos que o NicoChat enviar.
- Contato guardado como **identificador protegido** por empresa (hash com segredo da empresa), mostrado mascarado. O número completo não é gravado na MIA.
- **Retenção**: por padrão 180 dias, configurável por empresa pelo ADM; dados mais velhos são apagados por rotina.
- **Exclusão sob pedido**: apagar tudo de um contato (rota própria, só ADM e Gestor).
- Nenhuma chave, token ou segredo em repositório, log ou mensagem.

## Requisitos não funcionais

- RNF1 🟢 Funciona no Cloudflare Worker com D1 e no servidor Node (SQLite e memória). Sem dependência nova de Node no núcleo.
- RNF2 🟢 Não piora o que existe: nenhuma leitura de empresa, reserva ou agente ganha consulta extra por causa da MIA. As consultas da MIA têm índice e janela de datas.
- RNF3 🟢 Limites: tamanho máximo do pedido de ingestão, lote máximo de conversas por chamada, limite de requisições por minuto.
- RNF4 🟡 Paridade JS e Rust: a MIA nasce em JS (Worker e Node). A versão em Rust fica para uma segunda fase, sem tocar as rotas atuais. Ver [DÚVIDA 2].
- RNF5 🟢 Migração aditiva (só tabelas novas), aplicada no staging antes do Worker novo.

## Fora de escopo (v1)

- Ler o NicoChat por conta própria (puxar da API do NicoChat). Só recebe dados enviados por ele.
- Classificar conversas com IA dentro do painel. O desfecho e o motivo vêm do fluxo do NicoChat.
- Exportar para planilha, alertas por e-mail e comparação entre empresas.
- Mudar qualquer tela, rota ou tabela existente.

## Dúvidas (viram premissas, ver `questions.md`)

- [DÚVIDA 1] De onde vêm os dados? Premissa: **o NicoChat envia** (nó de requisição HTTP no fluxo, com o token de integração), porque não exige guardar chave do NicoChat no painel e funciona no Worker. Puxar pela API do NicoChat fica para depois.
- [DÚVIDA 2] A MIA precisa de Rust já na v1? Premissa: **não**. As rotas novas ficam só em JS; o Rust ganha a MIA numa fase 2, para não arriscar o núcleo que funciona.
- [DÚVIDA 3] O que a camada Equipe pode ver e quanto tempo guardamos? Premissa: Equipe vê só agregados; retenção de 180 dias.
