# Roadmap 008: MIA (Modo Inteligente de Análise)

Abordagem: **módulo lateral e aditivo**. Código novo em arquivos novos (`src/mia.js`, `src/mia-sql.js`, `src/rotas-mia.js`, `web/mia.js`), tabelas novas (`mia_*`) e três pontos de contato mínimos com o que existe, todos acréscimos: uma linha no despachante de `src/nucleo.js`, a lista de arquivos do painel (`web/index.html`, tipo de arquivo em `src/node/servidor.js`) e uma aba condicional em `web/app.js`. Nenhuma rota, coluna, tabela ou tela atual é alterada.

## Princípios aplicados

`.reversa/principles.md` não existe neste projeto; valem as regras do HANDOFF e do pedido: não mexer no que funciona, sem segredo em repositório, núcleo sem Node, paridade JS e Rust onde o núcleo atual é tocado. Como a MIA **não toca** as rotas existentes, a paridade com Rust fica para a fase 2 (premissa abaixo).

## Premissas adotadas no lugar das `[DÚVIDA]` 🟡

- **P1 (DÚVIDA 1):** os dados chegam por **envio do NicoChat** (nó de requisição HTTP no fluxo) para `POST /empresas/:id/mia/conversas`. Aceita a chave de API da empresa (a mesma do agente), o token de integração e o ADM. Puxar da API do NicoChat fica para depois.
- **P2 (DÚVIDA 2):** MIA só em JS (Worker e Node) na v1. Rust na fase 2, sem pressa, porque a MIA não muda nenhuma rota atual e o diferencial JS × Rust continua valendo sem alteração.
- **P3 (DÚVIDA 3):** Equipe vê só números e rankings (sem lista de conversas, resumos nem ações com texto livre de pessoas). Retenção padrão de 180 dias, ajustável pelo ADM (30 a 730).
- **P4:** o **desfecho** (`concluiu`, `desistiu`, `reclamou`, `em_andamento`) e o **motivo** vêm do fluxo do NicoChat (tags ou campos). A MIA não classifica com IA na v1.
- **P5:** Postgres (Supabase) fica **fora desta entrega**: `db/postgres/migrations/**` não está em `allowedPaths` de `.reversa/reversa-config.json`. No Postgres as rotas da MIA respondem 501 "módulo não disponível neste banco". Para liberar depois, o João precisa acrescentar o glob.

## Decisões técnicas

- **D1 🟢 Módulo desligado por padrão, em tabela própria.** `mia_acesso` (uma linha por empresa que já foi ligada). Não usa `empresas.modulos`: o Rust lê esse JSON e `MODULOS_PADRAO` é compartilhado, então mexer ali arriscaria o que funciona. Sem linha = desligado.
- **D2 🟢 Resumo por conversa, não mensagens.** `mia_conversas` guarda canal, datas, contagem de mensagens, desfecho, motivo, resumo curto e o contato protegido. Os **termos** vão para `mia_termos` (contagem por conversa). Texto cru nunca é gravado: se o NicoChat mandar `textos`, a MIA conta as palavras na hora e descarta o texto.
- **D3 🟢 Contato pseudonimizado.** `contato_hash = sha256(salt_da_empresa + ":" + contato)`, com o sal gerado ao ligar a MIA (`mia_acesso.salt`). Guarda também `contato_final` (4 últimos dígitos) para exibir mascarado. O telefone inteiro nunca é gravado.
- **D4 🟢 Idempotência por `(empresa_id, conversa_id)`.** Reenviar substitui os termos daquela conversa e atualiza o resto (upsert). Lote de até 100 conversas por chamada; corpo até 512 KB; limite de requisições já existente.
- **D5 🟢 Consultas agregadas com janela de datas** (`de`, `ate`, padrão últimos 30 dias, máximo 365) e índices por `(empresa_id, inicio)`. Datas em ISO; o dia da série segue o fuso da empresa (`fusoDe`). Nada disso roda nas rotas atuais, então o desempenho delas não muda.
- **D6 🟢 Retenção.** A cada ingestão a MIA apaga, daquela empresa, até 500 conversas mais velhas que `retencao_dias` (sem rotina agendada, que o Worker não tem). `POST /mia/contatos/apagar` apaga tudo de um contato.
- **D7 🟢 Permissões próprias em `src/mia.js`** (função `nivelMia(papel)`): ADM e token de integração, Gestor e token de cliente, Equipe, e chave da empresa (só ingestão). **Não** altera `src/permissoes.js` nem `permissoes.rs`.
- **D8 🟢 Auditoria** reaproveita `registrar` do histórico (`entidade: 'mia'`): ligar e desligar, ajustar retenção, criar e concluir ação, apagar contato. Nunca grava o contato nem o resumo.
- **D9 🟡 Tela.** `web/mia.js` (arquivo novo, React via `h()` como o resto) exporta `window.ChatFlowMia`; `web/app.js` ganha só: consulta `/mia/estado` ao abrir a empresa e, se `ativo`, uma aba "MIA" que renderiza o componente. Gráficos em SVG, sem biblioteca nova, cores do design system e do tema escuro.
- **D10 🟢 Núcleo sem Node.** Nenhum arquivo novo em `src/` importa `node:*` (a varredura de `tests/api.test.js` confere).

## Delta arquitetural

| Camada | Novo | Tocado (só acréscimo) |
|---|---|---|
| Núcleo | `src/mia.js` (puro), `src/rotas-mia.js` | `src/nucleo.js`: uma linha no despachante |
| Dados | `src/mia-sql.js` (SQLite e D1), operações em memória em `src/repositorio.js` | `src/sqlite/repositorio.js` e `src/d1/repositorio.js`: espalham as operações da MIA no store |
| Migração | `db/migrations/0010_mia.sql` e `src/d1/migrations/0010_mia.sql` (idênticas) | — |
| Painel | `web/mia.js` | `web/index.html`, `web/app.js` (aba condicional), `src/node/servidor.js` (tipo do arquivo) |
| Scripts | — | `scripts/espelhar-para-teste.mjs`: classificar `mia_*` como excluídas do espelho (dados de conversa não vão para o teste) |
| Testes | `tests/mia.test.js`, `tests/mia-banco.test.js` | `tests/api.test.js` só se a varredura exigir (não deve) |

## Delta de dados e contratos

Ver `data-delta.md` e `interfaces/mia-http.md`.

## Plano de migração

1. `0010_mia.sql` só cria tabelas. Aplicar no D1 do staging **antes** do Worker novo (mesma ordem da 0009).
2. Sem migração de dados e sem backfill. Reverter = não usar; apagar as tabelas `mia_*` não afeta nada do resto.
3. O staging é publicado pelo push na branch `staging`; **não** faço push, só deixo a branch pronta.

## Riscos

- **R1 🟡** `tests/d1-para-postgres.test.js` e `scripts/d1-para-postgres.mjs` leem as migrações do D1; as tabelas `mia_*` não existem no Postgres. O script usa lista fixa (`TABELAS_PG`), então deve ignorá-las; a ação T010 confirma e, se precisar, ajusta só o teste.
- **R2 🟡** `scripts/espelhar-para-teste.mjs` classifica todas as tabelas; uma tabela nova sem classificação pode abortar o espelho. T010 inclui `mia_*` nas excluídas e testa.
- **R3 🟡** `web/app.js` é um arquivo grande e sem teste de interface. A mudança é uma aba condicional; conferência pelo navegador (roteiro de `docs/roteiro-navegador-painel.md`).
- **R4 🟢** Privacidade: resumo e motivo são texto livre do NicoChat e podem conter dado pessoal. Mitigação: limite de tamanho (resumo 500 caracteres, motivo 120), exclusão por contato, retenção, e a Equipe não vê esses campos.
- **R5 🟡** Falta de volume real para medir desempenho dos agregados; os índices e a janela cobrem o uso esperado (milhares de conversas por empresa). Medir no staging com dados de teste.

## Critério de pronto

1. Empresa sem MIA: todas as respostas das rotas atuais idênticas às de antes (teste de regressão) e `npm test`, `npm run test:worker`, `npm run test:worker:d1` e os diferenciais JS × Rust verdes.
2. ADM liga a MIA numa empresa; o NicoChat (simulado por teste) envia conversas; a tela mostra funil, palavras, canais, usuários, motivos e histórico.
3. Gestor vê tudo; Equipe vê só agregados; chave de outra empresa recebe 403.
4. Apagar contato e retenção funcionam, e nada cru fica no banco.
5. Branch `feature-008-mia` pronta, sem push.

## Fase 2 (fora desta entrega)

Rust (`one-core`) com a MIA e entrada no diferencial; Postgres (precisa do glob); puxar do NicoChat por API; exportação; alertas.
