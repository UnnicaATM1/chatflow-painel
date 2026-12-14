# PRD — ChatFlow Painel
> Selo 🟢 ATUALIZADO em 2026-12-14 (antes: 🟡 PLANEJADO, MVP de 2 telas)

## Visão
Painel por empresa para atendimento por agente de IA (NicoChat) com reservas e mapa de mesas, conhecimento da empresa e gestão de acesso por camadas. O agente conversa no WhatsApp; o painel guarda o que o agente decide e dá controle à equipe.

## Escopo atual (in)
1. Config do agente por empresa (descrição, habilidades, produtos, restrições) com permissões por campo. Features 001.
2. API de leitura para o agente (`/empresas/:id/contexto`) com links, mesas e data atual. 001, 003.
3. Reservas: criar com idempotência e disponibilidade; cliente cancela ou altera pelo agente com o telefone como prova; equipe registra, edita e cancela à mão. 001, 005, 006.
4. Cadastro Empresa, Ambiente e Mesa com capacidade e descrição do local. 001.
5. Mapa de mesas: próxima reserva destacada, próximas sob demanda, nova reserva escolhendo a mesa. 006.
6. Conhecimento: texto, tabela completa, documento e link de cardápio com envio ao Backblaze B2. 003, 004.
7. Acesso: workspaces com várias empresas, camadas ADM, Gestor e Equipe, entrada pelo iFrame do NicoChat, convite com código. 002 e TASKs 006 a 009.
8. Histórico com autor e desfazer. Ambiente de teste com tarja e versão por ambiente. TASKs 010 e 011.
9. Tema claro e escuro e logo reduzida. 007.

## Fora de escopo
IA de conversa (é do NicoChat); pagamentos; painel em Rust/WebAssembly (decisão do João fica para a fase 2).

## Requisitos-chave
- RF1 isolamento por empresa e por workspace em toda rota.
- RF2 reserva só confirma com mesa livre, capacidade suficiente e sem sobreposição (90 min 🟡); sem mesa devolve alternativas.
- RF3 mesma chave de idempotência = uma reserva.
- RF4 cancelar e alterar exigem o telefone da reserva (9 últimos dígitos).
- RF5 segredos (tokens, chaves do B2) nunca em repositório, log, histórico ou resposta.
- RNF paridade JS e Rust no núcleo (diferencial sem diferença); Worker sem Node; LGPD: dados mínimos do cliente 🟡.

## Premissas 🟡
Capacidade das mesas assumida 4 até o João informar. Duração de 90 min. LGPD: prazo de retenção e apagamento a pedido do titular a definir (a reserva guarda nome, contato e observação, copiados no histórico).

## Métricas 🟡 (propostas, a validar)
- Reservas feitas pelo agente que aparecem no Mapa: 100%.
- Cancelar ou alterar sem intervenção humana: acima de 90% das tentativas válidas.
- Tempo de leitura da API abaixo de 500 ms (hoje 1 a 1,8 s no D1).
