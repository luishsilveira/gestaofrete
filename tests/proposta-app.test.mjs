// Propostas montadas no app e gravadas no Bling (POST/PUT), contra um PostgreSQL local (via psql) e um Bling simulado.
// Requer o mesmo ambiente de tests/sync.test.mjs (Postgres na porta 5499, banco "gf" vazio, stub do módulo "pg").
import { psql } from './pgpsql.mjs';
import { cadastrarAdmins } from './usuarios.mjs';
import worker from '../src/index.js';
import { BLING, definirRitmoBling } from '../src/bling.js';
import { corpoNovo, impressao, diferencas, totaisLocal } from '../src/propostaApp.js';
definirRitmoBling({ intervalo: 0, esperasLimite: [1, 1] });

let ok = 0, fail = 0; const t = (n, c) => { c ? ok++ : fail++; console.log((c ? 'OK  ' : 'FALHA ') + n); };
const env = { BLING_CLIENT_ID: 'c', BLING_CLIENT_SECRET: 's', HYPERDRIVE: { connectionString: 'x' }, ASSETS: { fetch: async () => new Response('asset') } };
const ctx = { waitUntil: () => {} };
const api = async (path, method = 'GET', body, email = 'luis@x') => {
  const r = await worker.fetch(new Request('https://x.dev' + path, { method, body: body && JSON.stringify(body), headers: { 'cf-access-authenticated-user-email': email, 'content-type': 'application/json' } }), env, ctx);
  return { status: r.status, j: await r.json() };
};
await cadastrarAdmins(api, 'luis@x');
psql(`INSERT INTO bling_tokens (id, access_token, refresh_token, expira_em) VALUES (1,'TK','RF', now()+interval '5 hours');`);

// ---------- funções puras
const modelo = { id: 301, numero: 159504, vendedor: { id: 77 }, unidadeNegocio: { id: 5 }, garantia: 90, contato: { id: 3, nome: 'Modelo' },
  desconto: { valor: 10, unidade: 'REAL' }, transporte: { fretePorConta: 0, frete: 50, contato: { id: 1 }, pesoBruto: 3 },
  itens: [{ id: 1, produto: { id: 500 }, quantidade: 1, valor: 10, desconto: 0, aliquotaIPI: 3.25 }], observacaoInterna: 'segredo do modelo', total: 40 };
const loc = { contato_id: 9, itens: [{ produto_id: 501, codigo: 'SLAB', descricao: 'Slab', unidade: 'UN', quantidade: 2, valor: 100, desconto: 0 }],
  desconto: 15, frete: 80, transportador_id: 9988, observacoes: 'Validade 10 dias', observacao_interna: 'nota', data: '2026-12-15' };
const c = corpoNovo(modelo, loc, { extras: { 501: { aliquotaIPI: 6.5 } } });
t('novo: copia vendedor e unidade de negócio do modelo', c.vendedor.id === 77 && c.unidadeNegocio.id === 5 && c.garantia === 90);
t('novo: não leva id, número, total, cliente nem observação do modelo', !('id' in c) && !('numero' in c) && !('total' in c) && c.contato.id === 9 && c.observacaoInterna === 'nota');
t('novo: desconto no formato do modelo', c.desconto.valor === 15 && c.desconto.unidade === 'REAL');
t('novo: frete, transportador e modalidade', c.transporte.frete === 80 && c.transporte.contato.id === 9988 && c.transporte.fretePorConta === 0 && !('pesoBruto' in c.transporte));
t('novo: item com produto e IPI usado antes', c.itens.length === 1 && c.itens[0].produto.id === 501 && c.itens[0].aliquotaIPI === 6.5 && !('id' in c.itens[0]));
t('novo em teste: marca na observação interna', corpoNovo(modelo, loc, { teste: true }).observacaoInterna.startsWith('[TESTE'));
t('totais locais', totaisLocal(loc).produtos === 200 && totaisLocal(loc).total === 265);
t('impressão: diferença de frete', diferencas(impressao(c), impressao({ ...c, transporte: { ...c.transporte, frete: 81 } })).join() === 'frete');

// ---------- Bling simulado
const propostas = {
  301: modelo,
  302: { id: 302, numero: 159470, data: '2026-12-01', contato: { id: 4, nome: 'Cliente Antigo', numeroDocumento: '123' }, desconto: 0, total: 500, totalProdutos: 500,
    transporte: { frete: 0 }, itens: [{ id: 9, produto: { id: 500 }, codigo: 'X', quantidade: 5, valor: 100 }], observacoes: '', observacaoInterna: '' },
};
let proximo = 400; const chamadas = [];
globalThis.fetch = async (url, opt = {}) => {
  const u = String(url).replace(BLING.apiBase, '');
  const R = (s, j) => new Response(j === undefined ? null : JSON.stringify(j), { status: s, headers: { 'content-type': 'application/json' } });
  let m;
  if (u === '/propostas-comerciais' && opt.method === 'POST') {
    const b = JSON.parse(opt.body); chamadas.push({ m: 'POST', b });
    const id = ++proximo;
    propostas[id] = { ...structuredClone(b), id, numero: 160000 + id, total: 999,
      itens: b.itens.map((i, k) => ({ ...i, id: 7000 + k })) };
    return R(201, { data: { id } });
  }
  if ((m = u.match(/^\/propostas-comerciais\/(\d+)$/))) {
    if (opt.method === 'PUT') { const b = JSON.parse(opt.body); chamadas.push({ m: 'PUT', id: +m[1], b }); propostas[m[1]] = structuredClone(b); return R(204); }
    return propostas[m[1]] ? R(200, { data: structuredClone(propostas[m[1]]) }) : R(404, {});
  }
  if (u.startsWith('/contatos?')) return R(200, { data: [{ id: 9, nome: 'MAICON BEDIN', numeroDocumento: '111', situacao: 'A' }] });
  return R(404, {});
};
psql(`INSERT INTO propostas_bling (id, numero, data, dados) VALUES (301,'159504','2026-12-01', '${JSON.stringify(modelo).replace(/'/g, "''")}'), (302,'159470','2026-12-01', NULL) ON CONFLICT DO NOTHING;
      INSERT INTO produtos_bling (id, codigo, nome, unidade, preco) VALUES (501,'SLAB','Slab de teste','UN',100), (502,'OUTRO','Outro produto','UN',5) ON CONFLICT DO NOTHING;`);

// ---------- tela: busca e rascunho
let r = await api('/api/propostas-app/produtos?q=sla');
t('busca produto pelo código', r.status === 200 && r.j.produtos.length === 1 && r.j.produtos[0].codigo === 'SLAB');
r = await api('/api/propostas-app/clientes?q=maicon');
t('busca cliente no Bling', r.j.clientes[0].id === 9);
r = await api('/api/propostas-app', 'POST', { ...loc, cliente: 'MAICON BEDIN', transportadora: 'Braspress' });
const id = r.j.id;
t('salva rascunho', r.status === 200 && r.j.estado === 'rascunho' && r.j.total === 265 && r.j.itens.length === 1);
r = await api('/api/propostas-app', 'POST', { ...loc, itens: [{ produto_id: 501, quantidade: 0, valor: 1 }] });
t('recusa quantidade zero', r.status === 400);

// ---------- envio: modo desligado bloqueia
await api('/api/bling/envio-config', 'POST', { modo: 'desligado', numero_teste: '159504' });
r = await api(`/api/propostas-app/${id}/enviar`, 'POST', {});
t('modo desligado bloqueia', r.status === 409 && chamadas.length === 0);

// ---------- modo teste: cria com marca, usando o modelo
await api('/api/bling/envio-config', 'POST', { modo: 'teste', numero_teste: '159504', modelo_numero: '' });
r = await api(`/api/propostas-app/${id}/previa`);
t('prévia: criar, com aviso de teste', r.j.acao === 'criar' && !r.j.bloqueio && r.j.avisos.some((a) => a.includes('TESTE')));
r = await api(`/api/propostas-app/${id}/enviar`, 'POST', {});
const post = chamadas.find((x) => x.m === 'POST');
t('cria no Bling (POST)', r.status === 200 && r.j.ok && r.j.acao === 'criar' && post && post.b.vendedor.id === 77 && post.b.observacaoInterna.startsWith('[TESTE'));
t('guarda id, número e total do Bling', r.j.proposta.bling_id === 401 && r.j.proposta.bling_numero === '160401' && +r.j.proposta.bling_total === 999 && r.j.proposta.estado === 'sincronizada');
t('sem histórico do produto: IPI fica por conta do Bling', !('aliquotaIPI' in post.b.itens[0]));
t('itens recebem o id do item no Bling', r.j.proposta.itens[0].bling_item_id === 7000);

// ---------- alteração aqui → PUT
const p1 = r.j.proposta;
r = await api('/api/propostas-app', 'POST', { ...p1, frete: 95 });
t('alterar aqui marca pendente', r.j.estado === 'alterada_aqui');
r = await api(`/api/propostas-app/${id}/enviar`, 'POST', {});
const put = chamadas.filter((x) => x.m === 'PUT').pop();
t('altera no Bling (PUT) mantendo o item', r.j.ok && r.j.acao === 'alterar' && put.id === 401 && put.b.transporte.frete === 95 && put.b.itens[0].id === 7000);
t('marca de teste preservada', put.b.observacaoInterna.startsWith('[TESTE'));

// ---------- alteração no Bling detectada pela importação
const noBling = structuredClone(propostas[401]); noBling.transporte.frete = 120; noBling.observacoes = 'mudado no Bling';
propostas[401] = noBling;
psql(`INSERT INTO propostas_bling (id, numero, data, dados, atualizado_em) VALUES (401,'160401','2026-12-15','${JSON.stringify(noBling).replace(/'/g, "''")}', now() + interval '1 minute')
      ON CONFLICT (id) DO UPDATE SET dados = EXCLUDED.dados, atualizado_em = EXCLUDED.atualizado_em;`);
r = await api(`/api/propostas-app/${id}`);
t('detecta alteração no Bling e os campos', r.j.estado === 'alterada_bling' && r.j.campos.includes('frete') && r.j.campos.includes('observações'));
r = await api('/api/propostas-app?estado=alterada_bling');
t('filtro por situação', r.j.propostas.length === 1);
r = await api(`/api/propostas-app/${id}/trazer`, 'POST', {});
t('trazer do Bling atualiza aqui', r.status === 200 && +r.j.frete === 120 && r.j.observacoes === 'mudado no Bling' && r.j.estado === 'sincronizada');

// ---------- abrir proposta existente; modo teste não deixa alterar
r = await api('/api/propostas-app/abrir', 'POST', { numero: '159470' });
const id2 = r.j.id;
t('abre proposta do Bling aqui', r.status === 200 && r.j.criada_aqui === false && r.j.cliente === 'Cliente Antigo' && r.j.itens[0].quantidade === 5);
r = await api('/api/propostas-app/abrir', 'POST', { numero: '159470' });
t('abrir de novo devolve a mesma', r.j.id === id2);
await api('/api/propostas-app', 'POST', { ...r.j, frete: 10 });
r = await api(`/api/propostas-app/${id2}/enviar`, 'POST', {});
t('modo teste bloqueia alterar proposta não criada aqui', r.status === 409);
await api('/api/bling/envio-config', 'POST', { modo: 'ligado', numero_teste: '159504' });
r = await api(`/api/propostas-app/${id2}/enviar`, 'POST', {});
t('modo ligado altera', r.status === 200 && r.j.ok && propostas[302].transporte.frete === 10);

// ---------- exclusão e permissões
r = await api(`/api/propostas-app/${id}`, 'DELETE');
t('não exclui proposta enviada', r.status === 409);
r = await api('/api/propostas-app', 'POST', { ...loc });
const r3 = await api(`/api/propostas-app/${r.j.id}`, 'DELETE');
t('exclui rascunho', r3.status === 200);
const envios = psql(`SELECT count(*) FROM bling_envios WHERE observacao LIKE '%Gestão de Frete'`).trim();
t('envios registrados', +envios >= 3);

console.log(`\n${ok} ok, ${fail} falha(s)`);
process.exit(fail ? 1 : 0);
