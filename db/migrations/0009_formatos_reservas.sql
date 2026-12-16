-- Texto conserva o deslocamento UTC original mesmo se o fuso da empresa mudar.
ALTER TABLE reservas ADD COLUMN criada_em TEXT;
ALTER TABLE empresas ADD COLUMN formatos TEXT NOT NULL DEFAULT '{"data":"dd/mm/aaaa","hora":"24h"}';
