-- PROPOSTA do adaptador src/postgres (TASK-005, etapa D+E): ajustes que o contrato do repositório exige e que
-- 0001..0006 não cobrem. Só acrescenta; não altera as migrações anteriores. Revisar antes de aplicar em qualquer banco.
--
-- 1) Ordem de inserção. Os repositórios memória/SQLite/D1 listam workspaces e reservas na ordem em que foram criados
--    (ORDER BY rowid). No Postgres um UPDATE grava outra versão da linha e a ordem física se perde.
ALTER TABLE workspaces ADD COLUMN ordem bigint GENERATED ALWAYS AS IDENTITY;
CREATE UNIQUE INDEX workspaces_por_ordem ON workspaces (ordem);
ALTER TABLE reservas ADD COLUMN ordem bigint GENERATED ALWAYS AS IDENTITY;
CREATE UNIQUE INDEX reservas_por_ordem ON reservas (workspace_id, ordem);

-- 2) json no lugar de jsonb. jsonb reordena as chaves dos objetos; o contrato exige devolver o JSON na ordem em que
--    foi gravado (agente, módulos, eventos do histórico, respostas de idempotência, itens do conhecimento).
--    As colunas ainda não têm dados em produção; USING preserva o conteúdo existente.
ALTER TABLE workspaces DROP COLUMN chave_hash;
ALTER TABLE workspaces
  ALTER COLUMN agente TYPE json USING agente::json,
  ALTER COLUMN modulos TYPE json USING modulos::json,
  ALTER COLUMN chave TYPE json USING chave::json;
ALTER TABLE workspaces ADD COLUMN chave_hash text GENERATED ALWAYS AS (chave ->> 'hash') STORED;
CREATE INDEX workspaces_por_chave_hash ON workspaces (chave_hash);

ALTER TABLE conhecimento DROP CONSTRAINT conhecimento_item_check;
ALTER TABLE conhecimento ALTER COLUMN item TYPE json USING item::json;
ALTER TABLE conhecimento ADD CONSTRAINT conhecimento_item_check CHECK ((item #> '{arquivo,base64}') IS NULL);

-- Reescrever a coluna não dispara o gatilho de UPDATE do histórico (é uma reescrita da tabela, não um UPDATE).
ALTER TABLE historico ALTER COLUMN evento TYPE json USING evento::json;
ALTER TABLE idempotencia ALTER COLUMN resposta TYPE json USING resposta::json;

-- 3) Contenção das tentativas de senha de exclusão (rota de empresas): linha única global, como no SQLite e no D1.
CREATE TABLE tentativas_admin (
  id smallint PRIMARY KEY CHECK (id = 1),
  n integer NOT NULL,
  ate bigint NOT NULL
);

-- RLS e privilégios da tabela nova, iguais aos da 0006.
ALTER TABLE tentativas_admin ENABLE ROW LEVEL SECURITY;
ALTER TABLE tentativas_admin FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE tentativas_admin FROM anon, authenticated;
