# Delta de dados 008

Só **tabelas novas**, em `0010_mia.sql` (SQLite e D1, idênticas). Nenhuma tabela ou coluna existente muda.

```sql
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
  mensagens     INTEGER NOT NULL DEFAULT 0,
  desfecho      TEXT NOT NULL CHECK (desfecho IN ('concluiu','desistiu','reclamou','em_andamento')),
  motivo        TEXT,
  resumo        TEXT,
  contato_hash  TEXT NOT NULL,
  contato_final TEXT,
  atualizada_em TEXT NOT NULL,
  PRIMARY KEY (empresa_id, conversa_id)
);
CREATE INDEX mia_conversas_por_data ON mia_conversas (empresa_id, inicio);
CREATE INDEX mia_conversas_por_desfecho ON mia_conversas (empresa_id, desfecho, inicio);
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
  status       TEXT NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta','feita')),
  criada_em    TEXT NOT NULL,
  concluida_em TEXT
);
CREATE INDEX mia_acoes_por_empresa ON mia_acoes (empresa_id, status, criada_em);
```

Notas:
- `ON DELETE CASCADE` faz a MIA sumir junto com a empresa, sem tocar o código de exclusão atual.
- Sem linha em `mia_acesso` = módulo desligado. Empresas existentes não mudam.
- Datas guardadas em ISO com deslocamento (mesmo padrão da `criada_em` da 0009).
- No Postgres: **não** nesta entrega (P5). Em memória: mapas equivalentes, mesmos efeitos.
- Espelho para o teste e transferência D1 para Postgres: `mia_*` excluídas (R1 e R2).
