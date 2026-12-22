# Contrato HTTP da MIA (008)

Todas as rotas ficam sob `/empresas/:id/mia/`. Autenticação igual ao resto da API (`Authorization: Bearer ...` ou sessão). Respostas JSON em ptbr. Erros: `{ "erro": "texto" }`.

## Quem pode o quê

| Nível | Quem | Pode |
|---|---|---|
| adm | camada ADM e token de integração | tudo, incluindo ligar e desligar |
| gestor | camada Gestor e token de cliente | ver tudo, ações, apagar contato |
| equipe | camada Equipe | ver números e rankings (sem conversas, resumos nem textos de ações) |
| ingestão | chave de API da empresa (a do agente) | só `POST /mia/conversas` |

Empresa fora do escopo do usuário: 403, como hoje. Empresa sem MIA ligada: 404 `módulo não habilitado` em todas as rotas, **menos** `GET /mia/estado`.

## Rotas

- `GET /mia/estado` → `200 { ativo, retencaoDias, liberadoEm }`. Nunca 404 (a tela usa para decidir se mostra a aba). Equipe, Gestor e ADM.
- `PUT /mia/acesso` `{ ativo: boolean, retencaoDias?: 30..730 }` → `200` com o estado. Só ADM, exige reautenticação. Primeira ligação gera o sal. Desligar mantém os dados.
- `POST /mia/conversas` `{ conversas: [ ... ] }` (1 a 100) → `200 { recebidas, criadas, atualizadas }`. Cada conversa:
  - `id` (texto, 1 a 80), `canal` (`whatsapp|instagram|messenger|web|outro`), `inicio` (ISO), `fim?` (ISO), `mensagens` (inteiro 0 a 100000)
  - `desfecho` (`concluiu|desistiu|reclamou|em_andamento`), `motivo?` (até 120), `resumo?` (até 500)
  - `contato` (texto, obrigatório; telefone ou id; nunca é gravado inteiro)
  - `termos?` `[ { "termo": "pizza", "n": 3 } ]` (até 50) **ou** `textos?` `[ "..." ]` (até 20 textos de 2000 caracteres, contados na hora e descartados)
  - Reenvio do mesmo `id` atualiza. Lote inválido: `400` apontando a posição e nada é gravado (tudo ou nada).
  - Aplica a retenção da empresa (apaga até 500 conversas vencidas) depois de gravar.
- `GET /mia/resumo?de=&ate=&canal=` → `{ periodo, funil: { total, concluiu, desistiu, reclamou, emAndamento }, taxas: {...}, canais: [ { canal, total } ], usuarios: { distintos, novos, recorrentes, ranking: [ { contato: "…1234", conversas, mensagens } ] }, serie: [ { dia, conversas, mensagens } ] }`. Padrão: últimos 30 dias, máximo 365.
- `GET /mia/palavras?de=&ate=&canal=&desfecho=&limite=` → `{ palavras: [ { termo, total } ] }` (limite padrão 30, máximo 100).
- `GET /mia/motivos?tipo=desistiu|reclamou&de=&ate=` → `{ motivos: [ { motivo, total } ] }`.
- `GET /mia/conversas?desfecho=&motivo=&canal=&de=&ate=&pagina=` → lista com resumo (50 por página). **Equipe: 403.**
- `GET|POST /mia/acoes`, `PATCH /mia/acoes/:id` → ações de melhoria `{ id, motivo, descricao, responsavel, status, criadaEm, concluidaEm }`. Equipe só lê a contagem em `GET /mia/resumo`; `acoes` completas: Gestor e ADM.
- `POST /mia/contatos/apagar` `{ contato }` → `200 { apagadas }`. Gestor e ADM.

## Idempotência e limites

- Ingestão idempotente por `id` da conversa (D4 do roadmap).
- Corpo até 512 KB; mais que isso, `413`.
- O limitador de requisições do núcleo vale como hoje.
- Postgres: `501 { erro: "módulo não disponível neste banco" }`.

## O que **não** muda

Nenhuma rota atual muda de caminho, método, formato ou código de resposta. `GET /empresas` e `GET /empresas/:id` **não** ganham campo da MIA.
