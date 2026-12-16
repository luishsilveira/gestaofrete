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
    if (/obs/i.test(c) && String(v).trim()) obs[c] = String(v);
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
    saida[tipo] = { id: d.id, numero: d.numero, serie: r.serie || null, data, situacao: r.situacao ?? null,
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
