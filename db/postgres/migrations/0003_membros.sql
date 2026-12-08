-- Camadas de acesso: adm (antigo superadmin), gestor (antigo admin), equipe.
-- Membros pertencem a UMA workspace e a senha é POR workspace (só o hash, nunca texto).

-- E-mails ADM com acesso total em todas as workspaces. Ficam só no banco, nunca no código nem no repositório.
-- A migração NÃO insere nenhum: a tabela nasce vazia e os e-mails entram por script separado, fora do repositório.
CREATE TABLE adm_emails (
  email text PRIMARY KEY CHECK (email = lower(email)),
  criado_em timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE membros (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  email text NOT NULL CHECK (email = lower(email)),
  nome text NOT NULL, -- nome de tratamento
  camada text NOT NULL CHECK (camada IN ('adm', 'gestor', 'equipe')),
  -- Nulos enquanto o membro convidado não definiu a senha (pré-cadastro e primeiro acesso).
  -- Hash PBKDF2 por WebCrypto (roda no Worker); nunca texto.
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

-- Convite e redefinição de senha: uso único, só o hash do token (WebCrypto), com expiração.
CREATE TABLE tokens_senha (
  id text PRIMARY KEY,
  workspace_id text NOT NULL,
  membro_id text NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('convite', 'redefinicao')),
  token_hash text NOT NULL UNIQUE,
  criado_em timestamptz NOT NULL DEFAULT now(),
  expira_em timestamptz NOT NULL,
  usado_em timestamptz,
  FOREIGN KEY (workspace_id, membro_id) REFERENCES membros (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX tokens_senha_por_membro ON tokens_senha (workspace_id, membro_id);

CREATE TABLE sessoes (
  token_hash text PRIMARY KEY,
  workspace_id text NOT NULL,
  membro_id text,           -- nulo em sessão de e-mail ADM sem membro na workspace
  email text NOT NULL,
  camada text NOT NULL CHECK (camada IN ('adm', 'gestor', 'equipe')),
  criada_em timestamptz NOT NULL,
  expira_em timestamptz NOT NULL,
  reautenticado_em timestamptz,
  FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, membro_id) REFERENCES membros (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX sessoes_por_membro ON sessoes (workspace_id, membro_id);

-- Contenção de tentativas de login (antes uma linha global em tentativas_admin).
CREATE TABLE tentativas_login (
  workspace_id text NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  email text NOT NULL,
  n integer NOT NULL,
  ate timestamptz NOT NULL,
  PRIMARY KEY (workspace_id, email)
);

-- Histórico com autor: cópia do momento, para sobreviver a troca de nome ou remoção do membro.
ALTER TABLE historico
  ADD COLUMN ator_email text,
  ADD COLUMN ator_nome text;
