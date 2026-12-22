-- MIA (feature 008): módulo opcional de análise de conversas. Só tabelas novas; nada existente muda.
-- Sem linha em mia_acesso = módulo desligado. O sal protege o identificador do contato (nunca se guarda o telefone inteiro).
CREATE TABLE mia_acesso (
  empresa_id    TEXT PRIMARY KEY REFERENCES empresas (id) ON DELETE CASCADE,
  ativo         INTEGER NOT NULL DEFAULT 0 CHECK (ativo IN (0, 1)),
  retencao_dias INTEGER NOT NULL DEFAULT 180 CHECK (retencao_dias BETWEEN 30 AND 730),
  salt          TEXT NOT NULL,
  liberado_em   TEXT,
  liberado_por  TEXT
);
CREATE TABLE mia_conversas (
  empresa_id    TEXT NOT NULL REFERENCES empresas (id) ON DELETE CASCADE,
  conversa_id   TEXT NOT NULL,
  canal         TEXT NOT NULL,
  inicio        TEXT NOT NULL,
  fim           TEXT,
  dia           TEXT NOT NULL,
  mensagens     INTEGER NOT NULL DEFAULT 0,
  desfecho      TEXT NOT NULL CHECK (desfecho IN ('concluiu', 'desistiu', 'reclamou', 'em_andamento')),
  motivo        TEXT,
  resumo        TEXT,
  contato_hash  TEXT NOT NULL,
  contato_final TEXT,
  atualizada_em TEXT NOT NULL,
  PRIMARY KEY (empresa_id, conversa_id)
);
CREATE INDEX mia_conversas_por_dia ON mia_conversas (empresa_id, dia);
CREATE INDEX mia_conversas_por_desfecho ON mia_conversas (empresa_id, desfecho, dia);
CREATE INDEX mia_conversas_por_contato ON mia_conversas (empresa_id, contato_hash);
CREATE TABLE mia_termos (
  empresa_id  TEXT NOT NULL,
  conversa_id TEXT NOT NULL,
  termo       TEXT NOT NULL,
  n           INTEGER NOT NULL CHECK (n > 0),
  PRIMARY KEY (empresa_id, conversa_id, termo),
  FOREIGN KEY (empresa_id, conversa_id) REFERENCES mia_conversas (empresa_id, conversa_id) ON DELETE CASCADE
);
CREATE INDEX mia_termos_por_termo ON mia_termos (empresa_id, termo);
CREATE TABLE mia_acoes (
  id           TEXT PRIMARY KEY,
  empresa_id   TEXT NOT NULL REFERENCES empresas (id) ON DELETE CASCADE,
  motivo       TEXT,
  descricao    TEXT NOT NULL,
  responsavel  TEXT,
  status       TEXT NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta', 'feita')),
  criada_em    TEXT NOT NULL,
  concluida_em TEXT
);
CREATE INDEX mia_acoes_por_empresa ON mia_acoes (empresa_id, status, criada_em);
