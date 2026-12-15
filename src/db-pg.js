import pg from 'pg';

// Contadores e somas chegam como texto por padrão. Aqui viram número.
pg.types.setTypeParser(20, (valor) => Number(valor));
pg.types.setTypeParser(1700, (valor) => Number(valor));

const conexao = process.env.DATABASE_URL;

function precisaDeSsl(url) {
  try {
    const host = new URL(url).hostname;
    if (/^(localhost|127\.0\.0\.1|\[::1\])$/i.test(host)) return false;
  } catch {
    return true;
  }
  return !/[?&]sslmode=disable/.test(url);
}

const pool = new pg.Pool({
  connectionString: conexao,
  ssl: precisaDeSsl(conexao) ? { rejectUnauthorized: false } : false,
  max: 3
});

// Converte os "?" do estilo SQLite para "$1, $2, ..." do Postgres.
function numerar(sql) {
  let indice = 0;
  return sql.replace(/\?/g, () => `$${++indice}`);
}

const executar = (sql, parametros = []) => pool.query(numerar(sql), parametros);

// ---------- Schema + seed ----------

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS elections (
    id serial PRIMARY KEY,
    name text NOT NULL,
    year integer NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  );

  CREATE TABLE IF NOT EXISTS positions (
    id serial PRIMARY KEY,
    name text NOT NULL UNIQUE,
    seats integer NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS regions (
    id serial PRIMARY KEY,
    name text NOT NULL UNIQUE,
    uf text
  );

  CREATE TABLE IF NOT EXISTS candidates (
    id serial PRIMARY KEY,
    election_id integer NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
    position_id integer NOT NULL REFERENCES positions(id) ON DELETE CASCADE,
    region_id integer NOT NULL REFERENCES regions(id) ON DELETE CASCADE,
    name text NOT NULL,
    number integer NOT NULL,
    party text NOT NULL,
    party_acronym text NOT NULL,
    photo text,
    turn integer NOT NULL DEFAULT 1 CHECK (turn IN (1, 2)),
    second_turn integer NOT NULL DEFAULT 0,
    active integer NOT NULL DEFAULT 1,
    situacao_manual text NOT NULL DEFAULT 'nao_definido',
    created_at timestamptz NOT NULL DEFAULT now()
  );

  CREATE TABLE IF NOT EXISTS results (
    id serial PRIMARY KEY,
    election_id integer NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
    position_id integer NOT NULL REFERENCES positions(id) ON DELETE CASCADE,
    region_id integer NOT NULL REFERENCES regions(id) ON DELETE CASCADE,
    turn integer NOT NULL CHECK (turn IN (1, 2)),
    sections_total integer NOT NULL DEFAULT 0,
    sections_counted integer NOT NULL DEFAULT 0,
    nominal_votes bigint NOT NULL DEFAULT 0,
    blank_votes bigint NOT NULL DEFAULT 0,
    null_votes bigint NOT NULL DEFAULT 0,
    abstentions bigint NOT NULL DEFAULT 0,
    updated_at timestamptz,
    UNIQUE (election_id, position_id, region_id, turn)
  );

  CREATE TABLE IF NOT EXISTS votes (
    id serial PRIMARY KEY,
    candidate_id integer NOT NULL UNIQUE REFERENCES candidates(id) ON DELETE CASCADE,
    votes bigint NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS vote_origins (
    id serial PRIMARY KEY,
    candidate_id integer NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
    region_id integer NOT NULL REFERENCES regions(id) ON DELETE CASCADE,
    votes bigint NOT NULL DEFAULT 0,
    UNIQUE (candidate_id, region_id)
  );

  ALTER TABLE candidates ADD COLUMN IF NOT EXISTS situacao_manual text NOT NULL DEFAULT 'nao_definido';
  ALTER TABLE candidates ALTER COLUMN situacao_manual SET DEFAULT 'nao_definido';
  UPDATE candidates SET situacao_manual = 'nao_definido' WHERE situacao_manual = 'auto';
`;

async function semear() {
  const { rows } = await pool.query('SELECT COUNT(*)::int AS total FROM elections');
  if (rows[0].total > 0) return;

  const eleicao = await pool.query(
    'INSERT INTO elections (name, year) VALUES ($1, $2) RETURNING id',
    ['Eleição Geral Ordinária', 2026]
  );
  const eleicaoId = eleicao.rows[0].id;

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
    const { rows } = await pool.query(
      'INSERT INTO positions (name, seats) VALUES ($1, $2) RETURNING id',
      [nome, vagas]
    );
    cargosIds[nome] = rows[0].id;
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
    const { rows } = await pool.query(
      'INSERT INTO regions (name, uf) VALUES ($1, $2) RETURNING id',
      [nome, uf]
    );
    regioesIds[nome] = rows[0].id;
  }

  const candidatos = [
    { nome: 'Flavio Bolsonaro', numero: 22, partido: 'Partido Liberal', sigla: 'PL', votos: 56104503 },
    { nome: 'Lula', numero: 13, partido: 'Partido dos Trabalhadores', sigla: 'PT', votos: 53879538 }
  ];

  for (const c of candidatos) {
    const { rows } = await pool.query(
      `INSERT INTO candidates
         (election_id, position_id, region_id, name, number, party, party_acronym, photo, turn, second_turn, active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING id`,
      [eleicaoId, cargosIds['Presidente'], regioesIds['Brasil'], c.nome, c.numero, c.partido, c.sigla, null, 2, 1, 1]
    );
    await pool.query('INSERT INTO votes (candidate_id, votes) VALUES ($1, $2)', [rows[0].id, c.votos]);
  }

  await pool.query(
    `INSERT INTO results
       (election_id, position_id, region_id, turn, sections_total, sections_counted,
        nominal_votes, blank_votes, null_votes, abstentions, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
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
    ]
  );
}

export async function prepararBanco() {
  await pool.query(SCHEMA);
  await semear();
}

export const consultas = {
  dbRun: (sql, parametros = []) => executar(sql, parametros),
  eleicoes: async () =>
    (await pool.query('SELECT * FROM elections ORDER BY year DESC, id DESC')).rows,
  eleicao: async (id) =>
    (await pool.query('SELECT * FROM elections WHERE id = $1', [id])).rows[0],
  cargos: async () => (await pool.query('SELECT * FROM positions ORDER BY id ASC')).rows,
  cargo: async (id) => (await pool.query('SELECT * FROM positions WHERE id = $1', [id])).rows[0],
  cargoPorNome: async (nome) =>
    (await pool.query('SELECT * FROM positions WHERE lower(name) = lower($1)', [String(nome)])).rows[0],
  regioes: async () =>
    (
      await pool.query(
        "SELECT * FROM regions ORDER BY CASE WHEN name = 'Brasil' THEN 0 ELSE 1 END, name ASC"
      )
    ).rows,
  regiao: async (id) => (await pool.query('SELECT * FROM regions WHERE id = $1', [id])).rows[0],
  regiaoPorNome: async (nome) =>
    (await pool.query('SELECT * FROM regions WHERE lower(name) = lower($1)', [String(nome)])).rows[0],
  candidato: async (id) =>
    (
      await pool.query(
        `SELECT c.*, p.name AS position_name, r.name AS region_name
         FROM candidates c
         JOIN positions p ON p.id = c.position_id
         JOIN regions r ON r.id = c.region_id
         WHERE c.id = $1`,
        [id]
      )
    ).rows[0],
  candidatosComVotos: async () =>
    (
      await pool.query(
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
    ).rows,
  candidatosDaDisputa: async (eleicaoId, cargoId, regiaoId, turno) =>
    (
      await pool.query(
        `SELECT c.*, p.name AS position_name, p.seats AS seats, r.name AS region_name,
                COALESCE(v.votes, 0) AS votes
         FROM candidates c
         JOIN positions p ON p.id = c.position_id
         JOIN regions r ON r.id = c.region_id
         LEFT JOIN votes v ON v.candidate_id = c.id
         WHERE c.election_id = $1 AND c.position_id = $2 AND c.region_id = $3
           AND c.turn = $4 AND c.active = 1
         ORDER BY votes DESC, c.name ASC`,
        [eleicaoId, cargoId, regiaoId, turno]
      )
    ).rows,
  contarCandidatos: async (eleicaoId, cargoId, regiaoId, turno) =>
    (
      await pool.query(
        `SELECT COUNT(*)::int AS total FROM candidates
         WHERE election_id = $1 AND position_id = $2 AND region_id = $3 AND turn = $4 AND active = 1`,
        [eleicaoId, cargoId, regiaoId, turno]
      )
    ).rows[0].total,
  resultado: async (eleicaoId, cargoId, regiaoId, turno) =>
    (
      await pool.query(
        `SELECT * FROM results
         WHERE election_id = $1 AND position_id = $2 AND region_id = $3 AND turn = $4`,
        [eleicaoId, cargoId, regiaoId, turno]
      )
    ).rows[0],
  resultados: async () =>
    (
      await pool.query(
        `SELECT res.*, e.name AS election_name, e.year AS election_year,
                p.name AS position_name, r.name AS region_name
         FROM results res
         JOIN elections e ON e.id = res.election_id
         JOIN positions p ON p.id = res.position_id
         JOIN regions r ON r.id = res.region_id
         ORDER BY e.year DESC, p.name ASC, res.turn ASC`
      )
    ).rows,
  votosPorDisputa: async (eleicaoId, cargoId, regiaoId, turno) =>
    (
      await pool.query(
        `SELECT COALESCE(SUM(v.votes), 0) AS total
         FROM candidates c
         LEFT JOIN votes v ON v.candidate_id = c.id
         WHERE c.election_id = $1 AND c.position_id = $2 AND c.region_id = $3 AND c.turn = $4`,
        [eleicaoId, cargoId, regiaoId, turno]
      )
    ).rows[0].total,
  votosCandidato: async (id) =>
    Number(
      (await pool.query('SELECT COALESCE(votes, 0) AS votes FROM votes WHERE candidate_id = $1', [id]))
        .rows[0]?.votes ?? 0
    ),
  gravarVotos: async (id, votos) =>
    pool.query(
      `INSERT INTO votes (candidate_id, votes) VALUES ($1, $2)
       ON CONFLICT (candidate_id) DO UPDATE SET votes = excluded.votes`,
      [id, votos]
    ),
  origensPorCandidatos: async (ids) => {
    const lista = (ids || []).map(Number).filter((id) => Number.isInteger(id) && id > 0);
    if (!lista.length) return [];
    return (
      await pool.query(
        `SELECT candidate_id, region_id, votes FROM vote_origins
         WHERE candidate_id = ANY($1::int[]) AND votes > 0`,
        [lista]
      )
    ).rows;
  },
  gravarOrigem: async (candidatoId, regiaoId, votos) => {
    if (Number(votos) > 0) {
      return pool.query(
        `INSERT INTO vote_origins (candidate_id, region_id, votes) VALUES ($1, $2, $3)
         ON CONFLICT (candidate_id, region_id) DO UPDATE SET votes = excluded.votes`,
        [candidatoId, regiaoId, votos]
      );
    }
    return pool.query('DELETE FROM vote_origins WHERE candidate_id = $1 AND region_id = $2', [
      candidatoId,
      regiaoId
    ]);
  },
  excluirOrigens: async (candidatoId) =>
    pool.query('DELETE FROM vote_origins WHERE candidate_id = $1', [candidatoId]),
  gravarSituacaoCandidato: async (id, situacao) =>
    pool.query('UPDATE candidates SET situacao_manual = $1 WHERE id = $2', [situacao, id]),
  gravarResultado: async (dados) =>
    pool.query(
      `INSERT INTO results
         (election_id, position_id, region_id, turn, sections_total, sections_counted,
          nominal_votes, blank_votes, null_votes, abstentions, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (election_id, position_id, region_id, turn) DO UPDATE SET
         sections_total = excluded.sections_total,
         sections_counted = excluded.sections_counted,
         nominal_votes = excluded.nominal_votes,
         blank_votes = excluded.blank_votes,
         null_votes = excluded.null_votes,
         abstentions = excluded.abstentions,
         updated_at = excluded.updated_at`,
      [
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
      ]
    ),
  resumo: async () => {
    const { rows } = await pool.query(`
      SELECT
        (SELECT COUNT(*)::int FROM elections) AS eleicoes,
        (SELECT COUNT(*)::int FROM positions) AS cargos,
        (SELECT COUNT(*)::int FROM regions) AS regioes,
        (SELECT COUNT(*)::int FROM candidates) AS candidatos,
        (SELECT COALESCE(SUM(votes), 0) FROM votes) AS votos
    `);
    return rows[0];
  }
};
