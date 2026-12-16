// Rastreio da cadeia proposta (cotação) → pedido de venda → nota fiscal: reúne os três documentos
// do Bling, compara frete e observações e mostra por quais campos eles se ligam.
import { BlingErro, tokenValido } from './bling.js';
import { buscarPedido, buscarProposta, buscarNota, gravarPedidos, gravarPropostas, gravarNotas } from './sync.js';

const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');
const semZeros = (v) => soDigitos(v).replace(/^0+(?=\d)/, '');
const TIPOS = {
  proposta: { tabela: 'propostas_bling', buscar: (db, t, n) => buscarProposta(db, t, n), gravar: gravarPropostas },
  pedido: { tabela: 'pedidos_bling', buscar: (db, t, n) => buscarPedido(t, n), gravar: gravarPedidos },
  nota: { tabela: 'notas_bling', buscar: (db, t, n) => buscarNota(db, t, n), gravar: gravarNotas },
};

// Percorre o JSON e devolve [caminho, valor] das folhas.
export function folhas(o, caminho = '', acc = []) {
  if (o == null) return acc;
  if (Array.isArray(o)) { o.forEach((v, i) => folhas(v, `${caminho}[${i}]`, acc)); return acc; }
  if (typeof o === 'object') { for (const [k, v] of Object.entries(o)) folhas(v, caminho ? `${caminho}.${k}` : k, acc); return acc; }
  acc.push([caminho, o]); return acc;
}

// Campos de observação (qualquer chave com "obs") e de frete do documento bruto.
export function camposDoc(bruto) {
  const obs = {}, frete = {};
  for (const [c, v] of folhas(bruto)) {
    if (/obs|complement|informac/i.test(c) && !/^itens|\.itens/.test(c) && String(v).trim()) obs[c] = String(v);
    if (/frete/i.test(c) && !/pedagio/i.test(c)) frete[c] = v;
  }
  return { obs, frete };
}

// Onde um documento cita os outros (por id ou por número) — mostra como o Bling os liga.
export function ligacoes(docs) {
  const alvos = [];
  for (const [tipo, d] of Object.entries(docs)) if (d) alvos.push({ tipo, id: String(d.id), numero: semZeros(d.numero) });
  const achados = [];
  for (const [tipo, d] of Object.entries(docs)) {
    if (!d) continue;
    for (const [c, v] of folhas(d.bruto)) {
      for (const a of alvos) {
        if (a.tipo === tipo) continue;
        const sv = String(v);
        const porId = a.id.length >= 6 && sv === a.id && /(^|\.)id$|id$/i.test(c.split('.').pop());
        const porNumero = a.numero && a.numero.length >= 3 && !/(^|\.)id$/i.test(c) && (semZeros(sv) === a.numero || (typeof v === 'string' && sv.length > 3 && new RegExp(`(^|\\D)${a.numero}(\\D|$)`).test(sv) && /obs|numero|pedido|proposta|origem|nota|ref/i.test(c)));
        if (porId || porNumero) achados.push({ em: tipo, campo: c, valor: sv.length > 120 ? sv.slice(0, 120) + '…' : sv, cita: a.tipo, por: porId ? 'id' : 'número' });
      }
    }
  }
  return achados;
}

async function carregar(db, token, tipo, numero) {
  const t = TIPOS[tipo], n = semZeros(numero);
  if (!n) return null;
  let linha = (await db.query(`SELECT id, numero, dados FROM ${t.tabela} WHERE ltrim(numero, '0') = $1 AND dados IS NOT NULL ORDER BY id DESC LIMIT 1`, [n])).rows[0];
  if (!linha) {
    let p;
    try { p = await t.buscar(db, token, numero); } catch (e) { if (e.codigo === 'nao_encontrado') return { tipo, erro: `${tipo} ${numero} não encontrado no Bling` }; throw e; }
    if (!p) return { tipo, erro: `${tipo} ${numero} não encontrado no Bling` };
    const { _bruto, ...norm } = p;
    await t.gravar(db, [{ n: norm, bruto: _bruto }], 'rastreio');
    linha = { id: norm.id, numero: norm.numero, dados: _bruto };
  }
  return { tipo, id: linha.id, numero: linha.numero, bruto: linha.dados };
}

export async function rastrear(env, db, { proposta, pedido, nota }) {
  const token = await tokenValido(env, db);
  const docs = {};
  for (const [tipo, num] of Object.entries({ proposta, pedido, nota })) if (num) docs[tipo] = await carregar(db, token, tipo, num);
  const ok = Object.fromEntries(Object.entries(docs).filter(([, d]) => d && !d.erro));
  const saida = {};
  for (const [tipo, d] of Object.entries(docs)) {
    if (!d || d.erro) { saida[tipo] = d || null; continue; }
    const t = TIPOS[tipo];
    const r = (await db.query(`SELECT * FROM ${t.tabela} WHERE id = $1`, [d.id])).rows[0] || {};
    const data = r.data || r.data_emissao;
    const campos = camposDoc(d.bruto);
    const doBruto = campos.frete['transporte.frete'];
    const num = (v) => (v == null || v === '' || Number.isNaN(+v) ? null : +v);
    let sit = r.situacao ?? null;
    if (tipo === 'pedido' && r.situacao_id != null) sit = ((await db.query('SELECT nome FROM bling_situacoes WHERE id = $1', [r.situacao_id])).rows[0] || {}).nome || `situação ${r.situacao_id}`;
    saida[tipo] = { id: d.id, numero: d.numero, serie: r.serie || null, data, situacao: sit,
      cliente: r.cliente, valorProdutos: num(r.valor_produtos), valorTotal: num(r.valor_total ?? r.valor_nota),
      frete: num(r.frete ?? r.valor_frete ?? r.frete_bling) ?? num(doBruto), obs: campos.obs, campoFrete: campos.frete, bruto: d.bruto };
  }
  const cot = {};
  for (const [tipo, d] of Object.entries(ok)) {
    const col = { proposta: 'bling_proposta_id', pedido: 'bling_pedido_id', nota: 'bling_nota_id' }[tipo];
    try { cot[tipo] = (await db.query(`SELECT id, transportadora, total, criado_em FROM cotacoes WHERE ${col} = $1 ORDER BY id DESC LIMIT 5`, [d.id])).rows; } catch { /* coluna pode não existir */ }
  }
  return { docs: saida, ligacoes: ligacoes(ok), cotacoes: cot };
}

const dataISO = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const dinheiro = (v) => (v == null || v === '' || Number.isNaN(+v) ? null : +v);
const normObs = (o) => Object.values(o || {}).join(' ').replace(/\s+/g, ' ').trim().toLowerCase();
const dataOk = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? v : null);

// Lista de negócios: cada proposta com o pedido e a nota a que deu origem.
//  - pedido ↔ nota: vínculo do próprio Bling (pedido.notaFiscal.id);
//  - proposta ↔ pedido: o Bling não informa; "confirmada" quando o pedido cita o nº da proposta nas observações,
//    (ou quando o pedido foi gerado pela tela Propostas — par gravado em propostas_app),
//    "provável" quando é do mesmo cliente (CPF/CNPJ), com o mesmo valor de produtos e criado em até 30 dias depois.
export async function listaCadeia(db, f = {}) {
  const w = [], par = [];
  const add = (sql, v) => { par.push(v); w.push(sql.replace('?', `$${par.length}`)); };
  const de = (k, col) => { if (dataOk(f[k + 'de'])) add(`${col} >= ?::date`, f[k + 'de']); if (dataOk(f[k + 'ate'])) add(`${col} < ?::date + 1`, f[k + 'ate']); };
  de('p', 'p.data'); de('v', 'v.data'); de('n', "(nf.data_emissao AT TIME ZONE 'America/Sao_Paulo')::date");
  if (f.etapa === 'sem_pedido') w.push('v.id IS NULL');
  else if (f.etapa === 'sem_nota') w.push('v.id IS NOT NULL AND nf.id IS NULL');
  else if (f.etapa === 'completo') w.push('nf.id IS NOT NULL');
  if (f.busca) { par.push(`%${String(f.busca).trim()}%`); const k = par.length; w.push(`(p.numero ILIKE $${k} OR v.numero ILIKE $${k} OR nf.numero ILIKE $${k} OR p.cliente ILIKE $${k})`); }
  const sql = `
    SELECT p.id AS p_id, p.numero AS p_numero, p.data AS p_data, p.situacao AS p_sit, p.cliente, p.documento, p.valor_produtos AS p_vp, p.frete AS p_frete, p.dados AS p_dados,
           v.id AS v_id, v.numero AS v_numero, v.data AS v_data, vs.nome AS v_sit, v.valor_produtos AS v_vp, v.frete_bling AS v_frete, v.dados AS v_dados, v.exato,
           nf.id AS n_id, nf.numero AS n_numero, nf.serie AS n_serie, nf.data_emissao AS n_data, nf.situacao AS n_sit, nf.valor_nota AS n_valor, nf.valor_frete AS n_frete, nf.dados AS n_dados
      FROM propostas_bling p
      LEFT JOIN LATERAL (
        SELECT x.*, x.id IS NOT DISTINCT FROM (SELECT a.pedido_id FROM propostas_app a WHERE a.bling_id = p.id) OR (COALESCE(x.dados->>'observacoes','') || ' ' || COALESCE(x.dados->>'observacoesInternas','')) ~ ('(^|\\D)' || ltrim(p.numero, '0') || '(\\D|$)') AS exato
          FROM pedidos_bling x
         WHERE x.id = (SELECT a.pedido_id FROM propostas_app a WHERE a.bling_id = p.id)
            OR (COALESCE(x.dados->>'observacoes','') || ' ' || COALESCE(x.dados->>'observacoesInternas','')) ~ ('(^|\\D)' || ltrim(p.numero, '0') || '(\\D|$)')
            OR (p.documento IS NOT NULL AND regexp_replace(COALESCE(x.documento,''), '\\D', '', 'g') = regexp_replace(p.documento, '\\D', '', 'g')
                AND x.valor_produtos = p.valor_produtos AND x.data BETWEEN p.data AND p.data + 30)
         ORDER BY x.id IS NOT DISTINCT FROM (SELECT a.pedido_id FROM propostas_app a WHERE a.bling_id = p.id) DESC, (COALESCE(x.dados->>'observacoes','') || ' ' || COALESCE(x.dados->>'observacoesInternas','')) ~ ('(^|\\D)' || ltrim(p.numero, '0') || '(\\D|$)') DESC, x.data, x.id
         LIMIT 1) v ON true
      LEFT JOIN bling_situacoes vs ON vs.id = v.situacao_id
      LEFT JOIN notas_bling nf ON nf.id = v.nota_fiscal_id
     ${w.length ? 'WHERE ' + w.join(' AND ') : ''}
     ORDER BY p.data DESC, p.id DESC LIMIT 1000`;
  const linhas = (await db.query(sql, par)).rows.map((r) => {
    const op = camposDoc(r.p_dados || {}).obs, ov = r.v_id ? camposDoc(r.v_dados || {}).obs : {}, on = r.n_id ? camposDoc(r.n_dados || {}).obs : {};
    const fp = dinheiro(r.p_frete), fv = dinheiro(r.v_frete), fn = dinheiro(r.n_frete);
    const fretes = [fp, fv, fn].filter((x) => x != null);
    const freteDif = fretes.length > 1 ? +(Math.max(...fretes) - Math.min(...fretes)).toFixed(2) : 0;
    const textos = [normObs(op), r.v_id ? normObs(ov) : null, r.n_id ? normObs(on) : null].filter((x) => x != null);
    return {
      cliente: r.cliente,
      ligacao: r.v_id ? (r.exato ? 'confirmada' : 'provável') : null,
      proposta: { id: r.p_id, numero: r.p_numero, data: dataISO(r.p_data), situacao: r.p_sit, frete: fp, obs: op },
      pedido: r.v_id ? { id: r.v_id, numero: r.v_numero, data: dataISO(r.v_data), situacao: r.v_sit, frete: fv, obs: ov } : null,
      nota: r.n_id ? { id: r.n_id, numero: r.n_numero, serie: r.n_serie, data: dataISO(r.n_data), situacao: r.n_sit, valor: dinheiro(r.n_valor), frete: fn, obs: on } : null,
      freteDif, obsDiferem: textos.length > 1 && textos.some((t) => t !== textos[0]),
    };
  }).filter((l) => (f.div === 'frete' ? l.freteDif > 0.005 : f.div === 'obs' ? l.obsDiferem : true));
  return { linhas, limite: linhas.length >= 1000 };
}
