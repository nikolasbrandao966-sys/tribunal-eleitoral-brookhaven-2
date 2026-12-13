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

  const turnoPedido = Number(query.turno);
  const temSegundo = (await q.contarCandidatos(eleicao.id, cargo.id, regiao.id, 2)) > 0;
  const turno = turnoPedido === 1 || turnoPedido === 2 ? turnoPedido : temSegundo ? 2 : 1;

  return { eleicoes, cargos, regioes, eleicao, regiao, cargo, turno };
}

async function montarResultado(disputa) {
  const { eleicao, cargo, regiao, turno } = disputa;
  const totais =
    (await q.resultado(eleicao.id, cargo.id, regiao.id, turno)) || { ...TOTAIS_ZERADOS };
  const candidatos = await q.candidatosDaDisputa(eleicao.id, cargo.id, regiao.id, turno);
  const somaCandidatos = candidatos.reduce((soma, c) => soma + Number(c.votes || 0), 0);
  const votosValidos =
    Number(totais.nominal_votes) > 0 ? Number(totais.nominal_votes) : somaCandidatos;
  const totalVotos =
    Number(totais.nominal_votes) + Number(totais.blank_votes) + Number(totais.null_votes);

  const candidatosComPct = candidatos.map((c) => ({
    ...c,
    pct: calcularPct(c.votes, votosValidos)
  }));

  return {
    totais,
    candidatos: candidatosComPct,
    votosValidos,
    somaCandidatos,
    totalVotos,
    vagas: cargo.seats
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
