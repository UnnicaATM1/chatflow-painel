-- MIA Vigia: leitura geral automática das conversas, com horário configurável por empresa. Só tabela nova (aditiva).
-- controle: contador que soma 1 a cada salvar e a cada reserva; a reserva só grava se o controle ainda for o que quem chamou leu
-- (comparar só proxima_em falharia perto da abertura, quando o valor novo pode ser igual ao antigo).
-- proxima_em: próximo disparo esperado (ISO). rodada/rodada_ate: última rodada aberta e até quando ela lê.
-- lido_ate: fim da última leitura concluída com sucesso; ultima_ok_em: instante em que esse fim chegou.
CREATE TABLE mia_vigia (
  empresa_id    TEXT PRIMARY KEY REFERENCES empresas (id) ON DELETE CASCADE,
  ativo         INTEGER NOT NULL DEFAULT 0 CHECK (ativo IN (0, 1)),
  inicio        TEXT NOT NULL DEFAULT '16:00',
  fim           TEXT NOT NULL DEFAULT '02:00',
  dias          TEXT NOT NULL DEFAULT '[1,2,3,4,5,6,7]',
  intervalo_min INTEGER NOT NULL DEFAULT 20 CHECK (intervalo_min IN (20, 30, 60)),
  controle      INTEGER NOT NULL DEFAULT 1,
  proxima_em    TEXT,
  rodada        TEXT,
  rodada_ate    TEXT,
  lido_ate      TEXT,
  ultima_ok_em  TEXT
);
