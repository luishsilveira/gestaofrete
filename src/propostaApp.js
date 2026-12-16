// Propostas comerciais feitas no Gestão de Frete e gravadas no Bling.
//
// A proposta é montada aqui (cliente, itens, desconto, frete, observações) e enviada ao Bling:
//   - nova: POST /propostas-comerciais. Campos da empresa (vendedor, unidade de negócio, garantia,
//     modalidade do frete...) vêm de uma "proposta modelo" do Bling (Configurações → Envio para o Bling);
//   - já enviada: PUT /propostas-comerciais/{id}, sobre a proposta atual (o Bling exige a proposta inteira).
// Depois de gravar, a proposta é lida de novo e guardamos a "impressão" (cliente, itens, desconto, frete,
// observações) do que o Bling gravou. Na importação automática, se a impressão da proposta no Bling mudar,
// a tela mostra "alterada no Bling" e permite trazer a versão do Bling para cá.
// Modo do envio (o mesmo da cotação → proposta): desligado bloqueia; teste grava com a marca [TESTE] na
// observação interna e só altera propostas criadas aqui (ou a proposta de teste); ligado grava normalmente.
import { tokenValido } from './bling.js';
import { configEnvio, lerPropostaBling, blingEscrever, buscarContatosBling } from './propostaBling.js';

export const SCHEMA_PROPOSTA_APP = `
CREATE TABLE IF NOT EXISTS propostas_app (
  id                 BIGSERIAL PRIMARY KEY,
  criado_em          TIMESTAMPTZ NOT NULL DEFAULT now(),
  criado_por         TEXT,
  atualizado_em      TIMESTAMPTZ NOT NULL DEFAULT now(),
  atualizado_por     TEXT,
  data               DATE,
  contato_id         BIGINT,
  cliente            TEXT,
  documento          TEXT,
  itens              JSONB NOT NULL DEFAULT '[]',
  desconto           NUMERIC(14,2) NOT NULL DEFAULT 0,
  frete              NUMERIC(14,2) NOT NULL DEFAULT 0,
  transportadora     TEXT,
  transportador_id   BIGINT,
  cotacao_id         BIGINT,
  observacoes        TEXT,
  observacao_interna TEXT,
  aos_cuidados_de    TEXT,
  criada_aqui        BOOLEAN NOT NULL DEFAULT true,
  bling_id           BIGINT UNIQUE,
  bling_numero       TEXT,
  bling_total        NUMERIC(14,2),
  enviado_em         TIMESTAMPTZ,
  enviado_por        TEXT,
  enviado_hash       TEXT,
  pendente           BOOLEAN NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS propostas_app_atual_idx ON propostas_app (atualizado_em DESC);
`;

const r2 = (v) => Math.round(((+v || 0) + Number.EPSILON) * 100) / 100;
const r4 = (v) => Math.round(((+v || 0) + Number.EPSILON) * 10000) / 10000;
const erro = (msg, status = 400) => Object.assign(new Error(msg), { status });
const txt = (v, max = 4000) => String(v ?? '').replace(/\r\n/g, '\n').slice(0, max);
const idOuNull = (v) => (v != null && v !== '' && +v > 0 ? +v : null);
const hojeSP = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const MARCA_TESTE = '[TESTE Gestão de Frete — pode excluir]';

// ---------------------------------------------------------------- impressão (o que comparamos com o Bling)
const valorDesconto = (d) => (d && typeof d === 'object' ? +d.valor || 0 : +d || 0);
const chaveTr = (tr) => (tr && 'transportador' in tr && !('contato' in tr) ? 'transportador' : 'contato');
const idTransportador = (tr) => {
  if (!tr) return null;
  const x = tr[chaveTr(tr)];
  return x && typeof x === 'object' ? idOuNull(x.id) : idOuNull(x);
};
export function impressao(p) {
  if (!p) return null;
  const tr = p.transporte || {};
  return JSON.stringify({
    c: idOuNull(p.contato && p.contato.id),
    i: (p.itens || []).map((i) => [idOuNull(i.produto && i.produto.id) || String(i.codigo || ''), r4(i.quantidade), r2(i.valor), r2(valorDesconto(i.desconto))].join('|')),
    d: r2(valorDesconto(p.desconto)),
    f: r2(tr.frete ?? p.frete),
    t: idTransportador(tr),
    o: txt(p.observacoes).trim(),
    oi: txt(p.observacaoInterna).trim(),
  });
}
// Explica, campo a campo, o que difere entre duas impressões.
export function diferencas(a, b) {
  if (!a || !b) return [];
  const x = JSON.parse(a), y = JSON.parse(b);
  const nomes = { c: 'cliente', i: 'itens', d: 'desconto', f: 'frete', t: 'transportador', o: 'observações', oi: 'observação interna' };
  return Object.keys(nomes).filter((k) => JSON.stringify(x[k]) !== JSON.stringify(y[k])).map((k) => nomes[k]);
}

// ---------------------------------------------------------------- local ↔ formato do Bling
export function totaisLocal(p) {
  const produtos = r2((p.itens || []).reduce((s, i) => s + r2((+i.quantidade || 0) * (+i.valor || 0)) - (+i.desconto || 0), 0));
  return { produtos, total: r2(produtos - (+p.desconto || 0) + (+p.frete || 0)) };
}
const comDesconto = (modelo, valor) => (modelo && typeof modelo === 'object'
  ? { ...modelo, valor: r2(valor), unidade: 'REAL' }
  : r2(valor));

function itensBling(itens, extras = {}, modeloItem) {
  return (itens || []).map((i) => {
    const o = {};
    if (i.bling_item_id) o.id = +i.bling_item_id;
    if (i.produto_id) o.produto = { id: +i.produto_id };
    o.codigo = i.codigo || undefined;
    o.descricao = i.descricao || undefined;
    o.unidade = i.unidade || undefined;
    o.quantidade = r4(i.quantidade);
    o.valor = r4(i.valor);
    const dsc = +i.desconto || 0;
    if (dsc || (modeloItem && 'desconto' in modeloItem)) o.desconto = comDesconto(modeloItem && modeloItem.desconto, dsc);
    const ex = i.produto_id ? extras[+i.produto_id] : null; // ex.: alíquota de IPI usada antes para o produto
    if (ex && ex.aliquotaIPI != null && !('aliquotaIPI' in o)) o.aliquotaIPI = ex.aliquotaIPI;
    for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k];
    return o;
  });
}

// Campos da empresa copiados da proposta modelo (o resto é montado aqui).
const DO_MODELO = ['vendedor', 'unidadeNegocio', 'garantia', 'loja', 'naturezaOperacao', 'introducao', 'prazoEntrega', 'validade', 'condicaoPagamento', 'formaPagamento'];

export function corpoNovo(modelo, p, { teste = false, extras = {} } = {}) {
  const c = {};
  for (const k of DO_MODELO) if (modelo && modelo[k] != null) c[k] = structuredClone(modelo[k]);
  c.data = p.data || hojeSP();
  c.contato = { id: +p.contato_id };
  const mi = modelo && Array.isArray(modelo.itens) ? modelo.itens[0] : null;
  c.itens = itensBling((p.itens || []).map((i) => ({ ...i, bling_item_id: null })), extras, mi);
  c.desconto = comDesconto(modelo && modelo.desconto, +p.desconto || 0);
  const tr0 = (modelo && modelo.transporte) || {};
  c.transporte = {};
  for (const k of ['fretePorConta', 'freteModalidade']) if (tr0[k] != null) c.transporte[k] = tr0[k];
  c.transporte.frete = r2(p.frete);
  if (p.transportador_id) c.transporte[chaveTr(tr0)] = { id: +p.transportador_id };
  c.observacoes = txt(p.observacoes);
  c.observacaoInterna = teste ? [MARCA_TESTE, txt(p.observacao_interna)].filter(Boolean).join('\n') : txt(p.observacao_interna);
  if (p.aos_cuidados_de) c.aosCuidadosDe = txt(p.aos_cuidados_de, 200);
  return c;
}

export function corpoAlterado(atual, p, { extras = {} } = {}) {
  const c = structuredClone(atual);
  c.data = p.data || atual.data;
  c.contato = { ...(atual.contato || {}), id: +p.contato_id };
  const mi = Array.isArray(atual.itens) ? atual.itens[0] : null;
  c.itens = itensBling(p.itens, extras, mi);
  c.desconto = comDesconto(atual.desconto, +p.desconto || 0);
  c.transporte = { ...(atual.transporte || {}), frete: r2(p.frete) };
  const k = chaveTr(atual.transporte);
  if (p.transportador_id) c.transporte[k] = { id: +p.transportador_id };
  c.observacoes = txt(p.observacoes);
  const marca = String(atual.observacaoInterna || '').startsWith(MARCA_TESTE);
  c.observacaoInterna = marca && !txt(p.observacao_interna).startsWith(MARCA_TESTE) ? [MARCA_TESTE, txt(p.observacao_interna)].filter(Boolean).join('\n') : txt(p.observacao_interna);
  if (p.aos_cuidados_de || 'aosCuidadosDe' in atual) c.aosCuidadosDe = txt(p.aos_cuidados_de, 200);
  return c;
}

// Proposta do Bling → campos locais.
export function deBling(b) {
  const tr = b.transporte || {};
  return {
    data: b.data || null,
    contato_id: idOuNull(b.contato && b.contato.id),
    cliente: (b.contato && b.contato.nome) || null,
    documento: (b.contato && b.contato.numeroDocumento) || null,
    itens: (b.itens || []).map((i) => ({
      bling_item_id: idOuNull(i.id), produto_id: idOuNull(i.produto && i.produto.id), codigo: i.codigo || (i.produto && i.produto.codigo) || null,
      descricao: i.descricao || null, unidade: i.unidade || null, quantidade: r4(i.quantidade), valor: r4(i.valor), desconto: r2(valorDesconto(i.desconto)),
    })),
    desconto: r2(valorDesconto(b.desconto)),
    frete: r2(tr.frete ?? b.frete),
    transportador_id: idTransportador(tr),
    observacoes: txt(b.observacoes),
    observacao_interna: txt(b.observacaoInterna),
    aos_cuidados_de: b.aosCuidadosDe ? txt(b.aosCuidadosDe, 200) : null,
    bling_numero: b.numero != null ? String(b.numero) : null,
    bling_total: b.total != null ? r2(b.total) : null,
  };
}

// ---------------------------------------------------------------- leitura
function estado(r) {
  if (!r.bling_id) return { estado: 'rascunho', texto: 'Rascunho (só aqui)' };
  if (r.pb_id == null) return r.pendente ? { estado: 'alterada_aqui', texto: 'Alterada aqui (falta enviar)' } : { estado: 'sincronizada', texto: 'Enviada (aguardando importação)' };
  const imp = r.pb_dados ? impressao(r.pb_dados) : null;
  const mudouNoBling = imp && r.enviado_hash && imp !== r.enviado_hash && (!r.enviado_em || new Date(r.pb_atualizado) > new Date(r.enviado_em));
  if (mudouNoBling) return { estado: 'alterada_bling', texto: 'Alterada no Bling', campos: diferencas(r.enviado_hash, imp) };
  if (r.pendente) return { estado: 'alterada_aqui', texto: 'Alterada aqui (falta enviar)' };
  return { estado: 'sincronizada', texto: 'Igual ao Bling' };
}
const BASE = `SELECT a.*, pb.id AS pb_id, pb.dados AS pb_dados, pb.atualizado_em AS pb_atualizado, pb.situacao AS bling_situacao
              FROM propostas_app a LEFT JOIN propostas_bling pb ON pb.id = a.bling_id`;
function linha(r) {
  const { pb_dados, pb_id, pb_atualizado, ...x } = r;
  return { ...x, ...totaisLocal(x), ...estado(r) };
}

export async function listar(db, f = {}) {
  const cond = [], par = [];
  if (f.busca) { par.push(`%${String(f.busca).trim()}%`); cond.push(`(a.cliente ILIKE $${par.length} OR a.bling_numero ILIKE $${par.length} OR a.documento ILIKE $${par.length} OR a.id::text = $${par.length + 1})`); par.push(String(f.busca).trim()); }
  if (f.de) { par.push(f.de); cond.push(`COALESCE(a.data, a.criado_em::date) >= $${par.length}`); }
  if (f.ate) { par.push(f.ate); cond.push(`COALESCE(a.data, a.criado_em::date) <= $${par.length}`); }
  const r = await db.query(`${BASE} ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''} ORDER BY a.atualizado_em DESC LIMIT 500`, par);
  const lista = r.rows.map(linha);
  return f.estado ? lista.filter((x) => x.estado === f.estado) : lista;
}
export async function obter(db, id) {
  const r = await db.query(`${BASE} WHERE a.id = $1`, [id]);
  if (!r.rows.length) throw erro('Proposta não encontrada.', 404);
  return linha(r.rows[0]);
}

// ---------------------------------------------------------------- gravação local
function limparItens(itens) {
  if (!Array.isArray(itens)) return [];
  return itens.slice(0, 200).map((i) => ({
    bling_item_id: idOuNull(i.bling_item_id), produto_id: idOuNull(i.produto_id), codigo: txt(i.codigo, 60) || null,
    descricao: txt(i.descricao, 300) || null, unidade: txt(i.unidade, 10) || null,
    quantidade: r4(i.quantidade), valor: r4(i.valor), desconto: r2(i.desconto),
  })).filter((i) => i.produto_id || i.codigo || i.descricao);
}
export async function salvar(db, b, usuario) {
  const d = {
    data: /^\d{4}-\d{2}-\d{2}$/.test(String(b.data || '')) ? b.data : hojeSP(),
    contato_id: idOuNull(b.contato_id), cliente: txt(b.cliente, 200) || null, documento: txt(b.documento, 30) || null,
    itens: limparItens(b.itens), desconto: r2(b.desconto), frete: r2(b.frete),
    transportadora: txt(b.transportadora, 120) || null, transportador_id: idOuNull(b.transportador_id), cotacao_id: idOuNull(b.cotacao_id),
    observacoes: txt(b.observacoes), observacao_interna: txt(b.observacao_interna), aos_cuidados_de: txt(b.aos_cuidados_de, 200) || null,
  };
  if (d.itens.some((i) => !(i.quantidade > 0))) throw erro('Há item com quantidade zerada.');
  if (d.desconto < 0 || d.frete < 0) throw erro('Desconto e frete não podem ser negativos.');
  const cols = Object.keys(d);
  const vals = cols.map((k) => (k === 'itens' ? JSON.stringify(d[k]) : d[k]));
  let id = idOuNull(b.id);
  if (id) {
    const set = cols.map((k, n) => `${k} = $${n + 2}`).join(', ');
    const r = await db.query(`UPDATE propostas_app SET ${set}, atualizado_em = now(), atualizado_por = $${cols.length + 2}, pendente = true WHERE id = $1 RETURNING id`, [id, ...vals, usuario]);
    if (!r.rows.length) throw erro('Proposta não encontrada.', 404);
  } else {
    const r = await db.query(`INSERT INTO propostas_app (${cols.join(', ')}, criado_por, atualizado_por) VALUES (${cols.map((_, n) => '$' + (n + 1)).join(', ')}, $${cols.length + 1}, $${cols.length + 1}) RETURNING id`, [...vals, usuario]);
    id = r.rows[0].id;
  }
  return obter(db, id);
}
export async function excluirRascunho(db, id) {
  const r = await db.query('DELETE FROM propostas_app WHERE id = $1 AND bling_id IS NULL RETURNING id', [id]);
  if (!r.rows.length) throw erro('Só é possível excluir rascunhos (propostas ainda não enviadas ao Bling).', 409);
  return { ok: true };
}

// ---------------------------------------------------------------- apoio à tela
export async function buscarProdutos(db, termo) {
  const t = String(termo || '').trim();
  if (t.length < 2) return [];
  const r = await db.query(`SELECT id, codigo, nome, unidade, preco, peso_bruto, situacao FROM produtos_bling
     WHERE (codigo ILIKE $1 OR nome ILIKE $2) AND COALESCE(situacao, 'A') NOT IN ('I', 'E', 'Inativo', 'Excluído')
     ORDER BY (codigo ILIKE $1) DESC, nome LIMIT 30`, [`${t}%`, `%${t}%`]);
  return r.rows;
}
export const buscarClientes = (env, db, termo, fetchImpl = fetch) => buscarContatosBling(env, db, termo, fetchImpl);

// Frete de uma cotação salva: transportadora escolhida (ou a melhor), valor com o acréscimo do cadastro e o transportador do Bling.
export async function freteDaCotacao(db, cotacaoId) {
  const c = (await db.query('SELECT * FROM cotacoes WHERE id = $1', [cotacaoId])).rows[0];
  if (!c) throw erro('Cotação não encontrada.', 404);
  const transportadora = c.transportadora_escolhida || c.melhor_transportadora;
  const custo = +(c.valor_escolhido ?? c.melhor_valor);
  if (!transportadora || !(custo > 0)) throw erro('A cotação não tem transportadora e valor escolhidos.');
  const cad = (await db.query('SELECT * FROM transportadoras_cadastro WHERE nome = $1', [transportadora])).rows[0] || null;
  const pct = cad ? +cad.acrescimo_pct || 0 : 0;
  return { cotacao_id: +c.id, transportadora, custo: r2(custo), acrescimo_pct: pct, frete: r2(custo * (1 + pct / 100)), transportador_id: cad && cad.bling_contato_id ? +cad.bling_contato_id : null };
}

// Alíquota de IPI usada antes para cada produto (última proposta importada que tenha o produto).
async function extrasProdutos(db, itens) {
  const ids = [...new Set((itens || []).map((i) => i.produto_id).filter(Boolean).map(Number))];
  if (!ids.length) return {};
  const r = await db.query(`SELECT DISTINCT ON (pid) pid, it->'aliquotaIPI' AS aliquota
       FROM (SELECT (it->'produto'->>'id')::bigint AS pid, it, p.data, p.id FROM propostas_bling p, jsonb_array_elements(COALESCE(p.dados->'itens', '[]'::jsonb)) it) x
      WHERE pid = ANY($1::bigint[]) AND it ? 'aliquotaIPI' ORDER BY pid, data DESC NULLS LAST, id DESC`, [ids]).catch(() => ({ rows: [] }));
  return Object.fromEntries(r.rows.map((x) => [x.pid, { aliquotaIPI: x.aliquota }]));
}

async function modeloDoBling(db, token, cfg, fetchImpl) {
  const numero = String(cfg.modelo_numero || cfg.numero_teste || '').trim();
  if (!numero) throw erro('Informe a proposta modelo em Configurações → Envio para o Bling.', 409);
  const r = await db.query('SELECT id FROM propostas_bling WHERE numero = $1 ORDER BY id DESC LIMIT 1', [numero]);
  if (!r.rows.length) throw erro(`A proposta modelo nº ${numero} não foi importada do Bling. Confira o número em Configurações → Envio para o Bling.`, 409);
  return lerPropostaBling(token, r.rows[0].id, fetchImpl);
}

// ---------------------------------------------------------------- envio ao Bling
export async function previa(env, db, id, fetchImpl = fetch) {
  const p = await obter(db, id);
  const cfg = await configEnvio(db);
  const avisos = [];
  if (!p.contato_id) avisos.push('Escolha o cliente (contato do Bling).');
  if (!p.itens.length) avisos.push('Inclua ao menos um item.');
  if (p.itens.some((i) => !i.produto_id)) avisos.push('Há item sem produto do Bling: ele vai como texto livre (o Bling pode recusar).');
  let bloqueio = null;
  if (cfg.modo === 'desligado') bloqueio = 'O envio para o Bling está desligado (Configurações → Envio para o Bling).';
  else if (cfg.modo === 'teste' && p.bling_id && !p.criada_aqui && String(p.bling_numero) !== String(cfg.numero_teste))
    bloqueio = `Modo de teste: só propostas criadas aqui ou a proposta nº ${cfg.numero_teste} podem ser alteradas.`;
  if (cfg.modo === 'teste' && !p.bling_id) avisos.push(`Modo de teste: a proposta será criada com a marca "${MARCA_TESTE}" na observação interna.`);
  if (p.estado === 'alterada_bling') avisos.push(`A proposta foi alterada no Bling depois do último envio (${(p.campos || []).join(', ')}). Enviar agora sobrescreve essas mudanças; para ficar com a versão do Bling, use "Trazer do Bling".`);
  return { proposta: p, acao: p.bling_id ? 'alterar' : 'criar', avisos, bloqueio, modo: cfg };
}

export async function enviar(env, db, id, usuario, fetchImpl = fetch) {
  const pv = await previa(env, db, id, fetchImpl);
  if (pv.bloqueio) throw erro(pv.bloqueio, 409);
  const p = pv.proposta;
  if (!p.contato_id) throw erro('Escolha o cliente (contato do Bling) antes de enviar.');
  if (!p.itens.length) throw erro('Inclua ao menos um item antes de enviar.');
  const token = await tokenValido(env, db, fetchImpl);
  const extras = await extrasProdutos(db, p.itens);
  let corpo, blingId = p.bling_id;
  const reg = (ok, msg, conf, numero) => db.query(
    `INSERT INTO bling_envios (usuario, proposta_id, proposta_numero, transportadora, valor_enviado, transportador_id, observacao, ok, erro, conferencia)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [usuario, blingId, numero ?? p.bling_numero, p.transportadora, p.frete, p.transportador_id,
      `${pv.acao === 'criar' ? 'Criação' : 'Alteração'} da proposta nº ${p.id} do Gestão de Frete`, ok, msg, conf ? JSON.stringify(conf) : null]).catch(() => null);
  try {
    if (blingId) {
      const atual = await lerPropostaBling(token, blingId, fetchImpl);
      corpo = corpoAlterado(atual, p, { extras });
      await blingEscrever(token, 'PUT', `/propostas-comerciais/${blingId}`, corpo, fetchImpl);
    } else {
      const modelo = await modeloDoBling(db, token, pv.modo, fetchImpl);
      corpo = corpoNovo(modelo, p, { teste: pv.modo.modo === 'teste', extras });
      const j = await blingEscrever(token, 'POST', '/propostas-comerciais', corpo, fetchImpl, 'a criação da proposta');
      blingId = idOuNull(j && j.data && j.data.id);
      if (!blingId) throw erro('O Bling não devolveu o código da proposta criada.', 502);
      await db.query('UPDATE propostas_app SET bling_id = $2, criada_aqui = true WHERE id = $1', [p.id, blingId]);
    }
  } catch (e) {
    await reg(false, e.message, null);
    throw e;
  }
  // conferência: o que o Bling gravou de fato
  const gravada = await lerPropostaBling(token, blingId, fetchImpl);
  const esperado = impressao({ ...corpo, itens: corpo.itens });
  const obtido = impressao(gravada);
  const campos = diferencas(esperado, obtido);
  const conferencia = { campos_diferentes: campos, total: gravada.total ?? null };
  const ok = campos.length === 0;
  const loc = deBling(gravada);
  await db.query(`UPDATE propostas_app SET bling_numero = $2, bling_total = $3, enviado_em = now(), enviado_por = $4, enviado_hash = $5, pendente = false,
                    itens = $6, observacao_interna = $7 WHERE id = $1`,
  [p.id, loc.bling_numero, loc.bling_total, usuario, obtido, JSON.stringify(loc.itens), loc.observacao_interna]);
  await reg(ok, ok ? null : `O Bling aceitou, mas ficou diferente em: ${campos.join(', ')}.`, conferencia, loc.bling_numero);
  return { ok, acao: pv.acao, conferencia, proposta: await obter(db, p.id) };
}

// Traz a versão atual do Bling para cá (descarta o que foi alterado aqui e não enviado).
export async function trazerDoBling(env, db, id, usuario, fetchImpl = fetch) {
  const p = await obter(db, id);
  if (!p.bling_id) throw erro('Esta proposta ainda não foi enviada ao Bling.');
  const token = await tokenValido(env, db, fetchImpl);
  const b = await lerPropostaBling(token, p.bling_id, fetchImpl);
  const d = deBling(b);
  await db.query(`UPDATE propostas_app SET data = $2, contato_id = $3, cliente = $4, documento = $5, itens = $6, desconto = $7, frete = $8,
                    transportador_id = $9, observacoes = $10, observacao_interna = $11, aos_cuidados_de = $12, bling_numero = $13, bling_total = $14,
                    enviado_hash = $15, enviado_em = now(), pendente = false, atualizado_em = now(), atualizado_por = $16 WHERE id = $1`,
  [id, d.data, d.contato_id, d.cliente, d.documento, JSON.stringify(d.itens), d.desconto, d.frete, d.transportador_id, d.observacoes,
    d.observacao_interna, d.aos_cuidados_de, d.bling_numero, d.bling_total, impressao(b), usuario]);
  return obter(db, id);
}

// Abre aqui uma proposta que já existe no Bling (pelo número), para continuar por esta tela.
export async function abrirDoBling(env, db, numero, usuario, fetchImpl = fetch) {
  const n = String(numero || '').replace(/\D/g, '');
  if (!n) throw erro('Informe o número da proposta no Bling.');
  const r = await db.query('SELECT id FROM propostas_bling WHERE numero = $1 ORDER BY id DESC LIMIT 1', [n]);
  if (!r.rows.length) throw erro(`Proposta nº ${n} não encontrada entre as importadas do Bling.`, 404);
  const ja = await db.query('SELECT id FROM propostas_app WHERE bling_id = $1', [r.rows[0].id]);
  if (ja.rows.length) return obter(db, ja.rows[0].id);
  const token = await tokenValido(env, db, fetchImpl);
  const b = await lerPropostaBling(token, r.rows[0].id, fetchImpl);
  const d = deBling(b);
  const ins = await db.query(`INSERT INTO propostas_app (data, contato_id, cliente, documento, itens, desconto, frete, transportador_id, observacoes,
       observacao_interna, aos_cuidados_de, criada_aqui, bling_id, bling_numero, bling_total, enviado_em, enviado_hash, pendente, criado_por, atualizado_por)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,false,$12,$13,$14,now(),$15,false,$16,$16) RETURNING id`,
  [d.data, d.contato_id, d.cliente, d.documento, JSON.stringify(d.itens), d.desconto, d.frete, d.transportador_id, d.observacoes,
    d.observacao_interna, d.aos_cuidados_de, r.rows[0].id, d.bling_numero, d.bling_total, impressao(b), usuario]);
  return obter(db, ins.rows[0].id);
}
