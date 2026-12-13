import { usarPostgres } from './caminhos.js';

// DATABASE_URL definida = Postgres (Vercel). Sem ela = SQLite local.
const camada = usarPostgres ? await import('./db-pg.js') : await import('./db.js');

if (usarPostgres) {
  try {
    await camada.prepararBanco();
  } catch (erro) {
    console.error('Falha ao preparar o banco Postgres:', erro.message);
  }
}

export const consultas = camada.consultas;
