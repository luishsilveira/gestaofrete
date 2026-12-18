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
import { blingGet } from './bling.js';
import { configEnvio, lerPropostaBling, blingEscrever, buscarContatosBling, blocoObservacao, linhaCompacta, juntarObservacao, juntarCompacto } from './propostaBling.js';
import { pctDoCliente, aplicarAcrescimo } from './acrescimo.js';
import { lerCondicao, textoCondicao, juntarCondicao } from './pagamento.js';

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
-- cotação feita dentro da proposta (15/12/2026): destino e carga, frete original x cobrado
ALTER TABLE propostas_app ADD COLUMN IF NOT EXISTS cep TEXT;
ALTER TABLE propostas_app ADD COLUMN IF NOT EXISTS cidade TEXT;
ALTER TABLE propostas_app ADD COLUMN IF NOT EXISTS uf TEXT;
ALTER TABLE propostas_app ADD COLUMN IF NOT EXISTS peso NUMERIC(12,3);
ALTER TABLE propostas_app ADD COLUMN IF NOT EXISTS valor_nf NUMERIC(14,2);
ALTER TABLE propostas_app ADD COLUMN IF NOT EXISTS volumes INTEGER;
ALTER TABLE propostas_app ADD COLUMN IF NOT EXISTS frete_original NUMERIC(14,2);
ALTER TABLE propostas_app ADD COLUMN IF NOT EXISTS frete_cotado NUMERIC(14,2);
ALTER TABLE propostas_app ADD COLUMN IF NOT EXISTS acrescimo_pct NUMERIC(7,3);
ALTER TABLE propostas_app ADD COLUMN IF NOT EXISTS acrescimo_origem TEXT;
ALTER TABLE propostas_app ADD COLUMN IF NOT EXISTS prazo TEXT;
ALTER TABLE propostas_app ADD COLUMN IF NOT EXISTS cotacao_online TEXT;
ALTER TABLE propostas_app ADD COLUMN IF NOT EXISTS vendedor_id BIGINT;
ALTER TABLE propostas_app ADD COLUMN IF NOT EXISTS vendedor_nome TEXT;
ALTER TABLE propostas_app ADD COLUMN IF NOT EXISTS forma_pagamento_id BIGINT;
ALTER TABLE propostas_app ADD COLUMN IF NOT EXISTS forma_pagamento TEXT;
ALTER TABLE propostas_app ADD COLUMN IF NOT EXISTS condicao_pagamento TEXT;
ALTER TABLE cotacoes ADD COLUMN IF NOT EXISTS proposta_app_id BIGINT;
CREATE INDEX IF NOT EXISTS cotacoes_proposta_app_idx ON cotacoes (proposta_app_id, criado_em DESC);
`;

const r2 = (v) => Math.round(((+v || 0) + Number.EPSILON) * 100) / 100;
const r6 = (v) => Math.round((+v || 0) * 1e6) / 1e6;
const r10 = (v) => Math.round((+v || 0) * 1e10) / 1e10;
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
    i: (p.itens || []).map((i) => [idOuNull(i.produto && i.produto.id) || String(i.codigo || ''), r4(i.quantidade), r2(valorDesconto(i.desconto))].join('|')),
    ...(p.totalProdutos != null ? { tp: r2(p.totalProdutos) } : {}),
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
  const nomes = { c: 'cliente', i: 'itens', tp: 'valor dos itens', d: 'desconto', f: 'frete', t: 'transportador', o: 'observações', oi: 'observação interna' };
  return Object.keys(nomes).filter((k) => (k in x && k in y) && JSON.stringify(x[k]) !== JSON.stringify(y[k])).map((k) => nomes[k]);
}

// ---------------------------------------------------------------- local ↔ formato do Bling
export function totaisLocal(p) {
  const tot = (i) => r2((+i.quantidade || 0) * (+i.valor || 0) * (1 - (+i.desconto || 0) / 100));
  const produtos = r2((p.itens || []).reduce((s, i) => s + tot(i), 0));
  const ipi = r2((p.itens || []).reduce((s, i) => s + (i.aliquota_ipi != null ? tot(i) * (+i.aliquota_ipi) / 100 : 0), 0));
  return { produtos, ipi, total: r2(produtos - (+p.desconto || 0) + ipi + (+p.frete || 0)) };
}
const comDesconto = (modelo, valor) => (modelo && typeof modelo === 'object'
  ? { ...modelo, valor: r2(valor), unidade: 'REAL' }
  : r2(valor));

// Transportador da proposta no Bling: o contato do cadastro (código + nome); sem código, vai só o nome.
function transportadorBling(p) {
  const nome = p.transportador_nome || p.transportadora || null;
  if (p.transportador_id) return { id: +p.transportador_id, ...(nome ? { nome } : {}) };
  return nome ? { nome } : null;
}
function itensBling(itens, extras = {}, modeloItem) {
  return (itens || []).map((i) => {
    const o = {};
    if (i.bling_item_id) o.id = +i.bling_item_id;
    if (i.produto_id) o.produto = { id: +i.produto_id };
    o.codigo = i.codigo || undefined;
    o.descricao = i.descricao || undefined;
    o.unidade = i.unidade || undefined;
    o.quantidade = r4(i.quantidade);
    o.valor = r10(i.valor);
    // item: preço de lista (valor) + desconto em % (como no Bling: Preço lista, Desc %, Preço un)
    const pct = r6(i.desconto);
    if (pct || (modeloItem && 'desconto' in modeloItem)) o.desconto = modeloItem && modeloItem.desconto && typeof modeloItem.desconto === 'object' ? { valor: pct, unidade: 'PERCENTUAL' } : pct;
    // IPI: a alíquota informada na proposta; sem ela, a usada antes para o produto
    if (i.aliquota_ipi != null && i.aliquota_ipi !== '') o.aliquotaIPI = r2(i.aliquota_ipi);
    else { const ex = i.produto_id ? extras[+i.produto_id] : null; if (ex && ex.aliquotaIPI != null) o.aliquotaIPI = ex.aliquotaIPI; }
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
  if (p.vendedor_id) c.vendedor = { id: +p.vendedor_id };
  c.contato = { id: +p.contato_id };
  const mi = modelo && Array.isArray(modelo.itens) ? modelo.itens[0] : null;
  c.itens = itensBling((p.itens || []).map((i) => ({ ...i, bling_item_id: null })), extras, mi);
  c.desconto = comDesconto(modelo && modelo.desconto, +p.desconto || 0);
  const tr0 = (modelo && modelo.transporte) || {};
  c.transporte = {};
  for (const k of ['fretePorConta', 'freteModalidade']) if (tr0[k] != null) c.transporte[k] = tr0[k];
  c.transporte.frete = r2(p.frete);
  const trn = transportadorBling(p); if (trn) c.transporte[chaveTr(tr0)] = trn;
  c.observacoes = txt(p.observacoes);
  c.observacaoInterna = teste ? [MARCA_TESTE, txt(p.observacao_interna)].filter(Boolean).join('\n') : txt(p.observacao_interna);
  if (p.aos_cuidados_de) c.aosCuidadosDe = txt(p.aos_cuidados_de, 200);
  return c;
}

export function corpoAlterado(atual, p, { extras = {} } = {}) {
  const c = structuredClone(atual);
  c.data = p.data || atual.data;
  if (p.vendedor_id) c.vendedor = { ...(atual.vendedor && typeof atual.vendedor === 'object' ? atual.vendedor : {}), id: +p.vendedor_id };
  c.contato = { ...(atual.contato || {}), id: +p.contato_id };
  const mi = Array.isArray(atual.itens) ? atual.itens[0] : null;
  c.itens = itensBling(p.itens, extras, mi);
  c.desconto = comDesconto(atual.desconto, +p.desconto || 0);
  c.transporte = { ...(atual.transporte || {}), frete: r2(p.frete) };
  const k = chaveTr(atual.transporte);
  const trn = transportadorBling(p); if (trn) c.transporte[k] = trn;
  c.observacoes = txt(p.observacoes);
  const marca = String(atual.observacaoInterna || '').startsWith(MARCA_TESTE);
  c.observacaoInterna = marca && !txt(p.observacao_interna).startsWith(MARCA_TESTE) ? [MARCA_TESTE, txt(p.observacao_interna)].filter(Boolean).join('\n') : txt(p.observacao_interna);
  if (p.aos_cuidados_de || 'aosCuidadosDe' in atual) c.aosCuidadosDe = txt(p.aos_cuidados_de, 200);
  return c;
}

// Proposta do Bling → campos locais.
// Itens do Bling → itens locais: preço de lista (valor) e desconto em % — como na tela do Bling
// (Preço lista, Desc %, Preço un = lista × (1 − %)). O "valor" que a API devolve pode ser o preço de lista
// ou o preço já com desconto: decide comparando as duas somas com o total de produtos da proposta.
export function itensDeBling(b) {
  const L = b.itens || [];
  const pctDe = (i) => {
    const d = i.desconto;
    if (d && typeof d === 'object') {
      if (String(d.unidade || '').toUpperCase() === 'REAL') { const bruto = (+i.quantidade || 0) * (+i.valor || 0); return bruto > 0 ? (+d.valor || 0) / bruto * 100 : 0; }
      return +d.valor || 0;
    }
    return +d || 0;
  };
  const somaLista = L.reduce((s, i) => s + (+i.quantidade || 0) * (+i.valor || 0) * (1 - pctDe(i) / 100), 0);
  const somaLiq = L.reduce((s, i) => s + (+i.quantidade || 0) * (+i.valor || 0), 0);
  const tp = +b.totalProdutos;
  const valorJaLiquido = L.some((i) => pctDe(i)) && Number.isFinite(tp) && tp > 0 && Math.abs(somaLiq - tp) + 0.005 < Math.abs(somaLista - tp);
  return L.map((i) => {
    const pct = r6(pctDe(i));
    let lista = +i.valor || 0;
    if (valorJaLiquido && pct) lista = r4(lista / (1 - pct / 100));
    return {
      bling_item_id: idOuNull(i.id), produto_id: idOuNull(i.produto && i.produto.id),
      codigo: i.codigo || (i.produto && i.produto.codigo) || null, descricao: i.descricao || (i.produto && (i.produto.nome || i.produto.descricao)) || null,
      unidade: i.unidade || null, quantidade: r4(i.quantidade), valor: r10(lista), desconto: pct,
      aliquota_ipi: i.aliquotaIPI != null && Number.isFinite(+i.aliquotaIPI) ? r2(i.aliquotaIPI) : null,
    };
  });
}
// Completa código e descrição que o Bling não devolveu: primeiro pelos itens daqui (mesma posição/produto), depois pelo cadastro de produtos.
async function completarItens(db, itens, locais = []) {
  const acha = (i, k) => locais.find((x) => x.produto_id && +x.produto_id === +i.produto_id) || locais[k] || {};
  // IPI: o Bling nem sempre devolve a alíquota do item na leitura; fica a informada aqui
  itens = itens.map((i, k) => (i.aliquota_ipi == null && acha(i, k).aliquota_ipi != null ? { ...i, aliquota_ipi: acha(i, k).aliquota_ipi } : i));
  const falta = itens.filter((i) => !i.codigo || !i.descricao);
  if (!falta.length) return itens;
  const ids = [...new Set(falta.map((i) => i.produto_id).filter(Boolean))];
  const cad = ids.length ? (await db.query('SELECT id, codigo, nome FROM produtos_bling WHERE id = ANY($1::bigint[])', [ids]).catch(() => ({ rows: [] }))).rows : [];
  return itens.map((i, k) => {
    if (i.codigo && i.descricao) return i;
    const l = acha(i, k);
    const c = cad.find((x) => +x.id === +i.produto_id) || {};
    return { ...i, codigo: i.codigo || l.codigo || c.codigo || null, descricao: i.descricao || l.descricao || c.nome || null };
  });
}
export function deBling(b) {
  const tr = b.transporte || {};
  return {
    data: b.data || null,
    vendedor_id: idOuNull(b.vendedor && b.vendedor.id),
    contato_id: idOuNull(b.contato && b.contato.id),
    cliente: (b.contato && b.contato.nome) || null,
    documento: (b.contato && b.contato.numeroDocumento) || null,
    itens: itensDeBling(b),
    // desconto da proposta em R$ (se o Bling devolver em %, converte sobre o total de produtos)
    desconto: r2(b.desconto && typeof b.desconto === 'object' && /PERC/i.test(String(b.desconto.unidade || ''))
      ? (+b.totalProdutos || 0) * (+b.desconto.valor || 0) / 100 : valorDesconto(b.desconto)),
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
const BASE = `SELECT a.*, (SELECT count(*)::int FROM cotacoes c WHERE c.proposta_app_id = a.id) AS n_cotacoes, pb.id AS pb_id, pb.dados AS pb_dados, pb.atualizado_em AS pb_atualizado, pb.situacao AS bling_situacao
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
    quantidade: r4(i.quantidade), valor: r10(i.valor), desconto: Math.min(99.99, Math.max(0, r6(i.desconto))),
    aliquota_ipi: i.aliquota_ipi === '' || i.aliquota_ipi == null || !Number.isFinite(+i.aliquota_ipi) ? null : Math.min(100, Math.max(0, r2(i.aliquota_ipi))),
  })).filter((i) => i.produto_id || i.codigo || i.descricao);
}
// Nome da transportadora pelo código do contato no Bling (cadastro de transportadoras).
async function nomeTransportadora(db, contatoId) {
  if (!contatoId) return null;
  const r = await db.query('SELECT nome FROM transportadoras_cadastro WHERE bling_contato_id = $1 ORDER BY nome LIMIT 1', [contatoId]);
  return r.rows.length ? r.rows[0].nome : null;
}
// Transportadoras do cadastro (para a lista da tela) e se têm o transportador do Bling associado.
export async function transportadorasCadastro(db) {
  return (await db.query('SELECT nome, bling_contato_id IS NOT NULL AS tem_bling FROM transportadoras_cadastro ORDER BY nome')).rows;
}
const numOuNull = (v) => (v === '' || v == null || !Number.isFinite(+v) ? null : +v);
export async function salvar(db, b, usuario) {
  const id0 = idOuNull(b.id);
  const ant = id0 ? (await db.query('SELECT * FROM propostas_app WHERE id = $1', [id0])).rows[0] : null;
  if (id0 && !ant) throw erro('Proposta não encontrada.', 404);
  if (ant && ant.pedido_id) throw erro(`Esta proposta já virou o pedido nº ${ant.pedido_numero || ant.pedido_id} no Bling e não pode mais ser alterada aqui.`, 409);
  const d = {
    data: /^\d{4}-\d{2}-\d{2}$/.test(String(b.data || '')) ? b.data : hojeSP(),
    contato_id: idOuNull(b.contato_id), cliente: txt(b.cliente, 200) || null, documento: txt(b.documento, 30) || null,
    itens: limparItens(b.itens), desconto: r2(b.desconto),
    transportadora: txt(b.transportadora, 120) || null, transportador_id: idOuNull(b.transportador_id), cotacao_id: idOuNull(b.cotacao_id),
    observacoes: txt(b.observacoes), observacao_interna: txt(b.observacao_interna), aos_cuidados_de: txt(b.aos_cuidados_de, 200) || null,
    cep: String(b.cep || '').replace(/\D/g, '').slice(0, 8) || null, cidade: txt(b.cidade, 120) || null, uf: txt(b.uf, 2).toUpperCase() || null,
    peso: numOuNull(b.peso), valor_nf: numOuNull(b.valor_nf), volumes: idOuNull(b.volumes),
    prazo: txt(b.prazo, 40) || null, cotacao_online: txt(b.cotacao_online, 60) || null,
    vendedor_id: idOuNull(b.vendedor_id), vendedor_nome: idOuNull(b.vendedor_id) ? txt(b.vendedor_nome, 120) || null : null,
    forma_pagamento_id: idOuNull(b.forma_pagamento_id), forma_pagamento: txt(b.forma_pagamento, 120) || null,
    condicao_pagamento: textoCondicao(lerCondicao(b.condicao_pagamento)) || null,
  };
  if (!d.forma_pagamento_id) d.forma_pagamento = null;
  // frete: original (da transportadora, ou negociado) e cobrado = original + acréscimo do cliente (ou o padrão)
  const original = r2(numOuNull(b.frete_original) ?? numOuNull(b.frete) ?? 0);
  if (d.itens.some((i) => !(i.quantidade > 0))) throw erro('Há item com quantidade zerada.');
  if (d.desconto < 0 || original < 0) throw erro('Desconto e frete não podem ser negativos.');
  // acréscimo: o do cliente (ou o padrão); se o usuário ajustou na proposta, vale o ajustado ("manual")
  const manual = b.acrescimo_origem === 'manual' || b.acrescimo_manual === true;
  let ac = await pctDoCliente(db, d.contato_id);
  if (manual) {
    const v = +String(b.acrescimo_pct ?? '').replace(',', '.');
    if (!(b.acrescimo_pct !== '' && b.acrescimo_pct != null && v >= 0 && v <= 500)) throw erro('Acréscimo inválido: informe um percentual entre 0 e 500.');
    ac = { pct: Math.round(v * 1000) / 1000, origem: 'manual' };
  }
  d.frete_original = original;
  d.acrescimo_pct = ac.pct;
  d.acrescimo_origem = ac.origem;
  // sem mudança no original nem no %, mantém o cobrado gravado (evita diferença de centavo em proposta trazida do Bling)
  d.frete = ant && ant.frete_original != null && r2(ant.frete_original) === original && +ant.acrescimo_pct === ac.pct ? r2(ant.frete) : aplicarAcrescimo(original, ac.pct);
  // cotação escolhida: só cotações desta proposta (ou ainda sem proposta)
  d.frete_cotado = null;
  let cot = null;
  if (d.cotacao_id) {
    cot = (await db.query('SELECT id, resultados, proposta_app_id FROM cotacoes WHERE id = $1', [d.cotacao_id])).rows[0];
    if (!cot || (cot.proposta_app_id && id0 && +cot.proposta_app_id !== id0)) throw erro('Cotação não encontrada para esta proposta.');
    const res = (Array.isArray(cot.resultados) ? cot.resultados : []).find((x) => x.transportadora === d.transportadora);
    if (res) {
      d.frete_cotado = r2(res.total);
      if (!d.prazo && res.prazo) d.prazo = String(res.prazo).slice(0, 40);
      if (!d.cotacao_online && res.cotacao_online) d.cotacao_online = String(res.cotacao_online).slice(0, 60);
    }
  }
  // transportador do Bling pelo cadastro de transportadoras, quando a transportadora mudou ou não foi informado
  if (d.transportadora && (!d.transportador_id || (ant && ant.transportadora !== d.transportadora && +ant.transportador_id === d.transportador_id))) {
    const cad = (await db.query('SELECT bling_contato_id FROM transportadoras_cadastro WHERE nome = $1', [d.transportadora])).rows[0];
    d.transportador_id = cad && cad.bling_contato_id ? +cad.bling_contato_id : (ant && ant.transportadora === d.transportadora ? d.transportador_id : null);
  } else if (!d.transportadora && d.transportador_id) d.transportadora = await nomeTransportadora(db, d.transportador_id);
  const cols = Object.keys(d);
  const vals = cols.map((k) => (k === 'itens' ? JSON.stringify(d[k]) : d[k]));
  let id = id0;
  if (id) {
    const set = cols.map((k, n) => `${k} = $${n + 2}`).join(', ');
    await db.query(`UPDATE propostas_app SET ${set}, atualizado_em = now(), atualizado_por = $${cols.length + 2}, pendente = true WHERE id = $1`, [id, ...vals, usuario]);
  } else {
    const r = await db.query(`INSERT INTO propostas_app (${cols.join(', ')}, criado_por, atualizado_por) VALUES (${cols.map((_, n) => '$' + (n + 1)).join(', ')}, $${cols.length + 1}, $${cols.length + 1}) RETURNING id`, [...vals, usuario]);
    id = r.rows[0].id;
  }
  if (cot) {
    await db.query('UPDATE cotacoes SET proposta_app_id = $2, transportadora_escolhida = $3, valor_escolhido = $4 WHERE id = $1',
      [cot.id, id, d.transportadora, d.frete_cotado ?? original]);
    // valor negociado (ex.: por telefone) fica como valor manual da cotação: entra em Divergências
    if (d.transportadora && d.frete_cotado != null && Math.abs(original - d.frete_cotado) > 0.005) {
      const ja = await db.query('SELECT 1 FROM cotacao_valores_manuais WHERE cotacao_id = $1 AND transportadora = $2 AND valor_manual = $3', [cot.id, d.transportadora, original]);
      if (!ja.rows.length) await db.query(
        `INSERT INTO cotacao_valores_manuais (cotacao_id, transportadora, valor_calculado, valor_manual, prazo_manual, referencia, motivo, observacao, usuario)
         VALUES ($1,$2,$3,$4,$5,$6,'Desconto ou negociação',$7,$8)`,
        [cot.id, d.transportadora, d.frete_cotado, original, d.prazo, 'negociado', `Valor negociado na proposta nº ${id} (Propostas feitas aqui)`, usuario]);
    }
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

// Cliente escolhido: endereço (destino da cotação) e o acréscimo que vale para ele.
export async function dadosCliente(env, db, contatoId, fetchImpl = fetch) {
  const id = idOuNull(contatoId);
  if (!id) throw erro('Informe o cliente.');
  const token = await tokenValido(env, db, fetchImpl);
  const j = await blingGet(token, `/contatos/${id}`, fetchImpl);
  const c = (j && j.data) || {};
  const e = c.endereco || {};
  const digs = (v) => String(v || '').replace(/\D/g, '');
  const end = [[e.entrega, 'endereço de entrega'], [e.geral, 'endereço do cadastro'], [e, 'endereço do cadastro']]
    .find(([x]) => x && digs(x.cep).length === 8) || [null, ''];
  const ac = await pctDoCliente(db, id);
  const g = end[0] || {};
  const faltam = [['endereco', 'Endereço'], ['numero', 'Número'], ['bairro', 'Bairro'], ['cep', 'CEP'], ['municipio', 'Cidade'], ['uf', 'UF']]
    .filter(([k]) => !String(g[k] || '').replace(/\W/g, '')).map(([, n]) => n);
  return {
    endereco_faltam: faltam,
    endereco: { endereco: g.endereco || '', numero: g.numero || '', complemento: g.complemento || '', bairro: g.bairro || '' },
    email: c.email || null, telefone: c.telefone || c.celular || null,
    id, nome: c.nome || c.fantasia || '', documento: c.numeroDocumento || null,
    cep: end[0] ? digs(end[0].cep) : null, cidade: end[0] ? end[0].municipio || end[0].cidade || '' : '', uf: end[0] ? end[0].uf || '' : '', origem_cep: end[1],
    acrescimo_pct: ac.pct, acrescimo_origem: ac.origem,
  };
}

// Peso unitário (com kits) e alíquota de IPI usada antes, para estimar peso e valor da NF da cotação.
export async function infoProdutos(db, ids) {
  const lista = [...new Set(String(ids || '').split(',').map((x) => +x).filter((x) => x > 0))].slice(0, 200);
  if (!lista.length) return [];
  const pesos = (await db.query('SELECT id, peso_unitario FROM produtos_peso WHERE id = ANY($1::bigint[])', [lista]).catch(() => ({ rows: [] }))).rows;
  const ipi = await extrasProdutos(db, lista.map((x) => ({ produto_id: x })));
  return lista.map((id) => {
    const p = pesos.find((x) => +x.id === id);
    const a = ipi[id] && ipi[id].aliquotaIPI != null ? +ipi[id].aliquotaIPI : null;
    return { id, peso: p && p.peso_unitario != null ? +p.peso_unitario : null, aliquota_ipi: Number.isFinite(a) ? a : null };
  });
}

// Histórico das cotações feitas para a proposta (mais recente primeiro).
export async function cotacoesDaProposta(db, id) {
  const r = await db.query(`SELECT c.id, c.criado_em, c.usuario, c.cep, c.cidade, c.uf, c.peso_real, c.peso_taxado, c.valor_nf, c.volumes,
       c.melhor_transportadora, c.melhor_valor, c.melhor_prazo, c.transportadora_escolhida, c.valor_escolhido, c.resultados, c.sem_cotacao,
       COALESCE((SELECT json_agg(json_build_object('transportadora', m.transportadora, 'valor_manual', m.valor_manual, 'valor_calculado', m.valor_calculado,
                 'motivo', m.motivo, 'usuario', m.usuario, 'criado_em', m.criado_em) ORDER BY m.criado_em)
                 FROM cotacao_valores_manuais m WHERE m.cotacao_id = c.id), '[]') AS manuais
     FROM cotacoes c WHERE c.proposta_app_id = $1 ORDER BY c.criado_em DESC LIMIT 50`, [id]);
  return r.rows;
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
  if (p.pedido_id) throw erro(`Esta proposta já virou o pedido nº ${p.pedido_numero || p.pedido_id} no Bling e não pode mais ser alterada.`, 409);
  if (!p.contato_id) avisos.push('Escolha o cliente (contato do Bling).');
  if (!p.itens.length) avisos.push('Inclua ao menos um item.');
  if (p.itens.some((i) => !i.produto_id)) avisos.push('Há item sem produto do Bling: ele vai como texto livre (o Bling pode recusar).');
  let bloqueio = null;
  if (cfg.modo === 'desligado') bloqueio = 'O envio para o Bling está desligado (Configurações → Envio para o Bling).';
  else if (cfg.modo === 'teste' && p.bling_id && !p.criada_aqui && String(p.bling_numero) !== String(cfg.numero_teste))
    bloqueio = `Modo de teste: só propostas criadas aqui ou a proposta nº ${cfg.numero_teste} podem ser alteradas.`;
  if (p.transportadora && !p.transportador_id) avisos.push(`"${p.transportadora}" não tem o contato do Bling associado (Transportadoras → Cadastro de transportadoras): a proposta vai só com o nome da transportadora, que o Bling pode não aceitar.`);
  if (cfg.modo === 'teste' && !p.bling_id) avisos.push(`Modo de teste: a proposta será criada com a marca "${MARCA_TESTE}" na observação interna.`);
  if (p.estado === 'alterada_bling') avisos.push(`A proposta foi alterada no Bling depois do último envio (${(p.campos || []).join(', ')}). Enviar agora sobrescreve essas mudanças; para ficar com a versão do Bling, use "Trazer do Bling".`);
  return { proposta: p, acao: p.bling_id ? 'alterar' : 'criar', avisos, bloqueio, modo: cfg };
}

export async function enviar(env, db, id, usuario, fetchImpl = fetch) {
  const pv = await previa(env, db, id, fetchImpl);
  if (pv.bloqueio) throw erro(pv.bloqueio, 409);
  let p0 = pv.proposta;
  if (p0.transportador_id) {
    const cn = (await db.query('SELECT bling_contato_nome FROM transportadoras_cadastro WHERE bling_contato_id = $1 AND bling_contato_nome IS NOT NULL LIMIT 1', [p0.transportador_id])).rows[0];
    if (cn) p0 = { ...p0, transportador_nome: cn.bling_contato_nome };
  }
  if (!p0.contato_id) throw erro('Escolha o cliente (contato do Bling) antes de enviar.');
  if (!p0.itens.length) throw erro('Inclua ao menos um item antes de enviar.');
  const token = await tokenValido(env, db, fetchImpl);
  const extras = await extrasProdutos(db, p0.itens);
  let corpo, blingId = p0.bling_id;
  // mesmo padrão do envio da cotação: bloco "Frete cotado" na observação interna (custo real) e a linha
  // compacta cotação/valor.prazo nas observações (a enviada antes é trocada)
  let p = p0, compacto = null, bloco = null;
  if (p0.transportadora && +p0.frete_original > 0) {
    const dd = { transportadora: p0.transportadora, valor: +p0.frete_original, prazo: p0.prazo, cotacaoOnline: p0.cotacao_online };
    bloco = blocoObservacao(dd); compacto = linhaCompacta(dd);
    const antes = blingId ? (await db.query('SELECT DISTINCT obs_cliente FROM bling_envios WHERE proposta_id = $1 AND obs_cliente IS NOT NULL', [blingId])).rows.map((x) => x.obs_cliente) : [];
    p = { ...p0, observacao_interna: juntarObservacao(p0.observacao_interna, bloco), observacoes: juntarCompacto(p0.observacoes, compacto, [...antes, compacto]) };
  }
  // condição de pagamento: linha nas observações (sai impressa na proposta)
  p = { ...p, observacoes: juntarCondicao(p.observacoes, p.condicao_pagamento, p.forma_pagamento) };
  const reg = (ok, msg, conf, numero) => db.query(
    `INSERT INTO bling_envios (usuario, proposta_id, proposta_numero, transportadora, valor_custo, acrescimo_pct, valor_enviado, transportador_id, observacao, obs_cliente, ok, erro, conferencia)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [usuario, blingId, numero ?? p.bling_numero, p.transportadora, p.frete_original, p.acrescimo_pct, p.frete, p.transportador_id,
      `${pv.acao === 'criar' ? 'Criação' : 'Alteração'} da proposta nº ${p.id} do Gestão de Frete`, compacto, ok, msg, conf ? JSON.stringify(conf) : null]).catch(() => null);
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
  loc.itens = await completarItens(db, loc.itens, p.itens);
  await db.query(`UPDATE propostas_app SET bling_numero = $2, bling_total = $3, enviado_em = now(), enviado_por = $4, enviado_hash = $5, pendente = false,
                    itens = $6, observacao_interna = $7, observacoes = $8 WHERE id = $1`,
  [p.id, loc.bling_numero, loc.bling_total, usuario, obtido, JSON.stringify(loc.itens), loc.observacao_interna, loc.observacoes]);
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
  d.itens = await completarItens(db, d.itens, (typeof p !== 'undefined' && p && p.itens) || []);
  const ac = p.acrescimo_origem === 'manual' ? { pct: +p.acrescimo_pct || 0, origem: 'manual' } : await pctDoCliente(db, d.contato_id);
  await db.query(`UPDATE propostas_app SET frete_original = $17, acrescimo_pct = $18, acrescimo_origem = $19, data = $2, contato_id = $3, cliente = $4, documento = $5, itens = $6, desconto = $7, frete = $8,
                    transportador_id = $9, observacoes = $10, observacao_interna = $11, aos_cuidados_de = $12, bling_numero = $13, bling_total = $14,
                    enviado_hash = $15, enviado_em = now(), pendente = false, atualizado_em = now(), atualizado_por = $16 WHERE id = $1`,
  [id, d.data, d.contato_id, d.cliente, d.documento, JSON.stringify(d.itens), d.desconto, d.frete, d.transportador_id, d.observacoes,
    d.observacao_interna, d.aos_cuidados_de, d.bling_numero, d.bling_total, impressao(b), usuario, r2(d.frete / (1 + ac.pct / 100)), ac.pct, ac.origem]);
  const nt = await nomeTransportadora(db, d.transportador_id);
  if (nt) await db.query('UPDATE propostas_app SET transportadora = $2 WHERE id = $1 AND transportadora IS DISTINCT FROM $2', [id, nt]);
  if (d.vendedor_id) await db.query('UPDATE propostas_app SET vendedor_id = $2 WHERE id = $1', [id, d.vendedor_id]);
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
  d.itens = await completarItens(db, d.itens, (typeof p !== 'undefined' && p && p.itens) || []);
  const ac = await pctDoCliente(db, d.contato_id);
  const ins = await db.query(`INSERT INTO propostas_app (frete_original, acrescimo_pct, acrescimo_origem, data, contato_id, cliente, documento, itens, desconto, frete, transportador_id, observacoes,
       observacao_interna, aos_cuidados_de, criada_aqui, bling_id, bling_numero, bling_total, enviado_em, enviado_hash, pendente, criado_por, atualizado_por)
     VALUES ($17,$18,$19,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,false,$12,$13,$14,now(),$15,false,$16,$16) RETURNING id`,
  [d.data, d.contato_id, d.cliente, d.documento, JSON.stringify(d.itens), d.desconto, d.frete, d.transportador_id, d.observacoes,
    d.observacao_interna, d.aos_cuidados_de, r.rows[0].id, d.bling_numero, d.bling_total, impressao(b), usuario, r2(d.frete / (1 + ac.pct / 100)), ac.pct, ac.origem]);
  const nt = await nomeTransportadora(db, d.transportador_id);
  if (nt) await db.query('UPDATE propostas_app SET transportadora = $2 WHERE id = $1', [ins.rows[0].id, nt]);
  if (d.vendedor_id) await db.query('UPDATE propostas_app SET vendedor_id = $2 WHERE id = $1', [ins.rows[0].id, d.vendedor_id]);
  return obter(db, ins.rows[0].id);
}

// ---------------------------------------------------------------- impressão da proposta
// Dados da empresa no cabeçalho e texto do rodapé (Configurações → Empresa remetente).
const IMPRESSAO_PADRAO = {
  razao_social: 'PROLOPLAST IND E COM DE EMBALAGENS EIRELI', cnpj: '12.995.553/0001-00', ie: '3820017625',
  endereco: 'Estrada da Pedreira, 1680 – Berto Círio – Nova Santa Rita/RS – CEP 92480-000',
  telefone: '(51) 3479-6425', email: 'vendasproloplast@gmail.com', site: 'proloplast.com.br',
  rodape: 'Proposta válida por 10 dias. Valores sujeitos à confirmação do frete na data do faturamento.',
};
export async function lerImpressao(db) {
  const r = await db.query(`SELECT valor FROM app_config WHERE chave = 'impressao_proposta'`);
  return { ...IMPRESSAO_PADRAO, ...((r.rows[0] && r.rows[0].valor) || {}) };
}
export async function salvarImpressao(db, d, usuario) {
  const v = Object.fromEntries(Object.keys(IMPRESSAO_PADRAO).map((k) => [k, txt(d[k], k === 'rodape' ? 1000 : 200)]));
  await db.query(`INSERT INTO app_config (chave, valor, atualizado_por) VALUES ('impressao_proposta', $1, $2)
                  ON CONFLICT (chave) DO UPDATE SET valor = $1, atualizado_em = now(), atualizado_por = $2`, [JSON.stringify(v), usuario]);
  return lerImpressao(db);
}
