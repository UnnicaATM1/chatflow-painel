-- Contrato F, versão 2 (TASK-009): um workspace do NicoChat vale para VÁRIAS empresas do ChatFlow.
-- Membros, convites, tokens, sessões e tentativas passam a ser POR WORKSPACE; cada membro tem a lista de empresas
-- que pode ver (membro_empresas; o adm vê todas as do workspace). Preserva os dados existentes:
--   * cada empresa com nicochat_workspace_id vira (ou entra em) o workspace de mesmo id (nome = o id);
--   * empresa sem vínculo fica com workspace_id NULL (legado: só o adm global e os tokens do ambiente a veem);
--   * membros de empresa sem workspace não têm por onde entrar e são removidos junto com seus tokens e sessões;
--   * convites, sessões e tentativas das empresas com workspace migram junto.
-- nicochat_workspace_id fica só como coluna de compatibilidade (deixa de ser único).
CREATE TABLE workspaces (
  id TEXT NOT NULL PRIMARY KEY,
  nome TEXT NOT NULL,
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

DROP INDEX empresas_por_nicochat;
ALTER TABLE empresas ADD COLUMN workspace_id TEXT REFERENCES workspaces (id);
CREATE INDEX empresas_por_workspace ON empresas (workspace_id);
CREATE UNIQUE INDEX empresas_por_id_workspace ON empresas (id, workspace_id);

INSERT INTO workspaces (id, nome)
  SELECT DISTINCT nicochat_workspace_id, nicochat_workspace_id FROM empresas WHERE nicochat_workspace_id IS NOT NULL;
UPDATE empresas SET workspace_id = nicochat_workspace_id WHERE nicochat_workspace_id IS NOT NULL;

-- Cópia do que existe, já com o workspace de cada empresa.
CREATE TABLE mig_membros AS
  SELECT m.*, e.workspace_id AS ws FROM membros m JOIN empresas e ON e.id = m.empresa_id WHERE e.workspace_id IS NOT NULL;
CREATE TABLE mig_tokens AS
  SELECT t.*, e.workspace_id AS ws FROM tokens_senha t JOIN empresas e ON e.id = t.empresa_id WHERE e.workspace_id IS NOT NULL;
CREATE TABLE mig_sessoes AS
  SELECT s.*, e.workspace_id AS ws FROM sessoes_acesso s JOIN empresas e ON e.id = s.empresa_id WHERE e.workspace_id IS NOT NULL;
CREATE TABLE mig_tentativas AS
  SELECT t.*, e.workspace_id AS ws FROM tentativas_login t JOIN empresas e ON e.id = t.empresa_id WHERE e.workspace_id IS NOT NULL;

DROP TABLE tokens_senha;
DROP TABLE sessoes_acesso;
DROP TABLE tentativas_login;
DROP TABLE membros;

CREATE TABLE membros (
  id TEXT NOT NULL PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  email TEXT NOT NULL CHECK (email = lower(email)),
  nome TEXT NOT NULL,
  papel TEXT NOT NULL CHECK (papel IN ('adm', 'gestor', 'equipe')),
  senha_hash TEXT,
  salt TEXT,
  iteracoes INTEGER,
  ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
  criado_em TEXT NOT NULL,
  ultimo_login TEXT,
  CHECK ((senha_hash IS NULL) = (salt IS NULL) AND (senha_hash IS NULL) = (iteracoes IS NULL)),
  UNIQUE (workspace_id, email),
  UNIQUE (workspace_id, id)
);

-- Empresas que o membro (gestor ou equipe) pode ver. A empresa tem de ser do mesmo workspace do membro (FK composta).
CREATE TABLE membro_empresas (
  workspace_id TEXT NOT NULL,
  membro_id TEXT NOT NULL,
  empresa_id TEXT NOT NULL,
  PRIMARY KEY (membro_id, empresa_id),
  FOREIGN KEY (workspace_id, membro_id) REFERENCES membros (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (empresa_id, workspace_id) REFERENCES empresas (id, workspace_id) ON DELETE CASCADE
);
CREATE INDEX membro_empresas_por_empresa ON membro_empresas (empresa_id);

CREATE TABLE tokens_senha (
  id TEXT NOT NULL PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  membro_id TEXT NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('convite', 'redefinicao')),
  token_hash TEXT NOT NULL UNIQUE,
  criado_em TEXT NOT NULL,
  expira_em TEXT NOT NULL,
  usado_em TEXT,
  FOREIGN KEY (workspace_id, membro_id) REFERENCES membros (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX tokens_senha_por_membro ON tokens_senha (workspace_id, membro_id);

CREATE TABLE sessoes_acesso (
  token_hash TEXT NOT NULL PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  membro_id TEXT,
  email TEXT NOT NULL,
  papel TEXT NOT NULL CHECK (papel IN ('adm', 'gestor', 'equipe')),
  criada_em TEXT NOT NULL,
  expira_em TEXT NOT NULL,
  reautenticado_em TEXT,
  FOREIGN KEY (workspace_id, membro_id) REFERENCES membros (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX sessoes_acesso_por_membro ON sessoes_acesso (workspace_id, membro_id);

CREATE TABLE tentativas_login (
  workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  n INTEGER NOT NULL,
  ate INTEGER NOT NULL, -- milissegundos, como tentativas_admin
  PRIMARY KEY (workspace_id, email)
);

INSERT INTO membros (id, workspace_id, email, nome, papel, senha_hash, salt, iteracoes, ativo, criado_em, ultimo_login)
  SELECT id, ws, email, nome, papel, senha_hash, salt, iteracoes, ativo, criado_em, ultimo_login FROM mig_membros;
-- Gestor e equipe continuam vendo a empresa onde foram cadastrados.
INSERT INTO membro_empresas (workspace_id, membro_id, empresa_id)
  SELECT ws, id, empresa_id FROM mig_membros WHERE papel <> 'adm';
INSERT INTO tokens_senha (id, workspace_id, membro_id, tipo, token_hash, criado_em, expira_em, usado_em)
  SELECT id, ws, membro_id, tipo, token_hash, criado_em, expira_em, usado_em FROM mig_tokens;
INSERT INTO sessoes_acesso (token_hash, workspace_id, membro_id, email, papel, criada_em, expira_em, reautenticado_em)
  SELECT token_hash, ws, membro_id, email, papel, criada_em, expira_em, reautenticado_em FROM mig_sessoes;
INSERT INTO tentativas_login (workspace_id, email, n, ate) SELECT ws, email, n, ate FROM mig_tentativas;

DROP TABLE mig_membros;
DROP TABLE mig_tokens;
DROP TABLE mig_sessoes;
DROP TABLE mig_tentativas;
