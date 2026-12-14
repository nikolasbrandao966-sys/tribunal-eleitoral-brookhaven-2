import express from 'express';
import cookieParser from 'cookie-parser';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { raiz, pastaUploads, guardarFotoNoBanco } from './src/caminhos.js';
import { consultas as q, semBanco } from './src/dados.js';

const app = express();
const PORTA = Number(process.env.PORT) || 3000;

if (!guardarFotoNoBanco) fs.mkdirSync(pastaUploads, { recursive: true });

// ---------- Sessão e senha ----------

const SENHA_PADRAO = 'brookhaven2026';
const SENHA_ADMIN = process.env.ADMIN_PASSWORD || SENHA_PADRAO;
const senhaPadraoEmUso = SENHA_ADMIN === SENHA_PADRAO;
const SEGREDO = process.env.SESSION_SECRET || 'troque-este-segredo-local-do-tribunal';

const hash = (valor) => crypto.createHash('sha256').update(String(valor)).digest();

function senhaConfere(valor) {
  const a = hash(valor);
  const b = hash(SENHA_ADMIN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const autenticado = (req) => req.signedCookies?.sessao === 'ok';

function proteger(req, res, next) {
  if (autenticado(req)) return next();
  return res.redirect('/admin/login');
}

// Rotas assíncronas: qualquer erro do banco cai no tratador de erros.
const A = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---------- Configuração do app ----------

app.set('view engine', 'ejs');
app.set('views', path.join(raiz, 'views'));
app.use(express.static(path.join(raiz, 'public')));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser(SEGREDO));

// Na Vercel sem banco configurado: aviso claro em vez de erro.
if (semBanco) {
  app.use((req, res) => {
    res
      .status(503)
      .type('text/plain; charset=utf-8')
      .send(
        'Falta a variável DATABASE_URL. Crie um banco Postgres na Vercel (Storage) e conecte ao projeto.'
      );
  });
}

// ---------- Utilitários ----------

const nfInteiro = new Intl.NumberFormat('pt-BR');
const nfDecimal = new Intl.NumberFormat('pt-BR', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});
const nfData = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false
});

const formatarNumero = (valor) => nfInteiro.format(Number(valor) || 0);
const calcularPct = (parte, total) => {
  const t = Number(total) || 0;
  if (t <= 0) return 0;
  return (Number(parte) / t) * 100;
};
const formatarPct = (parte, total) => `${nfDecimal.format(calcularPct(parte, total))}%`;
const formatarDataHora = (iso) => {
  if (!iso) return '—';
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return '—';
  return nfData.format(data).replace(',', '');
};

app.locals.fmt = formatarNumero;
app.locals.pct = calcularPct;
app.locals.pctTexto = formatarPct;
app.locals.dataHora = formatarDataHora;

const texto = (valor) => (typeof valor === 'string' ? valor.trim() : '');

function inteiro(valor, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const bruto = String(valor ?? '').trim();
  if (!/^\d+$/.test(bruto)) return null;
  const numero = Number(bruto);
  if (!Number.isSafeInteger(numero) || numero < min || numero > max) return null;
  return numero;
}

const TOTAIS_ZERADOS = {
  sections_total: 0,
  sections_counted: 0,
  nominal_votes: 0,
  blank_votes: 0,
  null_votes: 0,
  abstentions: 0,
  updated_at: null
};

async function resolverDisputa(query) {
  const eleicoes = await q.eleicoes();
  if (!eleicoes.length) return null;

  const cargos = await q.cargos();
  const regioes = await q.regioes();
  const eleicao = eleicoes.find((e) => e.id === Number(query.eleicao)) || eleicoes[0];
  const regiao = regioes.find((r) => r.id === Number(query.regiao)) || regioes[0];
  const cargo = cargos.find((c) => c.id === Number(query.cargo)) || cargos[0];
  if (!cargo || !regiao) return null;

  // Região do país inteiro: os cargos nacionais (ex.: Presidente) ficam nela.
  const regiaoNacional =
    regioes.find((r) => String(r.uf || '').toUpperCase() === 'BR') ||
    regioes.find((r) => /^brasil$/i.test(r.name)) ||
    null;

  const turnoPedido = Number(query.turno);
  const temSegundo = (await q.contarCandidatos(eleicao.id, cargo.id, regiao.id, 2)) > 0;
  const turno = turnoPedido === 1 || turnoPedido === 2 ? turnoPedido : temSegundo ? 2 : 1;

  return { eleicoes, cargos, regioes, eleicao, regiao, regiaoNacional, cargo, turno };
}

async function montarResultado(disputa) {
  const { eleicao, cargo, regiao, turno } = disputa;
  let regiaoDados = regiao;
  let totais =
    (await q.resultado(eleicao.id, cargo.id, regiao.id, turno)) || { ...TOTAIS_ZERADOS };
  let candidatos = await q.candidatosDaDisputa(eleicao.id, cargo.id, regiao.id, turno);

  // Cargo nacional (ex.: Presidente): o estado escolhido não tem candidatos próprios,
  // então mostra o resultado do Brasil em vez de uma tela vazia.
  const nacional = disputa.regiaoNacional;
  if (!candidatos.length && nacional && nacional.id !== regiao.id) {
    const candidatosNacionais = await q.candidatosDaDisputa(
      eleicao.id,
      cargo.id,
      nacional.id,
      turno
    );
    if (candidatosNacionais.length) {
      candidatos = candidatosNacionais;
      regiaoDados = nacional;
      totais = (await q.resultado(eleicao.id, cargo.id, nacional.id, turno)) || { ...TOTAIS_ZERADOS };
    }
  }

  const somaCandidatos = candidatos.reduce((soma, c) => soma + Number(c.votes || 0), 0);
  const votosValidos =
    Number(totais.nominal_votes) > 0 ? Number(totais.nominal_votes) : somaCandidatos;
  const totalVotos =
    Number(totais.nominal_votes) + Number(totais.blank_votes) + Number(totais.null_votes);

  const candidatosComPct = candidatos.map((c) => ({
    ...c,
    pct: calcularPct(c.votes, votosValidos)
  }));

  // Situação de cada candidato: eleito, não eleito ou disputa de 2º turno.
  const ordenados = [...candidatosComPct].sort((a, b) => Number(b.votes) - Number(a.votes));
  const comVotos = somaCandidatos > 0;
  const vagasEmDisputa = Math.max(1, Number(cargo.seats) || 1);
  const precisaMaioria = turno === 1 && vagasEmDisputa === 1;
  const situacoesValidas = ['auto', 'eleito', 'nao_eleito', 'segundo_turno'];

  // O que foi escolhido na apuração vale para todos os cálculos abaixo.
  const escolhas = new Map(candidatosComPct.map((c) => [c.id, String(c.situacao_manual || 'auto')]));
  const eleitosManuais = [...escolhas.values()].filter((s) => s === 'eleito').length;
  const vagasLivres = Math.max(0, vagasEmDisputa - eleitosManuais);
  const eleitos = new Set();
  const segundoTurno = new Set();
  const automaticos = ordenados.filter((c) => escolhas.get(c.id) === 'auto');

  if (comVotos && vagasLivres > 0 && !precisaMaioria) {
    // 2º turno ou cargo com várias vagas: os mais votados ficam eleitos.
    automaticos.slice(0, vagasLivres).forEach((c) => eleitos.add(c.id));
  } else if (
    comVotos &&
    vagasLivres > 0 &&
    precisaMaioria &&
    automaticos.length > 0 &&
    ordenados[0] === automaticos[0] &&
    calcularPct(ordenados[0].votes, votosValidos) > 50
  ) {
    // 1º turno de cargo único: só fica eleito quem passa de 50% dos votos válidos.
    eleitos.add(ordenados[0].id);
  } else if (comVotos && vagasLivres > 0 && precisaMaioria && automaticos.length > 1) {
    automaticos.slice(0, 2).forEach((c) => segundoTurno.add(c.id));
  }

  const candidatosComSituacao = candidatosComPct.map((c) => {
    const manual = escolhas.get(c.id);

    // A escolha feita na apuração manda. "auto" segue a regra dos votos.
    if (situacoesValidas.includes(manual) && manual !== 'auto') {
      return { ...c, situacao: manual };
    }

    return {
      ...c,
      situacao: eleitos.has(c.id)
        ? 'eleito'
        : segundoTurno.has(c.id)
          ? 'segundo_turno'
          : comVotos
            ? 'nao_eleito'
            : null
    };
  });

  return {
    totais,
    candidatos: candidatosComSituacao,
    votosValidos,
    somaCandidatos,
    totalVotos,
    vagas: cargo.seats,
    regiaoDados,
    ambitoNacional: regiaoDados.id !== regiao.id
  };
}

function urlDisputa({ eleicao, cargo, regiao, turno }) {
  return `/?eleicao=${eleicao.id}&cargo=${cargo.id}&regiao=${regiao.id}&turno=${turno}`;
}

function dadosAdmin(req, titulo, ativo) {
  return {
    titulo,
    ativo,
    senhaPadraoEmUso,
    ok: texto(req.query.ok) || null,
    erro: texto(req.query.erro) || null
  };
}

// ---------- Upload de fotos ----------

const formatosPermitidos = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const extensoesPermitidas = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];

// Sem disco (Vercel) a foto vai para o banco como data URI, com limite menor.
const limiteImagem = guardarFotoNoBanco ? 2 * 1024 * 1024 : 4 * 1024 * 1024;
const limiteImagemTexto = guardarFotoNoBanco ? '2 MB' : '4 MB';

const upload = multer({
  storage: guardarFotoNoBanco
    ? multer.memoryStorage()
    : multer.diskStorage({
        destination: (req, arquivo, cb) => cb(null, pastaUploads),
        filename: (req, arquivo, cb) => {
          const ext = path.extname(arquivo.originalname || '').toLowerCase();
          const extFinal = extensoesPermitidas.includes(ext) ? ext : '.jpg';
          cb(null, `candidato-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${extFinal}`);
        }
      }),
  limits: { fileSize: limiteImagem },
  fileFilter: (req, arquivo, cb) => {
    if (formatosPermitidos.includes(arquivo.mimetype)) return cb(null, true);
    return cb(new Error('Formato de imagem inválido. Use JPG, PNG, WEBP ou GIF.'));
  }
});

function fotoDoArquivo(arquivo) {
  if (!arquivo) return null;
  if (guardarFotoNoBanco) {
    return `data:${arquivo.mimetype};base64,${arquivo.buffer.toString('base64')}`;
  }
  return `/uploads/${arquivo.filename}`;
}

function descartarArquivo(arquivo) {
  if (!arquivo || guardarFotoNoBanco || !arquivo.path) return;
  fs.promises.unlink(arquivo.path).catch(() => {});
}

function removerFotoAntiga(foto) {
  if (guardarFotoNoBanco) return;
  if (!foto || !foto.startsWith('/uploads/')) return;
  const caminho = path.join(pastaUploads, path.basename(foto));
  fs.promises.unlink(caminho).catch(() => {});
}

function normalizarFoto(valor) {
  const bruto = texto(valor);
  if (!bruto) return null;
  if (/^https?:\/\//i.test(bruto)) return bruto;
  if (bruto.startsWith('/')) return bruto;
  return `/${bruto.replace(/^\.?\//, '')}`;
}

// ---------- Página pública ----------

app.get(
  '/',
  A(async (req, res) => {
    const disputa = await resolverDisputa(req.query);

    if (!disputa) {
      return res.status(200).send(`<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Tribunal Eleitoral de Brookhaven 2</title>
<link rel="stylesheet" href="/css/estilo.css"></head>
<body><main style="max-width:640px;margin:80px auto;padding:0 20px;text-align:center">
<h1>Tribunal Eleitoral de Brookhaven 2</h1>
<p>Nenhuma eleição cadastrada ainda.</p>
<p><a href="/admin">Acessar a administração</a></p></main></body></html>`);
    }

    const resultado = await montarResultado(disputa);
    const { eleicao, cargo, regiao, turno } = disputa;

    res.render('publico', {
      ...disputa,
      ...resultado,
      links: {
        turno1: `/?eleicao=${eleicao.id}&cargo=${cargo.id}&regiao=${regiao.id}&turno=1`,
        turno2: `/?eleicao=${eleicao.id}&cargo=${cargo.id}&regiao=${regiao.id}&turno=2`,
        atual: urlDisputa(disputa)
      }
    });
  })
);

// ---------- Login ----------

app.get('/admin/login', (req, res) => {
  if (autenticado(req)) return res.redirect('/admin');
  res.render('admin/login', { erro: null, senhaPadraoEmUso });
});

app.post('/admin/login', (req, res) => {
  const usuario = texto(req.body.usuario) || 'admin';
  const senha = texto(req.body.senha);

  if (usuario.toLowerCase() !== 'admin') {
    return res.status(401).render('admin/login', {
      erro: 'Usuário inválido. Use o usuário admin.',
      senhaPadraoEmUso
    });
  }

  if (!senha) {
    return res.status(400).render('admin/login', {
      erro: 'Digite a senha do administrador.',
      senhaPadraoEmUso
    });
  }
  if (!senhaConfere(senha)) {
    return res.status(401).render('admin/login', {
      erro: 'Senha incorreta. Verifique e tente novamente.',
      senhaPadraoEmUso
    });
  }

  res.cookie('sessao', 'ok', {
    signed: true,
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 8 * 60 * 60 * 1000
  });
  res.redirect('/admin');
});

app.post('/admin/logout', (req, res) => {
  res.clearCookie('sessao');
  res.redirect('/admin/login');
});

// ---------- Painel ----------

app.get(
  '/admin',
  proteger,
  A(async (req, res) => {
    const resumo = await q.resumo();
    const resultados = await q.resultados();
    res.render('admin/painel', {
      ...dadosAdmin(req, 'Painel', 'painel'),
      resumo,
      resultados: resultados.slice(0, 6)
    });
  })
);

// ---------- Eleições ----------

async function renderizarEleicoes(
  req,
  res,
  { form = {}, editar = null, erro = null, status = 200 } = {}
) {
  res.status(status).render('admin/eleicoes', {
    ...dadosAdmin(req, 'Eleições', 'eleicoes'),
    eleicoes: await q.eleicoes(),
    form,
    editar,
    erro
  });
}

app.get(
  '/admin/eleicoes',
  proteger,
  A(async (req, res) => {
    const editarId = Number(req.query.editar);
    const eleicao = editarId ? await q.eleicao(editarId) : null;
    await renderizarEleicoes(req, res, { editar: eleicao, form: eleicao || {} });
  })
);

app.post(
  '/admin/eleicoes',
  proteger,
  A(async (req, res) => {
    const nome = texto(req.body.name);
    const ano = inteiro(req.body.year, { min: 1900, max: 2200 });
    const erros = [];

    if (nome.length < 3) erros.push('Informe o nome da eleição com pelo menos 3 caracteres.');
    if (ano === null) erros.push('Informe um ano válido (entre 1900 e 2200).');

    if (erros.length) {
      return renderizarEleicoes(req, res, { form: req.body, erro: erros, status: 400 });
    }

    await q.dbRun('INSERT INTO elections (name, year) VALUES (?, ?)', [nome, ano]);
    res.redirect('/admin/eleicoes?ok=Eleição cadastrada com sucesso.');
  })
);

app.post(
  '/admin/eleicoes/:id',
  proteger,
  A(async (req, res) => {
    const id = Number(req.params.id);
    const eleicao = await q.eleicao(id);
    if (!eleicao) return res.redirect('/admin/eleicoes?erro=Eleição não encontrada.');

    const nome = texto(req.body.name);
    const ano = inteiro(req.body.year, { min: 1900, max: 2200 });
    const erros = [];

    if (nome.length < 3) erros.push('Informe o nome da eleição com pelo menos 3 caracteres.');
    if (ano === null) erros.push('Informe um ano válido (entre 1900 e 2200).');

    if (erros.length) {
      return renderizarEleicoes(req, res, {
        form: req.body,
        editar: { ...eleicao, ...req.body },
        erro: erros,
        status: 400
      });
    }

    await q.dbRun('UPDATE elections SET name = ?, year = ? WHERE id = ?', [nome, ano, id]);
    res.redirect('/admin/eleicoes?ok=Eleição atualizada.');
  })
);

app.post(
  '/admin/eleicoes/:id/excluir',
  proteger,
  A(async (req, res) => {
    await q.dbRun('DELETE FROM elections WHERE id = ?', [Number(req.params.id)]);
    res.redirect('/admin/eleicoes?ok=Eleição excluída junto com seus candidatos e resultados.');
  })
);

// ---------- Cargos ----------

async function renderizarCargos(
  req,
  res,
  { form = {}, editar = null, erro = null, status = 200 } = {}
) {
  res.status(status).render('admin/cargos', {
    ...dadosAdmin(req, 'Cargos', 'cargos'),
    cargos: await q.cargos(),
    form,
    editar,
    erro
  });
}

app.get(
  '/admin/cargos',
  proteger,
  A(async (req, res) => {
    const cargo = Number(req.query.editar) ? await q.cargo(Number(req.query.editar)) : null;
    await renderizarCargos(req, res, { editar: cargo, form: cargo || {} });
  })
);

app.post(
  '/admin/cargos',
  proteger,
  A(async (req, res) => {
    const nome = texto(req.body.name);
    const vagas = inteiro(req.body.seats, { min: 1, max: 999 });
    const erros = [];

    if (nome.length < 3) erros.push('Informe o nome do cargo com pelo menos 3 caracteres.');
    if (vagas === null) erros.push('Informe o número de vagas (1 ou mais).');
    if (!erros.length && (await q.cargoPorNome(nome))) erros.push('Já existe um cargo com este nome.');

    if (erros.length) {
      return renderizarCargos(req, res, { form: req.body, erro: erros, status: 400 });
    }

    await q.dbRun('INSERT INTO positions (name, seats) VALUES (?, ?)', [nome, vagas]);
    res.redirect('/admin/cargos?ok=Cargo cadastrado com sucesso.');
  })
);

app.post(
  '/admin/cargos/:id',
  proteger,
  A(async (req, res) => {
    const id = Number(req.params.id);
    const cargo = await q.cargo(id);
    if (!cargo) return res.redirect('/admin/cargos?erro=Cargo não encontrado.');

    const nome = texto(req.body.name);
    const vagas = inteiro(req.body.seats, { min: 1, max: 999 });
    const erros = [];

    if (nome.length < 3) erros.push('Informe o nome do cargo com pelo menos 3 caracteres.');
    if (vagas === null) erros.push('Informe o número de vagas (1 ou mais).');
    const existente = await q.cargoPorNome(nome);
    if (!erros.length && existente && existente.id !== id) {
      erros.push('Já existe outro cargo com este nome.');
    }

    if (erros.length) {
      return renderizarCargos(req, res, {
        form: req.body,
        editar: { ...cargo, ...req.body },
        erro: erros,
        status: 400
      });
    }

    await q.dbRun('UPDATE positions SET name = ?, seats = ? WHERE id = ?', [nome, vagas, id]);
    res.redirect('/admin/cargos?ok=Cargo atualizado.');
  })
);

app.post(
  '/admin/cargos/:id/excluir',
  proteger,
  A(async (req, res) => {
    await q.dbRun('DELETE FROM positions WHERE id = ?', [Number(req.params.id)]);
    res.redirect('/admin/cargos?ok=Cargo excluído junto com seus candidatos e resultados.');
  })
);

// ---------- Regiões ----------

async function renderizarRegioes(
  req,
  res,
  { form = {}, editar = null, erro = null, status = 200 } = {}
) {
  res.status(status).render('admin/regioes', {
    ...dadosAdmin(req, 'Regiões e estados', 'regioes'),
    regioes: await q.regioes(),
    form,
    editar,
    erro
  });
}

app.get(
  '/admin/regioes',
  proteger,
  A(async (req, res) => {
    const regiao = Number(req.query.editar) ? await q.regiao(Number(req.query.editar)) : null;
    await renderizarRegioes(req, res, { editar: regiao, form: regiao || {} });
  })
);

app.post(
  '/admin/regioes',
  proteger,
  A(async (req, res) => {
    const nome = texto(req.body.name);
    const uf = texto(req.body.uf).toUpperCase();
    const erros = [];

    if (nome.length < 2) erros.push('Informe o nome da região ou estado.');
    if (uf && !/^[A-Z]{2}$/.test(uf)) erros.push('A sigla deve ter 2 letras (ex.: SP).');
    if (!erros.length && (await q.regiaoPorNome(nome))) erros.push('Já existe uma região com este nome.');

    if (erros.length) {
      return renderizarRegioes(req, res, { form: req.body, erro: erros, status: 400 });
    }

    await q.dbRun('INSERT INTO regions (name, uf) VALUES (?, ?)', [nome, uf || null]);
    res.redirect('/admin/regioes?ok=Região cadastrada com sucesso.');
  })
);

app.post(
  '/admin/regioes/:id',
  proteger,
  A(async (req, res) => {
    const id = Number(req.params.id);
    const regiao = await q.regiao(id);
    if (!regiao) return res.redirect('/admin/regioes?erro=Região não encontrada.');

    const nome = texto(req.body.name);
    const uf = texto(req.body.uf).toUpperCase();
    const erros = [];

    if (nome.length < 2) erros.push('Informe o nome da região ou estado.');
    if (uf && !/^[A-Z]{2}$/.test(uf)) erros.push('A sigla deve ter 2 letras (ex.: SP).');
    const existente = await q.regiaoPorNome(nome);
    if (!erros.length && existente && existente.id !== id) {
      erros.push('Já existe outra região com este nome.');
    }

    if (erros.length) {
      return renderizarRegioes(req, res, {
        form: req.body,
        editar: { ...regiao, ...req.body },
        erro: erros,
        status: 400
      });
    }

    await q.dbRun('UPDATE regions SET name = ?, uf = ? WHERE id = ?', [nome, uf || null, id]);
    res.redirect('/admin/regioes?ok=Região atualizada.');
  })
);

app.post(
  '/admin/regioes/:id/excluir',
  proteger,
  A(async (req, res) => {
    await q.dbRun('DELETE FROM regions WHERE id = ?', [Number(req.params.id)]);
    res.redirect('/admin/regioes?ok=Região excluída junto com seus candidatos e resultados.');
  })
);

// ---------- Candidatos ----------

async function renderizarCandidatos(
  req,
  res,
  { form = {}, editar = null, erro = null, status = 200 } = {}
) {
  // Consultas em série: menos conexões abertas no banco (importante na Vercel).
  const candidatos = await q.candidatosComVotos();
  const eleicoes = await q.eleicoes();
  const cargos = await q.cargos();
  const regioes = await q.regioes();

  res.status(status).render('admin/candidatos', {
    ...dadosAdmin(req, 'Candidatos', 'candidatos'),
    candidatos,
    eleicoes,
    cargos,
    regioes,
    form,
    editar,
    erro
  });
}

app.get(
  '/admin/candidatos',
  proteger,
  A(async (req, res) => {
    const id = Number(req.query.editar);
    const candidato = id ? await q.candidato(id) : null;
    const form = candidato
      ? {
          ...candidato,
          photo_url: candidato.photo || '',
          party_acronym: candidato.party_acronym
        }
      : {};
    await renderizarCandidatos(req, res, { editar: candidato, form });
  })
);

async function lerFormularioCandidato(req) {
  const erros = [];
  const eleicaoId = inteiro(req.body.election_id, { min: 1 });
  const cargoId = inteiro(req.body.position_id, { min: 1 });
  const regiaoId = inteiro(req.body.region_id, { min: 1 });

  if (!eleicaoId || !(await q.eleicao(eleicaoId))) erros.push('Selecione uma eleição válida.');
  if (!cargoId || !(await q.cargo(cargoId))) erros.push('Selecione um cargo válido.');
  if (!regiaoId || !(await q.regiao(regiaoId))) erros.push('Selecione uma região válida.');

  const nome = texto(req.body.name);
  if (nome.length < 2) erros.push('Informe o nome do candidato (mínimo 2 caracteres).');

  const numero = inteiro(req.body.number, { min: 1, max: 9999 });
  if (numero === null) erros.push('Informe o número do candidato (1 a 9999).');

  const partido = texto(req.body.party);
  if (partido.length < 2) erros.push('Informe o nome do partido.');

  const sigla = texto(req.body.party_acronym).toUpperCase();
  if (!/^[A-Z0-9]{2,10}$/.test(sigla)) {
    erros.push('Informe a sigla do partido com 2 a 10 letras ou números (ex.: PL).');
  }

  const turno = Number(req.body.turn);
  if (turno !== 1 && turno !== 2) erros.push('Selecione o turno do candidato (1º ou 2º).');

  const fotoTexto = normalizarFoto(req.body.photo_url);
  if (
    fotoTexto &&
    !/^https?:\/\//i.test(fotoTexto) &&
    !fotoTexto.startsWith('/uploads/') &&
    !/\.(jpg|jpeg|png|webp|gif)$/i.test(fotoTexto)
  ) {
    erros.push('A foto deve ser um endereço iniciado por http(s):// ou um arquivo enviado.');
  }

  return {
    erros,
    dados: {
      election_id: eleicaoId,
      position_id: cargoId,
      region_id: regiaoId,
      name: nome,
      number: numero,
      party: partido,
      party_acronym: sigla,
      turn: turno,
      second_turn: req.body.second_turn === 'on' ? 1 : 0,
      active: req.body.active === 'on' ? 1 : 0,
      photo: fotoDoArquivo(req.file) || fotoTexto
    }
  };
}

app.post(
  '/admin/candidatos',
  proteger,
  upload.single('foto'),
  A(async (req, res) => {
    const { erros, dados } = await lerFormularioCandidato(req);

    if (erros.length) {
      descartarArquivo(req.file);
      return renderizarCandidatos(req, res, {
        form: { ...req.body },
        erro: erros,
        status: 400
      });
    }

    await q.dbRun(
      `INSERT INTO candidates
         (election_id, position_id, region_id, name, number, party, party_acronym, photo, turn, second_turn, active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        dados.election_id,
        dados.position_id,
        dados.region_id,
        dados.name,
        dados.number,
        dados.party,
        dados.party_acronym,
        dados.photo,
        dados.turn,
        dados.second_turn,
        dados.active
      ]
    );

    res.redirect('/admin/candidatos?ok=Candidato cadastrado com sucesso.');
  })
);

app.post(
  '/admin/candidatos/:id',
  proteger,
  upload.single('foto'),
  A(async (req, res) => {
    const id = Number(req.params.id);
    const candidato = await q.candidato(id);
    if (!candidato) return res.redirect('/admin/candidatos?erro=Candidato não encontrado.');

    const { erros, dados } = await lerFormularioCandidato(req);

    if (erros.length) {
      descartarArquivo(req.file);
      return renderizarCandidatos(req, res, {
        form: { ...req.body, photo_url: req.body.photo_url || candidato.photo || '' },
        editar: { ...candidato, ...req.body },
        erro: erros,
        status: 400
      });
    }

    await q.dbRun(
      `UPDATE candidates SET
         election_id = ?, position_id = ?, region_id = ?, name = ?, number = ?, party = ?,
         party_acronym = ?, photo = ?, turn = ?, second_turn = ?, active = ?
       WHERE id = ?`,
      [
        dados.election_id,
        dados.position_id,
        dados.region_id,
        dados.name,
        dados.number,
        dados.party,
        dados.party_acronym,
        dados.photo,
        dados.turn,
        dados.second_turn,
        dados.active,
        id
      ]
    );

    if (dados.photo && candidato.photo && dados.photo !== candidato.photo) {
      removerFotoAntiga(candidato.photo);
    }

    res.redirect('/admin/candidatos?ok=Candidato atualizado.');
  })
);

app.post(
  '/admin/candidatos/:id/excluir',
  proteger,
  A(async (req, res) => {
    const id = Number(req.params.id);
    const candidato = await q.candidato(id);
    await q.dbRun('DELETE FROM candidates WHERE id = ?', [id]);
    if (candidato) removerFotoAntiga(candidato.photo);
    res.redirect('/admin/candidatos?ok=Candidato excluído.');
  })
);

// ---------- Votação / Apuração ----------

app.get(
  '/admin/votacao',
  proteger,
  A(async (req, res) => {
    const disputa = await resolverDisputa(req.query);
    if (!disputa) {
      return res
        .status(200)
        .send('Cadastre uma eleição, um cargo e uma região antes de lançar votos.');
    }

    const resultado = await montarResultado(disputa);

    res.render('admin/votacao', {
      ...dadosAdmin(req, 'Votação / Apuração', 'votacao'),
      ...disputa,
      ...resultado,
      filtros: {
        eleicao: disputa.eleicao.id,
        cargo: disputa.cargo.id,
        regiao: disputa.regiao.id,
        turno: disputa.turno
      }
    });
  })
);

app.post(
  '/admin/votacao/candidato/:id',
  proteger,
  A(async (req, res) => {
    const id = Number(req.params.id);
    const candidato = await q.candidato(id);
    if (!candidato) return res.redirect('/admin/votacao?erro=Candidato não encontrado.');

    const volta = `/admin/votacao?eleicao=${candidato.election_id}&cargo=${candidato.position_id}&regiao=${candidato.region_id}&turno=${candidato.turn}`;
    const acao = texto(req.body.acao);
    const atual = await q.votosCandidato(id);

    if (acao === 'somar') {
      const quantidade = inteiro(req.body.somar, { min: 1 });
      if (quantidade === null) {
        return res.redirect(`${volta}&erro=Informe uma quantidade de votos válida para somar.`);
      }
      await q.gravarVotos(id, atual + quantidade);
      await q.excluirOrigens(id);
      return res.redirect(
        `${volta}&ok=${encodeURIComponent(`Somados ${formatarNumero(quantidade)} votos a ${candidato.name}.`)}`
      );
    }

    const votos = inteiro(req.body.votos, { min: 0 });
    if (votos === null) {
      return res.redirect(
        `${volta}&erro=Informe o total de votos do candidato (número inteiro, zero ou mais).`
      );
    }

    await q.gravarVotos(id, votos);
    await q.excluirOrigens(id);
    res.redirect(`${volta}&ok=Votos atualizados.`);
  })
);

app.post(
  '/admin/votacao/totais',
  proteger,
  A(async (req, res) => {
    const eleicaoId = inteiro(req.body.election_id, { min: 1 });
    const cargoId = inteiro(req.body.position_id, { min: 1 });
    const regiaoId = inteiro(req.body.region_id, { min: 1 });
    const turno = Number(req.body.turn);
    const volta = `/admin/votacao?eleicao=${eleicaoId || ''}&cargo=${cargoId || ''}&regiao=${regiaoId || ''}&turno=${turno === 1 ? 1 : 2}`;

    if (
      !eleicaoId ||
      !(await q.eleicao(eleicaoId)) ||
      !cargoId ||
      !(await q.cargo(cargoId)) ||
      !regiaoId ||
      !(await q.regiao(regiaoId))
    ) {
      return res.redirect('/admin/votacao?erro=Seleção de eleição, cargo ou região inválida.');
    }
    if (turno !== 1 && turno !== 2) return res.redirect(`${volta}&erro=Turno inválido.`);

    const secoesTotal = inteiro(req.body.sections_total, { min: 0 });
    const secoesTotalizadas = inteiro(req.body.sections_counted, { min: 0 });
    const nominais = inteiro(req.body.nominal_votes, { min: 0 });
    const brancos = inteiro(req.body.blank_votes, { min: 0 });
    const nulos = inteiro(req.body.null_votes, { min: 0 });
    const abstencoes = inteiro(req.body.abstentions, { min: 0 });

    const erros = [];
    if (secoesTotal === null) erros.push('Informe o total de seções.');
    if (secoesTotalizadas === null) erros.push('Informe quantas seções foram totalizadas.');
    if (nominais === null) erros.push('Informe o total de votos nominais (válidos).');
    if (brancos === null) erros.push('Informe o total de votos brancos.');
    if (nulos === null) erros.push('Informe o total de votos nulos.');
    if (abstencoes === null) erros.push('Informe o total de abstenções.');
    if (secoesTotal !== null && secoesTotalizadas !== null && secoesTotalizadas > secoesTotal) {
      erros.push('As seções totalizadas não podem ser maiores que o total de seções.');
    }

    if (erros.length) {
      return res.redirect(`${volta}&erro=${encodeURIComponent(erros.join(' '))}`);
    }

    await q.gravarResultado({
      election_id: eleicaoId,
      position_id: cargoId,
      region_id: regiaoId,
      turn: turno,
      sections_total: secoesTotal,
      sections_counted: secoesTotalizadas,
      nominal_votes: nominais,
      blank_votes: brancos,
      null_votes: nulos,
      abstentions: abstencoes,
      updated_at: new Date().toISOString()
    });

    res.redirect(`${volta}&ok=Dados gerais da votação atualizados.`);
  })
);

// Situação definida na mão, para quando a apuração ainda está em andamento.
app.post(
  '/admin/votacao/candidato/:id/situacao',
  proteger,
  A(async (req, res) => {
    const id = Number(req.params.id);
    const candidato = await q.candidato(id);
    if (!candidato) return res.redirect('/admin/votacao?erro=Candidato não encontrado.');

    const volta = `/admin/votacao?eleicao=${candidato.election_id}&cargo=${candidato.position_id}&regiao=${candidato.region_id}&turno=${candidato.turn}`;
    const situacao = texto(req.body.situacao);
    const validas = ['auto', 'eleito', 'nao_eleito', 'segundo_turno'];

    if (!validas.includes(situacao)) {
      return res.redirect(`${volta}&erro=Situação inválida.`);
    }

    await q.gravarSituacaoCandidato(id, situacao);
    res.redirect(`${volta}&ok=Situação de ${candidato.name} atualizada.`);
  })
);

// ---------- Votos por origem (estados) ----------

// Origens possíveis: todas as regiões, menos a região nacional "Brasil".
function origensDaDisputa(disputa) {
  const nacional = disputa.regiaoNacional;
  return disputa.regioes.filter((r) => !nacional || r.id !== nacional.id);
}

async function dadosOrigens(disputa) {
  const resultado = await montarResultado(disputa);
  const origens = origensDaDisputa(disputa);
  const ids = resultado.candidatos.map((c) => c.id);
  const linhas = ids.length ? await q.origensPorCandidatos(ids) : [];

  const mapa = new Map(linhas.map((l) => [`${l.candidate_id}:${l.region_id}`, Number(l.votes) || 0]));
  const candidatos = resultado.candidatos.map((c) => ({
    ...c,
    porOrigem: origens.map((r) => mapa.get(`${c.id}:${r.id}`) || 0),
    totalOrigem: origens.reduce((soma, r) => soma + (mapa.get(`${c.id}:${r.id}`) || 0), 0)
  }));
  const totaisPorOrigem = origens.map((r, indice) =>
    candidatos.reduce((soma, c) => soma + Number(c.porOrigem[indice] || 0), 0)
  );

  return { ...resultado, candidatos, origens, totaisPorOrigem };
}

app.get(
  '/admin/origens',
  proteger,
  A(async (req, res) => {
    const disputa = await resolverDisputa(req.query);
    if (!disputa) {
      return res.status(200).send('Cadastre uma eleição, um cargo e uma região antes de lançar votos.');
    }

    const dados = await dadosOrigens(disputa);

    res.render('admin/origens', {
      ...dadosAdmin(req, 'Votos por origem', 'origens'),
      ...disputa,
      ...dados,
      filtros: {
        eleicao: disputa.eleicao.id,
        cargo: disputa.cargo.id,
        regiao: disputa.regiao.id,
        turno: disputa.turno
      }
    });
  })
);

app.post(
  '/admin/origens',
  proteger,
  A(async (req, res) => {
    const disputa = await resolverDisputa(req.body);
    if (!disputa) {
      return res.redirect('/admin/origens?erro=Seleção de eleição, cargo ou região inválida.');
    }

    const { eleicao, cargo, regiao, turno } = disputa;
    const volta = `/admin/origens?eleicao=${eleicao.id}&cargo=${cargo.id}&regiao=${regiao.id}&turno=${turno}`;
    const origens = origensDaDisputa(disputa);
    if (!origens.length) {
      return res.redirect(`${volta}&erro=Cadastre pelo menos um estado em Regiões para lançar votos por origem.`);
    }

    const dados = await dadosOrigens(disputa);
    if (!dados.candidatos.length) {
      return res.redirect(`${volta}&erro=Nenhum candidato ativo nesta disputa.`);
    }

    const erros = [];
    const gravacoes = dados.candidatos.map((c) => {
      let total = 0;
      const valores = origens.map((r) => {
        const bruto = String(req.body[`v_${c.id}_${r.id}`] ?? '').trim();
        if (!bruto) return { regiaoId: r.id, votos: 0 };
        const votos = inteiro(bruto, { min: 0 });
        if (votos === null) {
          erros.push(`Informe um número inteiro de votos para ${c.name} em ${r.name}.`);
          return { regiaoId: r.id, votos: 0 };
        }
        total += votos;
        return { regiaoId: r.id, votos };
      });
      return { candidato: c, valores, total };
    });

    if (erros.length) {
      return res.redirect(`${volta}&erro=${encodeURIComponent(erros.join(' '))}`);
    }

    for (const g of gravacoes) {
      for (const v of g.valores) {
        await q.gravarOrigem(g.candidato.id, v.regiaoId, v.votos);
      }
      await q.gravarVotos(g.candidato.id, g.total);
    }

    res.redirect(`${volta}&ok=Votos por origem salvos. O total de cada candidato é a soma dos estados.`);
  })
);

// ---------- Erros ----------

app.use((req, res) => {
  res.status(404).render('erro', {
    titulo: 'Página não encontrada',
    mensagem: 'O endereço acessado não existe.'
  });
});

app.use((erro, req, res, next) => {
  if (res.headersSent) return next(erro);

  let mensagem = 'Ocorreu um erro inesperado. Tente novamente.';
  if (erro instanceof multer.MulterError) {
    mensagem =
      erro.code === 'LIMIT_FILE_SIZE'
        ? `A imagem é muito grande. Envie um arquivo de até ${limiteImagemTexto}.`
        : 'Não foi possível enviar a imagem. Tente novamente.';
  } else if (erro?.message?.includes('imagem')) {
    mensagem = erro.message;
  }

  console.error(erro);
  res.status(400).render('erro', { titulo: 'Não foi possível concluir', mensagem });
});

// Na Vercel o app é exportado como função. Fora dela, sobe um servidor normal.
if (!process.env.VERCEL) {
  app.listen(PORTA, '0.0.0.0', () => {
    console.log(`Tribunal Eleitoral de Brookhaven 2 rodando em http://localhost:${PORTA}`);
    console.log(`Administração: http://localhost:${PORTA}/admin`);
    console.log(`Banco: ${guardarFotoNoBanco ? 'Postgres' : 'SQLite local'}`);
    if (senhaPadraoEmUso) {
      console.log('AVISO: usando a senha padrão do admin. Defina ADMIN_PASSWORD para trocar.');
    }
  });
}

export default app;
