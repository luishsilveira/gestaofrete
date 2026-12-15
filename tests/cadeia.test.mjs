// Rastreio proposta → pedido → nota: campos de observação/frete e vínculos entre os documentos.
import { camposDoc, ligacoes } from '../src/cadeia.js';
let ok = 0, fail = 0; const t = (n, c) => { c ? ok++ : fail++; console.log((c ? 'OK  ' : 'FALHA ') + n); };
const prop = { id: 111222333, numero: '159691', observacoes: 'Entrega até sexta', observacoesInternas: 'Braspress R$ 803,14', transporte: { frete: 803.14 } };
const ped = { id: 444555666, numero: '4081', observacoes: 'Entrega até sexta', transporte: { frete: 803.14 }, notaFiscal: { id: 777888999 }, observacoesInternas: 'Proposta 159691' };
const nf = { id: 777888999, numero: '9543', serie: '1', observacoes: 'Pedido 4081', transporte: { frete: 790 } };
const c = camposDoc(ped);
t('observações e frete do pedido', c.obs.observacoes === 'Entrega até sexta' && c.obs.observacoesInternas === 'Proposta 159691' && c.frete['transporte.frete'] === 803.14);
const l = ligacoes({ proposta: { ...prop, bruto: prop }, pedido: { ...ped, bruto: ped }, nota: { ...nf, bruto: nf } });
t('pedido cita a nota por id', l.some((x) => x.em === 'pedido' && x.cita === 'nota' && x.por === 'id' && x.campo === 'notaFiscal.id'));
t('pedido cita a proposta pelo número na observação interna', l.some((x) => x.em === 'pedido' && x.cita === 'proposta' && x.por === 'número'));
t('nota cita o pedido pelo número na observação', l.some((x) => x.em === 'nota' && x.cita === 'pedido' && x.campo === 'observacoes'));
t('o próprio id não conta como vínculo', !l.some((x) => x.campo === 'id'));
console.log(`\n${ok} ok, ${fail} falhas`); process.exit(fail ? 1 : 0);
