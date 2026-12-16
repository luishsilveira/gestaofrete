// Lista proposta → pedido → nota (PostgreSQL local).
import worker from '../src/index.js';
import { psql } from './pgpsql.mjs';
import { cadastrarAdmins } from './usuarios.mjs';
let ok = 0, fail = 0; const t = (n, c) => { c ? ok++ : fail++; console.log((c ? 'OK  ' : 'FALHA ') + n); };
const env = { HYPERDRIVE: { connectionString: 'x' }, ASSETS: { fetch: async () => new Response('') }, BLING_CLIENT_ID: 'c', BLING_CLIENT_SECRET: 's' };
const api = async (path, email = 'luis@x') => {
  const r = await worker.fetch(new Request('https://x.dev' + path, { headers: { 'cf-access-authenticated-user-email': email } }), env, { waitUntil() {} });
  return { status: r.status, j: await r.json() };
};
await cadastrarAdmins(api, 'luis@x');
await api('/api/eu'); await api('/api/cotacoes');
psql(`
INSERT INTO bling_situacoes (id, nome) VALUES (9,'Atendido');
INSERT INTO propostas_bling (id, numero, data, situacao, cliente, documento, valor_produtos, valor_total, frete, dados) VALUES
 (1,'159691','2026-12-14','Concluído','Maicon','111.222.333-44',3540,3930.05,275,'{"observacoes":"Lucro Real"}'),
 (2,'159700','2026-12-14','Aberta','Ana','55566677788',1000,1100,100,'{"observacoes":"Entrega sexta"}'),
 (3,'159701','2026-12-15','Aberta','Zé','99988877766',500,550,50,'{}'),
 (4,'159702','2026-12-15','Concluído','Bia','12312312399',800,850,50,'{"observacoes":"x"}');
INSERT INTO notas_bling (id, numero, serie, data_emissao, situacao, valor_nota, valor_frete, dados) VALUES (7,'9543','1','2026-12-15 10:00:00-03',6,3930.05,275,'{"observacoes":"Lucro Real"}');
INSERT INTO pedidos_bling (id, numero, data, situacao_id, cliente, documento, valor_produtos, frete_bling, nota_fiscal_id, dados) VALUES
 (21,'4081','2026-12-14',9,'Maicon','11122233344',3540,275,7,'{"observacoes":"Lucro Real Aos cuidados de: lisi","transporte":{"frete":275}}'),
 (22,'4090','2026-12-15',9,'Ana','55566677788',1000,80,null,'{"observacoes":"Proposta 159700 - entrega sexta"}'),
 (23,'4095','2026-12-16',9,'Outro','00000000000',800,50,null,'{}');
`);
let r = await api('/api/bling/cadeia/lista');
const L = Object.fromEntries(r.j.linhas.map((l) => [l.proposta.numero, l]));
t('liga proposta, pedido e nota (provável: cliente + valor + data)', L['159691'].ligacao === 'provável' && L['159691'].pedido.numero === '4081' && L['159691'].nota.numero === '9543');
t('situação do pedido pelo nome', L['159691'].pedido.situacao === 'Atendido');
t('frete igual nas três etapas', L['159691'].freteDif === 0);
t('observação do pedido difere', L['159691'].obsDiferem === true);
t('ligação confirmada pelo nº da proposta na observação', L['159700'].ligacao === 'confirmada' && L['159700'].pedido.numero === '4090');
t('diferença de frete detectada', L['159700'].freteDif === 20);
t('proposta sem pedido', L['159701'].pedido === null && L['159701'].ligacao === null);
t('cliente diferente não liga', L['159702'].pedido === null);
r = await api('/api/bling/cadeia/lista?etapa=sem_pedido'); t('filtro sem pedido', r.j.linhas.length === 2);
r = await api('/api/bling/cadeia/lista?etapa=sem_nota'); t('filtro sem nota', r.j.linhas.map((l) => l.proposta.numero).join() === '159700');
r = await api('/api/bling/cadeia/lista?etapa=completo'); t('filtro completos', r.j.linhas.length === 1);
r = await api('/api/bling/cadeia/lista?div=frete'); t('filtro divergência de frete', r.j.linhas.length === 1 && r.j.linhas[0].proposta.numero === '159700');
r = await api('/api/bling/cadeia/lista?nde=2026-12-15&nate=2026-12-15'); t('filtro por data de emissão da NF', r.j.linhas.length === 1 && r.j.linhas[0].nota.numero === '9543');
r = await api('/api/bling/cadeia/lista?vde=2026-12-15&vate=2026-12-15'); t('filtro por data do pedido', r.j.linhas.length === 1 && r.j.linhas[0].pedido.numero === '4090');
r = await api('/api/bling/cadeia/lista?pde=2026-12-15&pate=2026-12-15&busca=bia'); t('filtro por data da proposta + busca', r.j.linhas.length === 1);
r = await api('/api/bling/cadeia/lista', 'sem@x'); t('sem acesso', r.status === 403);
console.log(`\n${ok} ok, ${fail} falhas`); process.exit(fail ? 1 : 0);
