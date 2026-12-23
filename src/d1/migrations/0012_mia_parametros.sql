-- MIA: o que cada empresa quer saber das conversas (parâmetros) e as respostas da análise. Só tabelas novas (aditiva).
-- O próximo número do parâmetro (p1, p2...) vive em mia_parametros_seq para nunca ser reaproveitado, nem depois de excluir.
CREATE TABLE mia_parametros (
  empresa_id   TEXT NOT NULL REFERENCES empresas (id) ON DELETE CASCADE,
  parametro_id TEXT NOT NULL,
  nome         TEXT NOT NULL,
  pergunta     TEXT NOT NULL,
  tipo         TEXT NOT NULL CHECK (tipo IN ('sim_nao', 'opcoes', 'texto')),
  opcoes       TEXT NOT NULL DEFAULT '[]',
  ativo        INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
  ordem        INTEGER NOT NULL,
  criado_em    TEXT NOT NULL,
  PRIMARY KEY (empresa_id, parametro_id)
);
CREATE TABLE mia_parametros_seq (
  empresa_id TEXT PRIMARY KEY REFERENCES empresas (id) ON DELETE CASCADE,
  ultimo     INTEGER NOT NULL
);
CREATE TABLE mia_respostas (
  empresa_id   TEXT NOT NULL,
  conversa_id  TEXT NOT NULL,
  parametro_id TEXT NOT NULL,
  valor        TEXT NOT NULL,
  PRIMARY KEY (empresa_id, conversa_id, parametro_id),
  FOREIGN KEY (empresa_id, conversa_id) REFERENCES mia_conversas (empresa_id, conversa_id) ON DELETE CASCADE,
  FOREIGN KEY (empresa_id, parametro_id) REFERENCES mia_parametros (empresa_id, parametro_id) ON DELETE CASCADE
);
CREATE INDEX mia_respostas_por_parametro ON mia_respostas (empresa_id, parametro_id);
