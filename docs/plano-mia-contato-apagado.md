# Plano: contato apagado não volta na busca (T002, TASK-032)

Problema: a busca lê desde 00:00 de ontem. Depois de "Apagar dados de um contato", ela regravaria as conversas de ontem e de hoje dessa pessoa.
Branch `mia-contato-apagado`, pasta `chatflow-mia-apagado`, a partir da `feature-008-mia`. Valem as "Regras para todos" de `docs/plano-mia-atualizacao.md`.

## Contrato

- Migração aditiva `db/migrations/0011_mia_apagados.sql`: tabela `mia_apagados (empresa_id, contato_hash, apagado_em)`, chave primária nos dois primeiros. Nenhuma tabela atual muda. Guarda só o hash com sal, nunca telefone.
- `miaContatoApagar(empresa, contatoHash, agoraIso)` apaga e registra, na mesma transação, mesmo quando não havia conversa. Apagar de novo avança `apagado_em`. A resposta atual da rota não muda.
- `miaIngerir` ignora conversa de contato registrado cujo `inicio` seja anterior ou igual a `apagado_em`, venha da busca ou do envio. A comparação é por instante, e não por texto. Conversa iniciada depois entra normalmente.
- O filtro fica dentro do store, para valer para qualquer origem, e a contagem de criadas e atualizadas não inclui as ignoradas.
- Registros com mais de 40 dias são removidos junto com a retenção: a plataforma só entrega mensagens do último mês.
- Excluir a empresa apaga também esses registros. O espelho para o teste não copia essa tabela.
- Mesmo comportamento em memória, SQLite e D1.

Efeito aceito: no dia do pedido, a conversa que começou antes dele não volta a ser contada, nem as mensagens seguintes do mesmo dia.

Aceite: testes nos três modos para apagar e buscar de novo, conversa posterior, outra empresa, exclusão da empresa e limpeza dos 40 dias; migração aplicada sobre banco com dados sem perda; suíte completa sem falhas. Não aplicar em banco real: a publicação no teste é do Arquiteto.
