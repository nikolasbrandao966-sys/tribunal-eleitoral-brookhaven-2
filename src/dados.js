import { usarPostgres } from './caminhos.js';

// Na Vercel sem DATABASE_URL não existe banco. O servidor mostra um aviso claro.
export const semBanco = Boolean(process.env.VERCEL) && !usarPostgres;

// DATABASE_URL definida = Postgres (Vercel). Sem ela = SQLite local.
const camada = semBanco ? null : usarPostgres ? await import('./db-pg.js') : await import('./db.js');

if (camada && usarPostgres) {
  try {
    await camada.prepararBanco();
  } catch (erro) {
    console.error('Falha ao preparar o banco Postgres:', erro.message);
  }
}

const nada = async () => undefined;
const lista = async () => [];

export const consultas = camada
  ? camada.consultas
  : {
      dbRun: nada,
      eleicoes: lista,
      eleicao: nada,
      cargos: lista,
      cargo: nada,
      cargoPorNome: nada,
      regioes: lista,
      regiao: nada,
      regiaoPorNome: nada,
      candidato: nada,
      candidatosComVotos: lista,
      candidatosDaDisputa: lista,
      contarCandidatos: async () => 0,
      resultado: nada,
      resultados: lista,
      votosPorDisputa: async () => 0,
      votosCandidato: async () => 0,
      gravarVotos: nada,
      origensPorCandidatos: lista,
      gravarOrigem: nada,
      excluirOrigens: nada,
      gravarSituacaoCandidato: nada,
      gravarResultado: nada,
      resumo: async () => ({ eleicoes: 0, cargos: 0, regioes: 0, candidatos: 0, votos: 0 })
    };
