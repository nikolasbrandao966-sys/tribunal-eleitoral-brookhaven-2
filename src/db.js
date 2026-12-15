// Bancos antigos não têm a coluna: adiciona sem perder dados.
const colunasCandidatos = db.prepare('PRAGMA table_info(candidates)').all().map((c) => c.name);
if (!colunasCandidatos.includes('situacao_manual')) {
  db.exec("ALTER TABLE candidates ADD COLUMN situacao_manual TEXT NOT NULL DEFAULT 'nao_definido'");
}
db.exec("UPDATE candidates SET situacao_manual = 'nao_definido' WHERE situacao_manual = 'auto'");
