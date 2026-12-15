import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const raiz = path.resolve(__dirname, '..');
const pastaDados = path.join(raiz, 'data');

fs.mkdirSync(pastaDados, { recursive: true });

export const db = new DatabaseSync(path.join(pastaDados, 'tribunal.db'));

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS elections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    year INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS positions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    seats INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS regions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    uf TEXT
  );

  CREATE TABLE IF NOT EXISTS candidates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    election_id INTEGER NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
    position_id INTEGER NOT NULL REFERENCES positions(id) ON DELETE CASCADE,
    region_id INTEGER NOT NULL REFERENCES regions(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    number INTEGER NOT NULL,
    party TEXT NOT NULL,
    party_acronym TEXT NOT NULL,
    photo TEXT,
    turn INTEGER NOT NULL DEFAULT 1 CHECK (turn IN (1, 2)),
    second_turn INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    situacao_manual TEXT NOT NULL DEFAULT 'nao_definido',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS results (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    election_id INTEGER NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
    position_id INTEGER NOT NULL REFERENCES positions(id) ON DELETE CASCADE,
    region_id INTEGER NOT NULL REFERENCES regions(id) ON DELETE CASCADE,
    turn INTEGER NOT NULL CHECK (turn IN (1, 2)),
    sections_total INTEGER NOT NULL DEFAULT 0,
    sections_counted INTEGER NOT NULL DEFAULT 0,
    nominal_votes INTEGER NOT NULL DEFAULT 0,
    blank_votes INTEGER NOT NULL DEFAULT 0,
    null_votes INTEGER NOT NULL DEFAULT 0,
    abstentions INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT,
    UNIQUE (election_id, position_id, region_id, turn)
  );

  CREATE TABLE IF NOT EXISTS votes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    candidate_id INTEGER NOT NULL UNIQUE REFERENCES candidates(id) ON DELETE CASCADE,
    votes INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS vote_origins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    candidate_id INTEGER NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
    region_id INTEGER NOT NULL REFERENCES regions(id) ON DELETE CASCADE,
    votes INTEGER NOT NULL DEFAULT 0,
    UNIQUE (candidate_id, region_id)
  );
`);

// Bancos antigos não têm a coluna: adiciona sem perder dados.
const colunasCandidatos = db.prepare('PRAGMA table_info(candidates)').all().map((c) => c.name);
if (!colunasCandidatos.includes('situacao_manual')) {
  db.exec("ALTER TABLE candidates ADD COLUMN situacao_manual TEXT NOT NULL DEFAULT 'nao_definido'");
}
db.exec("UPDATE candidates SET situacao_manual = 'nao_definido' WHERE situacao_manual = 'auto'");

// ---------- Seed na primeira execução ----------

const jaTemEleicao = db.prepare('SELECT COUNT(*) AS total FROM elections').get().total > 0;

if (!jaTemEleicao) {
  const inserirEleicao = db.prepare('INSERT INTO elections (name, year) VALUES (?, ?)');
  const inserirCargo = db.prepare('INSERT INTO positions (name, seats) VALUES (?, ?)');
  const inserirRegiao = db.prepare('INSERT INTO regions (name, uf) VALUES (?, ?)');
  const inserirCandidato = db.prepare(`
    INSERT INTO candidates
      (election_id, position_id, region_id, name, number, party, party_acronym, photo, turn, second_turn, active)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const inserirVotos = db.prepare('INSERT INTO votes (candidate_id, votes) VALUES (?, ?)');
  const inserirResultado = db.prepare(`
    INSERT INTO results
      (election_id, position_id, region_id, turn, sections_total, sections_counted,
       nominal_votes, blank_votes, null_votes, abstentions, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const eleicaoId = Number(inserirEleicao.run('Eleição Geral Ordinária', 2026).lastInsertRowid);

  const cargos = [
    ['Presidente', 1],
    ['Governador', 1],
    ['Senador', 3],
    ['Deputado Federal', 8],
    ['Deputado Estadual', 10],
    ['Prefeito', 1],
    ['Vereador', 9]
  ];
  const cargosIds = {};
  for (const [nome, vagas] of cargos) {
    cargosIds[nome] = Number(inserirCargo.run(nome, vagas).lastInsertRowid);
  }

  const regioes = [
    ['Brasil', 'BR'],
    ['São Paulo', 'SP'],
    ['Rio de Janeiro', 'RJ'],
    ['Minas Gerais', 'MG'],
    ['Bahia', 'BA'],
    ['Paraná', 'PR'],
    ['Rio Grande do Sul', 'RS'],
    ['Pernambuco', 'PE'],
    ['Distrito Federal', 'DF']
  ];
  const regioesIds = {};
  for (const [nome, uf] of regioes) {
    regioesIds[nome] = Number(inserirRegiao.run(nome, uf).lastInsertRowid);
  }

  const candidatos = [
    {
      nome: 'Flavio Bolsonaro',
      numero: 22,
      partido: 'Partido Liberal',
      sigla: 'PL',
      votos: 56104503
    },
    {
      nome: 'Lula',
      numero: 13,
      partido: 'Partido dos Trabalhadores',
      sigla: 'PT',
      votos: 53879538
    }
  ];

  for (const c of candidatos) {
    const id = Number(
      inserirCandidato.run(
        eleicaoId,
        cargosIds['Presidente'],
        regioesIds['Brasil'],
        c.nome,
        c.numero,
        c.partido,
        c.sigla,
        null,
        2,
        1,
        1
      ).lastInsertRowid
    );
    inserirVotos.run(id, c.votos);
  }

  inserirResultado.run(
    eleicaoId,
    cargosIds['Presidente'],
    regioesIds['Brasil'],
    2,
    499248,
    499248,
    119300000,
    2100000,
    3875835,
    4890000,
    '2026-10-05T15:51:05.000Z'
  );
}

// ---------- Consultas utilizadas pelo servidor ----------

export const consultas = {
  dbRun: (sql, parametros = []) => db.prepare(sql).run(...parametros),
  eleicoes: () => db.prepare('SELECT * FROM elections ORDER BY year DESC, id DESC').all(),
  eleicao: (id) => db.prepare('SELECT * FROM elections WHERE id = ?').get(id),
  cargos: () => db.prepare('SELECT * FROM positions ORDER BY id ASC').all(),
  cargo: (id) => db.prepare('SELECT * FROM positions WHERE id = ?').get(id),
  cargoPorNome: (nome) =>
    db.prepare('SELECT * FROM positions WHERE lower(name) = lower(?)').get(String(nome)),
  regioes: () =>
    db
      .prepare("SELECT * FROM regions ORDER BY CASE WHEN name = 'Brasil' THEN 0 ELSE 1 END, name ASC")
      .all(),
  regiao: (id) => db.prepare('SELECT * FROM regions WHERE id = ?').get(id),
  regiaoPorNome: (nome) =>
    db.prepare('SELECT * FROM regions WHERE lower(name) = lower(?)').get(String(nome)),
  candidato: (id) =>
    db
      .prepare(
        `SELECT c.*, p.name AS position_name, r.name AS region_name
         FROM candidates c
         JOIN positions p ON p.id = c.position_id
         JOIN regions r ON r.id = c.region_id
         WHERE c.id = ?`
      )
      .get(id),
  candidatosComVotos: () =>
    db
      .prepare(
        `SELECT c.*, p.name AS position_name, p.seats AS seats, r.name AS region_name,
                e.name AS election_name, e.year AS election_year,
                COALESCE(v.votes, 0) AS votes
         FROM candidates c
         JOIN positions p ON p.id = c.position_id
         JOIN regions r ON r.id = c.region_id
         JOIN elections e ON e.id = c.election_id
         LEFT JOIN votes v ON v.candidate_id = c.id
         ORDER BY e.year DESC, p.name ASC, c.turn ASC, votes DESC, c.name ASC`
      )
      .all(),
  candidatosDaDisputa: (eleicaoId, cargoId, regiaoId, turno) =>
    db
      .prepare(
        `SELECT c.*, p.name AS position_name, p.seats AS seats, r.name AS region_name,
                COALESCE(v.votes, 0) AS votes
         FROM candidates c
         JOIN positions p ON p.id = c.position_id
         JOIN regions r ON r.id = c.region_id
         LEFT JOIN votes v ON v.candidate_id = c.id
         WHERE c.election_id = ? AND c.position_id = ? AND c.region_id = ?
           AND c.turn = ? AND c.active = 1
         ORDER BY votes DESC, c.name ASC`
      )
      .all(eleicaoId, cargoId, regiaoId, turno),
  contarCandidatos: (eleicaoId, cargoId, regiaoId, turno) =>
    db
      .prepare(
        `SELECT COUNT(*) AS total FROM candidates
         WHERE election_id = ? AND position_id = ? AND region_id = ? AND turn = ? AND active = 1`
      )
      .get(eleicaoId, cargoId, regiaoId, turno).total,
  resultado: (eleicaoId, cargoId, regiaoId, turno) =>
    db
      .prepare(
        `SELECT * FROM results
         WHERE election_id = ? AND position_id = ? AND region_id = ? AND turn = ?`
      )
      .get(eleicaoId, cargoId, regiaoId, turno),
  resultados: () =>
    db
      .prepare(
        `SELECT res.*, e.name AS election_name, e.year AS election_year,
                p.name AS position_name, r.name AS region_name
         FROM results res
         JOIN elections e ON e.id = res.election_id
         JOIN positions p ON p.id = res.position_id
         JOIN regions r ON r.id = res.region_id
         ORDER BY e.year DESC, p.name ASC, res.turn ASC`
      )
      .all(),
  votosPorDisputa: (eleicaoId, cargoId, regiaoId, turno) =>
    db
      .prepare(
        `SELECT COALESCE(SUM(v.votes), 0) AS total
         FROM candidates c
         LEFT JOIN votes v ON v.candidate_id = c.id
         WHERE c.election_id = ? AND c.position_id = ? AND c.region_id = ? AND c.turn = ?`
      )
      .get(eleicaoId, cargoId, regiaoId, turno).total,
  votosCandidato: (id) =>
    db.prepare('SELECT COALESCE(votes, 0) AS votes FROM votes WHERE candidate_id = ?').get(id)?.votes ?? 0,
  gravarVotos: (id, votos) =>
    db
      .prepare(
        `INSERT INTO votes (candidate_id, votes) VALUES (?, ?)
         ON CONFLICT(candidate_id) DO UPDATE SET votes = excluded.votes`
      )
      .run(id, votos),
  origensPorCandidatos: (ids) => {
    const lista = (ids || []).map(Number).filter((id) => Number.isInteger(id) && id > 0);
    if (!lista.length) return [];
    const marcas = lista.map(() => '?').join(', ');
    return db
      .prepare(
        `SELECT candidate_id, region_id, votes FROM vote_origins
         WHERE candidate_id IN (${marcas}) AND votes > 0`
      )
      .all(...lista);
  },
  gravarOrigem: (candidatoId, regiaoId, votos) => {
    if (Number(votos) > 0) {
      return db
        .prepare(
          `INSERT INTO vote_origins (candidate_id, region_id, votes) VALUES (?, ?, ?)
           ON CONFLICT(candidate_id, region_id) DO UPDATE SET votes = excluded.votes`
        )
        .run(candidatoId, regiaoId, votos);
    }
    return db
      .prepare('DELETE FROM vote_origins WHERE candidate_id = ? AND region_id = ?')
      .run(candidatoId, regiaoId);
  },
  excluirOrigens: (candidatoId) =>
    db.prepare('DELETE FROM vote_origins WHERE candidate_id = ?').run(candidatoId),
  gravarSituacaoCandidato: (id, situacao) =>
    db.prepare('UPDATE candidates SET situacao_manual = ? WHERE id = ?').run(situacao, id),
  gravarResultado: (dados) =>
    db
      .prepare(
        `INSERT INTO results
           (election_id, position_id, region_id, turn, sections_total, sections_counted,
            nominal_votes, blank_votes, null_votes, abstentions, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(election_id, position_id, region_id, turn) DO UPDATE SET
           sections_total = excluded.sections_total,
           sections_counted = excluded.sections_counted,
           nominal_votes = excluded.nominal_votes,
           blank_votes = excluded.blank_votes,
           null_votes = excluded.null_votes,
           abstentions = excluded.abstentions,
           updated_at = excluded.updated_at`
      )
      .run(
        dados.election_id,
        dados.position_id,
        dados.region_id,
        dados.turn,
        dados.sections_total,
        dados.sections_counted,
        dados.nominal_votes,
        dados.blank_votes,
        dados.null_votes,
        dados.abstentions,
        dados.updated_at
      ),
  resumo: () => ({
    eleicoes: db.prepare('SELECT COUNT(*) AS total FROM elections').get().total,
    cargos: db.prepare('SELECT COUNT(*) AS total FROM positions').get().total,
    regioes: db.prepare('SELECT COUNT(*) AS total FROM regions').get().total,
    candidatos: db.prepare('SELECT COUNT(*) AS total FROM candidates').get().total,
    votos: db.prepare('SELECT COALESCE(SUM(votes), 0) AS total FROM votes').get().total
  })
};

export { raiz, pastaDados };
