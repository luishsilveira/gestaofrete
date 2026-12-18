// Gerar o pedido de venda no Bling a partir de uma proposta feita aqui (15/12/2026).
//
// A fonte é a proposta como está no Bling (itens com IPI, total, frete, transportador, observações): por isso a
// proposta precisa estar enviada e sem alterações pendentes aqui. Campos da empresa que a proposta não tem
// (loja, natureza de operação, categoria, forma de pagamento) vêm de um "pedido modelo" do Bling
// (Configurações → Envio para o Bling; em branco, o pedido de venda direta mais recente importado).
// O pedido leva "Proposta comercial nº X" nas observações internas e o par proposta + pedido fica gravado aqui:
// a tela Proposta → Pedido → Nota passa a mostrar a ligação como "confirmada".
// Modo do envio: desligado bloqueia; teste só gera pedido de proposta de teste (marca [TESTE]); ligado gera.
import { tokenValido, blingGet } from './bling.js';
import { configEnvio, lerPropostaBling, blingEscrever } from './propostaBling.js';
import { obter, itensDeBling } from './propostaApp.js';
import { lerCondicao, parcelas } from './pagamento.js';

export const SCHEMA_PEDIDO_APP = `
ALTER TABLE propostas_app ADD COLUMN IF NOT EXISTS pedido_id BIGINT;
ALTER TABLE propostas_app ADD COLUMN IF NOT EXISTS pedido_numero TEXT;
ALTER TABLE propostas_app ADD COLUMN IF NOT EXISTS pedido_total NUMERIC(14,2);
ALTER TABLE propostas_app ADD COLUMN IF NOT EXISTS pedido_em TIMESTAMPTZ;
ALTER TABLE propostas_app ADD COLUMN IF NOT EXISTS pedido_por TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS propostas_app_pedido_idx ON propostas_app (pedido_id) WHERE pedido_id IS NOT NULL;
`;

const r2 = (v) => Math.round(((+v || 0) + Number.EPSILON) * 100) / 100;
const erro = (msg, status = 400) => Object.assign(new Error(msg), { status });
const hojeSP = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const somaDias = (iso, n) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const MARCA_TESTE = '[TESTE Gestão de Frete — pode excluir]';
const idDe = (x) => (x && typeof x === 'object' ? +x.id || null : +x || null);
const valorDe = (d) => (d && typeof d === 'object' ? +d.valor || 0 : +d || 0);
const chaveTr = (tr) => (tr && 'transportador' in tr && !('contato' in tr) ? 'transportador' : 'contato');
// Endereço do cliente (cadastro do contato no Bling) e os campos que faltam para a nota fiscal.
const CAMPOS_END = [['endereco', 'Endereço'], ['numero', 'Número'], ['bairro', 'Bairro'], ['cep', 'CEP'], ['municipio', 'Cidade'], ['uf', 'UF']];
export function enderecoContato(c) {
  const e = (c && c.endereco) || {};
  const cands = [e.geral, e.entrega, e.cobranca, e].filter((x) => x && typeof x === 'object');
  const nota = (x) => CAMPOS_END.filter(([k]) => String(x[k] || '').replace(/\W/g, '')).length;
  const end = cands.sort((a, b) => nota(b) - nota(a))[0] || {};
  return { end, faltam: CAMPOS_END.filter(([k]) => !String(end[k] || '').replace(/\W/g, '')).map(([, n]) => n) };
}
export const marcaProposta = (numero) => `Proposta comercial nº ${numero} (Gestão de Frete)`;

// Pedido modelo: o configurado, ou o pedido de venda direta mais recente importado.
async function pedidoModelo(db, token, cfg, fetchImpl) {
  const n = String(cfg.pedido_modelo_numero || '').trim();
  const r = n
    ? await db.query('SELECT id FROM pedidos_bling WHERE numero = $1 ORDER BY id DESC LIMIT 1', [n])
    : await db.query(`SELECT id FROM pedidos_bling WHERE COALESCE(canal, 'Venda direta') = 'Venda direta' ORDER BY data DESC NULLS LAST, id DESC LIMIT 1`);
  if (!r.rows.length) throw erro(n ? `O pedido modelo nº ${n} não foi importado do Bling.` : 'Nenhum pedido de venda direta importado do Bling para servir de modelo. Informe o pedido modelo em Configurações → Envio para o Bling.', 409);
  const j = await blingGet(token, `/pedidos/vendas/${r.rows[0].id}`, fetchImpl);
  if (!j || !j.data) throw erro('Não foi possível ler o pedido modelo no Bling.', 502);
  return j.data;
}

// Monta o corpo do POST /pedidos/vendas a partir da proposta do Bling e do pedido modelo.
export function corpoPedido(prop, modelo, { data = hojeSP(), teste = false, condicao = null, formaId = null, cliente = null, itensLocais = [], totalEsperado = null } = {}) {
  const c = {};
  for (const k of ['loja', 'naturezaOperacao', 'categoria', 'unidadeNegocio']) if (modelo && modelo[k] != null && idDe(modelo[k])) c[k] = { id: idDe(modelo[k]) };
  const vend = idDe(prop.vendedor) || idDe(modelo && modelo.vendedor);
  if (vend) c.vendedor = { id: vend };
  c.data = data;
  c.contato = { id: idDe(prop.contato) };
  // dados do cliente no pedido (o Bling exige o endereço para emitir a nota) e etiqueta de entrega
  if (cliente) {
    if (cliente.nome) c.contato.nome = cliente.nome;
    if (cliente.tipo) c.contato.tipoPessoa = cliente.tipo;
    if (cliente.numeroDocumento) c.contato.numeroDocumento = cliente.numeroDocumento;
  }
  const mi = modelo && Array.isArray(modelo.itens) ? modelo.itens[0] : null;
  const formaDesc = (d, v) => (d && typeof d === 'object' ? { valor: r2(v), unidade: 'REAL' } : r2(v));
  const locs = itensDeBling(prop); // preço de lista e % de cada item
  c.itens = (prop.itens || []).map((i, k) => {
    const o = {};
    if (idDe(i.produto)) o.produto = { id: idDe(i.produto) };
    for (const k of ['codigo', 'descricao', 'unidade', 'aliquotaIPI', 'descricaoDetalhada']) if (i[k] != null && i[k] !== '') o[k] = i[k];
    // IPI do item: o informado na proposta daqui (a leitura da proposta no Bling pode não trazer a alíquota)
    const loc = itensLocais.find((x) => x.produto_id && +x.produto_id === idDe(i.produto)) || itensLocais[k];
    if (loc && loc.aliquota_ipi != null) o.aliquotaIPI = +loc.aliquota_ipi;
    o.quantidade = +i.quantidade;
    o.valor = locs[k] ? locs[k].valor : +i.valor;
    const pct = locs[k] ? locs[k].desconto : 0;
    if (pct || (mi && 'desconto' in mi)) o.desconto = mi && mi.desconto && typeof mi.desconto === 'object' ? { valor: pct, unidade: 'PERCENTUAL' } : pct;
    return o;
  });
  const dg = valorDe(prop.desconto);
  if (dg) c.desconto = formaDesc(modelo && modelo.desconto, dg);
  const tp = prop.transporte || {}, tm = (modelo && modelo.transporte) || {};
  c.transporte = {};
  const fpc = tp.fretePorConta ?? tm.fretePorConta;
  if (fpc != null) c.transporte.fretePorConta = fpc;
  c.transporte.frete = r2(tp.frete);
  const trp = tp[chaveTr(tp)], tid = idDe(trp), tnome = trp && typeof trp === 'object' ? trp.nome : null;
  if (tid || tnome) c.transporte[chaveTr(tm)] = { ...(tid ? { id: tid } : {}), ...(tnome ? { nome: tnome } : {}) };
  if (tp.quantidadeVolumes) c.transporte.quantidadeVolumes = tp.quantidadeVolumes;
  if (tp.pesoBruto) c.transporte.pesoBruto = tp.pesoBruto;
  if (tp.prazoEntrega) c.transporte.prazoEntrega = tp.prazoEntrega;
  if (cliente) {
    const { end } = enderecoContato(cliente);
    c.transporte.etiqueta = { nome: cliente.nome || '', endereco: end.endereco || '', numero: end.numero || '', complemento: end.complemento || '',
      municipio: end.municipio || '', uf: end.uf || '', cep: end.cep || '', bairro: end.bairro || '', nomePais: 'BRASIL' };
  }
  c.observacoes = String(prop.observacoes || '');
  const marca = marcaProposta(prop.numero);
  c.observacoesInternas = [teste ? MARCA_TESTE : null, String(prop.observacaoInterna || '').replace(MARCA_TESTE, '').trim() || null, marca].filter(Boolean).join('\n');
  // parcelas: pela condição de pagamento da proposta (feita aqui); sem condição, uma parcela no prazo e na forma do pedido modelo
  const pm = modelo && Array.isArray(modelo.parcelas) && modelo.parcelas[0];
  const dias = condicao ? lerCondicao(condicao) : null;
  // total das parcelas: o da proposta no Bling; se ele não bater com o total calculado aqui (ex.: Bling sem o IPI), o daqui
  const totalPed = totalEsperado != null && Math.abs(+totalEsperado - (+prop.total || 0)) > 0.05 ? +totalEsperado : +prop.total;
  if (dias && totalPed > 0) {
    c.parcelas = parcelas(dias, totalPed, data, formaId || idDe(pm && pm.formaPagamento));
  } else if (pm && totalPed > 0) {
    const dias = pm.dataVencimento && modelo.data ? Math.max(0, Math.round((Date.parse(pm.dataVencimento) - Date.parse(modelo.data)) / 864e5)) : 0;
    const par = { dataVencimento: somaDias(data, dias), valor: r2(totalPed) };
    if (idDe(pm.formaPagamento)) par.formaPagamento = { id: idDe(pm.formaPagamento) };
    c.parcelas = [par];
  }
  return c;
}

function conferirModo(cfg, p, prop) {
  if (cfg.modo === 'desligado') throw erro('O envio para o Bling está desligado (Configurações → Envio para o Bling).', 409);
  const ehTeste = String(prop.observacaoInterna || '').startsWith(MARCA_TESTE) || String(prop.numero) === String(cfg.numero_teste);
  if (cfg.modo === 'teste' && !ehTeste) throw erro('Modo de teste: só a proposta de teste (ou uma criada aqui com a marca [TESTE]) pode gerar pedido. O administrador libera em Configurações → Envio para o Bling.', 409);
  return ehTeste && cfg.modo === 'teste';
}

async function preparar(env, db, id, fetchImpl) {
  const p = await obter(db, id);
  if (p.pedido_id) throw erro(`Esta proposta já gerou o pedido nº ${p.pedido_numero} no Bling.`, 409);
  if (!p.bling_id) throw erro('Envie a proposta ao Bling antes de gerar o pedido.', 409);
  if (p.estado === 'alterada_aqui') throw erro('A proposta tem alterações aqui que não foram enviadas ao Bling. Envie (ou traga a versão do Bling) antes de gerar o pedido.', 409);
  const token = await tokenValido(env, db, fetchImpl);
  const prop = await lerPropostaBling(token, p.bling_id, fetchImpl);
  const cfg = await configEnvio(db);
  const avisos = [];
  if (p.estado === 'alterada_bling') avisos.push('A proposta foi alterada no Bling: o pedido sai com a versão atual do Bling.');
  if (!(+prop.transporte?.frete > 0)) avisos.push('A proposta não tem frete.');
  const sit = String(prop.situacao && typeof prop.situacao === 'object' ? prop.situacao.nome || prop.situacao.id : prop.situacao || '');
  if (sit && /recus|cancel/i.test(sit)) avisos.push(`A proposta está com a situação "${sit}" no Bling.`);
  // o pedido precisa do endereço completo do cliente (sem ele o Bling não emite a nota)
  const cj = await blingGet(token, `/contatos/${idDe(prop.contato)}`, fetchImpl).catch(() => null);
  const cliente = (cj && cj.data) || null;
  let pendenciaCliente = null;
  if (!cliente) pendenciaCliente = 'Não foi possível ler o cadastro do cliente no Bling.';
  else {
    const { faltam } = enderecoContato(cliente);
    if (faltam.length) pendenciaCliente = `O cadastro do cliente ${cliente.nome || ''} (código ${cliente.id}) no Bling está sem: ${faltam.join(', ')}. Complete o cadastro no Bling (Cadastros → Contatos) e gere o pedido de novo — sem endereço o Bling não emite a nota fiscal.`;
  }
  if (cliente && !String(cliente.numeroDocumento || '').replace(/\D/g, '')) avisos.push(`O cliente ${cliente.nome || ''} não tem CPF/CNPJ no Bling: o pedido pode ser gerado, mas a NF-e exige o documento do destinatário. Complete o cadastro no Bling antes de faturar.`);
  return { p, prop, cfg, token, avisos, cliente, pendenciaCliente };
}

export async function previaPedido(env, db, id, fetchImpl = fetch) {
  const { p, prop, cfg, token, avisos, cliente, pendenciaCliente } = await preparar(env, db, id, fetchImpl);
  let bloqueio = null, teste = false;
  try { teste = conferirModo(cfg, p, prop); } catch (e) { bloqueio = e.message; }
  if (!bloqueio) bloqueio = pendenciaCliente;
  let corpo = null, modelo = null;
  if (!bloqueio) {
    try { modelo = await pedidoModelo(db, token, cfg, fetchImpl); corpo = corpoPedido(prop, modelo, { teste, condicao: p.condicao_pagamento, formaId: p.forma_pagamento_id, cliente, itensLocais: p.itens || [], totalEsperado: p.total }); }
    catch (e) { bloqueio = e.message; }
  }
  if (prop.total != null && Math.abs(+prop.total - +p.total) > 0.05) avisos.push(`O total da proposta no Bling (${(+prop.total).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}) é diferente do calculado aqui com o IPI (${(+p.total).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}): o pedido vai com o IPI de cada item e as parcelas pelo total daqui.`);
  if (corpo && !corpo.parcelas) avisos.push('O pedido modelo não tem parcelas: o pedido sai sem forma de pagamento (complete no Bling).');
  return {
    proposta: { id: p.id, bling_id: p.bling_id, numero: String(prop.numero ?? p.bling_numero), cliente: (prop.contato && prop.contato.nome) || p.cliente, total: prop.total ?? null },
    modelo: modelo ? { id: modelo.id, numero: String(modelo.numero ?? '') } : null,
    resumo: corpo ? { itens: corpo.itens.length, frete: corpo.transporte.frete, parcelas: corpo.parcelas || [], observacoesInternas: corpo.observacoesInternas, teste } : null,
    avisos, bloqueio, modo: cfg,
  };
}

export async function gerarPedido(env, db, id, usuario, fetchImpl = fetch) {
  const { p, prop, cfg, token, cliente, pendenciaCliente } = await preparar(env, db, id, fetchImpl);
  const teste = conferirModo(cfg, p, prop);
  if (pendenciaCliente) throw erro(pendenciaCliente, 409);
  const modelo = await pedidoModelo(db, token, cfg, fetchImpl);
  const corpo = corpoPedido(prop, modelo, { teste, condicao: p.condicao_pagamento, formaId: p.forma_pagamento_id, cliente, itensLocais: p.itens || [], totalEsperado: p.total });
  const reg = (ok, msg, pedidoNum, conf) => db.query(
    `INSERT INTO bling_envios (usuario, proposta_id, proposta_numero, transportadora, valor_enviado, observacao, ok, erro, conferencia)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [usuario, p.bling_id, String(prop.numero ?? p.bling_numero), p.transportadora, corpo.transporte.frete,
      `Geração do pedido${pedidoNum ? ' nº ' + pedidoNum : ''} a partir da proposta nº ${p.id} do Gestão de Frete`, ok, msg, conf ? JSON.stringify(conf) : null]).catch(() => null);
  // trava contra clique duplo: reserva a proposta antes de chamar o Bling
  const trava = await db.query(`UPDATE propostas_app SET pedido_em = now(), pedido_por = $2 WHERE id = $1 AND pedido_id IS NULL
                                   AND (pedido_em IS NULL OR pedido_em < now() - interval '2 minutes') RETURNING id`, [id, usuario]);
  if (!trava.rows.length) throw erro('O pedido desta proposta já está sendo gerado. Aguarde e atualize a tela.', 409);
  let pedidoId;
  try {
    const j = await blingEscrever(token, 'POST', '/pedidos/vendas', corpo, fetchImpl, 'a criação do pedido');
    pedidoId = idDe(j && j.data);
    if (!pedidoId) throw erro('O Bling não devolveu o código do pedido criado.', 502);
  } catch (e) {
    await db.query('UPDATE propostas_app SET pedido_em = NULL, pedido_por = NULL WHERE id = $1', [id]);
    await reg(false, e.message, null, null);
    throw e;
  }
  const lido = await blingGet(token, `/pedidos/vendas/${pedidoId}`, fetchImpl).catch(() => null);
  const ped = (lido && lido.data) || { id: pedidoId };
  const conf = {
    itens: Array.isArray(ped.itens) ? ped.itens.length === corpo.itens.length : null,
    frete: ped.transporte ? Math.abs((+ped.transporte.frete || 0) - corpo.transporte.frete) < 0.005 : null,
    total_proposta: prop.total ?? null, total_aqui: p.total ?? null, total_pedido: ped.total ?? null,
  };
  conf.total = conf.total_pedido != null ? [conf.total_proposta, conf.total_aqui].some((t) => t != null && Math.abs(conf.total_pedido - t) < 0.02) : null;
  const ok = conf.itens !== false && conf.frete !== false && conf.total !== false;
  await db.query('UPDATE propostas_app SET pedido_id = $2, pedido_numero = $3, pedido_total = $4, pedido_em = now(), pedido_por = $5 WHERE id = $1',
    [id, pedidoId, ped.numero != null ? String(ped.numero) : null, ped.total != null ? r2(ped.total) : null, usuario]);
  await reg(ok, ok ? null : 'Pedido criado, mas diferente da proposta (ver conferência).', ped.numero, conf);
  return { ok, conferencia: conf, pedido: { id: pedidoId, numero: ped.numero != null ? String(ped.numero) : null, total: ped.total ?? null }, proposta: await obter(db, id) };
}

// Confere se o pedido gerado ainda existe no Bling. Se foi apagado lá, desfaz o vínculo:
// a proposta volta a poder ser alterada e gerar um pedido novo (e o pedido sai da lista importada).
export async function verificarPedido(env, db, id, usuario, fetchImpl = fetch) {
  const p = await obter(db, id);
  if (!p.pedido_id) return { removido: false, proposta: p };
  const token = await tokenValido(env, db, fetchImpl);
  const j = await blingGet(token, `/pedidos/vendas/${p.pedido_id}`, fetchImpl);
  if (j && j.data) {
    const ped = j.data, num = ped.numero != null ? String(ped.numero) : p.pedido_numero, tot = ped.total != null ? r2(ped.total) : p.pedido_total;
    if (num !== p.pedido_numero || +tot !== +p.pedido_total) await db.query('UPDATE propostas_app SET pedido_numero = $2, pedido_total = $3 WHERE id = $1', [id, num, tot]);
    return { removido: false, proposta: await obter(db, id) };
  }
  await db.query('UPDATE propostas_app SET pedido_id = NULL, pedido_numero = NULL, pedido_total = NULL, pedido_em = NULL, pedido_por = NULL WHERE id = $1 AND pedido_id = $2', [id, p.pedido_id]);
  await db.query('DELETE FROM pedidos_bling WHERE id = $1', [p.pedido_id]).catch(() => null);
  await db.query(`INSERT INTO bling_envios (usuario, proposta_id, proposta_numero, observacao, ok) VALUES ($1,$2,$3,$4,true)`,
    [usuario, p.bling_id, p.bling_numero, `Pedido nº ${p.pedido_numero || p.pedido_id} não existe mais no Bling: vínculo com a proposta nº ${p.id} desfeito`]).catch(() => null);
  return { removido: true, pedido_numero: p.pedido_numero, proposta: await obter(db, id) };
}
