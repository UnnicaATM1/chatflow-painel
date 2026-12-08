-- Renomeia as camadas de acesso: superadmin vira adm e admin vira gestor (equipe fica).
-- A restrição CHECK de usuarios.papel muda, então a tabela é recriada. Sessões e liberações por empresa
-- são guardadas antes e devolvidas depois, porque apagar usuarios apaga em cascata os filhos.
CREATE TABLE usuario_empresas_copia AS SELECT usuario_id, empresa_id FROM usuario_empresas;
CREATE TABLE sessoes_copia AS SELECT token_hash, usuario_id, criada_em, expira_em, reautenticado_em FROM sessoes;

CREATE TABLE usuarios_nova (
  id TEXT NOT NULL PRIMARY KEY,
  nome TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  senha_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  iteracoes INTEGER NOT NULL,
  papel TEXT NOT NULL CHECK (papel IN ('equipe', 'gestor', 'adm')),
  ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
  criado_em TEXT NOT NULL,
  ultimo_login TEXT
);
INSERT INTO usuarios_nova (id, nome, email, senha_hash, salt, iteracoes, papel, ativo, criado_em, ultimo_login)
  SELECT id, nome, email, senha_hash, salt, iteracoes,
         CASE papel WHEN 'superadmin' THEN 'adm' WHEN 'admin' THEN 'gestor' ELSE papel END,
         ativo, criado_em, ultimo_login
  FROM usuarios;
DROP TABLE usuarios;
ALTER TABLE usuarios_nova RENAME TO usuarios;

INSERT OR IGNORE INTO usuario_empresas (usuario_id, empresa_id) SELECT usuario_id, empresa_id FROM usuario_empresas_copia;
INSERT OR IGNORE INTO sessoes (token_hash, usuario_id, criada_em, expira_em, reautenticado_em)
  SELECT token_hash, usuario_id, criada_em, expira_em, reautenticado_em FROM sessoes_copia;
DROP TABLE usuario_empresas_copia;
DROP TABLE sessoes_copia;
