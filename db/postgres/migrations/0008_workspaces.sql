-- Contrato F, versão 2 (TASK-009): um workspace do NicoChat vale para VÁRIAS empresas.
-- Até a 0007 a tabela `workspaces` era a EMPRESA (e `workspace_id` o id dela). Aqui ela passa a se chamar `empresas`, as colunas
-- de negócio viram `empresa_id` e nasce uma `workspaces` nova (a unidade de login). Membros, convites, sessões e tentativas
-- passam a ser por workspace e cada membro (gestor ou equipe) tem a lista de empresas que pode ver (`membro_empresas`).
-- Preserva os dados: cada empresa com nicochat_workspace_id vira (ou entra em) o workspace de mesmo id (nome = o id);
-- empresa sem vínculo fica com workspace_id NULL (legado); membros de empresa sem workspace são removidos junto com
-- seus tokens e sessões; convites, sessões e tentativas das demais migram.

-- 1) A empresa deixa de se chamar workspace.
ALTER TABLE workspaces RENAME TO empresas;
ALTER TABLE ambientes RENAME COLUMN workspace_id TO empresa_id;
ALTER TABLE mesas RENAME COLUMN workspace_id TO empresa_id;
ALTER TABLE reservas RENAME COLUMN workspace_id TO empresa_id;
ALTER TABLE reservas_codigos RENAME COLUMN workspace_id TO empresa_id;
ALTER TABLE idempotencia RENAME COLUMN workspace_id TO empresa_id;
ALTER TABLE conhecimento RENAME COLUMN workspace_id TO empresa_id;
ALTER TABLE historico RENAME COLUMN workspace_id TO empresa_id;
ALTER INDEX workspaces_por_chave_hash RENAME TO empresas_por_chave_hash;
ALTER INDEX workspaces_por_ordem RENAME TO empresas_por_ordem;
ALTER INDEX reservas_por_workspace RENAME TO reservas_por_empresa;
ALTER INDEX idempotencia_por_workspace RENAME TO idempotencia_por_empresa;
ALTER INDEX historico_por_workspace RENAME TO historico_por_empresa;

-- O corpo da função é texto: a renomeação das colunas não o alcança.
CREATE OR REPLACE FUNCTION reservas_registrar_codigo() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.empresa_id = OLD.empresa_id AND NEW.codigo = OLD.codigo THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM reservas_codigos WHERE empresa_id = NEW.empresa_id AND codigo = NEW.codigo) THEN
    RAISE EXCEPTION 'codigo de reserva ja emitido' USING ERRCODE = '23505';
  END IF;
  INSERT INTO reservas_codigos (empresa_id, codigo) VALUES (NEW.empresa_id, NEW.codigo);
  RETURN NEW;
END $$;

-- 2) O workspace novo.
CREATE TABLE workspaces (
  id text PRIMARY KEY,
  nome text NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT now()
);

-- nicochat_workspace_id deixa de ser único (várias empresas por workspace) e fica só como compatibilidade.
ALTER TABLE empresas DROP CONSTRAINT IF EXISTS workspaces_nicochat_workspace_id_key;
ALTER TABLE empresas ADD COLUMN workspace_id text REFERENCES workspaces (id);
CREATE INDEX empresas_por_workspace ON empresas (workspace_id);
ALTER TABLE empresas ADD CONSTRAINT empresas_por_id_workspace UNIQUE (id, workspace_id);

INSERT INTO workspaces (id, nome)
  SELECT DISTINCT nicochat_workspace_id, nicochat_workspace_id FROM empresas WHERE nicochat_workspace_id IS NOT NULL;
UPDATE empresas SET workspace_id = nicochat_workspace_id WHERE nicochat_workspace_id IS NOT NULL;

-- 3) Membros, tokens, sessões e tentativas por workspace. Cópia do que existe (já com o workspace de cada empresa).
CREATE TABLE mig_membros AS
  SELECT m.*, e.workspace_id AS ws FROM membros m JOIN empresas e ON e.id = m.workspace_id WHERE e.workspace_id IS NOT NULL;
CREATE TABLE mig_tokens AS
  SELECT t.*, e.workspace_id AS ws FROM tokens_senha t JOIN empresas e ON e.id = t.workspace_id WHERE e.workspace_id IS NOT NULL;
CREATE TABLE mig_sessoes AS
  SELECT s.*, e.workspace_id AS ws FROM sessoes s JOIN empresas e ON e.id = s.workspace_id WHERE e.workspace_id IS NOT NULL;
CREATE TABLE mig_tentativas AS
  SELECT t.*, e.workspace_id AS ws FROM tentativas_login t JOIN empresas e ON e.id = t.workspace_id WHERE e.workspace_id IS NOT NULL;

DROP TABLE tokens_senha;
DROP TABLE sessoes;
DROP TABLE tentativas_login;
DROP TABLE membros;

CREATE TABLE membros (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  email text NOT NULL CHECK (email = lower(email)),
  nome text NOT NULL, -- nome de tratamento
  camada text NOT NULL CHECK (camada IN ('adm', 'gestor', 'equipe')),
  senha_hash text,
  senha_salt text,
  senha_iteracoes integer,
  CHECK ((senha_hash IS NULL) = (senha_salt IS NULL) AND (senha_hash IS NULL) = (senha_iteracoes IS NULL)),
  ativo boolean NOT NULL DEFAULT true,
  criado_em timestamptz NOT NULL DEFAULT now(),
  ultimo_login timestamptz,
  UNIQUE (workspace_id, email),
  UNIQUE (workspace_id, id)
);

-- Empresas que o membro (gestor ou equipe) pode ver; o adm vê todas as do workspace e não tem linhas aqui.
-- A FK composta garante que a empresa é do mesmo workspace do membro.
CREATE TABLE membro_empresas (
  workspace_id text NOT NULL,
  membro_id text NOT NULL,
  empresa_id text NOT NULL,
  PRIMARY KEY (membro_id, empresa_id),
  FOREIGN KEY (workspace_id, membro_id) REFERENCES membros (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (empresa_id, workspace_id) REFERENCES empresas (id, workspace_id) ON DELETE CASCADE
);
CREATE INDEX membro_empresas_por_empresa ON membro_empresas (empresa_id);

CREATE TABLE tokens_senha (
  id text PRIMARY KEY,
  workspace_id text NOT NULL,
  membro_id text NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('convite', 'redefinicao')),
  token_hash text NOT NULL UNIQUE, -- único na tabela inteira, não por workspace
  criado_em timestamptz NOT NULL DEFAULT now(),
  expira_em timestamptz NOT NULL,
  usado_em timestamptz,
  FOREIGN KEY (workspace_id, membro_id) REFERENCES membros (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX tokens_senha_por_membro ON tokens_senha (workspace_id, membro_id);

CREATE TABLE sessoes (
  token_hash text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  membro_id text,           -- nulo em sessão de e-mail ADM sem membro no workspace
  email text NOT NULL,
  camada text NOT NULL CHECK (camada IN ('adm', 'gestor', 'equipe')),
  criada_em timestamptz NOT NULL,
  expira_em timestamptz NOT NULL,
  reautenticado_em timestamptz,
  FOREIGN KEY (workspace_id, membro_id) REFERENCES membros (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX sessoes_por_membro ON sessoes (workspace_id, membro_id);

CREATE TABLE tentativas_login (
  workspace_id text NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  email text NOT NULL,
  n integer NOT NULL,
  ate timestamptz NOT NULL,
  PRIMARY KEY (workspace_id, email)
);

INSERT INTO membros (id, workspace_id, email, nome, camada, senha_hash, senha_salt, senha_iteracoes, ativo, criado_em, ultimo_login)
  SELECT id, ws, email, nome, camada, senha_hash, senha_salt, senha_iteracoes, ativo, criado_em, ultimo_login FROM mig_membros;
-- Gestor e equipe continuam vendo a empresa onde foram cadastrados.
INSERT INTO membro_empresas (workspace_id, membro_id, empresa_id)
  SELECT ws, id, workspace_id FROM mig_membros WHERE camada <> 'adm';
INSERT INTO tokens_senha (id, workspace_id, membro_id, tipo, token_hash, criado_em, expira_em, usado_em)
  SELECT id, ws, membro_id, tipo, token_hash, criado_em, expira_em, usado_em FROM mig_tokens;
INSERT INTO sessoes (token_hash, workspace_id, membro_id, email, camada, criada_em, expira_em, reautenticado_em)
  SELECT token_hash, ws, membro_id, email, camada, criada_em, expira_em, reautenticado_em FROM mig_sessoes;
INSERT INTO tentativas_login (workspace_id, email, n, ate) SELECT ws, email, n, ate FROM mig_tentativas;

DROP TABLE mig_membros;
DROP TABLE mig_tokens;
DROP TABLE mig_sessoes;
DROP TABLE mig_tentativas;

-- 4) RLS, FORCE e privilégios nas tabelas novas (a 0006 só alcançou as que existiam). Idempotente nas demais.
DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
  END LOOP;
END $$;
