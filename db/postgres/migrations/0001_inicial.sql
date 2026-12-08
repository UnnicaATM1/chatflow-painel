-- ChatFlow no Postgres 17 (Supabase). Banco único; isolamento por workspace_id em toda tabela de negócio.
-- Tradução de db/migrations/0001 e 0002 (mesa_id já nasce anulável). Sem tabela de revisão global:
-- aqui há transação real, então a atomicidade vem do próprio Postgres.
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

CREATE TABLE workspaces (
  id text PRIMARY KEY,
  nome text NOT NULL,
  -- Forma em minúsculas Unicode, preenchida pelo repositório (único por workspace, sem caixa).
  nome_normalizado text NOT NULL UNIQUE,
  agente jsonb NOT NULL,
  modulos jsonb NOT NULL, -- módulos habilitados por empresa
  chave jsonb,
  chave_hash text GENERATED ALWAYS AS (chave ->> 'hash') STORED,
  prox_conhecimento integer NOT NULL DEFAULT 1,
  -- workspace_id que o NicoChat envia. Anulável até o cadastro. UNIQUE = uma empresa por workspace do NicoChat;
  -- se um workspace passar a ter várias empresas, troque por tabela de ligação sem mexer no resto do esquema.
  nicochat_workspace_id text UNIQUE
);
CREATE INDEX workspaces_por_chave_hash ON workspaces (chave_hash);

CREATE TABLE ambientes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  nome text NOT NULL,
  nome_normalizado text NOT NULL,
  UNIQUE (workspace_id, nome_normalizado),
  UNIQUE (workspace_id, id)
);

CREATE TABLE mesas (
  ordem bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id text NOT NULL,
  ambiente_id bigint NOT NULL,
  mesa_id text NOT NULL,
  capacidade integer NOT NULL,
  reservavel boolean NOT NULL,
  UNIQUE (workspace_id, mesa_id),
  FOREIGN KEY (workspace_id, ambiente_id) REFERENCES ambientes (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX mesas_por_ambiente ON mesas (workspace_id, ambiente_id, ordem);

CREATE TABLE reservas (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  codigo text NOT NULL CHECK (codigo ~ '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$'),
  mesa_id text, -- nulo depois que a mesa ou o ambiente é removido (reservas passadas ou canceladas)
  ambiente text NOT NULL,
  data text NOT NULL,
  horario text NOT NULL,
  pessoas integer NOT NULL,
  inicio integer NOT NULL, -- minutos absolutos, sem fuso (src/tempo.js)
  fim integer NOT NULL,
  status text NOT NULL CHECK (status IN ('confirmada', 'cancelada')),
  nome_cliente text,
  contato text,
  UNIQUE (workspace_id, codigo),
  -- Duas reservas confirmadas da mesma mesa não se sobrepõem (substitui os gatilhos do SQLite/D1).
  CONSTRAINT reservas_sem_sobreposicao EXCLUDE USING gist (
    workspace_id WITH =, mesa_id WITH =, int4range(inicio, fim) WITH &&
  ) WHERE (status = 'confirmada' AND mesa_id IS NOT NULL)
);
CREATE INDEX reservas_por_workspace ON reservas (workspace_id);

-- Registro dos códigos já emitidos. Sobrevive à exclusão de reservas e workspaces.
CREATE TABLE reservas_codigos (
  workspace_id text NOT NULL,
  codigo text NOT NULL,
  PRIMARY KEY (workspace_id, codigo)
);

CREATE FUNCTION reservas_registrar_codigo() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.workspace_id = OLD.workspace_id AND NEW.codigo = OLD.codigo THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM reservas_codigos WHERE workspace_id = NEW.workspace_id AND codigo = NEW.codigo) THEN
    RAISE EXCEPTION 'codigo de reserva ja emitido' USING ERRCODE = '23505';
  END IF;
  INSERT INTO reservas_codigos (workspace_id, codigo) VALUES (NEW.workspace_id, NEW.codigo);
  RETURN NEW;
END $$;
CREATE TRIGGER reservas_registrar_codigo AFTER INSERT OR UPDATE OF workspace_id, codigo ON reservas
  FOR EACH ROW EXECUTE FUNCTION reservas_registrar_codigo();

CREATE TABLE idempotencia (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  chave text NOT NULL,
  resposta jsonb NOT NULL,
  criada_em bigint NOT NULL,
  UNIQUE (workspace_id, chave)
);
CREATE INDEX idempotencia_por_workspace ON idempotencia (workspace_id, criada_em, id);

CREATE TABLE conhecimento (
  workspace_id text NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  id integer NOT NULL,
  item jsonb NOT NULL CHECK ((item #> '{arquivo,base64}') IS NULL),
  PRIMARY KEY (workspace_id, id)
);

-- Histórico só aceita novos eventos. ator_* é cópia do momento (ver 0003).
-- LGPD: o evento guarda cópia de nome do cliente, contato e observação; ver docs/postgres.md (anonimização futura).
CREATE TABLE historico (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id text NOT NULL,
  entidade text NOT NULL,
  entidade_id text,
  acao text NOT NULL,
  ref_seq bigint,
  evento jsonb NOT NULL
);
CREATE INDEX historico_por_workspace ON historico (workspace_id, seq);
CREATE UNIQUE INDEX historico_desfeito_uma_vez ON historico (workspace_id, ref_seq) WHERE acao = 'desfeita';

CREATE FUNCTION historico_somente_insercao() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'historico aceita apenas novos eventos';
END $$;
CREATE TRIGGER historico_sem_update_delete BEFORE UPDATE OR DELETE ON historico
  FOR EACH ROW EXECUTE FUNCTION historico_somente_insercao();
CREATE TRIGGER historico_sem_truncate BEFORE TRUNCATE ON historico
  FOR EACH STATEMENT EXECUTE FUNCTION historico_somente_insercao();
