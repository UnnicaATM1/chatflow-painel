-- Contrato F (docs/contrato-acesso.md, TASK-007): membros por empresa, convites, sessões de acesso, tentativas de login,
-- e-mails ADM, vínculo com o NicoChat e autor do histórico. Espelha db/postgres/migrations/0003. Só acrescenta.
ALTER TABLE empresas ADD COLUMN nicochat_workspace_id TEXT;
CREATE UNIQUE INDEX empresas_por_nicochat ON empresas (nicochat_workspace_id);

CREATE TABLE membros (
  id TEXT NOT NULL PRIMARY KEY,
  empresa_id TEXT NOT NULL REFERENCES empresas (id) ON DELETE CASCADE,
  email TEXT NOT NULL CHECK (email = lower(email)),
  nome TEXT NOT NULL,
  papel TEXT NOT NULL CHECK (papel IN ('adm', 'gestor', 'equipe')),
  -- Nulos enquanto o membro convidado não definiu a senha. Só hash derivado, nunca texto.
  senha_hash TEXT,
  salt TEXT,
  iteracoes INTEGER,
  ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
  criado_em TEXT NOT NULL,
  ultimo_login TEXT,
  CHECK ((senha_hash IS NULL) = (salt IS NULL) AND (senha_hash IS NULL) = (iteracoes IS NULL)),
  UNIQUE (empresa_id, email),
  UNIQUE (empresa_id, id)
);

-- E-mails com acesso total em qualquer empresa. Ficam só no banco, nunca no código.
CREATE TABLE adm_emails (
  email TEXT NOT NULL PRIMARY KEY CHECK (email = lower(email)),
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Convite e redefinição de senha: uso único, só o hash do token, com expiração.
CREATE TABLE tokens_senha (
  id TEXT NOT NULL PRIMARY KEY,
  empresa_id TEXT NOT NULL,
  membro_id TEXT NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('convite', 'redefinicao')),
  token_hash TEXT NOT NULL UNIQUE,
  criado_em TEXT NOT NULL,
  expira_em TEXT NOT NULL,
  usado_em TEXT,
  FOREIGN KEY (empresa_id, membro_id) REFERENCES membros (empresa_id, id) ON DELETE CASCADE
);
CREATE INDEX tokens_senha_por_membro ON tokens_senha (empresa_id, membro_id);

-- Sessão de acesso por empresa (opaca; só o hash). membro_id nulo: e-mail ADM sem membro na empresa.
CREATE TABLE sessoes_acesso (
  token_hash TEXT NOT NULL PRIMARY KEY,
  empresa_id TEXT NOT NULL REFERENCES empresas (id) ON DELETE CASCADE,
  membro_id TEXT,
  email TEXT NOT NULL,
  papel TEXT NOT NULL CHECK (papel IN ('adm', 'gestor', 'equipe')),
  criada_em TEXT NOT NULL,
  expira_em TEXT NOT NULL,
  reautenticado_em TEXT,
  FOREIGN KEY (empresa_id, membro_id) REFERENCES membros (empresa_id, id) ON DELETE CASCADE
);
CREATE INDEX sessoes_acesso_por_membro ON sessoes_acesso (empresa_id, membro_id);

CREATE TABLE tentativas_login (
  empresa_id TEXT NOT NULL REFERENCES empresas (id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  n INTEGER NOT NULL,
  ate INTEGER NOT NULL, -- milissegundos, como tentativas_admin
  PRIMARY KEY (empresa_id, email)
);

ALTER TABLE historico ADD COLUMN ator_email TEXT;
ALTER TABLE historico ADD COLUMN ator_nome TEXT;
