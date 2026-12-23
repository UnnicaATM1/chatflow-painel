-- MIA: contatos que pediram para ter os dados apagados. A busca lê desde ontem e, sem este registro, regravaria a conversa dessa pessoa.
-- Só tabela nova (aditiva): nenhuma tabela atual muda. Guarda só o hash com sal do contato, nunca o telefone.
-- Registros com mais de 40 dias saem junto com a retenção; a plataforma só entrega mensagens do último mês.
CREATE TABLE mia_apagados (
  empresa_id   TEXT NOT NULL REFERENCES empresas (id) ON DELETE CASCADE,
  contato_hash TEXT NOT NULL,
  apagado_em   TEXT NOT NULL,
  PRIMARY KEY (empresa_id, contato_hash)
);
