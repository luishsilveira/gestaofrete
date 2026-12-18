// Condição de pagamento da proposta (16/12/2026).
// Guardada na proposta feita aqui como forma de pagamento (cadastro do Bling) + condição em dias ("30/60/90", "28", "à vista").
// Na proposta do Bling vai como uma linha nas observações ("Condição de pagamento: …"), que sai impressa para o cliente;
// no pedido gerado vira as parcelas (total dividido em partes iguais, a diferença de centavos na última).
import { tokenValido, blingGet } from './bling.js';

const r2 = (v) => Math.round(((+v || 0) + Number.EPSILON) * 100) / 100;
const erro = (msg, status = 400) => Object.assign(new Error(msg), { status });
export const PREFIXO_CONDICAO = 'Condição de pagamento:';

// "30/60/90", "30 60 90", "30,60", "28 dias", "à vista" → [30,60,90] / [28] / [0]
export function lerCondicao(txt) {
  const t = String(txt || '').trim().toLowerCase();
  if (!t) return null;
  if (/^(a|à)\s*vista$|^0$/.test(t)) return [0];
  const dias = t.replace(/dias?|d\b/g, ' ').split(/[\/,;\s+]+/).filter(Boolean).map(Number);
  if (!dias.length || dias.some((d) => !Number.isInteger(d) || d < 0 || d > 720) || dias.length > 24) throw erro('Condição de pagamento inválida. Use os dias separados por barra, ex.: 30/60/90, ou "à vista".');
  for (let i = 1; i < dias.length; i++) if (dias[i] <= dias[i - 1]) throw erro('Condição de pagamento: os dias precisam ser crescentes, ex.: 30/60/90.');
  return dias;
}
export const textoCondicao = (dias) => (!dias ? '' : dias.length === 1 && dias[0] === 0 ? 'à vista' : dias.join('/') + ' dias');

export function parcelas(dias, total, dataBase, formaId) {
  if (!dias || !(+total > 0)) return [];
  const n = dias.length, base = Math.floor((+total / n) * 100) / 100;
  return dias.map((d, i) => {
    const p = { dataVencimento: new Date(Date.parse(dataBase + 'T12:00:00Z') + d * 864e5).toISOString().slice(0, 10), valor: i === n - 1 ? r2(+total - base * (n - 1)) : base };
    if (formaId) p.formaPagamento = { id: +formaId };
    return p;
  });
}

// Linha nas observações da proposta: troca a linha anterior com o mesmo prefixo (ou retira, se não houver condição).
export function juntarCondicao(obs, condicao, forma) {
  const linhas = String(obs || '').split(/\r?\n/).filter((l) => !l.trim().startsWith(PREFIXO_CONDICAO));
  const dias = condicao ? lerCondicao(condicao) : null;
  if (dias) linhas.push(`${PREFIXO_CONDICAO} ${textoCondicao(dias)}${forma ? ' – ' + forma : ''}`);
  return linhas.join('\n').replace(/^\n+/, '');
}

// Formas de pagamento ativas do Bling (cache de 6 horas em app_config).
export async function formasPagamento(env, db, fetchImpl = fetch) {
  const c = (await db.query(`SELECT valor, atualizado_em FROM app_config WHERE chave = 'formas_pagamento'`)).rows[0];
  if (c && Date.now() - new Date(c.atualizado_em).getTime() < 6 * 3600e3 && Array.isArray(c.valor)) return c.valor;
  const token = await tokenValido(env, db, fetchImpl);
  const lista = [];
  for (let pagina = 1; pagina <= 5; pagina++) {
    const j = await blingGet(token, `/formas-pagamentos?pagina=${pagina}&limite=100`, fetchImpl);
    const d = (j && j.data) || [];
    lista.push(...d);
    if (d.length < 100) break;
  }
  const formas = lista.filter((f) => f.situacao == null || +f.situacao === 1).map((f) => ({ id: +f.id, nome: f.descricao || f.nome || String(f.id) }))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  await db.query(`INSERT INTO app_config (chave, valor, atualizado_por) VALUES ('formas_pagamento', $1, 'sistema')
                  ON CONFLICT (chave) DO UPDATE SET valor = $1, atualizado_em = now()`, [JSON.stringify(formas)]);
  return formas;
}

// Vendedores do Bling (cache de 6 horas em app_config): [{ id, nome }].
export async function vendedores(env, db, fetchImpl = fetch) {
  const c = (await db.query(`SELECT valor, atualizado_em FROM app_config WHERE chave = 'vendedores'`)).rows[0];
  if (c && Date.now() - new Date(c.atualizado_em).getTime() < 6 * 3600e3 && Array.isArray(c.valor)) return c.valor;
  const token = await tokenValido(env, db, fetchImpl);
  const lista = [];
  for (let pagina = 1; pagina <= 5; pagina++) {
    const j = await blingGet(token, `/vendedores?pagina=${pagina}&limite=100`, fetchImpl);
    const d = (j && j.data) || [];
    lista.push(...d);
    if (d.length < 100) break;
  }
  const vs = lista.filter((v) => { const s = (v.contato && v.contato.situacao) || v.situacao; return !s || s === 'A' || +s === 1; })
    .map((v) => ({ id: +v.id, nome: (v.contato && v.contato.nome) || v.nome || `Vendedor ${v.id}` }))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  await db.query(`INSERT INTO app_config (chave, valor, atualizado_por) VALUES ('vendedores', $1, 'sistema')
                  ON CONFLICT (chave) DO UPDATE SET valor = $1, atualizado_em = now()`, [JSON.stringify(vs)]);
  return vs;
}
