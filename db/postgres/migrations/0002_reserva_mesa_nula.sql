-- Equivale à 0002 do SQLite: reservas.mesa_id anulável e sem sobreposição só com mesa. No Postgres isso já
-- nasce na 0001 (mesa_id sem NOT NULL e EXCLUDE com WHERE mesa_id IS NOT NULL); nada a alterar.
SELECT 1;
