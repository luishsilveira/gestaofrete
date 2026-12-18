// Propostas montadas no app e gravadas no Bling (POST/PUT), contra um PostgreSQL local (via psql) e um Bling simulado.
// Requer o mesmo ambiente de tests/sync.test.mjs (Postgres na porta 5499, banco "gf" vazio, stub do módulo "pg").
import { psql } from './pgpsql.mjs';
import { cadastrarAdmins } from './usuarios.mjs';
import worker from '../src/index.js';
import { BLING, definirRitmoBling } from '../src/bling.js';
import { corpoNovo, impressao, diferencas, totaisLocal, itensDeBling } from '../src/propostaApp.js';
import { lerCondicao, parcelas, juntarCondicao } from '../src/pagamento.js';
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
const contatosNovos = [];
let blingLiquido = false, blingSemIPI = false;
const contatosCad = { 9: { id: 9, nome: 'MAICON BEDIN', tipo: 'F', numeroDocumento: '25521630848',
  endereco: { geral: { endereco: 'Rua A', numero: '10', complemento: '', bairro: 'Centro', cep: '01310-100', municipio: 'São Paulo', uf: 'SP' } } } };
let proximoPed = 900, recusarPedido = false, totalPedido = null;
const pedidos = { 800: { id: 800, numero: 4000, data: '2026-12-01', loja: { id: 0 }, naturezaOperacao: { id: 33 }, categoria: { id: 44 }, vendedor: { id: 78 },
  desconto: { valor: 0, unidade: 'REAL' }, transporte: { fretePorConta: 0, contato: { id: 1 } }, itens: [{ id: 1, produto: { id: 500 }, quantidade: 1, valor: 1, desconto: 0 }],
  parcelas: [{ dataVencimento: '2026-12-29', valor: 1, formaPagamento: { id: 66 } }], total: 1 } };
globalThis.fetch = async (url, opt = {}) => {
  const u = String(url).replace(BLING.apiBase, '');
  const R = (s, j) => new Response(j === undefined ? null : JSON.stringify(j), { status: s, headers: { 'content-type': 'application/json' } });
  let m;
  if (u === '/propostas-comerciais' && opt.method === 'POST') {
    const b = JSON.parse(opt.body); chamadas.push({ m: 'POST', b });
    const id = ++proximo;
    propostas[id] = { ...structuredClone(b), id, numero: 160000 + id, total: 999,
      itens: b.itens.map((i, k) => { const { descricao, ...resto } = i; return { ...resto, id: 7000 + k }; }) };
    if (blingSemIPI) propostas[id].itens = propostas[id].itens.map(({ aliquotaIPI, ...x }) => x); // a leitura não traz a alíquota
    if (blingLiquido) { // como o Bling real: devolve o preço já com o desconto e o total de produtos
      propostas[id].itens = propostas[id].itens.map((i) => ({ ...i, valor: Math.round(i.valor * (1 - (+i.desconto || 0) / 100) * 1e10) / 1e10 }));
      propostas[id].totalProdutos = Math.round(propostas[id].itens.reduce((t, i) => t + i.quantidade * i.valor, 0) * 100) / 100;
    }
    return R(201, { data: { id } });
  }
  if ((m = u.match(/^\/propostas-comerciais\/(\d+)$/))) {
    if (opt.method === 'PUT') { const b = JSON.parse(opt.body); chamadas.push({ m: 'PUT', id: +m[1], b }); propostas[m[1]] = structuredClone(b); return R(204); }
    return propostas[m[1]] ? R(200, { data: structuredClone(propostas[m[1]]) }) : R(404, {});
  }
  if (u === '/pedidos/vendas' && opt.method === 'POST') {
    const b = JSON.parse(opt.body); chamadas.push({ m: 'POSTPED', b });
    if (recusarPedido) return R(400, { error: { description: 'Não foi possível salvar o pedido', fields: [{ element: 'parcelas', msg: 'Soma das parcelas difere do total' }] } });
    const id = ++proximoPed; pedidos[id] = { ...structuredClone(b), id, numero: 5000 + id, total: totalPedido ?? 999 }; return R(201, { data: { id } });
  }
  if ((m = u.match(/^\/pedidos\/vendas\/(\d+)$/))) return pedidos[m[1]] ? R(200, { data: structuredClone(pedidos[m[1]]) }) : R(404, {});
  if (u.startsWith('/vendedores')) return R(200, { data: [{ id: 77, contato: { id: 1, nome: 'Lisiane Bueno', situacao: 'A' } }, { id: 78, contato: { id: 2, nome: 'Antigo', situacao: 'I' } }, { id: 79, contato: { id: 3, nome: 'Bruno' } }] });
  if (u.startsWith('/formas-pagamentos')) return R(200, { data: [{ id: 66, descricao: 'Boleto', situacao: 1 }, { id: 67, descricao: 'PIX', situacao: 1 }, { id: 68, descricao: 'Velha', situacao: 0 }] });
  if ((m = u.match(/^\/contatos\/(\d+)$/)) && contatosCad[m[1]]) return R(200, { data: contatosCad[m[1]] });
  if (u.startsWith('https://brasilapi.com.br/api/cnpj/v1/')) return R(200, { razao_social: 'PLASTICOS EXEMPLO LTDA', nome_fantasia: 'EXEMPLO', cep: '95700000', descricao_tipo_de_logradouro: 'RUA', logradouro: 'DAS FLORES', numero: '100', bairro: 'CENTRO', municipio: 'BENTO GONCALVES', uf: 'RS', ddd_telefone_1: '5430000000' });
  if (u === '/contatos' && opt.method === 'POST') { const b = JSON.parse(opt.body); chamadas.push({ m: 'POSTCLI', b }); contatosNovos.push({ id: 7777, ...b }); return R(201, { data: { id: 7777 } }); }
  if (u.startsWith('/contatos?') && contatosNovos.some((c) => u.includes(c.numeroDocumento))) { const c = contatosNovos.find((x) => u.includes(x.numeroDocumento)); return R(200, { data: [{ id: c.id, nome: c.nome, numeroDocumento: c.numeroDocumento }] }); }
  if (u.startsWith('/contatos?') && /pesquisa=Valdir/.test(u)) return R(200, { data: [] });
  if (u.startsWith('/contatos?') && /pesquisa=accorsi/.test(u)) return R(200, { data: [{ id: 555, nome: 'VALDIR J. ACCORSI', numeroDocumento: '' }, { id: 556, nome: 'MARIA ACCORSI' }] });
  if (u.startsWith('/contatos?') && /pesquisa=210241/.test(u)) return R(200, { data: [{ id: 555, nome: 'VALDIR J. ACCORSI', numeroDocumento: '' }] });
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
r = await api('/api/propostas-app', 'POST', { ...p1, frete_original: 95 });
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
await api('/api/propostas-app', 'POST', { ...r.j, frete_original: 10 });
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

// ---------- acréscimo: padrão e por cliente
r = await api('/api/acrescimo', 'POST', { pct_padrao: '10' });
t('salva % padrão', r.status === 200 && r.j.pct_padrao === 10);
r = await api('/api/acrescimo', 'POST', { pct_padrao: '-1' });
t('recusa % negativo', r.status === 400);
r = await api('/api/propostas-app', 'POST', { ...loc, frete_original: 200 });
const id4 = r.j.id;
t('padrão: cobrado = original + 10%', +r.j.frete_original === 200 && +r.j.frete === 220 && +r.j.acrescimo_pct === 10 && r.j.acrescimo_origem === 'padrao');
r = await api('/api/acrescimo/cliente', 'POST', { contato_id: 9, cliente: 'MAICON BEDIN', pct: '0' });
t('cliente com 0% na relação', r.status === 200 && r.j.clientes.length === 1 && r.j.clientes[0].pct === 0);
r = await api('/api/acrescimo/cliente?contato_id=9');
t('% do cliente', r.j.pct === 0 && r.j.origem === 'cliente');
r = await api('/api/propostas-app', 'POST', { ...(await api(`/api/propostas-app/${id4}`)).j });
t('cliente 0%: cobrado igual ao original', +r.j.frete === 200 && +r.j.frete_original === 200 && r.j.acrescimo_origem === 'cliente');
await api('/api/acrescimo/cliente', 'POST', { contato_id: 9, pct: '5,5' });
r = await api('/api/propostas-app', 'POST', { ...r.j });
t('cliente 5,5%', +r.j.frete === 211 && +r.j.acrescimo_pct === 5.5);
await api('/api/acrescimo/cliente?contato_id=9', 'DELETE');
r = await api('/api/propostas-app', 'POST', { ...r.j });
t('fora da relação volta ao padrão', +r.j.frete === 220 && r.j.acrescimo_origem === 'padrao');

// ---------- cotação dentro da proposta, escolha e negociação
psql(`INSERT INTO transportadoras_cadastro (nome, bling_contato_id) VALUES ('Braspress', 9988) ON CONFLICT (nome) DO UPDATE SET bling_contato_id = 9988;`);
const corpoCot = { cep: '01310-100', cidade: 'São Paulo', uf: 'SP', peso_real: 4.7, valor_nf: 230, volumes: 1,
  resultados: [{ transportadora: 'Braspress', total: 150, prazo: '5', fonte_valor: 'online', cotacao_online: '777' }, { transportadora: 'TJB', total: 170, prazo: '7' }],
  sem_cotacao: [{ transportadora: 'Bento', motivo: 'não atende' }] };
r = await api(`/api/propostas-app/${id4}/cotacao`, 'POST', corpoCot);
const cot1 = r.j.id;
t('cotação gravada na proposta', r.status === 201 && cot1 > 0);
r = await api(`/api/propostas-app/${id4}/cotacoes`);
t('histórico de cotações', r.j.cotacoes.length === 1 && r.j.cotacoes[0].melhor_transportadora === 'Braspress');
let pr = (await api(`/api/propostas-app/${id4}`)).j;
r = await api('/api/propostas-app', 'POST', { ...pr, cotacao_id: cot1, transportadora: 'Braspress', frete_original: 150, transportador_id: null, prazo: null, cotacao_online: null });
t('escolhe a transportadora da cotação', +r.j.frete_original === 150 && +r.j.frete === 165 && +r.j.frete_cotado === 150 && r.j.prazo === '5' && r.j.cotacao_online === '777' && +r.j.transportador_id === 9988 && r.j.n_cotacoes === 1);
t('cotação marca a escolhida', psql(`SELECT transportadora_escolhida||'/'||valor_escolhido FROM cotacoes WHERE id=${cot1}`).trim() === 'Braspress/150.00');
r = await api('/api/propostas-app', 'POST', { ...r.j, frete_original: 130 });
t('valor negociado: cobrado sobre o negociado', +r.j.frete_original === 130 && +r.j.frete === 143 && +r.j.frete_cotado === 150);
t('negociação vira valor manual (Divergências)', psql(`SELECT valor_calculado||'/'||valor_manual||'/'||motivo FROM cotacao_valores_manuais WHERE cotacao_id=${cot1}`).trim() === '150.00/130.00/Desconto ou negociação');
await api('/api/propostas-app', 'POST', { ...r.j });
t('salvar de novo não duplica o valor manual', +psql(`SELECT count(*) FROM cotacao_valores_manuais WHERE cotacao_id=${cot1}`).trim() === 1);
r = await api(`/api/propostas-app/${id4}/cotacoes`);
t('histórico mostra a escolha e o negociado', r.j.cotacoes[0].transportadora_escolhida === 'Braspress' && r.j.cotacoes[0].manuais.length === 1);
r = await api(`/api/propostas-app/${id}/cotacao`, 'POST', { resultados: [] });
t('cotação vazia recusada', r.status === 400);
r = await api(`/api/propostas-app/${id}`); const outra = r.j;
r = await api('/api/propostas-app', 'POST', { ...outra, cotacao_id: cot1, transportadora: 'Braspress' });
t('não usa cotação de outra proposta', r.status === 400);

// envio leva o custo original no bloco e a linha compacta
r = await api(`/api/propostas-app/${id4}/enviar`, 'POST', {});
const post2 = chamadas.filter((x) => x.m === 'POST').pop();
t('envio: frete cobrado e bloco com o custo', r.status === 200 && post2.b.transporte.frete === 143 && post2.b.observacaoInterna.includes('Transportadora: Braspress') && post2.b.observacaoInterna.includes('R$ 130,00'));
t('envio: linha compacta nas observações', post2.b.observacoes.split('\n').includes('777/13000.5') && r.j.proposta.observacoes.includes('777/13000.5'));
t('envio registra custo e %', psql(`SELECT valor_custo||'/'||acrescimo_pct||'/'||valor_enviado FROM bling_envios ORDER BY id DESC LIMIT 1`).trim() === '130.00/10.000/143.00');
r = await api('/api/propostas-app', 'POST', { ...r.j.proposta, frete_original: 125 });
r = await api(`/api/propostas-app/${id4}/enviar`, 'POST', {});
const put2 = chamadas.filter((x) => x.m === 'PUT').pop();
t('reenvio troca a linha compacta', put2.b.observacoes.split('\n').filter((l) => l.startsWith('777/')).join() === '777/12500.5' && (put2.b.observacaoInterna.match(/Frete cotado/g) || []).length === 1);

// ---------- gerar pedido
psql(`INSERT INTO pedidos_bling (id, numero, data, canal) VALUES (800, '4000', '2026-12-01', 'Venda direta') ON CONFLICT DO NOTHING;`);
await api('/api/bling/envio-config', 'POST', { modo: 'teste', numero_teste: '159504' });
r = await api(`/api/propostas-app/${id}/pedidoprevia`);
let pid = (await api('/api/propostas-app', 'POST', { ...loc, frete_original: 50 })).j.id;
r = await api(`/api/propostas-app/${pid}/pedidoprevia`);
t('pedido: exige proposta enviada', r.status === 409 && r.j.erro.includes('Envie a proposta'));
await api(`/api/propostas-app/${pid}/enviar`, 'POST', {});
r = await api(`/api/propostas-app/${pid}/pedidoprevia`);
t('prévia do pedido (modo teste, proposta de teste)', r.status === 200 && !r.j.bloqueio && r.j.resumo.teste && r.j.modelo.numero === '4000' && r.j.resumo.parcelas.length === 1);
const blingPid = (await api(`/api/propostas-app/${pid}`)).j.bling_id;
recusarPedido = true;
r = await api(`/api/propostas-app/${pid}/pedido`, 'POST', {});
t('pedido recusado mostra o campo e libera nova tentativa', r.status === 400 && r.j.erro.includes('parcelas') && !(await api(`/api/propostas-app/${pid}`)).j.pedido_em);
recusarPedido = false; propostas[blingPid].total = (await api(`/api/propostas-app/${pid}`)).j.total; totalPedido = propostas[blingPid].total; // Bling real: total = o calculado aqui
r = await api(`/api/propostas-app/${pid}/pedido`, 'POST', {});
const pp = chamadas.filter((x) => x.m === 'POSTPED').pop().b;
t('gera o pedido', r.status === 200 && r.j.ok && r.j.pedido.numero === String(5000 + proximoPed) && r.j.proposta.pedido_numero === r.j.pedido.numero);
t('pedido: cliente, itens com IPI, frete e transportador da proposta', pp.contato.id === 9 && pp.itens.length === 1 && pp.itens[0].produto.id === 501 && pp.transporte.frete === propostas[blingPid].transporte.frete && pp.transporte.contato.id === 9988);
t('pedido: campos da empresa do modelo (loja 0 = sem loja)', pp.naturezaOperacao.id === 33 && pp.categoria.id === 44 && pp.vendedor.id === 77 && !('loja' in pp));
t('pedido: parcela com o total e a forma do modelo (prazo 28 dias)', pp.parcelas[0].valor === propostas[blingPid].total && pp.parcelas[0].formaPagamento.id === 66 && (Date.parse(pp.parcelas[0].dataVencimento) - Date.parse(pp.data)) / 864e5 === 28);
t('pedido: marca da proposta e de teste nas observações internas', pp.observacoesInternas.includes(`Proposta comercial nº ${propostas[blingPid].numero}`) && pp.observacoesInternas.startsWith('[TESTE'));
r = await api(`/api/propostas-app/${pid}/pedido`, 'POST', {});
t('não gera pedido duas vezes', r.status === 409 && r.j.erro.includes('já gerou'));
r = await api('/api/propostas-app', 'POST', { ...(await api(`/api/propostas-app/${pid}`)).j, frete_original: 1 });
t('proposta com pedido não pode mais ser alterada', r.status === 409);
r = await api(`/api/propostas-app/${id2}/pedidoprevia`);
t('modo teste bloqueia pedido de proposta real', r.status === 200 && r.j.bloqueio && r.j.bloqueio.includes('Modo de teste'));
// ligação exata na tela Proposta → Pedido → Nota
psql(`INSERT INTO propostas_bling (id, numero, data, documento, valor_produtos) VALUES (${blingPid}, '${propostas[blingPid].numero}', '2026-12-15', NULL, 200) ON CONFLICT (id) DO NOTHING;
      INSERT INTO pedidos_bling (id, numero, data, dados) VALUES (${proximoPed}, '${5000 + proximoPed}', '2026-12-15', '{}') ON CONFLICT DO NOTHING;`);
r = await api(`/api/bling/cadeia/lista?busca=${propostas[blingPid].numero}`);
t('Proposta → Pedido → Nota: ligação confirmada pelo par gravado', r.status === 200 && r.j.linhas[0].pedido && r.j.linhas[0].pedido.numero === String(5000 + proximoPed) && r.j.linhas[0].ligacao === 'confirmada');

// ---------- acréscimo ajustado na proposta e transportadora pelo código do Bling
await api('/api/bling/envio-config', 'POST', { modo: 'teste', numero_teste: '159504' });
r = await api('/api/propostas-app', 'POST', { ...loc, frete_original: 100, transportadora: 'Braspress' });
const id5 = r.j.id;
t('padrão sem ajuste', +r.j.frete === 110 && r.j.acrescimo_origem === 'padrao' && +r.j.transportador_id === 9988);
r = await api('/api/propostas-app', 'POST', { ...r.j, acrescimo_origem: 'manual', acrescimo_pct: '15,5' });
t('acréscimo ajustado recalcula o cobrado', +r.j.frete === 115.5 && +r.j.acrescimo_pct === 15.5 && r.j.acrescimo_origem === 'manual');
r = await api('/api/propostas-app', 'POST', { ...r.j, frete_original: 200 });
t('ajuste mantido ao mudar o original', +r.j.frete === 231 && r.j.acrescimo_origem === 'manual');
r = await api('/api/propostas-app', 'POST', { ...r.j, acrescimo_origem: 'manual', acrescimo_pct: '0' });
t('ajuste 0%: cobrado = original', +r.j.frete === 200);
r = await api('/api/propostas-app', 'POST', { ...r.j, acrescimo_origem: 'padrao' });
t('voltar à regra', +r.j.frete === 220 && r.j.acrescimo_origem === 'padrao');
r = await api('/api/propostas-app', 'POST', { ...r.j, acrescimo_origem: 'manual', acrescimo_pct: '600' });
t('recusa acréscimo fora de 0–500', r.status === 400);
r = await api('/api/propostas-app', 'POST', { ...loc, transportadora: null, transportador_id: 9988 });
t('transportadora pelo código do Bling', r.j.transportadora === 'Braspress');
r = await api('/api/propostas-app/transportadoras');
t('lista de transportadoras do cadastro', r.j.transportadoras.some((x) => x.nome === 'Braspress' && x.tem_bling));

// ---------- condição de pagamento
t('lê condições', JSON.stringify(lerCondicao('30/60/90')) === '[30,60,90]' && JSON.stringify(lerCondicao('à vista')) === '[0]' && JSON.stringify(lerCondicao('28 dias')) === '[28]' && lerCondicao('') === null);
let errC = null; try { lerCondicao('60/30'); } catch (e) { errC = e.message; }
t('recusa dias fora de ordem', errC && errC.includes('crescentes'));
const pc = parcelas([30, 60, 90], 100, '2026-12-16', 66);
t('parcelas: divide e põe a diferença na última', pc.length === 3 && pc[0].valor === 33.33 && pc[2].valor === 33.34 && pc[0].dataVencimento === '2027-01-15' && pc[2].formaPagamento.id === 66);
t('linha nas observações troca a anterior', juntarCondicao('Validade 10 dias\nCondição de pagamento: à vista', '30/60', 'Boleto') === 'Validade 10 dias\nCondição de pagamento: 30/60 dias – Boleto');
r = await api('/api/propostas-app/formas-pagamento');
t('formas de pagamento ativas do Bling', r.status === 200 && r.j.formas.length === 2 && r.j.formas[0].nome === 'Boleto');
r = await api('/api/propostas-app', 'POST', { ...loc, frete_original: 50, forma_pagamento_id: 66, forma_pagamento: 'Boleto', condicao_pagamento: '30 60 90' });
const idc = r.j.id;
t('salva a condição normalizada', r.j.condicao_pagamento === '30/60/90 dias' && +r.j.forma_pagamento_id === 66);
r = await api('/api/propostas-app', 'POST', { ...r.j, condicao_pagamento: '90/30' });
t('condição inválida recusada', r.status === 400);
r = await api(`/api/propostas-app/${idc}/enviar`, 'POST', {});
const postC = chamadas.filter((x) => x.m === 'POST').pop().b;
t('proposta: condição nas observações', r.status === 200 && postC.observacoes.split('\n').includes('Condição de pagamento: 30/60/90 dias – Boleto'));
const blingC = (await api(`/api/propostas-app/${idc}`)).j.bling_id;
propostas[blingC].total = (await api(`/api/propostas-app/${idc}`)).j.total; totalPedido = propostas[blingC].total;
r = await api(`/api/propostas-app/${idc}/pedidoprevia`);
t('prévia do pedido com as 3 parcelas', r.status === 200 && r.j.resumo.parcelas.length === 3 && r.j.resumo.parcelas.every((x) => x.formaPagamento.id === 66));
r = await api(`/api/propostas-app/${idc}/pedido`, 'POST', {});
const ppc = chamadas.filter((x) => x.m === 'POSTPED').pop().b;
t('pedido com as parcelas da condição', r.status === 200 && ppc.parcelas.length === 3 && Math.abs(ppc.parcelas.reduce((a, x) => a + x.valor, 0) - propostas[blingC].total) < 0.005);

// ---------- observações já preenchidas na tela não duplicam no envio
r = await api('/api/propostas-app', 'POST', { ...loc, frete_original: 80, transportadora: 'Braspress', prazo: '4', cotacao_online: '555',
  observacoes: 'Validade 10 dias\n555/8000.4\nCondição de pagamento: à vista', observacao_interna: 'nota\n\n--- Frete cotado (Gestão de Frete) ---\nTransportadora: Braspress\n--- fim do frete cotado ---', condicao_pagamento: 'à vista' });
const idO = r.j.id;
r = await api(`/api/propostas-app/${idO}/enviar`, 'POST', {});
const pO = chamadas.filter((x) => x.m === 'POST').pop().b;
t('envio não duplica a linha compacta nem a condição', pO.observacoes === 'Validade 10 dias\n555/8000.4\nCondição de pagamento: à vista');
t('envio não duplica o bloco (troca pelo completo)', (pO.observacaoInterna.match(/Frete cotado/g) || []).length === 1 && pO.observacaoInterna.includes('R$ 80,00') && pO.observacaoInterna.includes('4 dias úteis'));

// ---------- endereço do cliente obrigatório para o pedido
t('pedido levou nome, documento e etiqueta do cliente', ppc.contato.nome === 'MAICON BEDIN' && ppc.contato.numeroDocumento === '25521630848' && ppc.transporte.etiqueta.cep === '01310-100' && ppc.transporte.etiqueta.numero === '10');
contatosCad[9].endereco.geral.numero = ''; contatosCad[9].endereco.geral.bairro = '';
let pidE = (await api('/api/propostas-app', 'POST', { ...loc, frete_original: 50 })).j.id;
await api(`/api/propostas-app/${pidE}/enviar`, 'POST', {});
r = await api(`/api/propostas-app/${pidE}/pedidoprevia`);
t('prévia bloqueia cliente sem endereço completo', r.status === 200 && r.j.bloqueio && r.j.bloqueio.includes('Número, Bairro'));
r = await api(`/api/propostas-app/${pidE}/pedido`, 'POST', {});
t('gerar pedido recusa cliente sem endereço', r.status === 409 && r.j.erro.includes('Complete o cadastro'));
r = await api('/api/propostas-app/cliente?id=9');
t('aviso ao escolher o cliente', r.j.endereco_faltam.join() === 'Número,Bairro');
contatosCad[9].endereco.geral.numero = '10'; contatosCad[9].endereco.geral.bairro = 'Centro';

// ---------- pedido apagado no Bling
const comPedido = JSON.parse(psql(`SELECT row_to_json(x) FROM (SELECT id, pedido_id, pedido_numero FROM propostas_app WHERE pedido_id IS NOT NULL ORDER BY id LIMIT 1) x`).trim());
r = await api(`/api/propostas-app/${comPedido.id}/verificarpedido`);
t('pedido existente: mantém o vínculo', r.status === 200 && !r.j.removido && r.j.proposta.pedido_id == comPedido.pedido_id);
delete pedidos[comPedido.pedido_id];
r = await api(`/api/propostas-app/${comPedido.id}/verificarpedido`);
t('pedido apagado: desfaz o vínculo', r.status === 200 && r.j.removido && r.j.pedido_numero === comPedido.pedido_numero && r.j.proposta.pedido_id == null);
r = await api('/api/propostas-app', 'POST', { ...r.j.proposta, frete_original: 77 });
t('proposta liberada para alterar', r.status === 200 && +r.j.frete_original === 77);

// ---------- IPI por item, transportador com nome, impressão
psql(`UPDATE transportadoras_cadastro SET bling_contato_nome = 'BRASPRESS TRANSPORTES URGENTES' WHERE nome = 'Braspress';
      INSERT INTO transportadoras_cadastro (nome) VALUES ('Expresso São Miguel') ON CONFLICT DO NOTHING;`);
r = await api('/api/propostas-app', 'POST', { ...loc, itens: [{ ...loc.itens[0], aliquota_ipi: '6,5'.replace(',', '.') }], frete_original: 100, transportadora: 'Braspress', transportador_id: null });
t('IPI por item salvo e no total', r.j.itens[0].aliquota_ipi === 6.5 && r.j.ipi === 13 && r.j.total === r.j.produtos - r.j.desconto + 13 + +r.j.frete);
const idI = r.j.id;
r = await api(`/api/propostas-app/${idI}/enviar`, 'POST', {});
let pI = chamadas.filter((x) => x.m === 'POST').pop().b;
t('IPI do item vai para o Bling', pI.itens[0].aliquotaIPI === 6.5);
t('transportador vai com código e nome', pI.transporte.contato.id === 9988 && pI.transporte.contato.nome === 'BRASPRESS TRANSPORTES URGENTES');
t('IPI volta do Bling para a tela', r.j.proposta.itens[0].aliquota_ipi === 6.5);
r = await api('/api/propostas-app', 'POST', { ...loc, frete_original: 90, transportadora: 'Expresso São Miguel', transportador_id: null });
const idSM = r.j.id;
r = await api(`/api/propostas-app/${idSM}/previa`);
t('aviso: transportadora sem contato do Bling', r.j.avisos.some((a) => a.includes('Expresso São Miguel') && a.includes('não tem o contato')));
r = await api(`/api/propostas-app/${idSM}/enviar`, 'POST', {});
pI = chamadas.filter((x) => x.m === 'POST').pop().b;
t('sem contato: vai o nome da transportadora', pI.transporte.contato && pI.transporte.contato.nome === 'Expresso São Miguel' && !('id' in pI.transporte.contato));
r = await api('/api/propostas-app/impressao');
t('dados de impressão padrão', r.status === 200 && r.j.cnpj === '12.995.553/0001-00');
r = await api('/api/config/impressao', 'POST', { ...r.j, telefone: '(51) 9999-0000' });
t('salva dados de impressão', r.status === 200 && r.j.telefone === '(51) 9999-0000' && (await api('/api/propostas-app/impressao')).j.telefone === '(51) 9999-0000');

// ---------- desconto do item no Bling é % (caso da proposta 159707)
let ib = itensDeBling({ totalProdutos: 5854.2, itens: [{ produto: { id: 1 }, codigo: 'D110200', quantidade: 3000, valor: 1.7714, desconto: 1.59 }, { produto: { id: 2 }, quantidade: 3000, valor: 0.18, desconto: 0 }] });
t('Bling devolve o preço com desconto: volta ao preço de lista e mantém o %', ib[0].valor === 1.8 && ib[0].desconto === 1.59 && ib[1].valor === 0.18 && ib[1].desconto === 0);
ib = itensDeBling({ totalProdutos: 5854.14, itens: [{ quantidade: 3000, valor: 1.8, desconto: 1.59 }, { quantidade: 3000, valor: 0.18, desconto: 0 }] });
t('Bling devolve o preço de lista: mantém lista e %', ib[0].valor === 1.8 && ib[0].desconto === 1.59);
r = await api('/api/propostas-app', 'POST', { ...loc, itens: [{ ...loc.itens[0], valor: 1.8, desconto: 1.59 }], frete_original: 10 });
t('preço de lista e desconto % por item', r.j.itens[0].desconto === 1.59 && r.j.itens[0].valor === 1.8 && r.j.produtos === Math.round(2 * 1.8 * (1 - 0.0159) * 100) / 100);
const idD = r.j.id;
r = await api(`/api/propostas-app/${idD}/enviar`, 'POST', {});
const pD = chamadas.filter((x) => x.m === 'POST').pop().b;
t('envio: preço de lista e desconto % no item', pD.itens[0].valor === 1.8 && pD.itens[0].desconto === 1.59);
t('descrição do item mantida depois do envio', r.j.proposta.itens[0].descricao === 'Slab' && r.j.proposta.itens[0].codigo === 'SLAB');

// ---------- busca de cliente sem CPF/CNPJ e com abreviação
r = await api('/api/propostas-app/clientes?q=' + encodeURIComponent('Valdir j. Accorsi'));
t('acha "Valdir j. Accorsi" pela palavra mais longa', r.status === 200 && r.j.clientes.length === 1 && r.j.clientes[0].id === 555);
r = await api('/api/propostas-app/clientes?q=210241');
t('acha pelo código do cadastro', r.j.clientes.some((c) => c.id === 555));

// ---------- desconto da proposta (R$)
const { deBling } = await import('../src/propostaApp.js');
t('desconto da proposta em R$', deBling({ desconto: { valor: 15, unidade: 'REAL' }, totalProdutos: 200 }).desconto === 15);
t('desconto da proposta em % vira R$', deBling({ desconto: { valor: 10, unidade: 'PERCENTUAL' }, totalProdutos: 200 }).desconto === 20);

// ---------- Bling devolve o preço com desconto (como o real): conferência ok e pedido sem desconto em dobro
await api('/api/bling/envio-config', 'POST', { modo: 'teste', numero_teste: '159504' });
blingLiquido = true;
r = await api('/api/propostas-app', 'POST', { ...loc, itens: [{ ...loc.itens[0], quantidade: 3000, valor: 1.8, desconto: 1.59 }], frete_original: 10 });
const idL = r.j.id;
t('total do item como no Bling (3000 × 1,77138 = 5.314,14)', r.j.produtos === 5314.14);
r = await api(`/api/propostas-app/${idL}/enviar`, 'POST', {});
t('conferência ok mesmo com o Bling devolvendo o preço com desconto', r.status === 200 && r.j.ok && r.j.proposta.itens[0].valor === 1.8 && r.j.proposta.itens[0].desconto === 1.59);
totalPedido = null;
r = await api(`/api/propostas-app/${idL}/pedido`, 'POST', {});
const pL = chamadas.filter((x) => x.m === 'POSTPED').pop().b;
t('pedido: preço de lista + desconto % (sem desconto em dobro)', pL.itens[0].valor === 1.8 && pL.itens[0].desconto === 1.59);
blingLiquido = false;

// ---------- vendedor
r = await api('/api/propostas-app/vendedores');
t('vendedores ativos do Bling', r.status === 200 && r.j.vendedores.map((v) => v.nome).join() === 'Bruno,Lisiane Bueno');
r = await api('/api/propostas-app', 'POST', { ...loc, frete_original: 10, vendedor_id: 79, vendedor_nome: 'Bruno' });
t('salva o vendedor', +r.j.vendedor_id === 79 && r.j.vendedor_nome === 'Bruno');
const idV = r.j.id;
r = await api(`/api/propostas-app/${idV}/enviar`, 'POST', {});
const pV = chamadas.filter((x) => x.m === 'POST').pop().b;
t('vendedor escolhido vai para o Bling (no lugar do modelo)', pV.vendedor.id === 79);
r = await api('/api/propostas-app', 'POST', { ...r.j.proposta, vendedor_id: 77, vendedor_nome: 'Lisiane Bueno' });
r = await api(`/api/propostas-app/${idV}/enviar`, 'POST', {});
t('troca de vendedor no PUT', chamadas.filter((x) => x.m === 'PUT').pop().b.vendedor.id === 77);

// ---------- IPI: o Bling não devolve a alíquota na leitura da proposta
await api('/api/bling/envio-config', 'POST', { modo: 'teste', numero_teste: '159504' });
blingSemIPI = true;
r = await api('/api/propostas-app', 'POST', { ...loc, itens: [{ ...loc.itens[0], aliquota_ipi: 6.5 }], frete_original: 10, condicao_pagamento: '30/60', forma_pagamento_id: 66, forma_pagamento: 'Boleto' });
const idIPI = r.j.id, totalAqui = r.j.total;
r = await api(`/api/propostas-app/${idIPI}/enviar`, 'POST', {});
t('IPI do item mantido aqui depois do envio', r.status === 200 && r.j.proposta.itens[0].aliquota_ipi === 6.5);
const blIPI = r.j.proposta.bling_id;
propostas[blIPI].total = 210; // total no Bling sem o IPI
r = await api(`/api/propostas-app/${idIPI}/pedidoprevia`);
t('prévia avisa total do Bling diferente (sem IPI)', r.j.avisos.some((a) => a.includes('com o IPI')));
totalPedido = totalAqui;
r = await api(`/api/propostas-app/${idIPI}/pedido`, 'POST', {});
const pIPI = chamadas.filter((x) => x.m === 'POSTPED').pop().b;
t('pedido leva o IPI de cada item', pIPI.itens[0].aliquotaIPI === 6.5);
t('parcelas pelo total daqui (com IPI)', Math.abs(pIPI.parcelas.reduce((a, x) => a + x.valor, 0) - totalAqui) < 0.005 && r.j.ok);
blingSemIPI = false; totalPedido = null;

// ---------- cadastro de cliente novo
const { cpfValido, cnpjValido } = await import('../src/clienteApp.js');
t('valida CPF e CNPJ', cpfValido('529.982.247-25') && !cpfValido('529.982.247-24') && cnpjValido('11.222.333/0001-81') && !cnpjValido('11.222.333/0001-82'));
r = await api('/api/propostas-app/cnpj?c=11222333000181');
t('preenche pelo CNPJ', r.status === 200 && r.j.nome === 'PLASTICOS EXEMPLO LTDA' && r.j.cep === '95700000' && r.j.endereco === 'RUA DAS FLORES');
const novoCli = { tipo: 'J', documento: '11.222.333/0001-81', nome: 'PLASTICOS EXEMPLO LTDA', cep: '95700-000', endereco: 'RUA DAS FLORES', numero: '100', bairro: 'CENTRO', municipio: 'BENTO GONCALVES', uf: 'rs', indicador_ie: 2, email: 'compras@exemplo.com.br' };
r = await api('/api/propostas-app/cliente-novo', 'POST', { ...novoCli, documento: '11.222.333/0001-82' });
t('recusa CNPJ inválido', r.status === 400 && r.j.erro.includes('CNPJ'));
r = await api('/api/propostas-app/cliente-novo', 'POST', { ...novoCli, indicador_ie: 1 });
t('contribuinte exige IE', r.status === 400 && r.j.erro.includes('inscrição estadual'));
r = await api('/api/propostas-app/cliente-novo', 'POST', { ...novoCli, vendedor_id: '79', observacoes: 'Cliente indicado pelo representante' });
const pc1 = chamadas.filter((x) => x.m === 'POSTCLI').pop().b;
t('cria o cliente no Bling', r.status === 201 && r.j.id === 7777 && r.j.cep === '95700000' && r.j.uf === 'RS');
t('cliente: vendedor e observações vão para o Bling', pc1.vendedor && pc1.vendedor.id === 79 && pc1.observacoes === 'Cliente indicado pelo representante');
t('corpo do contato', pc1.tipo === 'J' && pc1.numeroDocumento === '11222333000181' && pc1.indicadorIe === 2 && !('ie' in pc1) && pc1.endereco.geral.cep === '95700-000' && pc1.endereco.geral.municipio === 'BENTO GONCALVES');
r = await api('/api/propostas-app/cliente-novo', 'POST', novoCli);
t('não duplica: devolve o contato existente', r.status === 409 && r.j.codigo === 'ja_existe' && r.j.contato.id === 7777);

// ---------- cliente sem CPF/CNPJ
const semDoc = { tipo: 'F', sem_documento: true, nome: 'Fulano Sem Documento', cep: '95700-000', endereco: 'RUA A', numero: '1', bairro: 'CENTRO', municipio: 'BENTO GONCALVES', uf: 'RS' };
r = await api('/api/propostas-app/cliente-novo', 'POST', semDoc);
const pSD = chamadas.filter((x) => x.m === 'POSTCLI').pop().b;
t('cadastra sem CPF/CNPJ', r.status === 201 && !('numeroDocumento' in pSD) && pSD.indicadorIe === 9 && r.j.semDocumento === true);
r = await api('/api/propostas-app/cliente-novo', 'POST', { ...semDoc, nome: 'Maicon Bedin' });
t('sem documento: avisa quando já existe contato com o mesmo nome', r.status === 409 && r.j.codigo === 'ja_existe' && r.j.contato.id === 9);
r = await api('/api/propostas-app/cliente-novo', 'POST', { ...semDoc, nome: 'Maicon Bedin', confirmar_nome: true });
t('sem documento: cadastra mesmo assim quando o usuário confirma', r.status === 201);
r = await api('/api/propostas-app/cliente-novo', 'POST', { ...semDoc, sem_documento: false, documento: '' });
t('com documento continua obrigatório e validado', r.status === 400 && r.j.erro.includes('CPF'));
await api('/api/bling/envio-config', 'POST', { modo: 'desligado', numero_teste: '159504' });
r = await api('/api/propostas-app/cliente-novo', 'POST', { ...novoCli, documento: '529.982.247-25', tipo: 'F', nome: 'Fulano de Tal' });
t('modo desligado bloqueia', r.status === 409 && r.j.erro.includes('desligado'));
await api('/api/bling/envio-config', 'POST', { modo: 'teste', numero_teste: '159504' });

console.log(`\n${ok} ok, ${fail} falha(s)`);
process.exit(fail ? 1 : 0);
