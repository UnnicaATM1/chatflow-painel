# Adendo 008: MIA (Modo Inteligente de Análise)

Feature: 008-mia-modo-inteligente-analise. Data: 2026-12-22. Cenário: greenfield sobre base existente (âncora `prd.md` + `sdd/`).

## Vigência

Vigente desde 2026-12-22.

## Resumo da entrega

Módulo opcional por empresa que recebe resumos de conversas do NicoChat e mostra funil (entrou, concluiu, desistiu, reclamou), palavras mais faladas, canais, pessoas, motivos e ações de melhoria. Ligado só pelo ADM; sem ele, 404. 16 de 16 ações concluídas. Testes: 432 (Node), 56 (Worker), 57 (Worker com D1).

## Impacto por artefato da extração

| Artefato | Seção | Tipo de impacto | Delta |
|---|---|---|---|
| _reversa_sdd/prd.md | escopo do produto | componente-novo | passa a existir o módulo MIA, opcional por empresa (docs/mia.md) |
| _reversa_sdd/sdd/acesso-workspaces.md | camadas | componente-novo | MIA usa ADM/Gestor/Equipe/chave da empresa com tabela própria (`nivelMia`), sem alterar `permissoes.js` |
| _reversa_sdd/sdd/historico-auditoria.md | entidades | componente-novo | nova entidade `mia` no histórico (ligar, desligar, ações, apagar contato) |
| banco (migrações) | 0010 | delta-de-dados | tabelas `mia_acesso`, `mia_conversas`, `mia_termos`, `mia_acoes` com cascata da empresa |
| API HTTP | /empresas/:id/mia/* | delta-de-contrato-externo | rotas novas; contrato em `_reversa_forward/008-mia-modo-inteligente-analise/interfaces/mia-http.md` |

## Regras sob vigilância

W001 a W005 em `_reversa_forward/008-mia-modo-inteligente-analise/regression-watch.md`.

## Fontes

`_reversa_forward/008-mia-modo-inteligente-analise/` (requirements, roadmap, data-delta, interfaces, actions, progress.jsonl, legacy-impact, regression-watch) e `docs/mia.md`.
