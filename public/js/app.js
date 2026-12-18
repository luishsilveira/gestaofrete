// Gestão de Frete – Proloplast
// As tabelas ficam em dados/transportadoras/*.json (lista em dados/transportadoras/index.json)
// e as listas de cidades em dados/cidades/*.json.
const D = {};
async function carregar(){
  const get=p=>fetch(p,{cache:'no-cache'}).then(r=>{ if(!r.ok) throw new Error(p+': '+r.status); return r.json(); });
  const idx=await get('dados/transportadoras/index.json');
  D.tabelas=await Promise.all(idx.ativas.map(f=>get('dados/transportadoras/'+f)));
  const c=await Promise.all(['transito-brasil','tjb','rodonaves','sao-miguel','rodonaves-taxas-entrega','zonas-sp'].map(n=>get('dados/cidades/'+n+'.json')));
  [D.tbmap,D.tjmap,D.rtemap,D.smmap,D.txcid]=c; D.zr=c[5].restricao; D.zk=c[5].risco;
  iniciar();
}
carregar().catch(e=>{ document.getElementById('subt').textContent='Erro ao carregar as tabelas: '+e.message; console.error(e); });

function iniciar(){
const TABELAS = D.tabelas;
const UFNOME={RS:'Rio Grande do Sul',SC:'Santa Catarina',PR:'Paraná',SP:'São Paulo',RJ:'Rio de Janeiro',MG:'Minas Gerais',ES:'Espírito Santo',BA:'Bahia',GO:'Goiás',DF:'Distrito Federal',MS:'Mato Grosso do Sul',MT:'Mato Grosso',SE:'Sergipe',AL:'Alagoas',PE:'Pernambuco',PB:'Paraíba',RN:'Rio Grande do Norte',CE:'Ceará',PI:'Piauí',MA:'Maranhão',PA:'Pará',AP:'Amapá',AM:'Amazonas',RR:'Roraima',TO:'Tocantins',AC:'Acre',RO:'Rondônia'};
const CAPITAL={RS:'PORTO ALEGRE',SC:'FLORIANOPOLIS',PR:'CURITIBA',SP:'SAO PAULO',RJ:'RIO DE JANEIRO',MG:'BELO HORIZONTE',ES:'VITORIA',BA:'SALVADOR',GO:'GOIANIA',DF:'BRASILIA',MS:'CAMPO GRANDE',MT:'CUIABA',SE:'ARACAJU',AL:'MACEIO',PE:'RECIFE',PB:'JOAO PESSOA',RN:'NATAL',CE:'FORTALEZA',PI:'TERESINA',MA:'SAO LUIS',PA:'BELEM',AP:'MACAPA',AM:'MANAUS',RR:'BOA VISTA',TO:'PALMAS',AC:'RIO BRANCO',RO:'PORTO VELHO'};
function aliqICMS(uf){ if(uf==='RS')return 12; return ['SC','PR','SP','RJ','MG'].includes(uf)?12:7; }
const $=id=>document.getElementById(id);
const UFCEP=[[1000000,19999999,'SP'],[20000000,28999999,'RJ'],[29000000,29999999,'ES'],[30000000,39999999,'MG'],[40000000,48999999,'BA'],[49000000,49999999,'SE'],[50000000,56999999,'PE'],[57000000,57999999,'AL'],[58000000,58999999,'PB'],[59000000,59999999,'RN'],[60000000,63999999,'CE'],[64000000,64999999,'PI'],[65000000,65999999,'MA'],[66000000,68899999,'PA'],[68900000,68999999,'AP'],[69000000,69299999,'AM'],[69300000,69399999,'RR'],[69400000,69899999,'AM'],[69900000,69999999,'AC'],[70000000,72799999,'DF'],[72800000,72999999,'GO'],[73000000,73699999,'DF'],[73700000,76799999,'GO'],[76800000,76999999,'RO'],[77000000,77999999,'TO'],[78000000,78899999,'MT'],[79000000,79999999,'MS'],[80000000,87999999,'PR'],[88000000,89999999,'SC'],[90000000,99999999,'RS']];
const ufDoCep=n=>{ const r=UFCEP.find(([a,b])=>n>=a&&n<=b); return r?r[2]:null; };
const fp=p=>p==1?'1 dia útil':p+' dias úteis';
const brl=v=>v.toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const norm=s=>s.normalize('NFD').replace(/[̀-ͯ]/g,'').toUpperCase().replace(/\s+/g,' ').trim();
// chave de comparação de nomes de cidade: sem acento, sem pontuação (D'OESTE = D OESTE)
const K=s=>norm(String(s)).replace(/[^A-Z0-9]+/g,' ').trim();
const IDX={};
[['tb',D.tbmap],['tjb',D.tjmap],['sm',D.smmap],['rte',D.rtemap]].forEach(([k,l])=>{ const m=new Map(); l.forEach(x=>{ const key=K(x[0])+'|'+x[1]; if(!m.has(key)) m.set(key,x); }); IDX[k]=m; });
const TXCID=new Map(Object.entries(D.txcid).map(([k,v])=>{ const [c,u]=k.split('|'); return [K(c)+'|'+u,v]; }));
let tonMode='exc'; let override={}; let ULT=null; let OBS_CALC=null; let API_OK=false; let BLING_PED=null; let BLING_SYNC=null; const VERSAO='2.0';
$('subt').textContent=`Origem Nova Santa Rita/RS · carga fracionada · ${TABELAS.length} tabelas carregadas`;

// índice de cidades (união das listas)
const CID=new Map();
D.tbmap.forEach(m=>CID.set(m[0]+'|'+m[1],{c:m[0],uf:m[1]}));
D.tjmap.forEach(m=>CID.set(m[0]+'|'+m[1],{c:m[0],uf:m[1]}));
D.rtemap.forEach(m=>CID.set(m[0]+'|'+m[1],{c:m[0],uf:m[1]}));
D.smmap.forEach(m=>CID.set(m[0]+'|'+m[1],{c:m[0],uf:m[1]}));
Object.entries(CAPITAL).forEach(([uf,c])=>CID.set(c+'|'+uf,{c,uf}));
$('cidades').innerHTML=[...CID.values()].sort((a,b)=>a.c.localeCompare(b.c)).map(x=>`<option value="${x.c} - ${x.uf}">`).join('');
const ufs=[...new Set(TABELAS.flatMap(t=>t.rotas.map(r=>r.uf)))].sort((a,b)=>UFNOME[a].localeCompare(UFNOME[b]));
$('uf').innerHTML='<option value="">—</option>'+ufs.map(u=>`<option value="${u}">${u} – ${UFNOME[u]}</option>`).join('');

let dest={uf:'',cidade:''}; // a tela começa vazia (pedido do cliente, 19/11/2026)
function parseCidade(v){ const m=norm(v).match(/^(.*?)\s*[-\/]\s*([A-Z]{2})$/); return m?{cidade:m[1],uf:m[2]}:{cidade:norm(v),uf:$('uf').value}; }
function setDest(d,from){ dest=d; override={};
  if(from!=='uf') $('uf').value=d.uf;
  if(from!=='cid') $('cid').value=d.cidade?d.cidade+' - '+d.uf:'';
  calc(); }
$('cid').addEventListener('change',()=>{ $('cep').value=''; setDest(parseCidade($('cid').value),'cid'); });
$('uf').addEventListener('change',()=>{ $('cep').value=''; setDest({uf:$('uf').value,cidade:''},'uf'); });
$('uf').value='';
// consulta do CEP: ViaCEP, com BrasilAPI como reserva; se as duas falharem, usa as listas das transportadoras
const CEPCACHE=new Map(); let cepSeq=0;
async function buscaJSON(url,ms=5000){ const ac=new AbortController(); const tm=setTimeout(()=>ac.abort(),ms);
  try{ const r=await fetch(url,{signal:ac.signal}); if(!r.ok) throw new Error(r.status); return await r.json(); } finally{ clearTimeout(tm); } }
async function consultaCep(cep8){
  if(CEPCACHE.has(cep8)) return CEPCACHE.get(cep8);
  let res=null;
  try{ const j=await buscaJSON(`https://viacep.com.br/ws/${cep8}/json/`);
    if(j&&!j.erro&&j.localidade) res={cidade:j.localidade,uf:j.uf,ibge:j.ibge,fonte:'ViaCEP'};
    else if(j&&j.erro) res={inexistente:true}; }catch(e){}
  if(!res||res.inexistente){ try{ const j=await buscaJSON(`https://brasilapi.com.br/api/cep/v2/${cep8}`);
    if(j&&j.city) res={cidade:j.city,uf:j.state,fonte:'BrasilAPI'}; }catch(e){} }
  if(res&&!res.inexistente) CEPCACHE.set(cep8,res);
  return res;
}
$('cep').addEventListener('input',async()=>{ const dg=$('cep').value.replace(/\D/g,''); if(dg.length<8) return; const n=+dg.slice(0,8);
  const ufc=ufDoCep(n);
  if(!ufc){ $('destinfo').innerHTML='CEP inválido.'; return; }
  const seq=++cepSeq; $('destinfo').innerHTML='Consultando CEP…';
  const r=await consultaCep(dg.slice(0,8));
  if(seq!==cepSeq) return; // o usuário já digitou outro CEP
  if(r&&r.uf&&!r.inexistente){ setDest({uf:r.uf,cidade:norm(r.cidade),cep:n,ibge:r.ibge,fonteCep:r.fonte},'cep'); return; }
  // reserva: listas das transportadoras
  let best=null; const chk=(c,uf,a,b)=>{ if(uf!==ufc||ufDoCep(a)!==uf||ufDoCep(b)!==uf) return; if(n>=a&&n<=b&&(!best||b-a<best.w)) best={c,uf,w:b-a}; };
  D.rtemap.forEach(x=>{ for(let i=0;i<x[5].length;i+=2) chk(x[0],x[1],x[5][i],x[5][i+1]); });
  D.tbmap.forEach(x=>chk(x[0],x[1],x[3],x[4]));
  D.smmap.forEach(x=>chk(x[0],x[1],x[3],x[4]));
  const naoCorreios=!!(r&&r.inexistente);
  if(best) setDest({uf:best.uf,cidade:best.c,cep:n,naoCorreios},'cep');
  else { setDest({uf:ufc,cidade:'',cep:n,semLista:true,naoCorreios},'cep'); } });

// resolve a praça de cada transportadora
function resolver(t){
  const uf=dest.uf, c=dest.cidade, dep=$('dep').checked;
  const doUf=t.rotas.map((r,i)=>({r,i})).filter(x=>x.r.uf===uf);
  if(override[t.id]!==undefined) return {i:override[t.id],fonte:'man',txt:'escolha manual',op:doUf};
  if(t.mapa&&dest.semLista) return {erro:'a cidade desse CEP não está na lista de cidades atendidas'};
  if(t.mapa==='tb'&&c){
    const m=IDX.tb.get(K(c)+'|'+uf);
    if(!m) return {erro:`${c}/${uf} não está na lista de cidades atendidas`};
    const want=(dep&&m[2]==='RS1');
    let i=t.rotas.findIndex(r=>r.cod===m[2]&&!!r.deposito===want);
    if(i<0) return {erro:`praça ${m[2]} sem tarifa na tabela (sob cotação)`};
    return {i,fonte:'lista',txt:`praça ${m[2]} pela lista de cidades`,prazo:m[5],op:doUf};
  }
  if(t.mapa==='tjb'&&c){
    const m=IDX.tjb.get(K(c)+'|'+uf);
    if(!m) return {erro:`${c}/${uf} não está na lista de cidades atendidas`};
    if(!m[2]) return {erro:t.semTarifa};
    return {i:t.rotas.findIndex(r=>r.regiao===m[2]),fonte:'lista',txt:'praça pela lista de cidades',prazo:m[3],freq:m[4],op:doUf};
  }
  if(t.mapa==='sm'&&c){
    const m=IDX.sm.get(K(c)+'|'+uf);
    if(!m) return {erro:`${c}/${uf} não está na lista de cidades atendidas`};
    const i=t.rotas.findIndex(r=>r.regiao===m[2]);
    if(i<0) return {erro:`praça ${m[2]} sem tarifa na tabela`};
    return {i,fonte:'lista',txt:`praça ${m[2]} pela lista de cidades`,prazo:m[5]===m[6]?m[5]:`${m[5]} a ${m[6]}`,freq:m[7],op:doUf};
  }
  if(t.mapa==='rte'&&c){
    const m=IDX.rte.get(K(c)+'|'+uf);
    if(!m) return {erro:`${c}/${uf} não está na lista de cidades atendidas`};
    let i=t.rotas.findIndex(r=>r.cidade&&K(r.cidade)===K(c)&&r.uf===uf);
    const polo=(t.aliasPolo&&t.aliasPolo[m[2]])||m[2];
    if(i<0) i=t.rotas.findIndex(r=>r.regiao===polo);
    if(i<0) return {erro:`polo ${m[2]} sem tarifa. ${t.semTarifa}`};
    return {i,fonte:'lista',txt:`polo ${m[2]} pela lista de cidades`,prazo:m[4],und:String(m[3]),op:doUf,extras:extrasRte(t,c,uf)};
  }
  if(!doUf.length) return {erro:`não atende ${uf}`};
  if(c){ // praça com o nome da cidade (ex.: "Imperatriz - IP1", "Palmas", "Maceio")
    const base=r=>r.tarifaKg!=null?r.tarifaKg:(r.faixas?r.faixas[0]:(r.kg||0));
    const byCity=doUf.filter(x=>!x.r.naoAuto).filter(x=>{ const n=K(x.r.regiao.split(' - ')[0].replace(/\(.*?\)/g,'')), cc=K(c); return n===cc||n.startsWith(cc+' E ')||n.startsWith(cc+' REG'); }).sort((a,b)=>base(a.r)-base(b.r))[0];
    if(byCity) return {i:byCity.i,fonte:'cap',txt:'praça da cidade',op:doUf};
  }
  if(c&&K(c)===CAPITAL[uf]&&!t.semCapital){
    const cap=doUf.find(x=>!x.r.naoAuto&&!/^interior/i.test(x.r.regiao)); if(cap) return {i:cap.i,fonte:'cap',txt:'capital',op:doUf};
  }
  const first=(c||dest.semLista)?(doUf.find(x=>/interior/i.test(x.r.regiao))||doUf[0]):doUf[0];
  return {i:first.i,fonte:'man',txt:(c||dest.semLista)?'sem lista de cidades: confira a praça':'escolha a praça',op:doUf,aviso:!!c};
}

function extrasRte(t,c,uf){
  const k=K(c)+'|'+uf, ex=(TXCID.get(k)||[]).map(([n,v])=>({n,v,d:'taxa de entrega da cidade'}));
  t.especiais.forEach(e=>{ if(e.cidades.some(x=>{ const [a,b]=x.split('|'); return K(a)+'|'+b===k; })) ex.push({n:e.nome,faixas:e.faixas}); });
  const cep=dest.cep; const inZ=z=>cep&&z.some(([a,b])=>cep>=a&&cep<=b);
  if(inZ(D.zr)) ex.push({n:t.zonaRestricao.nome,faixas:t.zonaRestricao.faixas});
  if(inZ(D.zk)) ex.push({n:t.zonaRisco.nome,v:t.zonaRisco.valor,d:'CEP em zona de risco'});
  return ex;
}
function fretePeso(t,r,p,nf){
  if(t.modelo==='taxaKg'){ let ac=0; (t.acrescimoKg||[]).forEach(([lim,pc],i)=>{ if(i?p>lim:p>=lim) ac=pc; });
    const kg=p*r.kg*(1+ac/100);
    return {v:r.taxa+kg,d:`Taxa ${brl(r.taxa)} + ${p.toFixed(1)} kg × R$ ${r.kg.toLocaleString("pt-BR",{minimumFractionDigits:3})}/kg${ac?` (+${ac}% por peso)`:''}`}; }
  if(t.modelo==='pctNF'){ const a=r.fmin,b=nf*r.pct/100,c=p*r.minKg, v=Math.max(a,b,c);
    const d=v===c?`${p.toFixed(1)} kg × ${brl(r.minKg)}/kg (mínimo por kg)`:v===b?`${r.pct.toLocaleString('pt-BR')}% × NF`:'Frete mínimo';
    return {v,d:`${d} · maior entre mínimo ${brl(a)}, % NF ${brl(b)} e kg ${brl(c)}`}; }
  if(t.modelo==='kg'){ const v=p*r.tarifaKg; return v<r.minimo?{v:r.minimo,min:true,d:`Frete mínimo da região (peso × tarifa = ${brl(v)})`}:{v,d:`${p.toFixed(1)} kg × ${brl(r.tarifaKg)}/kg`}; }
  const L=t.limites;
  for(let i=0;i<L.length;i++) if(p<=L[i]) return {v:r.faixas[i],d:`Faixa até ${L[i]} kg`};
  const last=r.faixas[L.length-1], lim=L[L.length-1];
  if(t.acima==='kg') return {v:p*r.fpk,d:`Acima de ${lim} kg: ${p.toFixed(1)} kg × ${brl(r.fpk)}/kg`};
  if(tonMode==='exc') return {v:last+(p-lim)*r.ton/1000,d:`Faixa ${lim} kg (${brl(last)}) + ${(p-lim).toFixed(1)} kg excedentes × ${brl(r.ton)}/t`};
  const tot=p*r.ton/1000; return tot>last?{v:tot,d:`${p.toFixed(1)} kg × ${brl(r.ton)}/t`}:{v:last,d:`Mínimo da faixa ${lim} kg (peso × tonelada = ${brl(tot)})`};
}

function cotar(t,r,p,nf,uf,op,rvx={}){
  const it=[]; const add=(n,v,d='')=>{ if(v>0.0049) it.push({n,v,d}); };
  const f=fretePeso(t,r,p,nf), fp=f.v; add(t.modelo==='pctNF'?'Frete (% NF / kg / mínimo)':'Frete peso',fp,f.d);
  if(t.modelo==='pctNF'){}
  else if(t.modelo==='kg'){ const av=t.advalorem; if(!(f.min&&nf<=av.isentoNoMinimoAte)) add('Ad valorem',nf*av.pct/100,`${av.pct.toLocaleString('pt-BR')}% × NF${f.min?' (NF acima de R$ 1.000 no frete mínimo)':''}`); }
  else add('Frete valor (ad valorem)',nf*r.fvPct/100,`${r.fvPct.toLocaleString('pt-BR')}% × NF`);
  if(r.txa) add('TXA – taxa de percurso',r.txa,'valor fixo da praça');
  if(r.txaKg) add('TXA – taxa de percurso',r.txaKg*p,`${p.toFixed(1)} kg × ${brl(r.txaKg)}`);
  if(r.taxaExtra) add('Taxa da praça',r.taxaExtra);
  if(t.gris&&t.gris.pct){ const g=t.gris; let pc=g.pct;
    if(g.porUnd&&rvx.und&&g.porUnd[rvx.und]!==undefined) pc=g.porUnd[rvx.und];
    else if(g.porUf&&g.porUf[uf]!==undefined) pc=g.porUf[uf];
    else if(g.acimaNF&&nf>g.acimaNF) pc=g.pctAcima;
    const gm=(g.minPorUf&&g.minPorUf[uf])||g.min||0;
    add('GRIS',Math.max(nf*pc/100,gm),`${pc.toLocaleString('pt-BR')}% × NF${gm?' (mín. '+brl(gm)+')':''}`); }
  (rvx.extras||[]).forEach(e=>{ if(e.faixas){ const j=e.faixas.findIndex(x=>p<=x[0]), f=e.faixas[j]; add(e.n,f[1],f[0]>=1e9?`acima de ${e.faixas[j-1][0]} kg`:`até ${f[0]} kg`); } else add(e.n,e.v,e.d); });
  // Bento: o frete mínimo já inclui o pedágio (pedagioNoMinimo: false na tabela)
  if(!(f.min&&t.pedagioNoMinimo===false)){ const fr=Math.ceil(p/100), pv=(t.pedagioUf&&t.pedagioUf[uf])||t.pedagio; add('Pedágio',fr*pv,`${fr} fração(ões) de 100 kg × ${brl(pv)}`); }
  (t.fixas||[]).forEach(x=>{ if(x.pesoAcima&&p<=x.pesoAcima)return; if(x.ufs&&!x.ufs.includes(uf))return; add(x.nome,x.valor); });
  (t.pctFrete||[]).forEach(x=>{ if(x.uf&&x.uf!==uf)return; add(x.nome,Math.max(fp*x.pct/100,x.min||0),`${x.pct}% s/ frete peso${x.min?' (mín. '+brl(x.min)+')':''}`); });
  (t.opcionais||[]).forEach(x=>{
    let on={tde:op.tde&&!(t.id==='tjb'&&op.int),tdei:op.tde&&op.int,tda:op.tda,trt:op.trt,tag:op.ag,comp:op.ag,pal:op.pal}[x.id];
    if(!on)return;
    if(x.porUf){ const v=x.porUf[uf]; if(v) add(x.nome,Math.max(fp*v[0]/100,v[1]),`${v[0]}% s/ frete peso (mín. ${brl(v[1])})`); return; }
    if(x.valor) add(x.nome,x.valor); else add(x.nome,Math.max(fp*x.pct/100,x.min),`${x.pct}% s/ frete peso (mín. ${brl(x.min)})`);
  });
  let sub=it.reduce((s,x)=>s+x.v,0);
  (t.pctSubtotal||[]).forEach(x=>{ const v=Math.max(sub*x.pct/100,x.min||0); add(x.nome,v,`${x.pct.toLocaleString('pt-BR')}% s/ subtotal`); sub+=v; });
  let icms=0, al=0;
  // São Miguel: sem ICMS em entregas dentro do RS (semIcmsUf na tabela)
  const semIcms=(t.semIcmsUf||[]).includes(uf);
  if(op.icms&&!semIcms){ al=aliqICMS(uf); icms=sub/(1-al/100)-sub; }
  return {it,sub,icms,al,total:sub+icms,semIcms:op.icms&&semIcms};
}

function calc(){
  if(dest.invalido){ ULT=null; $('salvar').classList.add('hide'); $('destinfo').innerHTML='CEP não encontrado nos Correios. Confira o número ou digite a cidade.'; $('out').innerHTML=''; $('avisos').innerHTML=''; return; }
  const uf=dest.uf, peso=+$('peso').value||0, nf=+$('nf').value||0;
  let m3=+$('m3').value||0; const dim=(+$('c').value)*(+$('l').value)*(+$('a').value)*(+$('qv').value||1);
  if(dim>0) m3=dim;
  const pt=Math.max(peso,m3*300);
  const ptDe=t=>(t.isentoCubM3&&m3<=t.isentoCubM3)?peso:Math.max(peso,m3*(t.cubagem||300));
  $('pt').textContent=pt.toLocaleString('pt-BR',{maximumFractionDigits:2})+' kg'+(m3>0?`  (cubado: ${(m3*300).toLocaleString('pt-BR',{maximumFractionDigits:2})} kg)`:'');
  $('destinfo').innerHTML=!dest.uf?'':dest.cidade?`Destino: <b>${dest.cidade} / ${uf}</b>${dest.cep?' · CEP '+String(dest.cep).padStart(8,'0').replace(/(\d{5})(\d{3})/,'$1-$2'):''}${dest.fonteCep?` <span class="small">(cidade confirmada pelos Correios via ${dest.fonteCep})</span>`:(dest.cep?` <span class="small">(cidade pela faixa de CEP das listas das transportadoras; ${dest.naoCorreios?'os Correios não reconheceram este CEP, confira o número':'consulta aos Correios indisponível'})</span>`:'')}`:(dest.semLista?`CEP ${String(dest.cep).padStart(8,'0').replace(/(\d{5})(\d{3})/,'$1-$2')} é de <b>${UFNOME[uf]||uf}</b>, mas a cidade não está nas listas das transportadoras. Digite o nome da cidade acima.`:`Destino: <b>${UFNOME[uf]}</b> (sem cidade: escolha a praça de cada transportadora)`);
  const op={tde:$('o_tde').checked,tda:$('o_tda').checked,trt:$('o_trt').checked,ag:$('o_ag').checked,pal:$('o_pal').checked,int:false,icms:$('icms').checked};
  $('icmsinfo').textContent=op.icms?`Alíquota aplicada RS → ${uf}: ${aliqICMS(uf)}%`:'Valores sem ICMS';
  // Só cota quando o usuário clica em "Cotar"; se algum dado mudar depois, os valores somem até cotar de novo.
  if(COTADO!==chaveEntrada()){ ULT=null; telaSemCotacao(); return; }
  const res=[], nao=[];
  TABELAS.forEach(t=>{ const rv=resolver(t);
    if(rv.erro){ nao.push({t,msg:rv.erro}); return; }
    const r=t.rotas[rv.i];
    if(t.id==='tjb') op.int=/interior/i.test(r.regiao);
    const pT=ptDe(t); res.push({t,r,rv,pT,...cotar(t,r,pT,nf,uf,op,rv)}); });
  // Cotação online: vale o valor da API; a tabela só entra quando a API não responde (as duas ficam registradas).
  const nBase=res.length+nao.length; // transportadoras calculadas pela tabela (antes de juntar as online)
  const onReq=ONL.integ.length?reqOnline(peso,nf,m3):null, onChave=onReq?JSON.stringify(onReq):null;
  if(onReq){ const x=ONL.atual&&ONL.atual.chave===onChave?ONL.atual:null;
    for(const ig of ONL.integ){
      const ib=ig.tabela?res.findIndex(r=>r.t.id===ig.tabela):-1, tb=ib>=0?res[ib]:null;
      const o=x?x.resultados[ig.id]:null, pend=!x||x.pend.has(ig.id);
      if(o&&o.ok){
        const on={t:tb?tb.t:(TABELAS.find(t=>t.id===ig.tabela)||{id:'api-'+ig.id,transportadora:o.transportadora}),r:{regiao:'cotação online',prazo:o.prazo},
          rv:{prazo:o.prazo,txt:'online',fonte:'api'},pT:pt,total:o.total,sub:o.total,icms:0,al:0,api:true,
          on:{fonte:'online',online:o.total,tabela:tb?+tb.total.toFixed(2):null,praca_tabela:tb?tb.r.regiao:null,id:o.id||null,prazo:o.prazo,erro:null},
          it:[{n:`Frete total informado pela ${o.transportadora}`,d:`cotação nº ${o.id||'—'} · válida no dia${x.remetente&&x.remetente.nome?' · remetente '+x.remetente.nome:''}${x.destinatarioGenerico?' · sem destinatário (só CEP)':''}`,v:o.total}].concat(
            tb?[{n:'Diferença para a tabela (só informativo)',d:`pela tabela: ${brl(tb.total)} (praça ${tb.r.regiao})`,v:o.total-tb.total}]:[])};
        if(ib>=0) res.splice(ib,1,on); else { res.push(on); const k=nao.findIndex(n=>n.t.id===ig.tabela); if(k>=0) nao.splice(k,1); }
      } else if(o&&!o.ok&&o.tipoErro==='nao_atende'){
        // a própria transportadora informou que não atende o destino: sai do ranking (mesmo que a tabela tenha preço)
        if(ib>=0) res.splice(ib,1);
        { const k=nao.findIndex(n=>ig.tabela&&n.t.id===ig.tabela); if(k>=0) nao.splice(k,1); }
        nao.push({naoAtendeOnline:true,t:tb?tb.t:{id:'api-'+ig.id,transportadora:o.transportadora},msg:`não atende este destino (informado pela transportadora${o.mensagem?': '+o.mensagem:''})`});
      } else if(o&&!o.ok&&!tb){
        // a tabela também não cotou: uma linha só, com o motivo da API
        { const k=nao.findIndex(n=>ig.tabela&&n.t.id===ig.tabela); if(k>=0) nao.splice(k,1); }
        nao.push({t:{id:'api-'+ig.id,transportadora:o.transportadora},msg:o.tipoErro==='recusou'?`recusou a cotação: ${o.mensagem||o.erro}`:`sem resposta da API (${o.erro})`});
      } else if(tb){
        const erro=o&&!o.ok?o.erro:(pend?'consulta online em andamento':'sem resposta da API');
        tb.on={fonte:'tabela',online:null,tabela:+tb.total.toFixed(2),praca_tabela:tb.r.regiao,id:null,prazo:null,erro};
      }
    }
  }
  // ordem: menor preço; no empate, menor prazo
  const prazoN=x=>{ const m=String(x.rv.prazo||x.r.prazo||'').match(/\d+/); return m?+m[0]:999; };
  res.sort((a,b)=>(a.total-b.total)||(prazoN(a)-prazoN(b)));
  ULT={uf,peso,nf,pt,m3,icms:op.icms,res,nao};
  if(onReq) agendarOnline(onReq,onChave);
  desenharProgresso(onReq?onChave:null,nBase);
  if(OBS_CALC) try{ OBS_CALC(); }catch(e){ console.error(e); } // cotação feita dentro da proposta
  $('salvar').classList.toggle('hide',!res.length||!API_OK||!pode('acao.salvar_cotacao'));
  { const sel=$('s_transp'), ant=sel.value;
    sel.innerHTML=res.map((x,k)=>`<option value="${k}" data-n="${x.t.transportadora}">${x.t.transportadora} – ${brl(x.total)}${k?'':' (menor preço)'}</option>`).join('');
    const k=res.findIndex(x=>x.t.transportadora===(sel.dataset.escolhida||'')); sel.value=String(k>=0?k:0); }
  if(res.length) $('s_status').textContent='';
  if(res.length&&API_OK) desenharManualCalc();
  // Todas as transportadoras aparecem na lista: as que não cotaram vêm no fim, com o motivo.
  const xOn=onChave&&ONL.atual&&ONL.atual.chave===onChave?ONL.atual:null;
  const semCot=[
    ...ONL.integ.filter(ig=>onReq&&!ig.tabela&&(!xOn||xOn.pend.has(ig.id))).map(ig=>({nome:ig.transportadora,motivo:'consultando online…',pend:true})),
    ...nao.map(n=>({nome:n.t.transportadora,motivo:n.naoAtendeOnline?'não atende este destino (informado pela transportadora)':(n.msg||'sem cotação')}))
  ].sort((a,b)=>(b.pend?1:0)-(a.pend?1:0)||a.nome.localeCompare(b.nome,'pt-BR'));
  const cardsSem=semCot.map((n,k)=>`<div class="r sem"><div class="rh"><div class="pos">${res.length+k+1}</div>
      <div class="nm"><b>${esc(n.nome)}</b><span>${n.pend?'<span class="gira-mini"></span> ':''}${esc(n.motivo)}</span></div>
      <div class="prz">—<small>prazo</small></div><div class="val">—<small>${n.pend?'aguardando':'sem cotação'}</small></div></div></div>`).join('');
  const simples=$('simples').checked;
  $('out').classList.toggle('simple',simples); $('avisos').classList.toggle('hide',simples);
  if(simples){
    let h=res.map((x,k)=>{ const prazo=x.rv.prazo||x.r.prazo;
      return `<div class="r ${k?'':'best'}"><div class="rh"><div class="pos">${k+1}</div>
      <div class="nm"><b>${x.t.transportadora} ${k?'':'<span class="tag">Melhor opção</span>'}</b>${x.rv.fonte==='api'?`<span><span class="badge b-api">online</span> valor oficial da transportadora${numCotOnline(x)}${x.it[1]&&Math.abs(x.it[1].v)>0.01?` · a tabela dá ${brl(Math.abs(x.it[1].v))} ${x.it[1].v>0?'a menos':'a mais'}`:''}</span>`:`<span><span class="badge b-tab">tabela</span>${x.on?(x.on.erro==='consulta online em andamento'?(x.t.tabelaDesatualizada?' <span class="aviso">tabela desatualizada · aguarde a cotação online…</span>':' consultando online…'):(x.t.tabelaDesatualizada?' <span class="aviso">online indisponível · tabela desatualizada, confira o valor</span>':' online indisponível')):''}${x.rv.fonte==='man'?` · praça ${x.r.regiao} a confirmar`:''}</span>`}</div>
      <div class="prz">${prazo?fp(prazo):'não informado'}<small>prazo</small></div>
      <div class="val">${brl(x.total)}<small>${k?'+'+brl(x.total-res[0].total):'menor preço'}</small></div></div></div>`;}).join('');
    h+=cardsSem;
    $('out').innerHTML=h+onStatus(onChave); return;
  }
  let h=res.map((x,k)=>{
    const dif=k?` <small>+${brl(x.total-res[0].total)} (${((x.total/res[0].total-1)*100).toFixed(1)}%)</small>`:'<small>menor preço</small>';
    const prazo=x.rv.prazo||x.r.prazo;
    const bcls={lista:'b-lista',cap:'b-cap',man:'b-man',api:'b-api'}[x.rv.fonte];
    const bpNota=x.on&&x.on.fonte==='tabela'?` · <span class="aviso">${x.on.erro==='consulta online em andamento'?'consultando online…':'cotação online indisponível: '+esc(x.on.erro)}</span>`:'';
    return `<div class="r ${k?'':'best'}"><div class="rh"><div class="pos">${k+1}</div>
      <div class="nm"><b>${x.t.transportadora} ${k?'':'<span class="tag">Melhor opção</span>'}</b><span>${x.r.regiao}<span class="badge ${bcls}">${x.rv.txt}</span>${prazo?' · prazo '+fp(prazo):''}${x.rv.freq?' · saídas '+x.rv.freq:''}${x.rv.fonte==='api'?numCotOnline(x):''}${bpNota}</span></div>
      <div class="val">${brl(x.total)}${dif}</div></div>
      <div class="det">${x.rv.op&&x.rv.op.length>1?`<label>Praça usada no cálculo</label><select data-t="${x.t.id}">${x.rv.op.map(o=>`<option value="${o.i}" ${o.i==x.rv.i?'selected':''}>${o.r.regiao}</option>`).join('')}</select>`:''}
      ${x.pT!==pt?`<div class="small" style="margin:8px 0">Peso taxado nesta transportadora: <b>${x.pT.toLocaleString('pt-BR')} kg</b> (isenta de cubagem até ${x.t.isentoCubM3.toLocaleString('pt-BR')} m³)</div>`:''}
      <table><tr><th>Componente</th><th>Base</th><th class="n">Valor</th></tr>
      ${x.it.map(i=>`<tr><td>${i.n}</td><td class="small">${i.d}</td><td class="n">${brl(i.v)}</td></tr>`).join('')}
      ${x.api?'':`<tr><td>Subtotal</td><td></td><td class="n">${brl(x.sub)}</td></tr>`}
      ${x.icms?`<tr><td>ICMS</td><td class="small">${x.al}% por dentro</td><td class="n">${brl(x.icms)}</td></tr>`:''}${x.semIcms?`<tr><td>ICMS</td><td class="small">não cobrado pela transportadora neste destino</td><td class="n">—</td></tr>`:''}
      <tr class="tot"><td>Total</td><td></td><td class="n">${brl(x.total)}</td></tr></table></div></div>`;}).join('');
  h+=cardsSem;
  $('out').innerHTML=h+onStatus(onChave);
  $('out').querySelectorAll('.r:not(.sem) .rh').forEach(e=>e.onclick=()=>e.parentNode.classList.toggle('open'));
  $('out').querySelectorAll('.det select').forEach(s=>{ s.onclick=e=>e.stopPropagation(); s.onchange=()=>{override[s.dataset.t]=+s.value;calc();}; });
  const b=$('out').querySelector('.r'); if(b) b.classList.add('open');
  const av=[];
  if(res.some(x=>x.rv.fonte==='man')) av.push('Bento Brasil e Braspress ainda não têm lista de cidades. Fora das capitais, confira a praça no detalhe de cada uma.');
  if(res.some(x=>x.t.id==='bp'&&/\((Exp|Imp)\)/.test(x.r.regiao))) av.push('Braspress tem duas tarifas para São Paulo capital, (Exp) e (Imp). O cálculo usa a (Exp) até confirmarmos qual vale para a Proloplast.');
  if(['PA','PI','AM','AP'].includes(uf)) av.push('Bento Brasil: PA5, PI3, Manaus, Macapá e Santana só com cotação prévia.');
  av.push('A coluna "Tonelada" das tabelas Trânsito Brasil e TJB não diz se o valor é excedente ou peso total. Use o seletor em "Regras" e confirme com um CT-e real.');
  $('avisos').innerHTML=av.map(a=>'• '+a).join('<br>');
}

document.querySelectorAll('#tonmode button').forEach(b=>b.onclick=()=>{tonMode=b.dataset.m;document.querySelectorAll('#tonmode button').forEach(x=>x.classList.toggle('on',x===b));calc();});
['simples','peso','nf','m3','c','l','a','qv','icms','dep','o_tde','o_tda','o_trt','o_ag','o_pal','doc_dest'].forEach(id=>$(id).addEventListener('input',calc));

// ---------- Botão Cotar / Limpar (19/11/2026) ----------
// A cotação (tabelas + APIs das transportadoras) só roda ao clicar em "Cotar" (ou Enter num campo).
// COTADO guarda os dados usados na última cotação; mudou algum, a tela pede para cotar de novo.
let COTADO=null;
const chaveEntrada=()=>JSON.stringify([dest.cep||'',dest.uf||'',dest.cidade||'',...['peso','nf','m3','c','l','a','qv','doc_dest'].map(id=>$(id).value.trim()),
  ...['icms','dep','o_tde','o_tda','o_trt','o_ag','o_pal'].map(id=>$(id).checked),tonMode]);
function faltaParaCotar(){
  if(!dest.uf) return 'Informe o CEP ou a cidade de destino.';
  if(!(+$('peso').value>0)) return 'Informe o peso.';
  if(!(+$('nf').value>0)) return 'Informe o valor da NF.';
  return null;
}
function telaSemCotacao(){
  $('salvar').classList.add('hide'); $('progresso').classList.add('hide'); $('avisos').innerHTML='';
  const falta=faltaParaCotar();
  $('out').innerHTML=`<div class="card vazio"><b>${COTADO?'Os dados mudaram desde a última cotação.':'Nenhuma cotação ainda.'}</b><br>
    <span class="small">${falta?esc(falta)+' Depois clique em <b>Cotar</b>.':'Confira os dados e clique em <b>Cotar</b> para buscar os valores das transportadoras.'}</span></div>`;
  $('cotar_msg').textContent='';
}
function cotarAgora(){
  const falta=faltaParaCotar();
  if(falta){ $('cotar_msg').className='small err'; $('cotar_msg').textContent=falta; return; }
  COTADO=chaveEntrada(); ONL.atual=null; // consulta as APIs de novo (o servidor reaproveita a consulta igual do mesmo dia)
  $('cotar_msg').className='small'; $('cotar_msg').textContent='';
  calc();
  if(window.innerWidth<1000) $('out').scrollIntoView({behavior:'smooth',block:'start'});
}
$('btn_cotar').onclick=cotarAgora;
['cep','cid','doc_dest','peso','nf','m3','c','l','a','qv'].forEach(id=>$(id).addEventListener('keydown',e=>{ if(e.key==='Enter'){ e.preventDefault(); setTimeout(cotarAgora,50); } }));
// Limpa a tela para a próxima cotação (dimensões e volumes voltam ao padrão).
function limparTela(){
  ['cep','cid','doc_dest','peso','nf','m3','b_num','s_cliente','s_pedido','s_obs'].forEach(id=>{ if($(id)) $(id).value=''; });
  $('c').value='0.16'; $('l').value='0.40'; $('a').value='0.55'; $('qv').value='1';
  BLING_PED=null; $('b_status').innerHTML=''; $('b_cots').innerHTML=''; $('s_status').textContent=''; $('s_transp').dataset.escolhida='';
  MAN_PEND=[]; SALVA=null; MAN_GRAV=[]; if(typeof desenharListaPend==='function') desenharListaPend();
  COTADO=null; ONL.atual=null; override={};
  setDest({uf:'',cidade:''},'limpar'); atualizarVinculo();
  window.scrollTo({top:0,behavior:'smooth'}); $('b_num').focus();
}
$('btn_limpar').onclick=limparTela;
document.addEventListener('click',e=>{ if(e.target.closest('button[data-novacot]')) limparTela(); });

// Nº da cotação devolvido pela API da transportadora (para conferir ou fechar o frete com ela), com botão de copiar.
const numCotOnline=x=>x.on&&x.on.id?` · cotação nº <b class="mono">${esc(x.on.id)}</b> <a href="#" class="small" data-copiar="${esc(x.on.id)}" title="Copiar o nº da cotação">copiar</a>`:'';
document.addEventListener('click',async e=>{ const a=e.target.closest('a[data-copiar]'); if(!a) return; e.preventDefault(); e.stopPropagation();
  try{ await navigator.clipboard.writeText(a.dataset.copiar); a.textContent='copiado ✓'; }catch(_){ a.textContent='selecione e copie'; }
  setTimeout(()=>{ a.textContent='copiar'; },2000); });
// ---------- Cotação online nas transportadoras (API) ----------
// Cada transportadora com API é consultada numa chamada própria, em paralelo: a tela acompanha uma a uma.
// ONL.atual = { chave, resultados: {id: resultado}, pend: Set(ids em andamento), ini, fim, remetente, destinatarioGenerico }
const ONL={integ:[],atual:null,timer:null};
function reqOnline(peso,nf,m3){
  const cep=String(dest.cep||'').replace(/\D/g,'').padStart(8,'0');
  if(!dest.cep||cep.length!==8||!(peso>0)||!(nf>0)) return null;
  const c=+$('c').value, l=+$('l').value, a=+$('a').value, qv=+$('qv').value||1;
  return {cepDestino:cep,peso,vlrMercadoria:nf,volumes:qv,m3:(c*l*a>0)?null:m3,
    cubagem:c*l*a>0?[{comprimento:c,largura:l,altura:a,volumes:qv}]:[],cnpjDestinatario:$('doc_dest').value.replace(/\D/g,'')};
}
function agendarOnline(req,chave){
  if(ONL.atual&&ONL.atual.chave===chave) return;
  clearTimeout(ONL.timer);
  const at=ONL.atual={chave,resultados:{},pend:new Set(ONL.integ.map(i=>i.id)),ini:null,fim:null};
  ONL.timer=setTimeout(()=>{ at.ini=Date.now();
    for(const ig of ONL.integ){
      api('/api/online/cotar',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...req,integracao:ig.id})})
        .then(r=>{ if(r.remetente) at.remetente=r.remetente; at.destinatarioGenerico=r.destinatarioGenerico;
          at.resultados[ig.id]=r.resultados[0]||{ok:false,erro:'integração desativada',transportadora:ig.transportadora}; })
        .catch(e=>{ at.resultados[ig.id]={ok:false,erro:e.message,transportadora:ig.transportadora}; })
        .finally(()=>{ at.pend.delete(ig.id); if(!at.pend.size) at.fim=Date.now(); if(ONL.atual===at) calc(); });
    } },900);
}
const onPendente=()=>!!(ONL.atual&&ONL.atual.pend.size);
function desenharProgresso(chave,nTabelas){
  const el=$('progresso');
  if(!ULT||!ULT.res.length&&!ULT.nao.length){ el.classList.add('hide'); return; }
  const x=chave&&ONL.atual&&ONL.atual.chave===chave?ONL.atual:null;
  const online=chave?ONL.integ:[], pend=online.filter(i=>!x||x.pend.has(i.id));
  // transportadoras: as de tabela (já calculadas) + as só online (sem tabela)
  const total=nTabelas+online.filter(i=>!i.tabela).length, feitas=total-pend.length;
  const falhas=x?online.filter(i=>x.resultados[i.id]&&!x.resultados[i.id].ok):[];
  const chip=i=>{ const r=x.resultados[i.id], tip=esc(r.mensagem||r.erro);
    if(r.tipoErro==='nao_atende') return `<span class="chip-info" title="${tip}">${esc(i.transportadora)}: não atende este destino</span>`;
    if(r.tipoErro==='recusou') return `<span class="chip-info" title="${tip}">${esc(i.transportadora)}: ${esc((r.mensagem||'recusou a cotação').slice(0,60))}</span>`;
    return `<span class="chip-erro" title="${tip}">${esc(i.transportadora)}: sem resposta da API${i.tabela?' (valor da tabela)':''}</span>`; };
  const pct=total?Math.round(feitas/total*100):100, fim=!pend.length;
  el.classList.remove('hide'); el.classList.toggle('ok',fim);
  el.querySelector('.pg-txt').innerHTML=`<span class="gira"></span><span class="marca-ok">✓</span>
    <span>${fim?'Todas as cotações concluídas':'Cotando…'} <b>${feitas} de ${total}</b> (${pct}%)</span>
    ${online.length?`<span class="small">${fim?(x&&x.fim&&x.ini?`· online em ${((x.fim-x.ini)/1000).toLocaleString('pt-BR',{maximumFractionDigits:1})} s`:''):'· aguardando:'}</span>`:''}
    ${pend.map(i=>`<span class="chip-pend">${esc(i.transportadora)}</span>`).join('')}
    ${falhas.length?`<span class="esp"></span>${falhas.map(chip).join('')}`:''}`;
  el.querySelector('.pg-barra i').style.width=pct+'%';
}
function onStatus(chave){
  if(!ONL.integ.length||!chave) return '';
  const x=ONL.atual&&ONL.atual.chave===chave?ONL.atual:null; if(!x) return '';
  const f=Object.values(x.resultados).filter(r=>!r.ok&&r.tipoErro!=='nao_atende'&&r.tipoErro!=='recusou');
  return f.length?`<div class="na"><b>Sem resposta da API</b> (problema de conexão, não de atendimento) – ${f.map(r=>`${esc(r.transportadora)}: ${esc(r.erro)}`).join('<br>')}</div>`:'';
}
async function iniciarOnline(){
  try{ const s=await api('/api/online/status'); ONL.integ=s.integracoes.filter(i=>i.ativa); if(ONL.integ.length) calc(); }catch(e){ /* sem API */ }
}

// ---------- Propostas feitas aqui (gravadas no Bling) ----------
// A cotação do frete roda dentro da proposta: usa o mesmo motor da calculadora (os campos da calculadora são
// preenchidos por trás e o resultado é mostrado aqui). Cada cotação concluída fica no histórico da proposta.
let EU_VEND=null, EU_EMAIL=''; // vendedor padrão do usuário logado (Usuários e perfis)
let PA=null, PA_LISTA=[], PA_COT=null, PA_INFO={}, PA_MANUAL={peso:false,nf:false}, PA_OPC=null, PA_TRS=null, PA_FORMAS=null, PA_VENDS=null;
const nBR=v=>{ let s=String(v??'').trim(); if(!s) return 0; if(s.includes(',')) s=s.replace(/\./g,'').replace(',','.'); return +s||0; };
const n4=v=>(+v||0).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:4});
const n3=v=>(+v||0).toLocaleString('pt-BR',{maximumFractionDigits:3});
const r2p=v=>Math.round(((+v||0)+Number.EPSILON)*100)/100;
const paSit=p=>`<span class="pa-sit ${p.estado}">${esc(p.texto)}</span>`;
const jsonPost=b=>({method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b||{})});
const pctTxt=v=>String(+v||0).replace('.',',')+'%';
async function listarPropostas(){
  const q=new URLSearchParams(); ['busca','estado','de','ate'].forEach(k=>{ const v=$('pa_'+k).value.trim(); if(v) q.set(k,v); });
  $('pa_out').innerHTML='<div class="small">Carregando…</div>';
  let r; try{ r=await api('/api/propostas-app?'+q); }catch(e){ $('pa_out').innerHTML=`<div class="aviso">${esc(e.message)}</div>`; return; }
  PA_LISTA=r.propostas||[];
  if(!PA_LISTA.length){ $('pa_out').innerHTML='<div class="small">Nenhuma proposta. Clique em <b>+ Nova proposta</b>.</div>'; return; }
  const alt=PA_LISTA.filter(p=>p.estado==='alterada_bling').length;
  $('pa_out').innerHTML=(alt?`<p class="aviso">${alt} proposta(s) alterada(s) no Bling depois do último envio.</p>`:'')+`<div class="tbl-wrap"><table id="pa_tab"><tr><th>Nº aqui</th><th>Nº no Bling</th><th>Pedido</th><th>Data</th><th>Cliente</th><th>Transportadora</th><th class="n">Frete original</th><th class="n">Frete cobrado</th><th class="n">Total (sem impostos)</th><th class="n">Total no Bling</th><th>Situação</th><th>Atualizada</th></tr>
  ${PA_LISTA.map((p,i)=>`<tr class="lin" data-i="${i}"><td>${p.id}</td><td>${p.bling_numero?'<b>'+esc(p.bling_numero)+'</b>':'—'}</td><td>${p.pedido_numero?'<b>'+esc(p.pedido_numero)+'</b>':'—'}</td><td>${dataBR(p.data)}</td><td>${esc(p.cliente||'—')}</td>
   <td>${esc(p.transportadora||'—')}</td><td class="n">${p.frete_original!=null?brl(+p.frete_original):'—'}${p.frete_cotado!=null&&Math.abs(p.frete_original-p.frete_cotado)>0.005?'<div class="small">negociado</div>':''}</td><td class="n">${brl(+p.frete||0)}</td>
   <td class="n">${brl(p.total)}</td><td class="n">${p.bling_total!=null?brl(+p.bling_total):'—'}</td><td>${paSit(p)}${p.campos&&p.campos.length?`<div class="small">${esc(p.campos.join(', '))}</div>`:''}</td>
   <td class="small">${dataBR(p.atualizado_em)} · ${esc(p.atualizado_por||'')}</td></tr>`).join('')}</table></div>`;
  $('pa_tab').querySelectorAll('tr.lin').forEach(tr=>tr.onclick=()=>abrirProposta(PA_LISTA[+tr.dataset.i].id));
}
function mostrarEditor(sim){ $('pa_lista').classList.toggle('hide',sim); $('pa_ed').classList.toggle('hide',!sim); $('pa_previa').innerHTML=''; $('pa_status').textContent=''; if(!sim) PA_COT=null; window.scrollTo(0,0); }
async function pctPara(contatoId){ try{ const r=await api('/api/acrescimo/cliente?contato_id='+(contatoId||'')); return r; }catch(e){ return {pct:0,origem:'padrao'}; } }
async function novaProposta(){
  PA={id:null,data:new Date(Date.now()-3*3600e3).toISOString().slice(0,10),itens:[],desconto:0,frete:0,frete_original:0,observacoes:'',observacao_interna:'',estado:'rascunho',texto:'Rascunho (só aqui)'};
  const ac=await pctPara(null); PA.acrescimo_pct=ac.pct; PA.acrescimo_origem=ac.origem; PA._regra=ac;
  if(EU_VEND){ PA.vendedor_id=EU_VEND.id; PA.vendedor_nome=EU_VEND.nome; }
  PA_MANUAL={peso:false,nf:false}; PA_COT=null; PA_OPC=null;
  preencherEditor(); mostrarEditor(true); $('pa_cli').focus();
}
async function abrirProposta(id){
  try{ PA=await api('/api/propostas-app/'+id); }catch(e){ alert(e.message); return; }
  PA_MANUAL={peso:PA.peso!=null,nf:PA.valor_nf!=null}; PA_COT=null; PA_OPC=null;
  preencherEditor(); mostrarEditor(true); carregarHistoricoPA();
  pctPara(PA.contato_id).then(ac=>{ PA._regra=ac; totaisPA(); });
  if(PA.pedido_id) verificarPedidoPA();
}
function preencherEditor(){
  const p=PA;
  $('pa_tit').textContent=p.id?`Proposta nº ${p.id}${p.bling_numero?' · Bling nº '+p.bling_numero:''}`:'Nova proposta';
  $('pa_sit').innerHTML=paSit(p);
  $('pa_alerta').innerHTML=p.estado==='alterada_bling'?`<div class="aviso" style="margin:8px 0">Esta proposta foi alterada no Bling depois do último envio (${esc((p.campos||[]).join(', '))}). Use <b>Trazer a versão do Bling</b> para ficar com ela, ou envie a daqui para sobrescrever.</div>`:'';
  $('pa_cli').value=''; mostrarCliente();
  $('pa_data').value=p.data?String(p.data).slice(0,10):''; $('pa_aos').value=p.aos_cuidados_de||'';
  $('pa_cep').value=p.cep?fmtCep(+p.cep):''; $('pa_peso').value=p.peso!=null?n3(p.peso):''; $('pa_nf').value=p.valor_nf!=null?n2(p.valor_nf):''; $('pa_vol').value=p.volumes||'';
  $('pa_prazo').value=p.prazo||''; $('pa_pct').value=String(+p.acrescimo_pct||0).replace('.',',');
  $('pa_forig').value=n2(p.frete_original!=null?p.frete_original:p.frete); $('pa_desc').value=n2(p.desconto);
  $('pa_obs').value=p.observacoes||''; $('pa_obsi').value=p.observacao_interna||'';
  { const l=linhaSalvaPA(p); PA._linhas=[...new Set([...(PA._linhas||[]),...(l?[l]:[])])]; }
  const temPed=!!p.pedido_id;
  $('pa_trazer').classList.toggle('hide',!p.bling_id||temPed); $('pa_excluir').classList.toggle('hide',!p.id||!!p.bling_id);
  $('pa_pedido').classList.toggle('hide',!p.bling_id||temPed);
  ['pa_salvar','pa_enviar','pa_cotar'].forEach(i=>$(i).classList.toggle('hide',temPed));
  $('pa_ped_info').innerHTML=temPed?`<div class="card ok-txt" style="margin:8px 0">Esta proposta virou o <b>pedido nº ${esc(p.pedido_numero||p.pedido_id)}</b> no Bling${p.pedido_total!=null?' · total '+brl(+p.pedido_total):''} · gerado por ${esc(p.pedido_por||'')} em ${horaBR(p.pedido_em)}. A proposta não pode mais ser alterada aqui.</div>`:'';
  $('pa_enviar').textContent=p.bling_id?'Salvar e atualizar no Bling':'Salvar e criar no Bling';
  $('pa_hist').classList.toggle('hide',!p.id); $('pa_hist_n').textContent=p.n_cotacoes?`(${p.n_cotacoes})`:'';
  if(!PA_COT) $('pa_cot_res').innerHTML='';
  desenharTransp(); carregarTranspPA(); desenharFormas(); carregarFormasPA(); desenharVendedores(); carregarVendedoresPA(); $('pa_cond').value=p.condicao_pagamento||'';
  desenharItens();
}
function mostrarCliente(){
  const p=PA;
  $('pa_cli_sel').innerHTML=p.contato_id?`<b>${esc(p.cliente||'')}</b> ${p.documento?'· '+esc(p.documento):''} · código ${p.contato_id}${p.cidade?` · entrega em ${esc(p.cidade)}/${esc(p.uf||'')}`:''}`:'<span class="aviso">nenhum cliente escolhido</span>';
}
function desenharItens(){
  const tb=$('pa_itens');
  tb.innerHTML=PA.itens.length?PA.itens.map((i,k)=>`<tr data-k="${k}"><td>${esc(i.codigo||'')}</td><td><input data-c="descricao" value="${esc(i.descricao||'')}"></td><td>${esc(i.unidade||'')}</td>
    <td class="num"><input class="num" data-c="quantidade" inputmode="decimal" value="${n4(i.quantidade)}"></td><td class="num"><input class="num" data-c="valor" inputmode="decimal" value="${n6(i.valor)}" title="Preço de lista"></td>
    <td class="num"><input class="num" data-c="desconto" inputmode="decimal" style="max-width:70px" value="${+i.desconto?(+i.desconto).toLocaleString('pt-BR',{maximumFractionDigits:4}):''}" title="${+i.desconto?String(+i.desconto).replace('.',',')+'%':''}" placeholder="0"></td><td class="num"><input class="num" data-c="liq" inputmode="decimal" title="Preço com desconto: ao alterar, o Desc % é recalculado pelo preço de lista" value="${n6(liqUn(i))}"></td>
    <td class="num"><input class="num" data-c="aliquota_ipi" inputmode="decimal" style="max-width:70px" value="${i.aliquota_ipi!=null?String(i.aliquota_ipi).replace('.',','):''}" placeholder="—"></td><td class="num" data-tot>${brl(liqTot(i))}</td>
    <td><button class="btn btn2" data-rm title="Remover">✕</button></td></tr>`).join(''):'<tr><td colspan="10" class="small">Nenhum item. Busque um produto abaixo.</td></tr>';
  tb.querySelectorAll('input').forEach(inp=>inp.onchange=()=>{ const k=+inp.closest('tr').dataset.k, c=inp.dataset.c; if(c==='liq'){ const it=PA.itens[k], un=nBR(inp.value), lista=+it.valor||0;
      if(!(lista>0)||un>=lista){ if(!(lista>0)||un>lista) it.valor=un; it.desconto=0; } else it.desconto=Math.round((1-un/lista)*100*1e6)/1e6;
      setTimeout(desenharItens,0); return; }
    PA.itens[k][c]=c==='descricao'?inp.value:(c==='aliquota_ipi'&&!inp.value.trim()?null:c==='desconto'?Math.min(99.99,Math.max(0,nBR(inp.value))):nBR(inp.value)); setTimeout(desenharItens,0); });
  tb.querySelectorAll('[data-rm]').forEach(b=>b.onclick=()=>{ PA.itens.splice(+b.closest('tr').dataset.k,1); setTimeout(desenharItens,0); });
  totaisPA(); estimarCarga();
}
// peso e valor da NF pelos itens (peso dos produtos/kits do Bling; IPI pela alíquota usada antes no produto)
async function estimarCarga(){
  const ids=[...new Set(PA.itens.map(i=>i.produto_id).filter(Boolean))].filter(id=>!(id in PA_INFO));
  if(ids.length){ try{ const r=await api('/api/propostas-app/produtos-info?ids='+ids.join(',')); r.produtos.forEach(p=>PA_INFO[p.id]=p); }catch(e){ ids.forEach(id=>PA_INFO[id]={id,peso:null,aliquota_ipi:null}); } }
  let peso=0, ipi=0, semPeso=0, semIpi=0;
  PA.itens.forEach(i=>{ const x=PA_INFO[i.produto_id]||{}; const tot=liqTot(i);
    if(x.peso>0) peso+=x.peso*(+i.quantidade||0); else semPeso++;
    const al=i.aliquota_ipi!=null?+i.aliquota_ipi:x.aliquota_ipi; if(al!=null) ipi+=tot*al/100; else semIpi++; });
  const prod=r2p(PA.itens.reduce((s,i)=>s+liqTot(i),0));
  const nf=r2p(prod-nBR($('pa_desc').value)+ipi);
  PA._est={peso:Math.round(peso*1000)/1000,nf,ipi:r2p(ipi),semPeso,semIpi};
  if(!PA_MANUAL.peso&&PA.itens.length) $('pa_peso').value=peso>0?n3(PA._est.peso):'';
  if(!PA_MANUAL.nf&&PA.itens.length) $('pa_nf').value=nf>0?n2(nf):'';
  $('pa_carga').innerHTML=PA.itens.length?`Pelos itens: peso <b>${n3(PA._est.peso)} kg</b>${semPeso?` <span class="aviso">(${semPeso} item(ns) sem peso no Bling)</span>`:''} · NF <b>${brl(nf)}</b>${PA._est.ipi?` (com IPI estimado de ${brl(PA._est.ipi)})`:''}${semIpi?` <span class="small">· ${semIpi} item(ns) sem IPI conhecido</span>`:''}${PA_MANUAL.peso||PA_MANUAL.nf?' · <a href="#" id="pa_recalc">usar os valores dos itens</a>':''}`:'';
  const a=$('pa_recalc'); if(a) a.onclick=e=>{ e.preventDefault(); PA_MANUAL={peso:false,nf:false}; estimarCarga(); };
}
const liqUn=i=>(+i.valor||0)*(1-(+i.desconto||0)/100), liqTot=i=>r2p((+i.quantidade||0)*liqUn(i));
const n6=v=>(+v||0).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:6});
const ipiPA=()=>r2p(PA.itens.reduce((s,i)=>s+(i.aliquota_ipi!=null?(liqTot(i))*(+i.aliquota_ipi)/100:0),0));
function totaisPA(){
  const prod=r2p(PA.itens.reduce((s,i)=>s+liqTot(i),0));
  const d=nBR($('pa_desc').value), orig=nBR($('pa_forig').value), pct=+PA.acrescimo_pct||0, cob=r2p(orig*(1+pct/100));
  const rg=PA._regra;
  $('pa_pct_info').innerHTML=PA.acrescimo_origem==='manual'?`ajustado nesta proposta${rg?` · <a href="#" id="pa_pct_regra">voltar a ${pctTxt(rg.pct)} (${rg.origem==='cliente'?'do cliente':'padrão'})</a>`:''}`:(PA.acrescimo_origem==='cliente'?'do cliente':'padrão');
  const lk=$('pa_pct_regra'); if(lk) lk.onclick=e=>{ e.preventDefault(); PA.acrescimo_pct=rg.pct; PA.acrescimo_origem=rg.origem; $('pa_pct').value=String(rg.pct).replace('.',','); totaisPA(); };
  $('pa_fcob').textContent=brl(cob);
  const neg=PA.frete_cotado!=null&&Math.abs(orig-PA.frete_cotado)>0.005;
  $('pa_neg').innerHTML=neg?`<span class="aviso">Valor negociado: cotado ${brl(+PA.frete_cotado)}, original ${brl(orig)} (${orig<PA.frete_cotado?'economia de '+brl(PA.frete_cotado-orig):'acima do cotado'}). Ao salvar, fica registrado na cotação (Divergências → "Desconto ou negociação").</span>`:(PA.frete_cotado!=null?`<span class="small">Valor cotado: ${brl(+PA.frete_cotado)}${PA.cotacao_online?' · nº da cotação na transportadora '+esc(PA.cotacao_online):''}</span>`:'');
  if($('pa_cond')) previaParcelas();
  const ipiT=ipiPA();
  $('pa_tot').innerHTML=`<span>Produtos: <b>${brl(prod)}</b></span><span>Desconto: <b>${brl(d)}</b></span><span>IPI: <b>${brl(ipiT)}</b></span><span>Frete cobrado: <b>${brl(cob)}</b></span><span>Total com IPI: <b>${brl(r2p(prod-d+ipiT+cob))}</b></span>${PA.bling_total!=null?`<span>Total no Bling (com impostos): <b>${brl(+PA.bling_total)}</b></span>`:''}`;
}
function lerEditor(){
  return {...PA, data:$('pa_data').value, aos_cuidados_de:$('pa_aos').value.trim(), transportadora:PA.transportadora||null, prazo:$('pa_prazo').value.trim(),
    transportador_id:PA.transportador_id||null, acrescimo_pct:PA.acrescimo_pct, acrescimo_origem:PA.acrescimo_origem==='manual'?'manual':'regra', frete_original:nBR($('pa_forig').value), desconto:nBR($('pa_desc').value),
    cep:$('pa_cep').value.replace(/\D/g,''), peso:$('pa_peso').value.trim()?nBR($('pa_peso').value):null, valor_nf:$('pa_nf').value.trim()?nBR($('pa_nf').value):null, volumes:$('pa_vol').value.trim()||null,
    observacoes:$('pa_obs').value, observacao_interna:$('pa_obsi').value,
    vendedor_id:$('pa_vend').value||null, vendedor_nome:$('pa_vend').value?$('pa_vend').selectedOptions[0].textContent:null,
    forma_pagamento_id:$('pa_forma').value||null, forma_pagamento:$('pa_forma').value?$('pa_forma').selectedOptions[0].textContent:null, condicao_pagamento:$('pa_cond').value.trim()};
}
// ----- observações no padrão do envio da cotação (o mesmo de src/propostaBling.js) -----
// Observação interna: bloco "Frete cotado" (transportadora, nº da cotação online, custo real e prazo).
// Observações: linha compacta cotação/valor.prazo (ex.: 23569/18715.4) e a linha da condição de pagamento.
const OBS_INI='--- Frete cotado (Gestão de Frete) ---', OBS_FIM='--- fim do frete cotado ---';
const prazoObs=p=>{ if(p==null||p==='') return null; const n=parseInt(p,10); return String(n)===String(p).trim()?(n===1?'1 dia útil':n+' dias úteis'):String(p); };
const blocoObsPA=d=>[OBS_INI,`Transportadora: ${d.transportadora}`,...(d.cotacaoOnline?[`Nº da cotação (online): ${d.cotacaoOnline}`]:[]),
  `Valor do frete (custo): R$ ${n2(d.valor)}`,`Prazo de entrega: ${prazoObs(d.prazo)||'não informado'}`,OBS_FIM].join('\n');
const linhaCompactaPA=d=>{ const dg=(+d.valor).toFixed(2).replace(/\D/g,'').replace(/^0+(?=\d)/,''), dias=String(d.prazo??'').match(/\d+/); return `${d.cotacaoOnline?String(d.cotacaoOnline).trim():''}/${dg}${dias?'.'+dias[0]:''}`; };
function juntarBlocoPA(txt,bloco){ txt=String(txt||''); const i=txt.indexOf(OBS_INI), f=i>=0?txt.indexOf(OBS_FIM,i):-1;
  if(i>=0&&f>=0) return (txt.slice(0,i)+bloco+txt.slice(f+OBS_FIM.length)).replace(/\n{3,}/g,'\n\n').trim();
  if(!bloco) return txt; return txt.trim()?txt.trimEnd()+'\n\n'+bloco:bloco; }
function juntarLinhaPA(txt,linha,antigas){ const L=String(txt||'').split(/\r?\n/); const i=L.findIndex(l=>antigas.includes(l.trim()));
  if(i>=0){ if(linha) L[i]=linha; else L.splice(i,1); return L.join('\n').trim(); }
  if(!linha) return String(txt||''); const t=String(txt||'').trimEnd(); return t?t+'\n'+linha:linha; }
function juntarCondicaoPA(txt){ const d=diasCond($('pa_cond').value); if(d==='erro') return txt;
  const L=String(txt||'').split(/\r?\n/).filter(l=>!l.trim().startsWith('Condição de pagamento:'));
  if(d){ const f=$('pa_forma').value?$('pa_forma').selectedOptions[0].textContent:''; L.push(`Condição de pagamento: ${d.length===1&&d[0]===0?'à vista':d.join('/')+' dias'}${f?' – '+f:''}`); }
  return L.join('\n').replace(/^\n+/,''); }
function linhaSalvaPA(p){ return p.transportadora&&+p.frete_original>0?linhaCompactaPA({valor:+p.frete_original,prazo:p.prazo,cotacaoOnline:p.cotacao_online}):null; }
function aplicarObsPadrao(){
  if(!PA) return;
  const v=nBR($('pa_forig').value), d=PA.transportadora&&v>0?{transportadora:PA.transportadora,valor:v,prazo:$('pa_prazo').value.trim(),cotacaoOnline:PA.cotacao_online}:null;
  const linha=d?linhaCompactaPA(d):'';
  $('pa_obsi').value=juntarBlocoPA($('pa_obsi').value,d?blocoObsPA(d):'');
  $('pa_obs').value=juntarCondicaoPA(juntarLinhaPA($('pa_obs').value,linha,PA._linhas||[]));
  if(linha) PA._linhas=[...new Set([...(PA._linhas||[]),linha])];
}
// ----- vendedor (cadastro do Bling) -----
async function carregarVendedoresPA(){ if(PA_VENDS) return; try{ PA_VENDS=(await api('/api/propostas-app/vendedores')).vendedores; }catch(e){ PA_VENDS=[]; } if(PA) desenharVendedores(); }
function desenharVendedores(){
  const sel=$('pa_vend'), at=PA.vendedor_id?String(PA.vendedor_id):'';
  const L=[...(PA_VENDS||[])]; if(at&&!L.some(v=>String(v.id)===at)) L.unshift({id:at,nome:PA.vendedor_nome||('vendedor '+at)});
  sel.innerHTML='<option value="">— o da proposta modelo —</option>'+L.map(v=>`<option value="${v.id}">${esc(v.nome)}</option>`).join(''); sel.value=at;
}
$('pa_vend').onchange=()=>{ PA.vendedor_id=$('pa_vend').value||null; PA.vendedor_nome=$('pa_vend').value?$('pa_vend').selectedOptions[0].textContent:null; };
// ----- condição de pagamento -----
async function carregarFormasPA(){ if(PA_FORMAS) return; try{ PA_FORMAS=(await api('/api/propostas-app/formas-pagamento')).formas; }catch(e){ PA_FORMAS=[]; $('pa_parc').innerHTML=`<span class="aviso">Formas de pagamento do Bling indisponíveis: ${esc(e.message)}</span>`; } if(PA) desenharFormas(); }
function desenharFormas(){
  const sel=$('pa_forma'), at=PA.forma_pagamento_id?String(PA.forma_pagamento_id):'';
  const L=[...(PA_FORMAS||[])]; if(at&&!L.some(f=>String(f.id)===at)) L.unshift({id:at,nome:PA.forma_pagamento||('forma '+at)});
  sel.innerHTML='<option value="">— escolha —</option>'+L.map(f=>`<option value="${f.id}">${esc(f.nome)}</option>`).join(''); sel.value=at; previaParcelas();
}
function diasCond(t){ t=String(t||'').trim().toLowerCase(); if(!t) return null; if(/^(a|à)\s*vista$|^0$/.test(t)) return [0];
  const d=t.replace(/dias?|d\b/g,' ').split(/[\/,;\s+]+/).filter(Boolean).map(Number);
  if(!d.length||d.some(x=>!Number.isInteger(x)||x<0||x>720)||d.some((x,i)=>i&&x<=d[i-1])) return 'erro'; return d; }
function previaParcelas(){
  const d=diasCond($('pa_cond').value);
  if(!d){ $('pa_parc').innerHTML=$('pa_forma').value?'<span class="small">Informe a condição em dias.</span>':''; return; }
  if(d==='erro'){ $('pa_parc').innerHTML='<span class="aviso">Use os dias separados por barra, em ordem crescente (ex.: 30/60/90), ou "à vista".</span>'; return; }
  const prod=r2p(PA.itens.reduce((s,i)=>s+liqTot(i),0));
  const tot=PA.bling_total!=null&&!PA.pendente?+PA.bling_total:r2p(prod-nBR($('pa_desc').value)+r2p(nBR($('pa_forig').value)*(1+(+PA.acrescimo_pct||0)/100))+ipiPA());
  const n=d.length, base=Math.floor(tot/n*100)/100, hoje=new Date(Date.now()-3*3600e3);
  const lin=d.map((x,i)=>`${n>1?(i+1)+"ª ":""}${brl(i===n-1?r2p(tot-base*(n-1)):base)} em ${new Date(hoje.getTime()+x*864e5).toLocaleDateString('pt-BR',{timeZone:'UTC'})}`);
  $('pa_parc').innerHTML=`${d.length===1&&d[0]===0?'À vista':n+'x'}: ${lin.join(' · ')}<br><span class="small">Estimativa sobre ${brl(tot)}. No pedido, as parcelas usam o total da proposta no Bling (com impostos), a partir da data do pedido. Na proposta, a condição sai nas observações.</span>`;
}
$('pa_cond').oninput=()=>{ previaParcelas(); aplicarObsPadrao(); }; $('pa_forma').onchange=()=>{ previaParcelas(); aplicarObsPadrao(); };
$('pa_prazo').addEventListener('input',aplicarObsPadrao);
async function salvarPA(msg='Salvo aqui.'){
  $('pa_status').textContent='Salvando…';
  try{ { const rg=PA._regra; PA=await api('/api/propostas-app',jsonPost(lerEditor())); PA._regra=rg; } preencherEditor(); $('pa_status').innerHTML=`<span class="ok-txt">${esc(msg)}</span>`; return true; }
  catch(e){ $('pa_status').innerHTML=`<span class="aviso">${esc(e.message)}</span>`; return false; }
}
// ----- cotação dentro da proposta -----
async function cotarNaProposta(){
  const cep=$('pa_cep').value.replace(/\D/g,''), peso=nBR($('pa_peso').value), nf=nBR($('pa_nf').value), vol=+$('pa_vol').value||1;
  const falta=cep.length!==8?'Informe o CEP de entrega (8 dígitos).':!(peso>0)?'Informe o peso.':!(nf>0)?'Informe o valor da NF.':null;
  if(falta){ $('pa_cot_res').innerHTML=`<div class="aviso">${falta}</div>`; return; }
  if(!PA.id&&!await salvarPA('Rascunho salvo.')) return; // o histórico de cotações fica ligado à proposta
  $('pa_cot_res').innerHTML='<div class="small"><span class="gira-mini"></span> Consultando o CEP…</div>';
  // preenche a calculadora (motor de cálculo) com os dados da proposta
  $('peso').value=peso; $('nf').value=nf; $('qv').value=vol; $('m3').value=''; $('c').value='0.16'; $('l').value='0.40'; $('a').value='0.55';
  $('doc_dest').value=String(PA.documento||'').replace(/\D/g,''); $('s_cliente').value=PA.cliente||''; $('s_pedido').value=''; BLING_PED=null;
  const n=+cep; $('cep').value=fmtCep(n); $('cep').dispatchEvent(new Event('input'));
  for(let k=0;k<100&&!(dest.cep===n&&dest.uf);k++) await new Promise(r=>setTimeout(r,100));
  if(dest.cep!==n||!dest.uf){ $('pa_cot_res').innerHTML='<div class="aviso">Não foi possível identificar a cidade deste CEP. Confira o número.</div>'; return; }
  OBS_CALC=aoCalcularProposta; COTADO=chaveEntrada(); ONL.atual=null;
  PA_COT={chave:COTADO,idCot:null,salvando:false,propostaId:PA.id,cidade:dest.cidade,uf:dest.uf};
  calc();
}
const resDeULT=()=>ULT.res.map(x=>({transportadora:x.t.transportadora,total:+x.total.toFixed(2),prazo:String(x.rv.prazo||x.r.prazo||''),
  fonte:x.on?x.on.fonte:(x.api?'online':'tabela'),cotacao_online:x.on&&x.on.id?String(x.on.id):null}));
function aoCalcularProposta(){
  if(!PA_COT||COTADO!==PA_COT.chave||!PA||PA.id!==PA_COT.propostaId||$('pa_ed').classList.contains('hide')||!ULT) return;
  const pend=onPendente();
  const sem=[...ONL.integ.filter(ig=>!ig.tabela&&pend&&ONL.atual&&ONL.atual.pend.has(ig.id)).map(ig=>({transportadora:ig.transportadora,motivo:'consultando online…'})),
    ...ULT.nao.map(n=>({transportadora:n.t.transportadora,motivo:n.naoAtendeOnline?'não atende este destino (informado pela transportadora)':(n.msg||'sem cotação')}))];
  desenharCotacaoPA({res:resDeULT(),sem,idCot:PA_COT.idCot,pend,titulo:`Cotação para ${esc(PA_COT.cidade)}/${esc(PA_COT.uf)} · ${n3(ULT.peso)} kg · NF ${brl(ULT.nf)}`});
  if(!pend&&!PA_COT.idCot&&!PA_COT.salvando&&ULT.res.length){
    PA_COT.salvando=true; const alvo=PA_COT;
    api(`/api/propostas-app/${PA.id}/cotacao`,jsonPost(corpoCotacaoAtual())).then(j=>{ alvo.idCot=j.id; if(PA_COT===alvo){ aoCalcularProposta(); carregarHistoricoPA(); } })
      .catch(e=>{ alvo.salvando=false; $('pa_status').innerHTML=`<span class="aviso">Cotação não gravada no histórico: ${esc(e.message)}</span>`; });
  }
}
async function usarTransportadora(x,idCot){
  if(PA.transportadora!==x.transportadora) PA.transportador_id=null; // o transportador do Bling vem do cadastro da transportadora
  PA.transportadora=x.transportadora; PA.cotacao_id=idCot; PA.cotacao_online=x.cotacao_online; PA.frete_cotado=x.total;
  $('pa_prazo').value=x.prazo||''; $('pa_forig').value=n2(x.total);
  aplicarObsPadrao();
  await salvarPA(`${x.transportadora} escolhida: ${brl(x.total)}.`);
}
// lista de transportadoras: as da cotação (com valor) e as demais (sem valor cotado: informe o valor original)
async function carregarTranspPA(){ if(PA_TRS) return; try{ PA_TRS=(await api('/api/propostas-app/transportadoras')).transportadoras; }catch(e){ PA_TRS=[]; } if(PA) desenharTransp(); }
function desenharTransp(){
  const sel=$('pa_transp'), atual=PA.transportadora||'', cot=PA_OPC?PA_OPC.res:[];
  const nomes=[...new Set([...TABELAS.map(t=>t.transportadora),...ONL.integ.map(i=>i.transportadora),...(PA_TRS||[]).map(t=>t.nome),...(atual?[atual]:[])].filter(Boolean))]
    .filter(n=>!cot.some(x=>x.transportadora===n)).sort((a,b)=>a.localeCompare(b,'pt-BR'));
  sel.innerHTML='<option value="">— escolha a transportadora —</option>'
    +(cot.length?`<optgroup label="Cotação nº ${PA_OPC.idCot} (com valor)">${cot.map((x,k)=>`<option value="c${k}">${esc(x.transportadora)} – ${brl(x.total)}${x.prazo?' · '+fp(x.prazo):''}</option>`).join('')}</optgroup>`:'')
    +`<optgroup label="${cot.length?'Outras (informe o valor original)':'Transportadoras (cote para ver os valores)'}">${nomes.map(n=>`<option value="n:${esc(n)}">${esc(n)}</option>`).join('')}</optgroup>`;
  const k=cot.findIndex(x=>x.transportadora===atual);
  sel.value=!atual?'':k>=0?'c'+k:'n:'+atual;
  const cad=(PA_TRS||[]).find(t=>t.nome===atual);
  $('pa_transp_info').innerHTML=!atual?'':(cad&&cad.tem_bling)||PA.transportador_id?'':'<span class="aviso">Sem transportador do Bling associado: a proposta vai sem transportadora. Associe em Transportadoras → Cadastro de transportadoras.</span>';
}
$('pa_transp').onchange=async()=>{ const v=$('pa_transp').value;
  if(v.startsWith('c')){ await usarTransportadora(PA_OPC.res[+v.slice(1)],PA_OPC.idCot); return; }
  const n=v.startsWith('n:')?v.slice(2):'';
  if(PA.transportadora!==n) PA.transportador_id=null;
  PA.transportadora=n||null; PA.cotacao_id=null; PA.cotacao_online=null; PA.frete_cotado=null; $('pa_prazo').value='';
  desenharTransp(); totaisPA(); aplicarObsPadrao();
  $('pa_status').innerHTML=n?`<span class="small">${esc(n)} sem valor cotado: informe o valor original e salve.</span>`:'';
  if(n) $('pa_forig').focus(); };
$('pa_pct').oninput=()=>{ PA.acrescimo_pct=nBR($('pa_pct').value); PA.acrescimo_origem='manual'; totaisPA(); };
function desenharCotacaoPA({res,sem,idCot,pend,titulo,antiga}){
  if(idCot){ PA_OPC={idCot,res}; desenharTransp(); }
  const esc_=PA.transportadora;
  $('pa_cot_res').innerHTML=`<div class="card" style="margin:8px 0"><b>${titulo}</b>${pend?' <span class="small"><span class="gira-mini"></span> consultando as transportadoras online…</span>':''}${antiga?' <span class="small">(cotação do histórico)</span>':''}
   <table class="pa-cot"><tr><th>#</th><th>Transportadora</th><th>Prazo</th><th>Fonte</th><th class="n">Valor</th><th></th></tr>
   ${res.map((x,k)=>`<tr class="${x.transportadora===esc_&&idCot&&+PA.cotacao_id===+idCot?'esc':''}"><td>${k+1}</td><td><b>${esc(x.transportadora)}</b>${k?'':' <span class="tag">menor preço</span>'}</td><td>${x.prazo?fp(x.prazo):'—'}</td>
     <td><span class="badge ${x.fonte==='online'?'b-api':'b-lista'}">${x.fonte==='online'?'online':'tabela'}</span>${x.cotacao_online?` <span class="small">nº ${esc(x.cotacao_online)}</span>`:''}</td>
     <td class="n"><b>${brl(x.total)}</b>${k?`<div class="small">+${brl(x.total-res[0].total)}</div>`:''}</td>
     <td>${idCot?`<button class="btn btn-mini" data-usar="${k}">Usar esta</button>`:'<span class="small">aguarde…</span>'}</td></tr>`).join('')}
   ${sem.map(s=>`<tr class="sem"><td></td><td>${esc(s.transportadora)}</td><td colspan="4" class="small">${esc(s.motivo)}</td></tr>`).join('')}</table>
   <div class="small">Clique em <b>Usar esta</b> para levar a transportadora e o valor para a proposta. Se negociar um valor melhor, altere o <b>Valor original</b> depois.</div></div>`;
  $('pa_cot_res').querySelectorAll('[data-usar]').forEach(b=>b.onclick=async()=>{
    await usarTransportadora(res[+b.dataset.usar],idCot);
    desenharCotacaoPA({res,sem,idCot,pend,titulo,antiga});
  });
}
// corpo da cotação no formato do histórico de cotações (o mesmo do botão Salvar da calculadora)
function corpoCotacaoAtual(){
  return {cliente:$('s_cliente').value.trim(),pedido:$('s_pedido').value.trim(),observacao:$('s_obs').value.trim(),
    cep:fmtCep(dest.cep),cidade:dest.cidade||'',uf:ULT.uf,peso_real:ULT.peso,peso_taxado:ULT.pt,valor_nf:ULT.nf,
    volumes:+$('qv').value||null,m3:ULT.m3,com_icms:ULT.icms,regra_tonelada:tonMode,versao_app:VERSAO,
    resultados:ULT.res.map(x=>({transportadora:x.t.transportadora,praca:x.r.regiao,fonte_praca:x.rv.txt,total:+x.total.toFixed(2),
      prazo:String(x.rv.prazo||x.r.prazo||''),peso_taxado:x.pT,subtotal:+x.sub.toFixed(2),icms:+x.icms.toFixed(2),
      itens:x.it.map(i=>({n:i.n,v:+i.v.toFixed(2),d:i.d})),
      ...(x.on?{fonte_valor:x.on.fonte,valor_online:x.on.online,valor_tabela:x.on.tabela,praca_tabela:x.on.praca_tabela,cotacao_online:x.on.id,erro_online:x.on.erro}:{})})),
    sem_cotacao:ULT.nao.map(n=>({transportadora:n.t.transportadora,motivo:n.msg}))};
}
let PA_HIST=[];
async function carregarHistoricoPA(){
  if(!PA||!PA.id){ $('pa_hist_out').innerHTML=''; return; }
  let r; try{ r=await api(`/api/propostas-app/${PA.id}/cotacoes`); }catch(e){ $('pa_hist_out').innerHTML=`<div class="aviso">${esc(e.message)}</div>`; return; }
  PA_HIST=r.cotacoes||[];
  if(!PA_OPC&&PA_HIST.length){ const c=PA_HIST.find(x=>+x.id===+PA.cotacao_id)||PA_HIST[0];
    PA_OPC={idCot:c.id,res:(c.resultados||[]).map(x=>({transportadora:x.transportadora,total:+x.total,prazo:x.prazo,fonte:x.fonte_valor==='online'?'online':'tabela',cotacao_online:x.cotacao_online?String(x.cotacao_online):null}))}; desenharTransp(); }
  $('pa_hist_n').textContent=PA_HIST.length?`(${PA_HIST.length})`:''; $('pa_hist').classList.remove('hide');
  $('pa_hist_out').innerHTML=PA_HIST.length?`<table class="pa-cot"><tr><th>Cotação</th><th>Data</th><th>Por</th><th>Destino</th><th class="n">Peso</th><th class="n">NF</th><th>Menor preço</th><th>Escolhida</th><th>Negociado</th><th></th></tr>
    ${PA_HIST.map((c,k)=>`<tr${+c.id===+PA.cotacao_id?' class="esc"':''}><td>${c.id}</td><td>${horaBR(c.criado_em)}</td><td class="small">${esc(c.usuario)}</td><td>${esc(c.cidade||'')}/${esc(c.uf||'')}<div class="small">${esc(c.cep||'')}</div></td>
     <td class="n">${n3(c.peso_real)} kg</td><td class="n">${brl(+c.valor_nf||0)}</td><td>${esc(c.melhor_transportadora||'')}<div class="small">${brl(+c.melhor_valor||0)}</div></td>
     <td>${c.transportadora_escolhida?esc(c.transportadora_escolhida)+`<div class="small">${brl(+c.valor_escolhido||0)}</div>`:'—'}</td>
     <td>${c.manuais.length?c.manuais.map(m=>`${esc(m.transportadora)}: <b>${brl(+m.valor_manual)}</b> <span class="small">(${esc(m.usuario)})</span>`).join('<br>'):'—'}</td>
     <td><button class="btn btn-mini btn2" data-hver="${k}">Ver valores</button></td></tr>`).join('')}</table>`:'<div class="small">Nenhuma cotação ainda. Clique em <b>Cotar frete</b>.</div>';
  $('pa_hist_out').querySelectorAll('[data-hver]').forEach(b=>b.onclick=()=>{ const c=PA_HIST[+b.dataset.hver]; PA_COT=null;
    desenharCotacaoPA({res:(c.resultados||[]).map(x=>({transportadora:x.transportadora,total:+x.total,prazo:x.prazo,fonte:x.fonte_valor==='online'?'online':'tabela',cotacao_online:x.cotacao_online?String(x.cotacao_online):null})),
      sem:(c.sem_cotacao||[]).map(s=>({transportadora:s.transportadora,motivo:s.motivo||'sem cotação'})),idCot:c.id,pend:false,antiga:true,
      titulo:`Cotação nº ${c.id} de ${horaBR(c.criado_em)} · ${esc(c.cidade||'')}/${esc(c.uf||'')} · ${n3(c.peso_real)} kg · NF ${brl(+c.valor_nf||0)}`});
    $('pa_cot_res').scrollIntoView({behavior:'smooth',block:'start'}); });
}
async function enviarPA(){
  if(!await salvarPA()) return;
  let pv; try{ pv=await api(`/api/propostas-app/${PA.id}/previa`); }catch(e){ $('pa_previa').innerHTML=`<div class="aviso">${esc(e.message)}</div>`; return; }
  const av=pv.avisos.map(a=>`<li>${esc(a)}</li>`).join('');
  const fr=PA.transportadora?`<div class="small">Frete: ${esc(PA.transportadora)} · original ${brl(+PA.frete_original||0)} + ${pctTxt(PA.acrescimo_pct)} = <b>cobrado ${brl(+PA.frete||0)}</b>. A observação interna recebe o bloco "Frete cotado" (custo real) e as observações a linha cotação/valor.prazo.</div>`:'<div class="aviso small">Sem transportadora escolhida: a proposta vai sem frete cotado.</div>';
  $('pa_previa').innerHTML=`<div class="card" style="margin-top:12px"><b>${pv.acao==='criar'?'Criar esta proposta no Bling':'Atualizar a proposta nº '+esc(PA.bling_numero||'')+' no Bling'}</b>${fr}
    ${av?`<ul class="small">${av}</ul>`:''}${pv.bloqueio?`<div class="aviso">${esc(pv.bloqueio)}</div>`:`<div style="margin-top:8px"><button class="btn" id="pa_conf">Confirmar envio</button> <button class="btn btn2" id="pa_canc">Cancelar</button></div>`}</div>`;
  if(pv.bloqueio) return;
  $('pa_canc').onclick=()=>$('pa_previa').innerHTML='';
  $('pa_conf').onclick=async()=>{
    $('pa_conf').disabled=true; $('pa_status').textContent='Enviando ao Bling…';
    try{ const r=await api(`/api/propostas-app/${PA.id}/enviar`,jsonPost()); const rg=PA._regra; PA=r.proposta; PA._regra=rg; preencherEditor();
      $('pa_previa').innerHTML=r.ok?`<div class="card ok-txt" style="margin-top:12px">${r.acao==='criar'?'Proposta criada':'Proposta atualizada'} no Bling: nº ${esc(PA.bling_numero||'')}${PA.bling_total!=null?' · total no Bling '+brl(+PA.bling_total):''}.</div>`
        :`<div class="aviso" style="margin-top:12px">O Bling aceitou, mas ficou diferente em: ${esc(r.conferencia.campos_diferentes.join(', '))}. Confira a proposta no Bling.</div>`;
      $('pa_status').textContent=''; }
    catch(e){ $('pa_conf').disabled=false; $('pa_status').innerHTML=`<span class="aviso">${esc(e.message)}</span>`; }
  };
}
async function gerarPedidoPA(){
  $('pa_previa').innerHTML='<div class="small">Preparando o pedido…</div>';
  let pv; try{ pv=await api(`/api/propostas-app/${PA.id}/pedidoprevia`); }catch(e){ $('pa_previa').innerHTML=`<div class="aviso">${esc(e.message)}</div>`; return; }
  const r=pv.resumo, av=pv.avisos.map(a=>`<li>${esc(a)}</li>`).join('');
  $('pa_previa').innerHTML=`<div class="card" style="margin-top:12px"><b>Gerar pedido de venda no Bling a partir da proposta nº ${esc(pv.proposta.numero)}</b>
    <div class="small">Cliente ${esc(pv.proposta.cliente||'')} · total da proposta ${pv.proposta.total!=null?brl(+pv.proposta.total):'—'}${r?` · ${r.itens} item(ns) · frete ${brl(+r.frete)}`:''}</div>
    ${r?`<div class="small">${r.parcelas.length?`Pagamento: ${r.parcelas.map(x=>`${brl(+x.valor)} em ${dataBR(x.dataVencimento)}`).join(', ')} (forma e prazo do pedido modelo nº ${esc(pv.modelo.numero)})`:'Sem parcelas: complete a forma de pagamento no Bling.'}</div>
      <div class="small">Observações internas do pedido: <i>${esc(r.observacoesInternas).replace(/\n/g,' · ')}</i></div>`:''}
    ${av?`<ul class="small">${av}</ul>`:''}${pv.bloqueio?`<div class="aviso">${esc(pv.bloqueio)}</div>`:`<div style="margin-top:8px"><button class="btn" id="pa_pconf">Confirmar e gerar pedido</button> <button class="btn btn2" id="pa_pcanc">Cancelar</button></div>`}</div>`;
  if(pv.bloqueio) return;
  $('pa_pcanc').onclick=()=>$('pa_previa').innerHTML='';
  $('pa_pconf').onclick=async()=>{
    $('pa_pconf').disabled=true; $('pa_status').textContent='Gerando o pedido no Bling…';
    try{ const x=await api(`/api/propostas-app/${PA.id}/pedido`,jsonPost()); PA=x.proposta; preencherEditor();
      $('pa_previa').innerHTML=x.ok?`<div class="card ok-txt" style="margin-top:12px">Pedido nº ${esc(x.pedido.numero||'')} criado no Bling${x.pedido.total!=null?' · total '+brl(+x.pedido.total):''}.</div>`
        :`<div class="aviso" style="margin-top:12px">Pedido nº ${esc(x.pedido.numero||'')} criado, mas diferente da proposta (total da proposta ${brl(+x.conferencia.total_proposta||0)}, do pedido ${brl(+x.conferencia.total_pedido||0)}). Confira no Bling.</div>`;
      $('pa_status').textContent=''; }
    catch(e){ $('pa_pconf').disabled=false; $('pa_status').innerHTML=`<span class="aviso">${esc(e.message)}</span>`; }
  };
}

// ----- impressão da proposta -----
async function imprimirPA(){
  const pw=window.open('','_blank'); if(!pw){ alert('O navegador bloqueou a janela de impressão. Libere pop-ups para este site.'); return; }
  pw.document.write('<p style="font-family:sans-serif">Preparando a proposta…</p>');
  const d=lerEditor();
  let cfg={}, cli={};
  try{ cfg=await api('/api/propostas-app/impressao'); }catch(e){}
  if(d.contato_id){ try{ cli=await api('/api/propostas-app/cliente?id='+d.contato_id); }catch(e){} }
  const e=esc, it=d.itens||[], tot=i=>liqTot(i);
  const temDesc=it.some(i=>+i.desconto);
  const prod=r2p(it.reduce((s,i)=>s+tot(i),0)), ipi=ipiPA(), desc=+d.desconto||0, frete=r2p((+d.frete_original||0)*(1+(+d.acrescimo_pct||0)/100));
  const total=r2p(prod-desc+ipi+frete);
  const ce=cli.endereco||{}, endCli=[ce.endereco&&(ce.endereco+(ce.numero?', '+ce.numero:'')),ce.complemento,ce.bairro].filter(Boolean).join(' – ');
  const cidCli=[cli.cidade||PA.cidade,cli.uf||PA.uf].filter(Boolean).join('/'), cepCli=cli.cep||d.cep;
  const dias=diasCond(d.condicao_pagamento), cond=dias&&dias!=='erro'?(dias.length===1&&dias[0]===0?'À vista':dias.join('/')+' dias'):'';
  const obs=String(d.observacoes||'').split(/\r?\n/).filter(l=>!l.trim().startsWith('Condição de pagamento:')).join('\n').trim();
  const num=PA.bling_numero?PA.bling_numero:`${PA.id||''} (rascunho)`;
  const linhaIt=(i,k)=>`<tr><td>${k+1}</td><td>${e(i.codigo||'')}</td><td>${e(i.descricao||'')}</td><td>${e(i.unidade||'')}</td><td class="n">${n4(i.quantidade)}</td>${temDesc?`<td class="n">${n6(i.valor)}</td><td class="n">${+i.desconto?String(+i.desconto).replace('.',',')+'%':'—'}</td>`:''}<td class="n">${n6(liqUn(i))}</td><td class="n">${n2(tot(i))}</td></tr>`;
  const html=`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Proposta ${e(num)} – ${e(d.cliente||'')}</title><style>
  @page{size:A4;margin:14mm 12mm}*{box-sizing:border-box}body{font-family:Arial,Helvetica,sans-serif;color:#1b2430;font-size:11.5px;margin:0}
  .cab{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #9cc01c;padding-bottom:10px;margin-bottom:12px}
  .logo{background:#0a2036;border-radius:8px;padding:10px 14px;-webkit-print-color-adjust:exact;print-color-adjust:exact}.logo img{height:40px;display:block}th,tr:nth-child(even) td,.cab{-webkit-print-color-adjust:exact;print-color-adjust:exact}.emp{text-align:right;font-size:10.5px;line-height:1.45;color:#3a4552}.emp b{font-size:12px;color:#0a2036}
  h1{font-size:17px;margin:0;color:#0a2036}.tit{display:flex;justify-content:space-between;align-items:baseline;margin:0 0 10px}
  .box{border:1px solid #d7dde4;border-radius:6px;padding:8px 10px;margin-bottom:10px}.box h2{font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:#15406c;margin:0 0 5px}
  .g2{display:grid;grid-template-columns:1fr 1fr;gap:2px 18px}.lb{color:#6b7684}
  table{width:100%;border-collapse:collapse;margin-bottom:10px}th{background:#0a2036;color:#fff;font-weight:600;font-size:10px;text-align:left;padding:5px 6px}
  td{padding:5px 6px;border-bottom:1px solid #e3e7ec;vertical-align:top}.n{text-align:right;white-space:nowrap}tr:nth-child(even) td{background:#f7f9fb}
  .tots{margin-left:auto;width:290px}.tots td{border:0;padding:3px 6px}.tots .t td{border-top:2px solid #0a2036;font-weight:700;font-size:13px;padding-top:6px}
  .obs{white-space:pre-wrap}.rod{margin-top:16px;font-size:10px;color:#6b7684;border-top:1px solid #d7dde4;padding-top:8px;white-space:pre-wrap}
  .ass{margin-top:40px;display:flex;justify-content:space-between;gap:40px}.ass div{flex:1;border-top:1px solid #1b2430;text-align:center;padding-top:4px;font-size:10px}
  @media print{.noprint{display:none}}</style></head><body>
  <div class="noprint" style="text-align:right;margin:8px 0"><button onclick="print()">Imprimir / salvar PDF</button></div>
  <div class="cab"><div class="logo"><img src="${location.origin}/img/logo.png" alt="Proloplast"></div><div class="emp"><b>${e(cfg.razao_social||'')}</b><br>CNPJ ${e(cfg.cnpj||'')}${cfg.ie?' · IE '+e(cfg.ie):''}<br>${e(cfg.endereco||'')}<br>${[cfg.telefone,cfg.email,cfg.site].filter(Boolean).map(e).join(' · ')}</div></div>
  <div class="tit"><h1>Proposta comercial nº ${e(num)}</h1><span>Data: <b>${dataBR(d.data)}</b></span></div>
  <div class="box"><h2>Cliente</h2><div class="g2">
    <div><span class="lb">Nome:</span> <b>${e(d.cliente||'')}</b></div><div><span class="lb">CPF/CNPJ:</span> ${e(cli.documento||d.documento||'')}</div>
    <div><span class="lb">Endereço:</span> ${e(endCli||'—')}</div><div><span class="lb">Cidade/UF:</span> ${e(cidCli||'—')}${cepCli?' · CEP '+e(fmtCep(+String(cepCli).replace(/\D/g,''))):''}</div>
    ${cli.email||cli.telefone?`<div><span class="lb">Contato:</span> ${[cli.telefone,cli.email].filter(Boolean).map(e).join(' · ')}</div>`:''}${d.aos_cuidados_de?`<div><span class="lb">Aos cuidados de:</span> ${e(d.aos_cuidados_de)}</div>`:''}
  </div></div>
  <table><tr><th>#</th><th>Código</th><th>Descrição</th><th>Un</th><th class="n">Qtd</th>${temDesc?'<th class="n">Preço lista</th><th class="n">Desc %</th>':''}<th class="n">Preço un</th><th class="n">Total</th></tr>${it.map(linhaIt).join('')}</table>
  <table class="tots"><tr><td>Produtos</td><td class="n">${brl(prod)}</td></tr>${desc?`<tr><td>Desconto</td><td class="n">− ${brl(desc)}</td></tr>`:''}<tr><td>IPI</td><td class="n">${brl(ipi)}</td></tr><tr><td>Frete</td><td class="n">${brl(frete)}</td></tr><tr class="t"><td>Total da proposta</td><td class="n">${brl(total)}</td></tr></table>
  <div class="g2"><div class="box"><h2>Frete</h2>${d.transportadora?`<div><span class="lb">Transportadora:</span> <b>${e(d.transportadora)}</b></div><div><span class="lb">Valor do frete:</span> ${brl(frete)}</div>`:'<div>A combinar</div>'}</div>
    <div class="box"><h2>Pagamento</h2>${cond||d.forma_pagamento?`${d.forma_pagamento?`<div><span class="lb">Forma:</span> <b>${e(d.forma_pagamento)}</b></div>`:''}${cond?`<div><span class="lb">Condição:</span> ${e(cond)}</div>`:''}`:'<div>A combinar</div>'}</div></div>
  ${obs?`<div class="box"><h2>Observações</h2><div class="obs">${e(obs)}</div></div>`:''}
  ${cfg.rodape?`<div class="rod">${e(cfg.rodape)}</div>`:''}
  <div class="ass"><div>${e(cfg.razao_social||'')}</div><div>De acordo – ${e(d.cliente||'cliente')}</div></div>
  <script>window.addEventListener('load',()=>setTimeout(()=>{ try{ window.focus(); window.print(); }catch(_){} },400));<\/script>
  </body></html>`;
  // página da impressão como blob (mesma origem): a logo e os estilos carregam normalmente
  pw.location.href=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'}));
}
$('pa_imprimir').onclick=imprimirPA;
// configuração da impressão (Empresa remetente)
const IM_CAMPOS=['razao_social','cnpj','ie','endereco','telefone','email','site','rodape'];
async function carregarImpressaoCfg(){ try{ const c=await api('/api/config/impressao'); IM_CAMPOS.forEach(k=>$('im_'+k).value=c[k]||''); }catch(e){ $('im_status').innerHTML=`<span class="err">${esc(e.message)}</span>`; } }
$('im_salvar').onclick=async()=>{ $('im_status').textContent='Salvando…';
  try{ const c=await api('/api/config/impressao',jsonPost(Object.fromEntries(IM_CAMPOS.map(k=>[k,$('im_'+k).value])))); IM_CAMPOS.forEach(k=>$('im_'+k).value=c[k]||''); $('im_status').innerHTML='<span class="ok-txt">Salvo.</span>'; }
  catch(e){ $('im_status').innerHTML=`<span class="err">${esc(e.message)}</span>`; } };
$('pa_pedido').onclick=gerarPedidoPA;
// pedido apagado no Bling: desfaz o vínculo e libera a proposta
async function verificarPedidoPA(){ const id=PA.id;
  try{ const r=await api(`/api/propostas-app/${id}/verificarpedido`); if(!PA||PA.id!==id) return;
    if(r.removido){ const rg=PA._regra; PA=r.proposta; PA._regra=rg; preencherEditor();
      $('pa_status').innerHTML=`<span class="aviso">O pedido nº ${esc(r.pedido_numero||'')} foi apagado no Bling: o vínculo foi desfeito e a proposta pode ser alterada e gerar um novo pedido.</span>`; }
    else if(r.proposta.pedido_numero!==PA.pedido_numero){ const rg=PA._regra; PA=r.proposta; PA._regra=rg; preencherEditor(); } }
  catch(e){ /* sem conexão com o Bling: mantém como está */ } }
// buscas com lista de resultados
function caixaBusca(inp,res,buscar,desenhar,escolher){
  let ult=null;
  const rodar=async()=>{ const q=inp.value.trim(); if(q.length<2){ res.classList.add('hide'); return; }
    res.innerHTML='<div class="small">Buscando…</div>'; res.classList.remove('hide');
    let l; try{ l=await buscar(q); }catch(e){ res.innerHTML=`<div class="aviso">${esc(e.message)}</div>`; return; }
    ult=l; res.innerHTML=l.length?l.map((x,k)=>`<div data-k="${k}">${desenhar(x)}</div>`).join(''):'<div class="small">Nada encontrado.</div>';
    res.querySelectorAll('[data-k]').forEach(d=>d.onclick=()=>{ escolher(ult[+d.dataset.k]); res.classList.add('hide'); inp.value=''; }); };
  return rodar;
}
const desenharContato=c=>`<b>${esc(c.nome)}</b> <span class="small">${esc(c.documento||'')} · cód. ${c.id}${c.situacao&&c.situacao!=='A'?' · inativo':''}</span>`;
const buscaCli=caixaBusca($('pa_cli'),$('pa_cli_res'),async q=>(await api('/api/propostas-app/clientes?q='+encodeURIComponent(q))).clientes,desenharContato,c=>escolherClientePA(c));
async function escolherClientePA(c){ PA.contato_id=c.id; PA.cliente=c.nome; PA.documento=c.documento; mostrarCliente();
    $('pa_cli_sel').insertAdjacentHTML('beforeend',' <span class="small">· buscando endereço…</span>');
    try{ const d=await api('/api/propostas-app/cliente?id='+c.id);
      PA.documento=d.documento||PA.documento; PA.cidade=d.cidade; PA.uf=d.uf; PA._regra={pct:d.acrescimo_pct,origem:d.acrescimo_origem};
      if(PA.acrescimo_origem!=='manual'){ PA.acrescimo_pct=d.acrescimo_pct; PA.acrescimo_origem=d.acrescimo_origem; $('pa_pct').value=String(d.acrescimo_pct).replace('.',','); }
      if(d.cep) $('pa_cep').value=fmtCep(+d.cep);
      mostrarCliente(); if(!d.cep) $('pa_cli_sel').insertAdjacentHTML('beforeend',' <span class="aviso">· cliente sem CEP no Bling: informe o CEP de entrega</span>');
      if(d.endereco_faltam&&d.endereco_faltam.length) $('pa_cli_sel').insertAdjacentHTML('beforeend',`<div class="aviso small">O cadastro deste cliente no Bling está sem: ${esc(d.endereco_faltam.join(', '))}. Complete no Bling antes de gerar o pedido (o Bling exige para emitir a nota).</div>`);
    }catch(e){ mostrarCliente(); const ac=await pctPara(c.id); PA._regra=ac; if(PA.acrescimo_origem!=='manual'){ PA.acrescimo_pct=ac.pct; PA.acrescimo_origem=ac.origem; $('pa_pct').value=String(ac.pct).replace('.',','); } }
    totaisPA(); }
// ----- cadastro de cliente novo (grava no Bling e já escolhe na proposta) -----
function formClienteNovo(){
  const C=(id,rot,cls='c2',extra='')=>`<div class="${cls}"><label>${rot}</label><input id="cn_${id}" ${extra}></div>`;
  abrirModal(`<div class="modal-cab"><h2>Cadastrar cliente no Bling</h2><button class="x" data-fechar aria-label="Fechar">×</button></div>
    <div class="modal-corpo"><div class="cli-form">
      <div class="c2"><label>Tipo</label><select id="cn_tipo"><option value="J">Pessoa jurídica (CNPJ)</option><option value="F">Pessoa física (CPF)</option></select></div>
      <div class="c2"><label id="cn_doc_rot">CNPJ</label><input id="cn_documento" inputmode="numeric"></div>
      <div class="c2" style="align-self:end"><button class="btn btn2" id="cn_buscar" type="button">Preencher pelo CNPJ</button></div>
      <div class="c6"><label class="chk" style="margin:4px 0"><input type="checkbox" id="cn_semdoc"> Cadastrar sem CPF/CNPJ (o Bling aceita, mas a nota fiscal exige o documento: complete antes de faturar)</label></div>
      ${C('nome','Nome / razão social','c4')}${C('fantasia','Nome fantasia','c2')}
      <div class="c2"><label>Inscrição estadual</label><select id="cn_indicador_ie"><option value="1">Contribuinte (tem IE)</option><option value="2">Contribuinte isento</option><option value="9">Não contribuinte</option></select></div>
      ${C('ie','Nº da IE','c2','inputmode="numeric"')}${C('email','E-mail','c2','type="email"')}
      ${C('telefone','Telefone','c2','inputmode="tel"')}${C('celular','Celular','c2','inputmode="tel"')}
      <div class="c2"></div>
      ${C('cep','CEP','c2','inputmode="numeric"')}${C('endereco','Endereço (rua)','c4')}
      ${C('numero','Número','c2')}${C('complemento','Complemento','c2')}${C('bairro','Bairro','c2')}
      ${C('municipio','Cidade','c4')}${C('uf','UF','c2','maxlength="2" style="text-transform:uppercase"')}
      <div class="c3"><label>Vendedor (Bling)</label><select id="cn_vendedor"><option value="">— nenhum —</option></select></div>
      <div class="c6"><label>Observações</label><textarea id="cn_observacoes" rows="2" style="width:100%;box-sizing:border-box;font-family:inherit"></textarea></div>
    </div><p class="small" id="cn_st" style="margin-top:10px">Antes de criar, o sistema confere se o CPF/CNPJ já existe no Bling.</p></div>
    <div class="modal-rod"><span class="esp"></span><button class="btn btn2" data-fechar>Cancelar</button><button class="btn" id="cn_salvar">Cadastrar no Bling e usar na proposta</button></div>`);
  const st=(m,c='small')=>{ $('cn_st').className=c; $('cn_st').innerHTML=m; };
  const semdoc=()=>{ const s=$('cn_semdoc').checked; $('cn_documento').disabled=s; if(s){ $('cn_documento').value=''; $('cn_indicador_ie').value='9'; } $('cn_buscar').classList.toggle('hide',s||$('cn_tipo').value!=='J'); ie(); };
  const tipo=()=>{ const j=$('cn_tipo').value==='J'; $('cn_doc_rot').textContent=j?'CNPJ':'CPF'; $('cn_buscar').classList.toggle('hide',!j); if(!j) $('cn_indicador_ie').value='9'; else if($('cn_indicador_ie').value==='9') $('cn_indicador_ie').value='1'; ie(); };
  const ie=()=>{ $('cn_ie').disabled=$('cn_indicador_ie').value!=='1'; if($('cn_ie').disabled) $('cn_ie').value=''; };
  $('cn_tipo').onchange=()=>{ tipo(); semdoc(); }; $('cn_indicador_ie').onchange=ie; $('cn_semdoc').onchange=semdoc; ie();
  const preencher=o=>Object.entries(o).forEach(([k,v])=>{ const e=$('cn_'+k); if(e&&v!=null&&v!=='') e.value=v; });
  $('cn_buscar').onclick=async()=>{ st('Consultando o CNPJ…');
    try{ const d=await api('/api/propostas-app/cnpj?c='+$('cn_documento').value.replace(/\D/g,''));
      preencher({nome:d.nome,fantasia:d.fantasia,cep:d.cep?fmtCep(+d.cep):'',endereco:d.endereco,numero:d.numero,complemento:d.complemento,bairro:d.bairro,municipio:d.municipio,uf:d.uf,email:d.email&&d.email.toLowerCase(),telefone:d.telefone,ie:d.ie});
      st(`Dados da Receita preenchidos${d.situacao?` (situação: ${esc(d.situacao)})`:''}. Confira a inscrição estadual.`,d.situacao&&!/ativa/i.test(d.situacao)?'aviso':'small'); }
    catch(e){ st(esc(e.message),'aviso'); } };
  $('cn_documento').addEventListener('keydown',e=>{ if(e.key==='Enter'&&$('cn_tipo').value==='J'){ e.preventDefault(); $('cn_buscar').click(); } });
  $('cn_cep').addEventListener('change',async()=>{ const c=$('cn_cep').value.replace(/\D/g,''); if(c.length!==8) return;
    try{ const j=await buscaJSON(`https://viacep.com.br/ws/${c}/json/`); if(j&&!j.erro){ if(!$('cn_endereco').value) $('cn_endereco').value=j.logradouro||''; if(!$('cn_bairro').value) $('cn_bairro').value=j.bairro||''; $('cn_municipio').value=j.localidade||$('cn_municipio').value; $('cn_uf').value=j.uf||$('cn_uf').value; } }catch(e){} });
  let confirmarNome=false;
  $('cn_salvar').onclick=async()=>{ $('cn_salvar').disabled=true; st('Cadastrando no Bling…');
    const d0=Object.fromEntries(['tipo','documento','nome','fantasia','indicador_ie','ie','email','telefone','celular','cep','endereco','numero','complemento','bairro','municipio','uf'].map(k=>[k,$('cn_'+k).value]));
    const d={...d0,vendedor_id:$('cn_vendedor').value||null,observacoes:$('cn_observacoes').value,sem_documento:$('cn_semdoc').checked,confirmar_nome:confirmarNome};
    try{ const c=await api('/api/propostas-app/cliente-novo',jsonPost(d)); fecharModal();
      await escolherClientePA({id:c.id,nome:c.nome,documento:c.documento});
      $('pa_status').innerHTML=`<span class="ok-txt">Cliente ${esc(c.nome)} cadastrado no Bling (código ${c.id}) e escolhido na proposta.</span>`; }
    catch(e){ $('cn_salvar').disabled=false;
      if(e.codigo==='ja_existe'&&e.contato){ st(`${esc(e.message)} <button class="btn btn-mini" id="cn_usar">Usar este cliente</button>${$('cn_semdoc').checked?' <button class="btn btn-mini btn2" id="cn_mesmo">É outra pessoa: cadastrar assim mesmo</button>':''}`,'aviso');
        if($('cn_mesmo')) $('cn_mesmo').onclick=()=>{ confirmarNome=true; $('cn_salvar').click(); };
        $('cn_usar').onclick=async()=>{ fecharModal(); await escolherClientePA(e.contato); }; }
      else st(esc(e.message),'aviso'); } };
  // vendedor: o da proposta (ou o do usuário)
  (async()=>{ let L=PA_VENDS; if(!L){ try{ L=PA_VENDS=(await api('/api/propostas-app/vendedores')).vendedores; }catch(e){ L=[]; } }
    const at=String((PA&&PA.vendedor_id)||(EU_VEND&&EU_VEND.id)||''); const sel=$('cn_vendedor'); if(!sel) return;
    sel.innerHTML='<option value="">— nenhum —</option>'+L.map(v=>`<option value="${v.id}">${esc(v.nome)}</option>`).join(''); sel.value=at; })();
  tipo(); $('cn_documento').focus();
}
$('pa_cli_novo').onclick=e=>{ e.preventDefault(); if(PA) formClienteNovo(); };
$('pa_cli').onkeydown=e=>{ if(e.key==='Enter'){ e.preventDefault(); buscaCli(); } };
const buscaProd=caixaBusca($('pa_prod'),$('pa_prod_res'),async q=>(await api('/api/propostas-app/produtos?q='+encodeURIComponent(q))).produtos,
  p=>`<b>${esc(p.codigo||'')}</b> ${esc(p.nome||'')} <span class="small">${p.preco!=null?brl(+p.preco):''} ${esc(p.unidade||'')}</span>`,
  async p=>{ let ipi=null; try{ const r=await api('/api/propostas-app/produtos-info?ids='+p.id); const x=r.produtos[0]; if(x){ PA_INFO[p.id]=x; ipi=x.aliquota_ipi; } }catch(e){}
    PA.itens.push({produto_id:p.id,codigo:p.codigo,descricao:p.nome,unidade:p.unidade,quantidade:1,valor:+p.preco||0,desconto:0,aliquota_ipi:ipi}); desenharItens(); });
let paT=null; $('pa_prod').oninput=()=>{ clearTimeout(paT); paT=setTimeout(buscaProd,300); };
$('pa_prod').onkeydown=e=>{ if(e.key==='Enter'){ e.preventDefault(); clearTimeout(paT); buscaProd(); } };
document.addEventListener('click',e=>{ if(!e.target.closest('.pa-res')&&!['pa_prod','pa_cli','ac_cli'].includes(e.target.id)){ ['pa_prod_res','pa_cli_res','ac_cli_res'].forEach(i=>$(i).classList.add('hide')); } });
$('pa_forig').oninput=()=>{ totaisPA(); aplicarObsPadrao(); }; $('pa_desc').oninput=()=>{ totaisPA(); estimarCarga(); };
$('pa_peso').oninput=()=>{ PA_MANUAL.peso=true; estimarCarga(); }; $('pa_nf').oninput=()=>{ PA_MANUAL.nf=true; estimarCarga(); };
$('pa_cotar').onclick=cotarNaProposta;
['pa_cep','pa_peso','pa_nf','pa_vol'].forEach(id=>$(id).addEventListener('keydown',e=>{ if(e.key==='Enter'){ e.preventDefault(); cotarNaProposta(); } }));
$('pa_hist').addEventListener('toggle',()=>{ if($('pa_hist').open) carregarHistoricoPA(); });
$('pa_go').onclick=listarPropostas; $('pa_busca').onkeydown=e=>{ if(e.key==='Enter') listarPropostas(); };
$('pa_nova').onclick=novaProposta;
$('pa_voltar').onclick=()=>{ mostrarEditor(false); listarPropostas(); };
$('pa_salvar').onclick=()=>salvarPA(); $('pa_enviar').onclick=enviarPA;
$('pa_trazer').onclick=async()=>{ if(!confirm('Trazer a versão do Bling? O que foi alterado aqui e não enviado será perdido.')) return;
  try{ { const rg=PA._regra; PA=await api(`/api/propostas-app/${PA.id}/trazer`,jsonPost()); PA._regra=rg; } preencherEditor(); $('pa_status').innerHTML='<span class="ok-txt">Atualizada com a versão do Bling.</span>'; }catch(e){ $('pa_status').innerHTML=`<span class="aviso">${esc(e.message)}</span>`; } };
$('pa_excluir').onclick=async()=>{ if(!confirm('Excluir este rascunho?')) return;
  try{ await api('/api/propostas-app/'+PA.id,{method:'DELETE'}); mostrarEditor(false); listarPropostas(); }catch(e){ $('pa_status').innerHTML=`<span class="aviso">${esc(e.message)}</span>`; } };
$('pa_abrir').onclick=async()=>{ const n=$('pa_abrir_n').value.trim(); if(!n) return;
  try{ PA=await api('/api/propostas-app/abrir',jsonPost({numero:n})); PA_MANUAL={peso:false,nf:false}; PA_COT=null; PA_OPC=null; preencherEditor(); mostrarEditor(true); carregarHistoricoPA(); pctPara(PA.contato_id).then(ac=>{ PA._regra=ac; totaisPA(); }); }catch(e){ $('pa_out').insertAdjacentHTML('afterbegin',`<div class="aviso">${esc(e.message)}</div>`); } };

// ---------- Acréscimo no frete: % padrão e por cliente (Cadastro de transportadoras) ----------
let AC_SEL=null;
async function carregarAcrescimo(){
  try{ const a=await api('/api/acrescimo'); desenharAcrescimo(a); }catch(e){ $('ac_status').innerHTML=`<span class="err">${esc(e.message)}</span>`; }
}
function desenharAcrescimo(a){
  $('ac_padrao').value=String(a.pct_padrao).replace('.',',');
  $('ac_info').innerHTML=a.padrao_gravado?`alterado por ${esc(a.atualizado_por||'')} em ${horaBR(a.atualizado_em)}`:'<span class="aviso">Padrão ainda não gravado: usando o acréscimo do cadastro antigo por transportadora. Confira e clique em Salvar padrão.</span>';
  const ed=pode('acao.configuracoes');
  $('ac_lista').innerHTML=a.clientes.length?`<table class="pa-cot"><tr><th>Cliente</th><th>CPF/CNPJ</th><th>Código</th><th class="n">Acréscimo</th><th>Alterado</th><th></th></tr>${a.clientes.map(c=>`<tr><td><b>${esc(c.cliente||'')}</b></td><td>${esc(c.documento||'')}</td><td>${c.contato_id}</td>
    <td class="n"><b>${pctTxt(c.pct)}</b>${+c.pct===0?'<div class="small">cobrado = original</div>':''}</td><td class="small">${esc(c.atualizado_por||'')} · ${horaBR(c.atualizado_em)}</td>
    <td>${ed?`<button class="btn btn-mini btn2" data-acrm="${c.contato_id}">Remover</button>`:''}</td></tr>`).join('')}</table>`:'<div class="small">Nenhum cliente com percentual diferenciado: todos usam o padrão.</div>';
  $('ac_lista').querySelectorAll('[data-acrm]').forEach(b=>b.onclick=async()=>{ if(!confirm('Remover este cliente da relação? Ele passa a usar o percentual padrão.')) return;
    try{ desenharAcrescimo(await api('/api/acrescimo/cliente?contato_id='+b.dataset.acrm,{method:'DELETE'})); }catch(e){ $('ac_status').innerHTML=`<span class="err">${esc(e.message)}</span>`; } });
}
const buscaAcCli=caixaBusca($('ac_cli'),$('ac_cli_res'),async q=>(await api('/api/transportadoras/contatos-bling?q='+encodeURIComponent(q))).contatos,desenharContato,
  c=>{ AC_SEL=c; $('ac_cli_sel').innerHTML=desenharContato(c); $('ac_pct').focus(); });
$('ac_cli').onkeydown=e=>{ if(e.key==='Enter'){ e.preventDefault(); buscaAcCli(); } };
$('ac_salvar_padrao').onclick=async()=>{ $('ac_status').textContent='Salvando…';
  try{ desenharAcrescimo(await api('/api/acrescimo',jsonPost({pct_padrao:$('ac_padrao').value}))); $('ac_status').innerHTML='<span class="ok-txt">Padrão salvo.</span>'; }
  catch(e){ $('ac_status').innerHTML=`<span class="err">${esc(e.message)}</span>`; } };
$('ac_add').onclick=async()=>{ if(!AC_SEL){ $('ac_status').innerHTML='<span class="err">Busque e escolha o cliente.</span>'; return; }
  try{ desenharAcrescimo(await api('/api/acrescimo/cliente',jsonPost({contato_id:AC_SEL.id,cliente:AC_SEL.nome,documento:AC_SEL.documento,pct:$('ac_pct').value})));
    $('ac_status').innerHTML=`<span class="ok-txt">${esc(AC_SEL.nome)}: ${esc($('ac_pct').value)}% gravado.</span>`; AC_SEL=null; $('ac_cli_sel').innerHTML=''; $('ac_pct').value=''; }
  catch(e){ $('ac_status').innerHTML=`<span class="err">${esc(e.message)}</span>`; } };

// ---------- Navegação (menu lateral) ----------
const TITULOS={calc:'Calcular frete','bling-pedidos':'Bling · Pedidos','bling-propostas':'Bling · Propostas','bling-notas':'Bling · Notas fiscais','bling-produtos':'Bling · Produtos',
  hist:'Histórico de cotações',div:'Divergências',mkt:'Resultado no marketplace',propostas:'Propostas (feitas aqui)',cadeia:'Proposta → Pedido → Nota',acesso:'Usuários e perfis',tab:'Tabelas de frete',transp:'Cadastro de transportadoras',integ:'Integrações (APIs)',cfg:'Empresa remetente',json:'Modelo de dados'};
const SECOES=['propostas','cadeia','calc','tab','transp','ped','hist','div','integ','cfg','json','mkt','acesso'];
// ---------- Permissões do perfil do usuário (null = sem servidor: tudo liberado) ----------
let PERM=null;
const pode=k=>!PERM||PERM.includes(k);
const PERM_PAGINA={calc:'menu.calc',tab:'menu.tab',transp:'menu.tab',hist:'menu.hist',div:'menu.div',integ:'menu.integ',cfg:'menu.cfg',json:'menu.json',mkt:'menu.mkt',propostas:'menu.propostas',cadeia:'menu.cadeia',acesso:'admin.usuarios'};
const podePagina=p=>pode(p.startsWith('bling-')?'menu.bling':PERM_PAGINA[p]);
const primeiraPagina=()=>{ const a=[...document.querySelectorAll('#menu nav a')].find(a=>!a.classList.contains('hide')&&!a.classList.contains('semperm')); return a?a.dataset.p:'calc'; };
function aplicarPermissoes(){ document.querySelectorAll('[data-perm]').forEach(e=>e.classList.toggle('semperm',!e.dataset.perm.split(' ').some(pode))); }
function irPara(p,carregar=true){
  if(!TITULOS[p]) p='calc';
  if(carregar&&!podePagina(p)) p=primeiraPagina();
  const sec=p.startsWith('bling-')?'ped':p;
  SECOES.forEach(x=>$(x).classList.toggle('hide',x!==sec));
  document.querySelectorAll('#menu nav a').forEach(a=>a.classList.toggle('on',a.dataset.p===p));
  $('titulo').textContent=TITULOS[p]; document.body.classList.remove('menu-aberto');
  if(('#'+p)!==location.hash) history.replaceState(null,'','#'+p);
  if(!carregar) return;
  if(sec==='ped') mudarRecurso(p.slice(6)); else if(p==='hist') carregarHistorico(); else if(p==='div') analiseDivergencias();
  else if(p==='transp') carregarCadastroTransp(); else if(p==='integ'){ carregarIntegracoes(); carregarCredenciais(); } else if(p==='mkt') carregarMkt(); else if(p==='cadeia') listarCadeia(); else if(p==='propostas'){ mostrarEditor(false); listarPropostas(); } else if(p==='acesso') carregarAcesso(); else if(p==='cfg') carregarConfig();
  window.scrollTo(0,0);
}
document.querySelectorAll('#menu a').forEach(a=>a.onclick=e=>{ e.preventDefault(); irPara(a.dataset.p); });
window.addEventListener('hashchange',()=>irPara(location.hash.slice(1)));
$('abrir_menu').onclick=()=>document.body.classList.add('menu-aberto'); $('veu').onclick=()=>document.body.classList.remove('menu-aberto');
const fmtCnpj=c=>String(c||'').replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/,'$1.$2.$3/$4-$5');

// ---------- Proposta → Pedido → Nota ----------
// lista de negócios (proposta → pedido → nota)
let CADEIA=[];
const LIDS=['pde','pate','vde','vate','nde','nate','etapa','div','busca'];
async function listarCadeia(){
  const q=new URLSearchParams(); LIDS.forEach(k=>{ const v=$('l_'+k).value.trim(); if(v) q.set(k,v); });
  $('l_out').innerHTML='<div class="small">Carregando…</div>';
  let r; try{ r=await api('/api/bling/cadeia/lista?'+q); }catch(e){ $('l_out').innerHTML=`<div class="aviso">${esc(e.message)}</div>`; return; }
  CADEIA=r.linhas||[]; desenharCadeia(r.limite);
}
const doc2=(x,serie)=>x?`<b>${esc(x.numero)}${serie&&x.serie?'/'+esc(x.serie):''}</b><div class="small">${dataBR(x.data)}</div>`:'<span class="small">—</span>';
function desenharCadeia(limite){
  const L=CADEIA, f=v=>v==null?'—':brl(v);
  const resumo=`<p class="small"><b>${L.length}</b> negócio(s) · ${L.filter(l=>l.pedido).length} com pedido · ${L.filter(l=>l.nota).length} com nota · ${L.filter(l=>l.freteDif>0.005).length} com frete diferente · ${L.filter(l=>l.obsDiferem).length} com observação diferente${limite?' · <span class="aviso">mostrando os 1.000 mais recentes; refine os filtros</span>':''}</p>`;
  if(!L.length){ $('l_out').innerHTML=resumo+'<div class="small">Nenhum negócio nesses filtros.</div>'; return; }
  $('l_out').innerHTML=resumo+`<div class="tbl-wrap"><table id="l_tab"><tr><th>Cliente</th><th title="Data da proposta">Proposta</th><th title="Data do pedido">Pedido</th><th title="Data de emissão">Nota fiscal</th><th class="n">Frete proposta</th><th class="n">Frete pedido</th><th class="n">Frete NF</th><th class="n">Diferença</th><th>Observações</th><th>Ligação</th></tr>
  ${L.map((l,i)=>`<tr class="lin" data-i="${i}"><td>${esc(l.cliente||'')}</td><td>${doc2(l.proposta)}</td><td>${l.pedido?doc2(l.pedido):'<span class="aviso small">sem pedido</span>'}</td><td>${l.nota?doc2(l.nota,true):(l.pedido?'<span class="aviso small">sem nota</span>':'<span class="small">—</span>')}</td>
   <td class="n">${f(l.proposta.frete)}</td><td class="n">${f(l.pedido&&l.pedido.frete)}</td><td class="n">${f(l.nota&&l.nota.frete)}</td>
   <td class="n">${l.freteDif>0.005?`<span class="aviso">${brl(l.freteDif)}</span>`:(l.pedido?'<span class="ok-txt">igual</span>':'—')}</td>
   <td>${l.obsDiferem?'<span class="aviso">diferem</span>':(l.pedido?'<span class="ok-txt">iguais</span>':'—')}</td>
   <td>${l.ligacao==='confirmada'?'<span class="ok-txt">confirmada</span>':l.ligacao==='provável'?'<span class="small">provável</span>':'—'}</td></tr>`).join('')}</table></div>`;
  $('l_tab').querySelectorAll('tr.lin').forEach(tr=>tr.onclick=()=>{
    const nx=tr.nextElementSibling; if(nx&&nx.classList.contains('comp')){ nx.remove(); return; }
    const l=CADEIA[+tr.dataset.i], ob=o=>{ const k=Object.keys(o||{}); return k.length?k.map(c=>`<div class="small"><b>${esc(c)}</b>: ${esc(o[c])}</div>`).join(''):'<span class="small">sem observações</span>'; };
    tr.insertAdjacentHTML('afterend',`<tr class="comp"><td colspan="10"><div class="tbl-wrap"><table class="mini"><tr><th>Proposta ${esc(l.proposta.numero)}</th><th>Pedido ${esc(l.pedido?l.pedido.numero:'—')}</th><th>Nota ${esc(l.nota?l.nota.numero:'—')}</th></tr>
      <tr><td>Situação: ${esc(l.proposta.situacao||'—')}</td><td>Situação: ${esc(l.pedido&&l.pedido.situacao||'—')}</td><td>Situação: ${esc(l.nota?(SIT_NF[l.nota.situacao]||l.nota.situacao||'—'):'—')}</td></tr>
      <tr><td>${ob(l.proposta.obs)}</td><td>${l.pedido?ob(l.pedido.obs):''}</td><td>${l.nota?ob(l.nota.obs):''}</td></tr></table></div>
      <button class="btn btn2 btn-mini" data-rastro>Ver os campos do Bling (rastrear)</button></td></tr>`);
    tr.nextElementSibling.querySelector('[data-rastro]').onclick=()=>{ $('c_prop').value=l.proposta.numero; $('c_ped').value=l.pedido?l.pedido.numero:''; $('c_nf').value=l.nota?l.nota.numero:''; document.querySelector('#cadeia details').open=true; rastrearCadeia(); $('c_out').scrollIntoView({behavior:'smooth'}); };
  });
}
const COLS_CAD=[['Cliente',30],['Proposta',10],['Data da proposta',14,'data'],['Pedido',10],['Data do pedido',14,'data'],['Nota fiscal',10],['Série',6],['Data da NF (emissão)',14,'data'],['Frete proposta',14,'brl'],['Frete pedido',14,'brl'],['Frete NF',14,'brl'],['Diferença de frete',14,'brl'],['Observações',12],['Ligação proposta↔pedido',16]];
const linhasCad=()=>CADEIA.map(l=>[l.cliente||'',l.proposta.numero,l.proposta.data,l.pedido?l.pedido.numero:'',l.pedido?l.pedido.data:'',l.nota?l.nota.numero:'',l.nota?l.nota.serie||'':'',l.nota?l.nota.data:'',l.proposta.frete,l.pedido?l.pedido.frete:null,l.nota?l.nota.frete:null,l.freteDif,l.pedido?(l.obsDiferem?'diferem':'iguais'):'',l.ligacao||'']);
$('l_go').onclick=listarCadeia; $('l_limpar').onclick=()=>{ LIDS.forEach(k=>$('l_'+k).value=''); listarCadeia(); };
$('l_busca').addEventListener('keydown',e=>{ if(e.key==='Enter') listarCadeia(); });
$('l_csv').onclick=()=>baixarCSV('negocios-proposta-pedido-nota.csv',COLS_CAD,linhasCad());
$('l_xlsx').onclick=()=>baixarXLSX('negocios-proposta-pedido-nota.xlsx',[{nome:'Negócios',cols:COLS_CAD.map(c=>[c[0],typeof c[1]==='number'?c[1]:12,c[2]]),linhas:linhasCad()}]);

const SIT_NF={1:'Pendente',2:'Cancelada',3:'Aguardando recibo',4:'Rejeitada',5:'Autorizada',6:'Emitida DANFE',7:'Registrada',8:'Aguardando protocolo',9:'Denegada',10:'Consulta situação',11:'Bloqueada'};
async function rastrearCadeia(){
  const q=new URLSearchParams({proposta:$('c_prop').value.trim(),pedido:$('c_ped').value.trim(),nota:$('c_nf').value.trim()});
  if(![...q.values()].some(Boolean)){ $('c_out').innerHTML='<div class="card small">Informe ao menos um número.</div>'; return; }
  $('c_out').innerHTML='<div class="card small">Consultando o Bling…</div>';
  let r; try{ r=await api('/api/bling/cadeia?'+q); }catch(e){ $('c_out').innerHTML=`<div class="card"><div class="aviso">${esc(e.message)}</div></div>`; return; }
  const E=[['proposta','Proposta (cotação)'],['pedido','Pedido de venda'],['nota','Nota fiscal']];
  const d=r.docs, v=t=>d[t]&&!d[t].erro?d[t]:null;
  const num=x=>x==null||x===''?null:+x;
  const fretes=E.map(([t])=>v(t)?num(v(t).frete):null);
  const dif=fretes.some(f=>f!=null&&fretes.some(g=>g!=null&&Math.abs(f-g)>0.005));
  const obsTxt=t=>{ const o=v(t)&&v(t).obs||{}; const k=Object.keys(o); return k.length?k.map(c=>`<div class="small"><b>${esc(c)}</b><br>${esc(o[c])}</div>`).join(''):'<span class="small">—</span>'; };
  const norm=t=>Object.values(v(t)&&v(t).obs||{}).join(' | ').replace(/\s+/g,' ').trim();
  const obsIgual=E.map(([t])=>v(t)?norm(t):null).filter(x=>x!=null);
  const obsDif=obsIgual.length>1&&obsIgual.some(x=>x!==obsIgual[0]);
  const linha=(rot,fn)=>`<tr><th>${rot}</th>${E.map(([t])=>`<td>${d[t]&&d[t].erro?'':v(t)?fn(v(t),t):'<span class="small">não informado</span>'}</td>`).join('')}</tr>`;
  $('c_out').innerHTML=`<div class="card"><div class="tbl-wrap"><table class="cad"><tr><th></th>${E.map(([t,n])=>`<th>${n}</th>`).join('')}</tr>
    ${E.some(([t])=>d[t]&&d[t].erro)?`<tr><th></th>${E.map(([t])=>`<td>${d[t]&&d[t].erro?`<span class="aviso">${esc(d[t].erro)}</span>`:''}</td>`).join('')}</tr>`:''}
    ${linha('Número',(x,t)=>`<b>${esc(x.numero)}</b>${x.serie?' <span class="small">série '+esc(x.serie)+'</span>':''} <span class="small">(id ${x.id})</span>`)}
    ${linha('Data',(x,t)=>dataBR(x.data)+(t==='nota'?' <span class="small">emissão</span>':''))}
    ${linha('Situação',(x,t)=>t==='nota'?esc(SIT_NF[x.situacao]||x.situacao||'—'):esc(x.situacao||'—'))}
    ${linha('Cliente',x=>esc(x.cliente||'—'))}
    ${linha('Valor dos produtos',x=>x.valorProdutos!=null?brl(+x.valorProdutos):'—')}
    ${linha('Valor total',x=>x.valorTotal!=null?brl(+x.valorTotal):'—')}
    ${linha('Frete',x=>x.frete!=null?`<b>${brl(+x.frete)}</b>`:'—')}
    ${linha('Campos de frete no Bling',x=>{ const e=Object.entries(x.campoFrete||{}); return e.length?e.map(([c,val])=>`<div class="small">${esc(c)}: <b>${esc(val)}</b></div>`).join(''):'<span class="small">—</span>'; })}
    <tr><th>Frete — comparação</th><td colspan="3">${fretes.filter(f=>f!=null).length<2?'<span class="small">só há um valor para comparar</span>':dif?'<span class="aviso">Frete diferente entre as etapas: '+E.map(([t,n],i)=>fretes[i]!=null?n.split(' ')[0]+' '+brl(fretes[i]):'').filter(Boolean).join(' · ')+'</span>':'<span class="ok-txt">Frete igual nas etapas</span>'}</td></tr>
    ${linha('Observações',x=>obsTxt(E.find(([t])=>d[t]===x)[0]))}
    <tr><th>Observação — comparação</th><td colspan="3">${obsIgual.length<2?'<span class="small">só há um documento para comparar</span>':obsDif?'<span class="aviso">As observações diferem entre as etapas</span>':'<span class="ok-txt">Observações iguais nas etapas</span>'}</td></tr>
    ${linha('Cotações salvas no sistema',(x,t)=>(r.cotacoes[t]||[]).length?(r.cotacoes[t]).map(c=>`#${c.id} ${esc(c.transportadora||'')} ${brl(+c.total)}`).join('<br>'):'<span class="small">nenhuma</span>')}
    </table></div></div>
    <div class="card"><h2>Como o Bling liga os documentos</h2>${r.ligacoes.length?`<div class="tbl-wrap"><table><tr><th>Documento</th><th>Campo</th><th>Valor</th><th>Cita</th><th>Por</th></tr>${r.ligacoes.map(l=>`<tr><td>${esc(l.em)}</td><td class="small">${esc(l.campo)}</td><td class="small">${esc(l.valor)}</td><td>${esc(l.cita)}</td><td>${esc(l.por)}</td></tr>`).join('')}</table></div>`:'<p class="small">Nenhum documento cita o outro por id ou por número nos dados importados.</p>'}</div>
    <div class="card"><h2>Dados brutos do Bling</h2>${E.map(([t,n])=>v(t)?`<details><summary>${n}</summary><pre class="small" style="white-space:pre-wrap;max-height:380px;overflow:auto">${esc(JSON.stringify(v(t).bruto,null,1))}</pre></details>`:'').join('')}</div>`;
}
$('c_go').onclick=rastrearCadeia; ['c_prop','c_ped','c_nf'].forEach(id=>$(id).addEventListener('keydown',e=>{ if(e.key==='Enter') rastrearCadeia(); }));
// ---------- Integrações ----------
async function carregarIntegracoes(){
  $('i_lista').innerHTML='<div class="small">Carregando…</div>';
  try{ const s=await api('/api/online/status'); const rm=s.remetente||{};
    $('i_rem').innerHTML=`Cotações online saem em nome de <b>${esc(rm.nome||fmtCnpj(rm.cnpj)||'—')}</b>${rm.cnpj?' ('+fmtCnpj(rm.cnpj)+')':''}, origem CEP ${fmtCep(+rm.cep||0)}${rm.cepPresumido?' (presumido)':''}. <a href="#cfg">Alterar</a>`;
    $('i_lista').innerHTML=s.integracoes.map(i=>{
      const pill=!i.configurada?(i.erroConfig?'<span class="pill err">erro na configuração</span>':'<span class="pill off">não configurada</span>'):i.ativa?'<span class="pill ok">ativa</span>':'<span class="pill off">desativada</span>';
      const tipo=i.tipo==='ssw'?'Web service SSW':i.tipo==='braspress'?'API própria da Braspress':i.tipo==='saomiguel'?'API própria da São Miguel (máx. 20 consultas/min)':esc(i.tipo);
      const tab=i.tabela?(TABELAS.find(t=>t.id===i.tabela)||{}).transportadora:null;
      if(!i.configurada) return `<div class="integ"><h3>${esc(i.transportadora||(i.tipo==='ssw'?'Transportadoras SSW':i.tipo==='saomiguel'?'Expresso São Miguel':i.tipo==='braspress'?'Braspress':i.tipo))}${pill}</h3><div class="tp">${tipo}</div>
        <p class="small">${i.erroConfig?esc(i.erroConfig):i.tipo==='ssw'?'Nenhuma transportadora SSW cadastrada. Use "Nova transportadora SSW" abaixo.':i.tipo==='saomiguel'?'Sem credenciais. Use "Nova chave São Miguel" abaixo.':'Sem credenciais. Use "Nova conta Braspress" abaixo.'}</p></div>`;
      const u=i.ultima;
      return `<div class="integ"><h3>${esc(i.transportadora)}${pill}</h3><div class="tp">${tipo}${tab?' · compara com a tabela '+esc(tab):' · sem tabela própria'}${i.origem?' · credenciais: '+esc(i.origem):''}</div>
        <dl><dt>Consultas (30 dias)</dt><dd>${i.consultas30}${i.consultas30?` · ${Math.round(i.sucesso30/i.consultas30*100)}% com sucesso`:''}</dd>
        <dt>Tempo médio</dt><dd>${i.msMedio!=null?(i.msMedio/1000).toLocaleString('pt-BR',{maximumFractionDigits:1})+' s':'—'}</dd>
        <dt>Última consulta</dt><dd>${u?`${horaBR(u.em)}${u.teste?' (teste)':''} · ${u.ok?'<span class="ok">ok</span>':'<span class="err">'+esc(u.erro)+'</span>'}`:'—'}</dd></dl>
        ${pode('acao.integracoes')?`<div class="acoes"><label class="chk" style="margin:0"><input type="checkbox" data-ativa="${esc(i.id)}" ${i.ativa?'checked':''}> Usar cotação online</label>
        <button class="btn btn2 btn-mini" data-testar="${esc(i.id)}">Testar conexão</button></div>`:''}<div class="teste small" id="t_${esc(i.id)}"></div></div>`; }).join('');
    $('i_lista').querySelectorAll('[data-ativa]').forEach(c=>c.onchange=async()=>{ c.disabled=true;
      try{ await api('/api/online/ativar',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:c.dataset.ativa,ativa:c.checked})}); ONL.atual=null; await iniciarOnline(); carregarIntegracoes(); }
      catch(e){ alert('Erro: '+e.message); c.disabled=false; } });
    $('i_lista').querySelectorAll('[data-testar]').forEach(b=>b.onclick=async()=>{ const el=$('t_'+b.dataset.testar); b.disabled=true; el.textContent='Consultando (São Paulo/SP, 50 kg, NF R$ 1.000)…';
      try{ const r=await api('/api/online/testar',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:b.dataset.testar})});
        el.innerHTML=r.ok?`<span class="ok">Conexão ok</span>: ${brl(r.total)}${r.prazo?' · '+fp(r.prazo):''}${r.id?' · cotação nº '+esc(r.id):''} (${(r.ms/1000).toLocaleString('pt-BR',{maximumFractionDigits:1})} s)`:`<span class="err">Falhou</span>: ${esc(r.erro)}`; }
      catch(e){ el.innerHTML='<span class="err">'+esc(e.message)+'</span>'; } finally{ b.disabled=false; } });
  }catch(e){ $('i_lista').innerHTML='<div class="small err">Erro: '+esc(e.message)+'</div>'; }
}

// ---------- Resultado no marketplace (quanto recebemos de fato por produto) ----------
const hojeISO=()=>new Date(Date.now()-new Date().getTimezoneOffset()*6e4).toISOString().slice(0,10);
const diasAtras=n=>new Date(Date.now()-n*864e5-new Date().getTimezoneOffset()*6e4).toISOString().slice(0,10);
const n2=(v,c=2)=>(+v||0).toLocaleString('pt-BR',{minimumFractionDigits:c,maximumFractionDigits:c});
let MKT=null;

// ---------- Exportação: CSV (Excel em português, ";") e XLSX gerado no navegador ----------
function baixarArquivo(nome,blob){ const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=nome.replace(/\s+/g,'-'); document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(a.href),5000); }
function baixarCSV(nome,cols,linhas){
  const cel=v=>{ if(v==null) return ''; if(typeof v==='number') return String(v).replace('.',','); v=String(v); return /[;"\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v; };
  const dt=v=>{ const m=String(v||'').match(/^(\d{4})-(\d{2})-(\d{2})/); return m?`${m[3]}/${m[2]}/${m[1]}`:v; };
  baixarArquivo(nome,new Blob(['\ufeff'+cols.map(c=>c[0]).join(';')+'\n'+linhas.map(l=>l.map((v,x)=>cel(cols[x]&&cols[x][2]==='data'?dt(v):v)).join(';')).join('\n')],{type:'text/csv;charset=utf-8'}));
}
// planilhas: [{nome, cols:[[título, largura, formato]], linhas:[[...]]}]; formato: 'brl', 'num', 'num4', 'kg', 'pct', 'data' ou vazio (texto)
function baixarXLSX(nome,planilhas){
  const enc=new TextEncoder(), xe=v=>String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'');
  const FMT={brl:3,num:4,num4:5,kg:6,pct:7,data:8,int:9}; // índices de estilo em styles.xml
  const colL=i=>{ let s=''; i++; while(i){ const m=(i-1)%26; s=String.fromCharCode(65+m)+s; i=Math.floor((i-1)/26); } return s; };
  const dataSerial=v=>{ const m=String(v).match(/^(\d{4})-(\d{2})-(\d{2})/); return m?(Date.UTC(+m[1],+m[2]-1,+m[3])-Date.UTC(1899,11,30))/864e5:null; };
  const folha=pl=>{
    const cab=`<row r="1">${pl.cols.map((c,i)=>`<c r="${colL(i)}1" t="inlineStr" s="1"><is><t>${xe(c[0])}</t></is></c>`).join('')}</row>`;
    const rows=pl.linhas.map((l,ri)=>`<row r="${ri+2}">${l.map((v,i)=>{ const ref=colL(i)+(ri+2), f=pl.cols[i][2];
      if(v==null||v==='') return '';
      if(f==='data'){ const n=dataSerial(v); if(n!=null) return `<c r="${ref}" s="${FMT.data}"><v>${n}</v></c>`; }
      if(f&&typeof v==='number'&&isFinite(v)) return `<c r="${ref}" s="${FMT[f]||0}"><v>${v}</v></c>`;
      return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xe(v)}</t></is></c>`; }).join('')}</row>`).join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${pl.cols.map((c,i)=>`<col min="${i+1}" max="${i+1}" width="${c[1]||12}" customWidth="1"/>`).join('')}</cols><sheetData>${cab}${rows}</sheetData><autoFilter ref="A1:${colL(pl.cols.length-1)}${pl.linhas.length+1}"/></worksheet>`;
  };
  const arquivos=[
    ['[Content_Types].xml',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${planilhas.map((_,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${planilhas.map((p,i)=>`<sheet name="${xe(p.nome.slice(0,31))}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${planilhas.map((_,i)=>`<Relationship Id="rId${i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')}<Relationship Id="rId${planilhas.length+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="5"><numFmt numFmtId="164" formatCode="&quot;R$&quot; #,##0.00"/><numFmt numFmtId="165" formatCode="#,##0.0000"/><numFmt numFmtId="166" formatCode="#,##0.000"/><numFmt numFmtId="167" formatCode="0.0&quot;%&quot;"/><numFmt numFmtId="168" formatCode="dd/mm/yyyy"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0A2036"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="10"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="167" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="168" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ...planilhas.map((p,i)=>[`xl/worksheets/sheet${i+1}.xml`,folha(p)]),
  ].map(([n,c])=>[enc.encode(n),enc.encode(c)]);
  // ZIP sem compressão (método "store")
  const crcT=(()=>{ const t=new Uint32Array(256); for(let n=0;n<256;n++){ let c=n; for(let k=0;k<8;k++) c=c&1?0xEDB88320^(c>>>1):c>>>1; t[n]=c>>>0; } return t; })();
  const crc=b=>{ let c=0xFFFFFFFF; for(let i=0;i<b.length;i++) c=crcT[(c^b[i])&255]^(c>>>8); return (c^0xFFFFFFFF)>>>0; };
  const partes=[], central=[]; let pos=0;
  for(const [n,c] of arquivos){
    const h=new DataView(new ArrayBuffer(30)), k=crc(c);
    h.setUint32(0,0x04034b50,true); h.setUint16(4,20,true); h.setUint16(8,0,true); h.setUint32(14,k,true); h.setUint32(18,c.length,true); h.setUint32(22,c.length,true); h.setUint16(26,n.length,true);
    partes.push(new Uint8Array(h.buffer),n,c);
    const d=new DataView(new ArrayBuffer(46)); d.setUint32(0,0x02014b50,true); d.setUint16(4,20,true); d.setUint16(6,20,true); d.setUint32(16,k,true); d.setUint32(20,c.length,true); d.setUint32(24,c.length,true); d.setUint16(28,n.length,true); d.setUint32(42,pos,true);
    central.push(new Uint8Array(d.buffer),n); pos+=30+n.length+c.length;
  }
  const tamC=central.reduce((s,b)=>s+b.length,0), fim=new DataView(new ArrayBuffer(22));
  fim.setUint32(0,0x06054b50,true); fim.setUint16(8,arquivos.length,true); fim.setUint16(10,arquivos.length,true); fim.setUint32(12,tamC,true); fim.setUint32(16,pos,true);
  baixarArquivo(nome,new Blob([...partes,...central,new Uint8Array(fim.buffer)],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
}
document.querySelectorAll('#mkt [data-dias]').forEach(b=>b.onclick=()=>{ $('m_de').value=diasAtras(+b.dataset.dias); $('m_ate').value=hojeISO(); carregarMkt(); });
['m_de','m_ate','m_canal','m_ipi','m_base','m_nf','m_vend'].forEach(id=>$(id).addEventListener('change',()=>carregarMkt()));
let MKT_VENDS=null;
async function carregarVendMkt(){ if(MKT_VENDS) return; try{ MKT_VENDS=(await api('/api/marketplace/vendedores')).vendedores; const at=$('m_vend').value; $('m_vend').innerHTML='<option value="">Todos</option>'+MKT_VENDS.map(v=>`<option value="${v.id}">${esc(v.nome)}</option>`).join(''); $('m_vend').value=at; }catch(e){ MKT_VENDS=[]; } }
$('m_fixos_btn').onclick=()=>{ $('m_fixos').classList.toggle('hide'); if(!$('m_fixos').classList.contains('hide')) carregarFixos(); };
async function carregarMkt(){
  if(!$('m_de').value){ $('m_de').value=diasAtras(30); $('m_ate').value=hojeISO(); }
  $('m_out').innerHTML='<div class="card small">Calculando…</div>';
  try{ const q=new URLSearchParams({de:$('m_de').value,ate:$('m_ate').value,canal:$('m_canal').value,ipi:$('m_ipi').checked?'1':'0',base:$('m_base').value,nf:$('m_nf').value,vendedor:$('m_vend').value}); carregarVendMkt(); $('m_nf').disabled=$('m_base').value==='nota';
    MKT=await api('/api/marketplace?'+q); desenharMkt(); }
  catch(e){ $('m_out').innerHTML='<div class="card small err">Erro: '+esc(e.message)+'</div>'; }
}
function desenharMkt(){
  const d=MKT, r=d.resumo, canal=d.canal==='marketplace'?'marketplaces':d.canal;
  if(!r.pedidos){ $('m_out').innerHTML=`<div class="card small">Nenhum pedido de ${esc(canal)} importado entre ${dataBR(d.periodo.de)} e ${dataBR(d.periodo.ate)}.</div>`; return; }
  const NOTA=d.base==='nota';
  const pc=v=>r.total>0?(v/r.total*100):0;
  const fatias=[['Comissão',r.comissao,'f-com'],['Frete',r.frete,'f-fre'],...(d.descontarIpi?[['IPI',r.ipi,'f-ipi']]:[]),['Mercadoria',r.base,'f-mer']];
  const kpi=(t,v,sub='')=>`<div class="kpi"><span>${t}</span><b>${v}</b>${sub?`<small>${sub}</small>`:''}</div>`;
  const rs4=v=>'R$ '+n2(v,4);
  const maxKg=Math.max(...d.produtos.filter(p=>!p.fixo).map(p=>p.porKg||0),0.01);
  $('m_out').innerHTML=`
  ${d.avisos.length?`<div class="mkt-aviso small">${d.avisos.map(a=>'• '+esc(a)).join('<br>')}</div>`:''}
  <div class="kpis">
    ${kpi('Pedidos',r.pedidos,`${dataBR(d.periodo.de)} a ${dataBR(d.periodo.ate)}`)}
    ${kpi('Vendido',brl(r.total),Math.abs(r.desconto)>0.005?`preço cheio ${brl(r.precoCheio)} − descontos ${brl(r.desconto)}`:'')}
    ${kpi('Comissão + frete',brl(r.comissao+r.frete),`${n2(r.pctRetido,1)}% do vendido`)}
    ${kpi('Líquido a receber',brl(r.liquido))}
    ${kpi(d.descontarIpi?'Mercadoria (sem IPI)':'Mercadoria',brl(r.base),`${n2(pc(r.base),1)}% do vendido`)}
    ${kpi('Peso vendido',n2(r.peso,1)+' kg')}
    ${kpi('Recebido por kg',r.porKg!=null?rs4(r.porKg):'—',r.fixo>0?`(mercadoria − ${brl(r.fixo)} de lacres) ÷ ${n2(r.pesoVar,1)} kg`:'mercadoria ÷ peso')}
  </div>
  <div class="card"><h2>De cada R$ 100 vendidos no ${esc(canal)}</h2>
    <div class="faixa-leg small">${fatias.map(([n,v,c])=>`<span><i class="${c}"></i>${n}: R$ ${n2(pc(v))} (${brl(v)})</span>`).join('')}</div>
    <div class="faixa">${fatias.map(([n,v,c])=>`<div class="${c}" style="flex:${Math.max(pc(v),0.5)}" title="${n}: ${brl(v)} (R$ ${n2(pc(v))} de cada R$ 100)">${pc(v)>=6?`<span>${n}<br><b>R$ ${n2(pc(v))}</b></span>`:''}</div>`).join('')}</div></div>
  <div class="card"><div class="hist-top"><h2 style="margin:0">Por produto (componentes dos kits)</h2><button class="btn btn2 btn-mini" id="m_csv">Exportar CSV</button></div>
    <p class="small">Clique numa linha para ver os pedidos que a compõem. Valor recebido rateado pelo peso de cada componente${d.fixos.length?'; itens com valor fixo ficam com o valor configurado':''}. "% do preço" compara o recebido por unidade com o preço de cadastro no Bling.</p>
    <div class="tbl-wrap"><table><tr><th>Código</th><th>Produto</th><th class="n">Pedidos</th><th class="n">Quantidade</th><th class="n">Peso</th><th class="n">Recebido</th><th class="n">Por unidade</th><th>Por kg</th><th class="n">Preço cadastro</th><th class="n">% do preço</th></tr>
    ${d.produtos.map((p,i)=>`<tr class="lin" data-i="${i}"><td>${esc(p.codigo||'')}</td><td>${esc(p.nome||'')}${p.fixo?' <span class="badge b-tab">valor fixo</span>':''}</td><td class="n">${p.pedidos}</td><td class="n">${n2(p.qtd,0)}</td>
      <td class="n">${p.peso>0?n2(p.peso,2)+' kg':'<span class="aviso">sem peso</span>'}</td><td class="n">${brl(p.valor)}</td><td class="n">${p.porUnidade!=null?'R$ '+n2(p.porUnidade,4):'—'}</td>
      <td class="barra">${p.porKg!=null&&!p.fixo?`<div><i style="width:${Math.round(p.porKg/maxKg*100)}%"></i></div><span>${rs4(p.porKg)}</span>`:'—'}</td>
      <td class="n">${p.preco!=null?'R$ '+n2(p.preco,4):'—'}</td><td class="n ${p.pctPreco!=null&&p.pctPreco<100?'dif-pos':''}">${p.pctPreco!=null?n2(p.pctPreco,1)+'%':'—'}</td></tr>`).join('')}</table></div></div>
  <div class="card"><h2>Por anúncio (produto vendido)</h2>
    <p class="small">Clique numa linha para ver os pedidos de cada anúncio.</p>
    <div class="tbl-wrap"><table><tr><th>Código</th><th>Produto vendido</th><th class="n">Vendas</th><th class="n">Qtd.</th><th class="n">Vendido</th><th class="n">Recebido (mercadoria)</th><th class="n">% recebido</th><th class="n">Recebido por unidade</th><th class="n" title="Componentes com valor fixo (ex.: lacre R$ 0,18/unidade)">Lacres (valor fixo)</th><th class="n">Saldo sem lacres</th><th class="n" title="Peso só dos itens rateados pelo peso (sem os lacres)">Peso</th><th class="n" title="Saldo sem lacres ÷ peso">Por kg</th></tr>
    ${d.anuncios.map((a,i)=>`<tr class="lin" data-i="${i}"><td>${esc(a.codigo||'')}</td><td>${esc(a.nome||'')}${a.kit?' <span class="canal canal-mk">kit</span>':''}</td><td class="n">${a.vendas}</td><td class="n">${n2(a.qtd,0)}</td>
      <td class="n">${brl(a.total)}</td><td class="n">${brl(a.liquido)}</td><td class="n">${a.pctRecebido!=null?n2(a.pctRecebido,1)+'%':'—'}</td><td class="n">${a.liquidoPorVenda!=null?brl(a.liquidoPorVenda):'—'}</td>
      <td class="n">${a.fixo>0?brl(a.fixo)+`<br><span class="small">${n2(a.qtdFixo,0)} un × ${brl(a.fixo/a.qtdFixo)}</span>`:'—'}</td><td class="n">${brl(a.saldo)}</td>
      <td class="n">${a.pesoVar>0?n2(a.pesoVar,2)+' kg':'—'}</td><td class="n">${a.porKg!=null?rs4(a.porKg):'—'}</td></tr>`).join('')}</table></div>
    <p class="small">Por kg = (recebido − lacres e demais itens de valor fixo) ÷ peso dos itens rateados pelo peso.</p></div>
  <div class="card"><div class="hist-top"><h2 style="margin:0">Pedidos (${d.pedidos.length})</h2><span style="flex:1"></span><button class="btn btn2 btn-mini" id="m_xlsx">Exportar Excel</button><button class="btn btn2 btn-mini" id="m_csv2">Exportar CSV</button></div>
    <p class="small">Clique num pedido para ver o rateio por componente.${d.pedidos.length>500?' Mostrando os 500 mais recentes; a exportação traz todos.':''} O Excel tem duas abas: Pedidos e Rateio por componente.</p>
    <div class="tbl-wrap"><table id="m_ped"><tr><th>Nº</th><th>Nº loja</th><th title="Data do pedido de venda no Bling">Data do pedido</th>${NOTA?'<th>NF</th><th title="Data de emissão da nota fiscal">Data da NF</th>':''}<th>Cliente</th><th class="n" title="Preço dos itens × quantidade, como no painel de vendas do marketplace (sem IPI)">Preço cheio</th><th class="n" title="Preço cheio − vendido (promoção, cupom, preço por quantidade…)">Desconto</th><th class="n" title="Valor base no marketplace (o que o comprador pagou)">Vendido</th><th class="n">Comissão</th><th class="n">Frete</th><th class="n">IPI</th><th class="n">Líquido</th><th class="n">Mercadoria</th></tr>
    ${d.pedidos.slice(0,500).map((p,i)=>`<tr class="lin" data-i="${i}"><td>${esc(p.numero)}</td><td class="small">${esc(p.numero_loja||'')}</td><td>${dataBR(p.data)}</td>${NOTA?`<td>${esc(p.nf_numero||'')}${p.nf_serie?'<span class="small">/'+esc(p.nf_serie)+'</span>':''}</td><td>${dataBR(p.nf_data)}</td>`:''}<td>${esc(p.cliente||'')}</td>
      <td class="n">${brl(+p.preco_cheio)}</td><td class="n">${Math.abs(+p.desconto)>0.005?`<b class="${+p.desconto>0?'aviso':''}">${brl(+p.desconto)}</b>`:'—'}</td><td class="n">${brl(+p.total)}${Math.abs(+p.total_bling-+p.total)>0.01?`<br><span class="small" title="Total do pedido no Bling (preço de lista + IPI)">Bling: ${brl(+p.total_bling)}</span>`:''}</td><td class="n">${brl(+p.comissao)}</td><td class="n">${brl(+p.frete)}</td><td class="n">${brl(+p.ipi)}</td><td class="n">${brl(p.liquido)}</td><td class="n">${brl(p.base)}</td></tr>`).join('')}</table></div></div>`;
  // detalhe de um produto/anúncio: todos os pedidos (e componentes) que entraram na linha
  const RATEIO={fixo:'valor fixo',peso:'pelo peso','sem peso':'sem peso',quantidade:'pela quantidade'};
  const detalheLinhas=(tr,ncol,filtro,rotulo,totais=true)=>{
    const nx=tr.nextElementSibling; if(nx&&nx.classList.contains('comp')){ nx.remove(); return; }
    const L=[]; d.pedidos.forEach(p=>(p.componentes||[]).forEach(c=>{ if(filtro(c)) L.push({p,c}); }));
    L.sort((x,y)=>String(y.p.data).localeCompare(String(x.p.data))||String(y.p.numero).localeCompare(String(x.p.numero),'pt-BR',{numeric:true}));
    const tq=L.reduce((t,x)=>t+(+x.c.qtd||0),0), tp=L.reduce((t,x)=>t+(+x.c.peso||0),0), tv=L.reduce((t,x)=>t+(+x.c.valor||0),0);
    tr.insertAdjacentHTML('afterend',`<tr class="comp"><td colspan="${ncol}"><div class="small" style="margin:6px 0">${esc(rotulo)}: <b>${new Set(L.map(x=>x.p.id)).size}</b> pedido(s) · ${totais?`${n2(tq,0)} un · ${tp>0?n2(tp,2)+' kg · ':''}`:''}recebido ${brl(tv)}</div>
      <div class="tbl-wrap"><table class="mini"><tr><th>Pedido</th><th>Nº loja</th><th title="Data do pedido de venda no Bling">Data do pedido</th><th>Cliente</th><th>Componente</th><th class="n">Qtd.</th><th class="n">Peso</th><th>Rateio</th><th class="n">Recebido</th><th class="n">Por unidade</th><th class="n">Por kg</th></tr>
      ${L.map(({p,c})=>`<tr><td>${esc(p.numero)}</td><td class="small">${esc(p.numero_loja||'')}</td><td>${dataBR(p.data)}</td><td>${esc(p.cliente||'')}</td><td class="small">${esc(c.codigo||'')} ${esc(c.nome||'')}</td>
        <td class="n">${n2(c.qtd,0)}</td><td class="n">${c.peso>0?n2(c.peso,3)+' kg':'—'}</td><td class="small">${c.rateio==='sem peso'?'<span class="aviso">sem peso: fora do rateio</span>':(RATEIO[c.rateio]||c.rateio)}</td>
        <td class="n">${brl(c.valor)}</td><td class="n">${c.qtd>0?'R$ '+n2(c.valor/c.qtd,4):'—'}</td><td class="n">${c.peso>0&&!c.fixo?rs4(c.valor/c.peso):'—'}</td></tr>`).join('')}</table></div></td></tr>`); };
  [...$('m_out').querySelectorAll('table')].forEach(t=>{
    const h=t.rows[0]&&t.rows[0].cells[1]&&t.rows[0].cells[1].textContent;
    if(h==='Produto') t.querySelectorAll('tr.lin').forEach(tr=>tr.onclick=()=>{ const q=d.produtos[+tr.dataset.i]; detalheLinhas(tr,10,c=>String(c.id)===String(q.id),`${q.codigo||''} ${q.nome||''}`.trim()); });
    else if(h==='Produto vendido') t.querySelectorAll('tr.lin').forEach(tr=>tr.onclick=()=>{ const q=d.anuncios[+tr.dataset.i]; detalheLinhas(tr,12,c=>String(c.item||'')===String(q.codigo||''),`${q.codigo||''} ${q.nome||''}`.trim(),false); });
  });
  $('m_ped').querySelectorAll('tr.lin').forEach(tr=>tr.onclick=()=>{
    const nx=tr.nextElementSibling; if(nx&&nx.classList.contains('comp')){ nx.remove(); return; }
    const p=d.pedidos[+tr.dataset.i];
    tr.insertAdjacentHTML('afterend',`<tr class="comp"><td></td><td colspan="${NOTA?13:11}">${p.aviso?`<span class="small aviso">${esc(p.aviso)}</span>`:`<table class="mini"><tr><th>Componente</th><th class="n">Qtd.</th><th class="n">Peso</th><th>Rateio</th><th class="n">Recebido</th><th class="n">Por unidade</th><th class="n">Por kg</th></tr>
      ${p.componentes.map(c=>`<tr><td>${esc(c.codigo||'')} ${esc(c.nome||'')}</td><td class="n">${n2(c.qtd,0)}</td><td class="n">${c.peso>0?n2(c.peso,3)+' kg':'—'}</td><td class="small">${c.rateio==='fixo'?'valor fixo':c.rateio==='peso'?'pelo peso':c.rateio==='sem peso'?'<span class="aviso">sem peso: fora do rateio</span>':'pela quantidade'}</td>
        <td class="n">${brl(c.valor)}</td><td class="n">${c.qtd>0?'R$ '+n2(c.valor/c.qtd,4):'—'}</td><td class="n">${c.peso>0&&!c.fixo?rs4(c.valor/c.peso):'—'}</td></tr>`).join('')}</table>`}</td></tr>`); });
  const nomeArq=ext=>`resultado-${d.canal==='marketplace'?'marketplaces':d.canal}-${d.periodo.de}-a-${d.periodo.ate}.${ext}`;
  const colsPed=[['Pedido',10],['Nº loja',20],['Data do pedido',14,'data'],['NF',10],['Data da NF',12,'data'],['Cliente',34],['Situação',16],['Preço cheio',13,'brl'],['Desconto',12,'brl'],['Vendido (base marketplace)',14,'brl'],['Total no Bling',14,'brl'],['Comissão',12,'brl'],['Frete marketplace',12,'brl'],['IPI',10,'brl'],['Líquido a receber',14,'brl'],['Mercadoria',14,'brl'],['% recebido',10,'pct'],['Peso (kg)',10,'kg'],['Mercadoria por kg',12,'num4']];
  const linPed=d.pedidos.map(p=>{ const peso=p.componentes.reduce((s,c)=>s+(+c.peso||0),0);
    return [p.numero,p.numero_loja||'',String(p.data).slice(0,10),p.nf_numero||'',p.nf_data?String(p.nf_data).slice(0,10):'',p.cliente||'',p.situacao||'',+p.preco_cheio,+p.desconto,+p.total,+p.total_bling||null,+p.comissao,+p.frete,+p.ipi,p.liquido,p.base,+p.total?Math.round(p.base/+p.total*1000)/10:null,peso?Math.round(peso*1000)/1000:null,peso?Math.round(p.base/peso*10000)/10000:null]; });
  const colsComp=[['Pedido',10],['Nº loja',20],['Data do pedido',14,'data'],['Cliente',30],['Item vendido',14],['Código componente',16],['Componente',40],['Quantidade',10,'int'],['Peso (kg)',10,'kg'],['Rateio',14],['Recebido',12,'brl'],['Recebido por unidade',14,'num4'],['Recebido por kg',12,'num4']];
  const linComp=[]; d.pedidos.forEach(p=>p.componentes.forEach(c=>linComp.push([p.numero,p.numero_loja||'',String(p.data).slice(0,10),p.cliente||'',c.item||'',c.codigo||'',c.nome||'',+c.qtd,c.peso?Math.round(c.peso*1000)/1000:null,
    {fixo:'valor fixo',peso:'pelo peso','sem peso':'sem peso',quantidade:'pela quantidade'}[c.rateio]||c.rateio,c.valor,c.qtd?Math.round(c.valor/c.qtd*10000)/10000:null,c.peso&&!c.fixo?Math.round(c.valor/c.peso*10000)/10000:null])));
  const colsProd=[['Código',14],['Produto',40],['Valor fixo',9],['Pedidos',9,'int'],['Quantidade',11,'int'],['Peso (kg)',11,'kg'],['Recebido',13,'brl'],['Por unidade',12,'num4'],['Por kg',11,'num4'],['Preço cadastro',13,'num4'],['% do preço',10,'pct']];
  const linProd=d.produtos.map(p=>[p.codigo||'',p.nome||'',p.fixo?'sim':'',p.pedidos,p.qtd,p.peso||null,p.valor,p.porUnidade,p.porKg,p.preco,p.pctPreco]);
  $('m_xlsx').onclick=()=>baixarXLSX(nomeArq('xlsx'),[{nome:'Pedidos',cols:colsPed,linhas:linPed},{nome:'Rateio por componente',cols:colsComp,linhas:linComp},{nome:'Por produto',cols:colsProd,linhas:linProd}]);
  $('m_csv2').onclick=()=>baixarCSV(nomeArq('csv'),colsPed,linPed);
  $('m_csv').onclick=()=>baixarCSV(nomeArq('csv').replace('.csv','-por-produto.csv'),colsProd,linProd);
}
async function carregarFixos(){
  $('m_fixos').innerHTML='<span class="small">Carregando…</span>';
  try{ const j=await api('/api/marketplace/fixos');
    const conv=f=>({termo:f.termo??f.codigo??'',valor:f.valor,produtos:f.produtos||(f.produto_id?[{id:f.produto_id,codigo:f.codigo,nome:f.nome}]:null)});
    let L=j.fixos.map(conv), salvo=true;
    const achados=f=>f.produtos==null?'<span class="small">(salve para localizar)</span>':!f.produtos.length?'<span class="small aviso">nenhum produto encontrado</span>':
      `<span class="small">${f.produtos.length} produto(s): ${f.produtos.slice(0,4).map(p=>esc((p.codigo?p.codigo+' – ':'')+p.nome)).join('; ')}${f.produtos.length>4?'…':''}</span>`;
    const desenhar=()=>{ $('m_fixos').innerHTML=`<h2>Itens com valor fixo</h2><p class="small">Componentes que recebem um valor fixo por unidade em vez de entrar no rateio pelo peso (ex.: lacre a R$ 0,18). Informe o <b>código</b> do produto no Bling ou <b>parte do nome</b> (ex.: "KIT LACRE FRONTEC" pega todas as variações).</p>
      <table class="mini" style="max-width:820px"><tr><th>Código ou nome</th><th class="n">Valor por unidade (R$)</th><th>Produtos encontrados</th><th></th></tr>
      ${L.map((f,i)=>`<tr><td><input data-c="${i}" value="${esc(f.termo)}" style="min-width:220px"></td><td><input data-v="${i}" value="${String(f.valor).replace('.',',')}" inputmode="decimal" style="text-align:right;max-width:110px"></td><td>${achados(f)}</td><td><a href="#" class="small" data-r="${i}">remover</a></td></tr>`).join('')}</table>
      <div class="acoes" style="margin-top:10px;display:flex;gap:10px;flex-wrap:wrap;align-items:center"><button class="btn btn2 btn-mini" id="mf_add">Adicionar</button>
      ${j.sugestoes.filter(x=>!L.some(f=>f.termo===x.termo||(f.produtos||[]).some(p=>String(p.id)===x.id))).map((x,k)=>`<button class="btn btn2 btn-mini" data-sug="${k}">+ ${esc(x.nome)} a R$ 0,18</button>`).join('')}
      ${pode('acao.configuracoes')?'<button class="btn" id="mf_salvar">Salvar e recalcular</button>':'<span class="small">Seu perfil não pode alterar esta lista.</span>'}<span class="small" id="mf_st"></span></div>`;
      $('m_fixos').querySelectorAll('[data-c]').forEach(e=>e.oninput=()=>{ L[+e.dataset.c].termo=e.value.trim(); L[+e.dataset.c].produtos=null; });
      $('m_fixos').querySelectorAll('[data-v]').forEach(e=>e.oninput=()=>L[+e.dataset.v].valor=e.value);
      $('m_fixos').querySelectorAll('[data-r]').forEach(e=>e.onclick=ev=>{ ev.preventDefault(); L.splice(+e.dataset.r,1); desenhar(); });
      const sug=j.sugestoes.filter(x=>!L.some(f=>f.termo===x.termo||(f.produtos||[]).some(p=>String(p.id)===x.id)));
      $('m_fixos').querySelectorAll('[data-sug]').forEach(e=>e.onclick=()=>{ const x=sug[+e.dataset.sug]; L.push({termo:x.termo,valor:'0,18',produtos:null}); desenhar(); });
      $('mf_add').onclick=()=>{ L.push({termo:'',valor:'',produtos:null}); desenhar(); };
      if($('mf_salvar')) $('mf_salvar').onclick=async()=>{ try{ const r=await api('/api/marketplace/fixos',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({fixos:L.map(f=>({termo:f.termo,valor:f.valor}))})});
        L=r.fixos.map(conv); desenhar(); $('mf_st').innerHTML=r.fixos.some(f=>!f.produtos.length)?'<span class="aviso">Salvo, mas algum código ou nome não foi encontrado nos produtos importados.</span>':'<span class="ok">Salvo.</span>'; carregarMkt(); }
        catch(e){ $('mf_st').innerHTML='<span class="err">'+esc(e.message)+'</span>'; } };
    };
    desenhar();
  }catch(e){ $('m_fixos').innerHTML='<span class="small err">'+esc(e.message)+'</span>'; }
}

// ---------- Usuários e perfis de acesso ----------
let ACS=null;
const postJSON=(u,d,m='POST')=>api(u,{method:m,headers:{'content-type':'application/json'},body:d==null?undefined:JSON.stringify(d)});
async function carregarAcesso(){
  $('u_tab').innerHTML='<tr><td class="small">Carregando…</td></tr>';
  try{ ACS=await api('/api/admin/acesso'); desenharAcesso(); }catch(e){ $('u_tab').innerHTML=`<tr><td class="small err">${esc(e.message)}</td></tr>`; }
}
function desenharAcesso(){
  const eu=($('usuario').textContent||'').toLowerCase();
  $('u_tab').innerHTML='<tr><th>Nome</th><th>E-mail</th><th>Perfil</th><th>Vendedor (Bling)</th><th>Situação</th><th>Último acesso</th><th></th></tr>'+ACS.usuarios.map((u,i)=>`<tr class="${u.ativo?'':'inativo'}">
    <td>${esc(u.nome||'—')}</td><td>${esc(u.email)}</td><td>${esc(u.perfil)}</td><td class="small">${esc(u.vendedor_nome||'—')}</td><td>${u.ativo?'<span class="pill ok">ativo</span>':'<span class="pill off">inativo</span>'}</td>
    <td class="small">${u.ultimo_acesso?horaBR(u.ultimo_acesso):'nunca'}</td><td><a href="#" class="small" data-ued="${i}">editar</a></td></tr>`).join('');
  $('u_tab').querySelectorAll('[data-ued]').forEach(a=>a.onclick=e=>{ e.preventDefault(); formUsuario(ACS.usuarios[+a.dataset.ued]); });
  const nomes=Object.fromEntries(ACS.catalogo.map(p=>[p.chave,p.nome]));
  $('pf_lista').innerHTML=ACS.perfis.map((p,i)=>`<div class="perfil"><h3>${esc(p.nome)}${p.sistema?' <span class="pill ok">acesso total</span>':''}<span style="flex:1"></span><span class="small">${p.usuarios} usuário(s)</span> <a href="#" class="small" data-ped="${i}">editar</a></h3>
    ${p.descricao?`<div class="small">${esc(p.descricao)}</div>`:''}<div class="tags">${p.sistema?'<span>Todas as permissões</span>':(p.permissoes.length?p.permissoes.map(k=>`<span>${esc(nomes[k]||k)}</span>`).join(''):'<span>nenhuma permissão</span>')}</div><div id="pf_f${i}"></div></div>`).join('');
  $('pf_lista').querySelectorAll('[data-ped]').forEach(a=>a.onclick=e=>{ e.preventDefault(); formPerfil(ACS.perfis[+a.dataset.ped]); });
}
$('u_novo').onclick=()=>formUsuario(null);
$('pf_novo').onclick=()=>formPerfil(null);
function abrirModal(html){ $('modal').querySelector('.modal-caixa').innerHTML=html; $('modal').classList.remove('hide'); document.body.style.overflow='hidden';
  $('modal').querySelectorAll('[data-fechar]').forEach(b=>b.onclick=fecharModal); }
function fecharModal(){ $('modal').classList.add('hide'); document.body.style.overflow=''; }
$('modal').addEventListener('mousedown',e=>{ if(e.target===$('modal')) fecharModal(); });
document.addEventListener('keydown',e=>{ if(e.key==='Escape'&&!$('modal').classList.contains('hide')) fecharModal(); });
function formUsuario(u){
  abrirModal(`<div class="modal-cab"><h2>${u?'Editar usuário':'Novo usuário'}</h2><button class="x" data-fechar aria-label="Fechar">×</button></div>
    <div class="modal-corpo"><div class="campos2">
      <div><label>E-mail (o mesmo usado no login)</label><input id="uf_email" value="${esc(u?u.email:'')}" inputmode="email" autocomplete="off"></div>
      <div><label>Nome</label><input id="uf_nome" value="${esc(u&&u.nome||'')}"></div>
      <div><label>Perfil de acesso</label><select id="uf_perfil">${ACS.perfis.map(p=>`<option value="${p.id}" ${u&&u.perfil_id===p.id?'selected':''}>${esc(p.nome)}</option>`).join('')}</select></div>
      <div><label>Situação</label><select id="uf_ativo"><option value="1">Ativo</option><option value="0" ${u&&!u.ativo?'selected':''}>Inativo (sem acesso)</option></select></div>
      <div><label>Vendedor padrão no Bling</label><select id="uf_vend"><option value="">— nenhum —</option>${u&&u.vendedor_id?`<option value="${u.vendedor_id}" selected>${esc(u.vendedor_nome||'vendedor '+u.vendedor_id)}</option>`:''}</select><div class="small">Já vem preenchido nas propostas novas deste usuário.</div></div>
    </div><p class="small resumo-perm" id="uf_resumo"></p></div>
    <div class="modal-rod">${u?'<a href="#" class="small err" id="uf_excluir">Excluir usuário</a>':''}<span class="small" id="uf_st"></span><span class="esp"></span>
      <button class="btn btn2" data-fechar>Cancelar</button><button class="btn" id="uf_salvar">Salvar</button></div>`);
  const nomes=Object.fromEntries(ACS.catalogo.map(c=>[c.chave,c.nome]));
  const resumo=()=>{ const p=ACS.perfis.find(x=>x.id===+$('uf_perfil').value); $('uf_resumo').textContent=p?'Este perfil libera: '+(p.sistema?'tudo, inclusive usuários e perfis.':(p.permissoes.map(k=>nomes[k]).join(' · ')||'nada.')):''; };
  $('uf_perfil').onchange=resumo; resumo();
  (async()=>{ try{ const L=(await api('/api/propostas-app/vendedores')).vendedores, at=u&&u.vendedor_id?String(u.vendedor_id):'';
    const sel=$('uf_vend'); if(!sel) return; const extra=at&&!L.some(v=>String(v.id)===at)?[{id:at,nome:u.vendedor_nome||'vendedor '+at}]:[];
    sel.innerHTML='<option value="">— nenhum —</option>'+[...extra,...L].map(v=>`<option value="${v.id}">${esc(v.nome)}</option>`).join(''); sel.value=at; }
    catch(e){ const d=$('uf_vend'); if(d) d.insertAdjacentHTML('afterend',`<div class="small err">Vendedores do Bling indisponíveis: ${esc(e.message)}</div>`); } })();
  $('uf_salvar').onclick=async()=>{ $('uf_salvar').disabled=true;
    try{ ACS=await postJSON('/api/admin/usuarios',{email_original:u?u.email:null,email:$('uf_email').value,nome:$('uf_nome').value,perfil_id:+$('uf_perfil').value,ativo:$('uf_ativo').value==='1',vendedor_id:$('uf_vend').value||null,vendedor_nome:$('uf_vend').value?$('uf_vend').selectedOptions[0].textContent:null});
      if(($('uf_email').value||'').trim().toLowerCase()===EU_EMAIL) EU_VEND=$('uf_vend').value?{id:+$('uf_vend').value,nome:$('uf_vend').selectedOptions[0].textContent}:null;
      fecharModal(); desenharAcesso(); }
    catch(e){ $('uf_st').innerHTML='<span class="err">'+esc(e.message)+'</span>'; $('uf_salvar').disabled=false; } };
  if(u) $('uf_excluir').onclick=async e=>{ e.preventDefault(); if(!confirm(`Excluir o usuário ${u.email}? Para só bloquear o acesso, prefira marcar como inativo.`)) return;
    try{ ACS=await api('/api/admin/usuarios?email='+encodeURIComponent(u.email),{method:'DELETE'}); fecharModal(); desenharAcesso(); }
    catch(err){ $('uf_st').innerHTML='<span class="err">'+esc(err.message)+'</span>'; } };
  $('uf_email').focus();
}
function formPerfil(p){
  const sis=p&&p.sistema, tem=k=>p?(p.sistema||p.permissoes.includes(k)):false;
  const grupo=g=>`<div class="pgrupo" data-g="${esc(g)}"><div class="tit">${esc(g)}${sis?'':'<a href="#" data-todos>marcar todos</a>'}</div>
    ${ACS.catalogo.filter(c=>c.grupo===g).map(c=>`<label class="perm ${tem(c.chave)?'on':''}"><input type="checkbox" value="${c.chave}" ${tem(c.chave)?'checked':''} ${sis?'disabled':''}><span>${esc(c.nome)}</span>${c.ajuda?`<small>${esc(c.ajuda)}</small>`:''}</label>`).join('')}</div>`;
  abrirModal(`<div class="modal-cab"><h2>${p?'Editar perfil':'Novo perfil'}</h2><button class="x" data-fechar aria-label="Fechar">×</button></div>
    <div class="modal-corpo"><div class="campos2">
      <div><label>Nome do perfil</label><input id="pf_nome" value="${esc(p?p.nome:'')}" maxlength="60" placeholder="ex.: Financeiro"></div>
      <div><label>Descrição</label><input id="pf_desc" value="${esc(p&&p.descricao||'')}" maxlength="200" placeholder="para que serve este perfil"></div></div>
      ${sis?'<p class="small" style="margin-top:12px">O perfil Administrador tem sempre todas as permissões. Só o nome e a descrição podem ser alterados.</p>':''}
      <div class="grp-perm"><div class="col">${grupo('Menus')}</div><div class="col">${grupo('Ações')}${grupo('Administração')}</div></div></div>
    <div class="modal-rod">${p&&!sis?`<a href="#" class="small err" id="pf_excluir">Excluir perfil</a>`:''}<span class="small" id="pf_st"></span><span class="esp"></span>
      <span class="small resumo-perm" id="pf_conta"></span><button class="btn btn2" data-fechar>Cancelar</button><button class="btn" id="pf_salvar">Salvar</button></div>`);
  const M=$('modal'), conta=()=>{ const n=M.querySelectorAll('.grp-perm input:checked').length; $('pf_conta').textContent=sis?'':`${n} de ${ACS.catalogo.length} permissões`; };
  M.querySelectorAll('.grp-perm input').forEach(i=>i.onchange=()=>{ i.closest('label').classList.toggle('on',i.checked); conta(); });
  M.querySelectorAll('[data-todos]').forEach(a=>a.onclick=e=>{ e.preventDefault(); const L=[...a.closest('.pgrupo').querySelectorAll('input')], marcar=L.some(i=>!i.checked);
    L.forEach(i=>{ i.checked=marcar; i.closest('label').classList.toggle('on',marcar); }); a.textContent=marcar?'desmarcar todos':'marcar todos'; conta(); });
  conta();
  $('pf_salvar').onclick=async()=>{ $('pf_salvar').disabled=true;
    try{ ACS=await postJSON('/api/admin/perfis',{id:p?p.id:null,nome:$('pf_nome').value,descricao:$('pf_desc').value,permissoes:[...M.querySelectorAll('.grp-perm input:checked')].map(i=>i.value)});
      fecharModal(); desenharAcesso(); }
    catch(e){ $('pf_st').innerHTML='<span class="err">'+esc(e.message)+'</span>'; $('pf_salvar').disabled=false; } };
  if(p&&!sis) $('pf_excluir').onclick=async e=>{ e.preventDefault(); if(!confirm(`Excluir o perfil "${p.nome}"?`)) return;
    try{ ACS=await api('/api/admin/perfis/'+p.id,{method:'DELETE'}); fecharModal(); desenharAcesso(); }catch(err){ $('pf_st').innerHTML='<span class="err">'+esc(err.message)+'</span>'; } };
  $('pf_nome').focus();
}

// ---------- Credenciais das integrações (tela Integrações) ----------
let CRED=null;
async function carregarCredenciais(){
  if(!pode('acao.integracoes')) return;
  try{ CRED=await api('/api/online/credenciais'); desenharCredenciais(); }catch(e){ $('cr_lista').innerHTML='<p class="small err">'+esc(e.message)+'</p>'; }
}
function desenharCredenciais(){
  $('cr_lista').innerHTML=CRED.map(t=>{
    const vis=t.campos.filter(c=>c.tipo!=='tabela'||true);
    return `<h3 style="font-size:14px;margin:16px 0 6px">${esc(t.nome)}</h3>
    ${t.erro?`<p class="small err">${esc(t.erro)}</p>`:''}
    ${t.entradas.length?`<div class="tbl-wrap"><table class="mini"><tr>${vis.map(c=>`<th>${esc(c.rotulo)}</th>`).join('')}<th></th></tr>
      ${t.entradas.map((e,i)=>`<tr>${vis.map(c=>`<td>${c.tipo==='tabela'?esc(((TABELAS.find(x=>x.id===e[c.k])||{}).transportadora)||'—'):esc(e[c.k]||'—')}</td>`).join('')}
        <td><a href="#" class="small" data-cred="${t.tipo}|${i}">editar</a></td></tr>`).join('')}</table></div>`
      :`<p class="small">${t.noCloudflare?'Nenhuma credencial cadastrada aqui; a configuração atual vem do Cloudflare (continua valendo).':'Nenhuma credencial cadastrada.'}</p>`}
    ${t.atualizado_em?`<p class="small">Atualizado em ${horaBR(t.atualizado_em)} por ${esc(t.atualizado_por||'')}.</p>`:''}`; }).join('');
  $('cr_lista').querySelectorAll('[data-cred]').forEach(a=>a.onclick=e=>{ e.preventDefault(); const [tp,i]=a.dataset.cred.split('|'); const t=CRED.find(x=>x.tipo===tp); formCredencial(t,t.entradas[+i]); });
}
$('cr_ssw').onclick=()=>CRED&&formCredencial(CRED.find(t=>t.tipo==='ssw'),null);
$('cr_bp').onclick=()=>CRED&&formCredencial(CRED.find(t=>t.tipo==='braspress'),null);
$('cr_sm').onclick=()=>CRED&&formCredencial(CRED.find(t=>t.tipo==='saomiguel'),null);
function formCredencial(t,e){
  const campo=c=>{ const v=e&&!c.secreto?e[c.k]:'';
    if(c.tipo==='tabela') return `<div><label>${esc(c.rotulo)} (opcional)</label><select data-k="${c.k}"><option value="">nenhuma (só cotação online)</option>${TABELAS.map(x=>`<option value="${esc(x.id)}" ${v===x.id?'selected':''}>${esc(x.transportadora)}</option>`).join('')}</select></div>`;
    return `<div><label>${esc(c.rotulo)}${c.obrig?'':' (opcional)'}</label><input data-k="${c.k}" ${c.secreto?'type="password" autocomplete="new-password"':'autocomplete="off"'} value="${esc(v||'')}"
      placeholder="${c.secreto&&e?'em branco = manter a senha atual':esc(c.ex||'')}"></div>`; };
  abrirModal(`<div class="modal-cab"><h2>${e?'Editar':'Nova'} · ${esc(t.nome)}</h2><button class="x" data-fechar aria-label="Fechar">×</button></div>
    <div class="modal-corpo"><div class="campos2">${t.campos.map(campo).join('')}</div>
    <p class="small" style="margin-top:12px">Depois de salvar, use <b>Testar conexão</b> no cartão da transportadora.</p></div>
    <div class="modal-rod">${e?'<a href="#" class="small err" id="cr_excluir">Excluir</a>':''}<span class="small" id="cr_st"></span><span class="esp"></span>
      <button class="btn btn2" data-fechar>Cancelar</button><button class="btn" id="cr_salvar">Salvar</button></div>`);
  const M=$('modal'), orig=e?e[t.chave]:null;
  $('cr_salvar').onclick=async()=>{ $('cr_salvar').disabled=true;
    const dados=Object.fromEntries([...M.querySelectorAll('[data-k]')].map(i=>[i.dataset.k,i.value]));
    try{ CRED=await postJSON('/api/online/credenciais',{tipo:t.tipo,original:orig,dados}); fecharModal(); desenharCredenciais(); ONL.atual=null; await iniciarOnline(); carregarIntegracoes(); }
    catch(err){ $('cr_st').innerHTML='<span class="err">'+esc(err.message)+'</span>'; $('cr_salvar').disabled=false; } };
  if(e) $('cr_excluir').onclick=async ev=>{ ev.preventDefault(); if(!confirm('Excluir estas credenciais? A integração deixa de funcionar.')) return;
    try{ CRED=await api(`/api/online/credenciais?tipo=${t.tipo}&chave=${encodeURIComponent(orig)}`,{method:'DELETE'}); fecharModal(); desenharCredenciais(); ONL.atual=null; await iniciarOnline(); carregarIntegracoes(); }
    catch(err){ $('cr_st').innerHTML='<span class="err">'+esc(err.message)+'</span>'; } };
  const p1=M.querySelector('[data-k]'); if(p1) p1.focus();
}

// ---------- Configurações: empresa remetente ----------
async function carregarConfig(){
  $('c_status').textContent='';
  carregarImpressaoCfg();
  try{ const c=await api('/api/config'); preencherConfig(c); }catch(e){ $('c_info').innerHTML='<span class="err">'+esc(e.message)+'</span>'; }
}
function preencherConfig(c){
  const L=c.remetentes||[], rm=c.remetente||{};
  $('c_cnpj').innerHTML=L.length?L.map(x=>`<option value="${x.cnpj}" ${x.cnpj===rm.cnpj?'selected':''}>${esc(x.nome||'CNPJ')} – ${fmtCnpj(x.cnpj)}${x.cidade?' ('+esc(x.cidade)+'/'+esc(x.uf)+')':''}</option>`).join(''):'<option value="">Nenhum CNPJ nas credenciais das transportadoras</option>';
  $('c_cep').value=c.cfg&&c.cfg.cep?fmtCep(+c.cfg.cep):'';
  const sel=()=>L.find(x=>x.cnpj===$('c_cnpj').value)||{};
  const info=()=>{ const x=sel(); $('c_cep').placeholder=x.cep?fmtCep(+x.cep)+' (do cadastro do CNPJ)':'92480-000';
    $('c_info').innerHTML=`Em uso: <b>${esc(rm.nome||'—')}</b>, origem ${fmtCep(+rm.cep||0)}${rm.cepPresumido?' (presumida: o cadastro do CNPJ não foi encontrado)':''}${rm.configurado?'':' · escolhido automaticamente (CNPJ de Nova Santa Rita)'}. Deixe o CEP em branco para usar o do cadastro do CNPJ.`; };
  $('c_cnpj').onchange=info; info();
}
$('c_salvar').onclick=async()=>{ $('c_salvar').disabled=true;
  try{ const c=await api('/api/config',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({cnpj:$('c_cnpj').value,cep:$('c_cep').value})});
    preencherConfig(c); $('c_status').innerHTML='<span class="ok">Salvo.</span>'; ONL.atual=null; calc(); }
  catch(e){ $('c_status').innerHTML='<span class="err">'+esc(e.message)+'</span>'; } finally{ $('c_salvar').disabled=false; } };

$('tsel').innerHTML=TABELAS.map(t=>`<option value="${t.id}">${t.transportadora}</option>`).join('');
function renderTab(){
  const t=TABELAS.find(x=>x.id===$('tsel').value);
  const nc={tb:D.tbmap.length,tjb:D.tjmap.length,rte:D.rtemap.length,sm:D.smmap.length}[t.mapa]||0;
  let kv=[['Arquivo de origem',t.fonte],['Origem',t.origem],['Vigência',t.vigencia],['Modelo de cálculo',t.modelo==='taxaKg'?'Taxa fixa + peso × R$/kg + % NF':t.modelo==='pctNF'?'Maior entre frete mínimo, % da NF e peso × R$/kg mínimo':t.modelo==='kg'?'R$/kg × peso taxado, com frete mínimo':t.acima==='kg'?`Faixas até ${t.limites.at(-1)} kg; acima, peso × R$/kg`:'Faixas de peso + tonelada'],['Lista de cidades',nc?`${nc} cidades${['tb','rte','sm'].includes(t.mapa)?' com faixa de CEP e prazo':''}`:'não recebida'],['Cubagem',t.cubagem+' kg/m³'],['Pedágio',brl(t.pedagio)+' por fração de 100 kg']];
  if(t.gris&&t.gris.pct) kv.push(['GRIS',t.gris.pct+'% NF'+(t.gris.acimaNF?` (${t.gris.pctAcima}% para NF acima de ${brl(t.gris.acimaNF)})`:'')+(t.gris.porUf?' · '+Object.keys(t.gris.porUf).join(', ')+': '+Object.values(t.gris.porUf)[0]+'%':'')+(t.gris.min?' · mín. '+brl(t.gris.min):'')]);
  (t.especiais||[]).forEach(e=>kv.push([e.nome,e.faixas.map(f=>(f[0]>=1e9?'acima':'até '+f[0]+' kg')+': '+brl(f[1])).join(' · ')]));
  (t.infos||[]).forEach(x=>kv.push(['Observação',x]));
  if(t.isentoCubM3) kv.push(['Isenção de cubagem','até '+t.isentoCubM3.toLocaleString('pt-BR')+' m³']);
  if(t.acrescimoKg) kv.push(['Acréscimo no frete quilo',t.acrescimoKg.map(([l,p])=>`+${p}% a partir de ${l} kg`).join(' · ')]);
  if(t.pedagioUf) kv.push(['Pedágio por UF',Object.entries(t.pedagioUf).map(([u,v])=>u+': '+brl(v)).join(' · ')]);
  if(t.zonaRestricao) kv.push([t.zonaRestricao.nome,'por faixa de peso, '+brl(t.zonaRestricao.faixas[0][1])+' a '+brl(t.zonaRestricao.faixas.at(-1)[1])+' (pelo CEP)']);
  if(t.zonaRisco) kv.push([t.zonaRisco.nome,brl(t.zonaRisco.valor)+' (pelo CEP)']);
  if(t.txcid!==false&&t.mapa==='rte') kv.push(['Taxas de entrega por cidade',Object.keys(D.txcid).length+' cidades']);
  if(t.advalorem) kv.push(['Ad valorem',t.advalorem.pct+'% NF (no frete mínimo, só para NF acima de R$ 1.000)']);
  (t.fixas||[]).forEach(x=>kv.push([x.nome,brl(x.valor)+(x.ufs?' – só '+x.ufs.join(', '):'')+(x.pesoAcima?' – acima de '+x.pesoAcima+' kg':'')]));
  (t.pctFrete||[]).forEach(x=>kv.push([x.nome,x.pct+'% s/ frete'+(x.min?' (mín. '+brl(x.min)+')':'')+(x.uf?' – só '+x.uf:'')]));
  (t.pctSubtotal||[]).forEach(x=>kv.push([x.nome,x.pct+'% s/ subtotal do frete']));
  (t.opcionais||[]).forEach(x=>kv.push([x.nome+' (eventual)',x.porUf?Object.entries(x.porUf).map(([u,v])=>`${u}: ${v[0]}% (mín. ${brl(v[1])})`).join(' · '):x.valor?brl(x.valor):x.pct+'% (mín. '+brl(x.min)+')']));
  let h='<div class="kv">'+kv.map(([a,b])=>`<div>${a}</div><div>${b}</div>`).join('')+'</div><div class="tbl-wrap"><table>';
  if(t.modelo==='pctNF'){ h+='<tr><th>Praça</th><th class="n">Frete mínimo</th><th class="n">% da NF</th><th class="n">Mínimo R$/kg</th><th class="n">Limite NF</th></tr>';
    h+=t.rotas.map(r=>`<tr><td>${r.regiao}</td><td class="n">${brl(r.fmin)}</td><td class="n">${r.pct.toLocaleString('pt-BR')}%</td><td class="n">${brl(r.minKg)}</td><td class="n">${brl(r.limNF)}</td></tr>`).join(''); }
  else if(t.modelo==='taxaKg'){ h+='<tr><th>Praça</th><th>Unidades</th><th class="n">Taxa</th><th class="n">R$/kg</th><th class="n">% NF</th></tr>';
    h+=t.rotas.map(r=>`<tr><td>${r.regiao}</td><td class="small">${r.unidades}</td><td class="n">${brl(r.taxa)}</td><td class="n">${r.kg.toLocaleString('pt-BR',{minimumFractionDigits:3})}</td><td class="n">${r.fvPct.toLocaleString('pt-BR')}%</td></tr>`).join(''); }
  else if(t.modelo==='faixas'){ const kg=t.acima==='kg';
    h+=`<tr><th>Região</th>${t.limites.map(l=>`<th class="n">até ${l} kg</th>`).join('')}<th class="n">${kg?'R$/kg acima':'Tonelada'}</th><th class="n">Frete valor</th>${kg?'<th class="n">TXA</th>':''}</tr>`;
    h+=t.rotas.map(r=>`<tr><td>${r.regiao}</td>${r.faixas.map(v=>`<td class="n">${brl(v)}</td>`).join('')}<td class="n">${brl(kg?r.fpk:r.ton)}</td><td class="n">${r.fvPct.toLocaleString('pt-BR')}%</td>${kg?`<td class="n">${r.txa?brl(r.txa):r.txaKg?brl(r.txaKg)+'/kg':'–'}</td>`:''}</tr>`).join(''); }
  else { h+='<tr><th>UF</th><th>Região</th><th class="n">R$/kg</th><th class="n">Frete mínimo</th><th class="n">Prazo (dias úteis)</th></tr>';
    h+=t.rotas.map(r=>`<tr><td>${r.uf}</td><td>${r.regiao}</td><td class="n">${brl(r.tarifaKg)}</td><td class="n">${brl(r.minimo)}</td><td class="n">${r.prazo}</td></tr>`).join(''); }
  $('tview').innerHTML=h+'</table></div>';
}
$('tsel').onchange=renderTab;
$('js').textContent=JSON.stringify(TABELAS,null,1);
$('cp').onclick=()=>navigator.clipboard.writeText(JSON.stringify(TABELAS,null,1)).then(()=>$('cpok').textContent='Copiado.').catch(()=>$('cpok').textContent='Não foi possível copiar; selecione o texto abaixo.');
// ---------- API: usuário, salvar cotação e histórico ----------
const fmtCep=n=>n?String(n).padStart(8,'0').replace(/(\d{5})(\d{3})/,'$1-$2'):'';
const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
async function api(path,opt){ const r=await fetch(path,opt); let j=null; try{ j=await r.json(); }catch(e){}
  if(!r.ok){ const e=Object.assign(new Error((j&&j.erro)||('HTTP '+r.status)),{codigo:j&&j.codigo,status:r.status,contato:j&&j.contato});
    if(['nao_cadastrado','inativo'].includes(e.codigo)) bloquear(e.message); else if(e.codigo==='sem_permissao') setTimeout(reverPermissoes,0);
    throw e; } return j; }
// Sair: encerra a sessão do Cloudflare Access na aplicação e no domínio do time; sem isso o navegador volta sempre com o mesmo e-mail.
const ACCESS_TIME='https://odd-salad-41a5.cloudflareaccess.com';
async function sairAccess(ev){ if(ev) ev.preventDefault();
  try{ await fetch('/cdn-cgi/access/logout',{credentials:'include',redirect:'manual'}); }catch(e){}
  location.href=ACCESS_TIME+'/cdn-cgi/access/logout'; }
$('sair').onclick=sairAccess; $('bloqueio_sair').onclick=sairAccess;
// Usuário bloqueado ou removido: tela de acesso não autorizado, mesmo com a página já aberta.
function bloquear(msg){ $('bloqueio_msg').textContent=msg; $('bloqueio').classList.remove('hide'); $('menu').classList.add('hide'); $('conteudo').classList.add('hide'); }
// Permissões do perfil conferidas de novo a cada 2 minutos e quando o servidor recusa algo: o menu acompanha o que o administrador mudar.
async function reverPermissoes(){
  if(!API_OK) return;
  try{ const j=await fetch('/api/eu').then(r=>r.json().then(d=>({ok:r.ok,d})));
    if(!j.ok){ if(['nao_cadastrado','inativo'].includes(j.d&&j.d.codigo)) bloquear(j.d.erro); return; }
    const novo=(j.d.permissoes||[]).join();
    if(novo!==(PERM||[]).join()){ PERM=j.d.permissoes; $('usuario').innerHTML=`${esc(j.d.nome||j.d.usuario)}<br><span>${esc(j.d.perfil||'')}</span>`; aplicarPermissoes(); calc();
      const p=location.hash.slice(1)||'calc'; if(!podePagina(p)) irPara(primeiraPagina()); }
  }catch(e){}
}
setInterval(reverPermissoes,120000);
document.addEventListener('visibilitychange',()=>{ if(document.visibilityState==='visible') reverPermissoes(); });
api('/api/eu').then(async j=>{ API_OK=true; PERM=j.permissoes||[]; EU_VEND=j.vendedor||null; EU_EMAIL=String(j.usuario||'').toLowerCase();
    $('usuario').innerHTML=`${esc(j.nome||j.usuario)}<br><span>${esc(j.perfil||'')}</span>`; aplicarPermissoes(); calc(); await iniciarBling(); aplicarPermissoes(); iniciarOnline();
    const p=location.hash.slice(1)||'calc'; irPara(podePagina(p)?p:primeiraPagina()); })
  .catch(e=>{ API_OK=false;
    if(['nao_cadastrado','inativo','nao_identificado'].includes(e.codigo)) bloquear(e.message); });
$('s_btn').onclick=async()=>{
  if(!ULT||!ULT.res.length) return;
  const b=$('s_btn'); b.disabled=true; $('s_status').className='small';
  // espera a cotação online terminar, para não gravar o valor da tabela por pressa
  if(onPendente()){ $('s_status').textContent='Aguardando a cotação online das transportadoras…';
    for(let i=0;i<40&&onPendente();i++) await new Promise(r=>setTimeout(r,500));
    calc(); }
  $('s_status').textContent='Salvando…';
  const corpo=corpoCotacaoAtual();
  const esc_=ULT.res[+$('s_transp').value||0];
  corpo.transportadora_escolhida=esc_.t.transportadora; corpo.valor_escolhido=+esc_.total.toFixed(2);
  corpo.valores_manuais=MAN_PEND;
  const vinc=docVinculado(); if(vinc) corpo[{proposta:'bling_proposta_id',nota:'bling_nota_id'}[vinc.tipo]||'bling_pedido_id']=vinc.id;
  try{ const j=await api('/api/cotacoes',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(corpo)});
    $('s_status').className='small ok'; $('s_status').textContent=`Cotação nº ${j.id} salva${vinc?` e vinculada ${aoDoc(vinc.tipo)} `+docNome(vinc.tipo,vinc.numero):''}${j.valores_manuais?` com ${j.valores_manuais} valor(es) manual(is)`:''}.`;
    if(vinc&&vinc.tipo==='proposta') $('s_status').innerHTML=esc($('s_status').textContent)+botaoEnvioBling(j.id);
    $('s_status').insertAdjacentHTML('beforeend',' <button class="btn btn-mini btn2" type="button" data-novacot>Nova cotação (limpar a tela)</button>');
    if(vinc){ vinc.cotacoes=[{id:j.id,criado_em:j.criado_em,usuario:'você',transportadora_escolhida:corpo.transportadora_escolhida,valor_escolhido:corpo.valor_escolhido,via:'direto'},...(vinc.cotacoes||[])]; mostrarCotacoesDoc(); } SALVA={id:j.id,chave:chaveCalc()}; MAN_GRAV=MAN_PEND.map(m=>({...m})); MAN_PEND=[]; desenharListaPend();
  }catch(e){ $('s_status').className='small err'; $('s_status').textContent='Não foi possível salvar: '+e.message; }
  finally{ b.disabled=false; }
};
$('s_transp').onchange=()=>{ const o=$('s_transp').selectedOptions[0]; $('s_transp').dataset.escolhida=o?o.dataset.n:''; };
$('s_copiar').onclick=async()=>{
  if(!ULT||!ULT.res.length) return;
  const x=ULT.res[+$('s_transp').value||0], v=x.total.toFixed(2).replace('.',',');
  try{ await navigator.clipboard.writeText(v); $('s_status').className='small ok';
    $('s_status').textContent=`Valor ${v} (${x.t.transportadora}) copiado. Cole no campo Frete do pedido no Bling.`; }
  catch(e){ $('s_status').className='small'; $('s_status').textContent=`Valor do frete: ${v} (${x.t.transportadora}). Selecione e copie.`; }
};


// ---------- Valor cotado manualmente (divergências) ----------
let MOTIVOS=['Não identificado','Tabela desatualizada / reajuste','Taxa não prevista (TDE, TDA, agendamento…)','Praça ou cidade diferente','ICMS','Peso ou cubagem diferente','Valor da NF diferente','Desconto ou negociação','Outro'];
const difTxt=(man,calc)=>{ if(!(calc>0)) return '<span class="small">sistema não cotou</span>'; const d=man-calc, pc=d/calc*100;
  return `<span class="${d>0.01?'dif-pos':d<-0.01?'dif-neg':''}">${d>0?'+':''}${brl(d)} (${d>0?'+':''}${pc.toLocaleString('pt-BR',{maximumFractionDigits:1})}%)</span>`; };
// Desenha o formulário; opcoes = [{nome, calc}] ; aoAdicionar(valor) devolve Promise
function formManual(el,opcoes,aoAdicionar){
  el.innerHTML=`<div class="mform">
    <div><label>Transportadora</label><select class="mf_t">${opcoes.map((o,i)=>`<option value="${i}">${esc(o.nome)}${o.calc>0?' – calculado '+brl(o.calc):' – sem cálculo'}</option>`).join('')}</select></div>
    <div><label>Valor informado (R$)</label><input class="mf_v" inputmode="decimal" placeholder="0,00"></div>
    <div><label>Prazo</label><input class="mf_p" maxlength="30" placeholder="dias"></div>
    <div><label>Referência</label><input class="mf_r" maxlength="80" placeholder="nº da cotação, CT-e…"></div>
    <div><label>Motivo provável</label><select class="mf_m">${MOTIVOS.map(m=>`<option>${esc(m)}</option>`).join('')}</select></div>
    <div class="mf_obs"><label>Observação</label><input class="mf_o" maxlength="500" placeholder="ex.: cobrou TDE de R$ 45"></div>
    <div class="mf_acao"><button class="btn btn2 mf_b" type="button">Adicionar</button></div></div>
    <div class="small mf_dif"></div>`;
  const q=c=>el.querySelector(c), val=()=>+String(q('.mf_v').value).replace(/\./g,'').replace(',','.')||0;
  const mostrar=()=>{ const o=opcoes[+q('.mf_t').value]; q('.mf_dif').innerHTML=val()>0&&o?'Diferença para o calculado: '+difTxt(val(),o.calc):''; };
  q('.mf_v').addEventListener('input',mostrar); q('.mf_t').onchange=mostrar;
  q('.mf_b').onclick=async()=>{
    const o=opcoes[+q('.mf_t').value];
    if(!o||!(val()>0)){ q('.mf_dif').innerHTML='<span class="err">Informe a transportadora e o valor.</span>'; return; }
    q('.mf_b').disabled=true;
    try{ await aoAdicionar({transportadora:o.nome,valor_calculado:o.calc||null,valor_manual:val(),prazo_manual:q('.mf_p').value.trim(),
        referencia:q('.mf_r').value.trim(),motivo:q('.mf_m').value,observacao:q('.mf_o').value.trim()});
      ['.mf_v','.mf_p','.mf_r','.mf_o'].forEach(c=>q(c).value=''); q('.mf_dif').innerHTML=''; }
    catch(e){ q('.mf_dif').innerHTML='<span class="err">'+esc(e.message)+'</span>'; }
    finally{ q('.mf_b').disabled=false; }
  };
}
function tabelaManuais(L,remover){
  if(!L.length) return '';
  return `<table class="mini mt"><tr><th>Transportadora</th><th class="n">Calculado</th><th class="n">Informado</th><th class="n">Diferença</th><th>Prazo</th><th>Motivo</th><th>Referência / observação</th><th></th></tr>`+
    L.map((m,i)=>`<tr><td>${esc(m.transportadora)}</td><td class="n">${+m.valor_calculado>0?brl(+m.valor_calculado):'—'}</td><td class="n">${brl(+m.valor_manual)}</td>
      <td class="n">${difTxt(+m.valor_manual,+m.valor_calculado)}</td><td>${esc(m.prazo_manual||'')}</td><td class="small">${esc(m.motivo||'')}</td>
      <td class="small">${esc([m.referencia,m.observacao].filter(Boolean).join(' · '))}${m.usuario?`<br>${esc(m.usuario)}`:''}</td>
      <td>${remover?`<a href="#" class="small m_rem" data-i="${i}">remover</a>`:''}</td></tr>`).join('')+'</table>';
}
let MAN_PEND=[], SALVA=null, MAN_GRAV=[];
const chaveCalc=()=>ULT?JSON.stringify([dest.cep,dest.cidade,ULT.peso,ULT.nf,ULT.res.map(x=>x.t.transportadora+x.total.toFixed(2))]):'';
function opcoesManual(){ return ULT?[...ULT.res.map(x=>({nome:x.t.transportadora,calc:+x.total.toFixed(2)})),...ULT.nao.map(n=>({nome:n.t.transportadora,calc:null}))]:[]; }
function desenharManualCalc(){
  if(!ULT||!ULT.res.length) return;
  const op=opcoesManual(), chave=op.map(o=>o.nome+o.calc).join('|');
  if($('m_form').dataset.chave!==chave){ $('m_form').dataset.chave=chave;
    formManual($('m_form'),op,async m=>{
      if(SALVA&&SALVA.chave===chaveCalc()){ // cotação já salva: grava direto nela
        const r=await api(`/api/cotacoes/${SALVA.id}/manual`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(m)});
        MAN_GRAV.push(r); }
      else MAN_PEND.push(m);
      desenharListaPend(); }); }
  if(SALVA&&SALVA.chave!==chaveCalc()){ SALVA=null; MAN_GRAV=[]; }
  // recalcula a diferença das pendentes com o cálculo atual
  MAN_PEND.forEach(m=>{ const o=op.find(x=>x.nome===m.transportadora); m.valor_calculado=o?o.calc:null; });
  desenharListaPend();
}
function desenharListaPend(){
  $('m_lista').innerHTML=(MAN_GRAV.length?tabelaManuais(MAN_GRAV,false)+`<div class="small ok">Gravado na cotação nº ${SALVA.id}.</div>`:'')+
    (MAN_PEND.length?tabelaManuais(MAN_PEND,true)+'<div class="small">Será gravado junto com a cotação ao clicar em "Salvar cotação".</div>':'');
  $('m_lista').querySelectorAll('.m_rem').forEach(a=>a.onclick=e=>{ e.preventDefault(); MAN_PEND.splice(+a.dataset.i,1); desenharListaPend(); });
}

// ---------- Bling: buscar pedido ----------
async function iniciarBling(){
  const q=new URLSearchParams(location.search);
  let msg='';
  if(q.get('bling')==='ok') msg='<span class="ok">Bling conectado com sucesso.</span>';
  if(q.get('bling')==='erro') msg='<span class="err">Não foi possível conectar ao Bling: '+esc(q.get('msg')||'erro desconhecido')+'</span>';
  if(q.get('bling')) history.replaceState(null,'',location.pathname);
  try{ const s=await api('/api/bling/status');
    if(!s.configurado) return;
    $('bling').classList.remove('hide'); document.querySelectorAll('#menu .bl').forEach(e=>e.classList.remove('hide')); BLING_SYNC=s.sync;
    $('b_conectar').classList.toggle('hide',s.conectado);
    $('b_status').innerHTML=msg||(s.conectado?'':'Para buscar pedidos, conecte a calculadora ao Bling (só é preciso uma vez).');
  }catch(e){ /* sem API */ }
}
async function buscarPedidoBling(){
  const n=$('b_num').value.replace(/\D/g,''); if(!n) return;
  $('b_buscar').disabled=true; $('b_status').innerHTML='Buscando no Bling…';
  try{ const p=await api('/api/bling/pedido?numero='+n);
    if(p.tipo==='proposta'&&p.freteAtual==null) p.freteAtual=p.frete;
    if(!(p.pesoBruto>0)&&p.pesoItens>0){ p.pesoBruto=p.pesoItens; p.origemPeso='itens'; }
    if(p.itensSemPeso>0) p.avisoItens=`${p.itensSemPeso} item(ns) sem peso no cadastro do Bling`;
    preencherPedido(p);
  }catch(e){
    $('b_status').innerHTML='<span class="err">'+esc(e.message)+'</span>';
    if(/conect/i.test(e.message)) $('b_conectar').classList.remove('hide');
  }finally{ $('b_buscar').disabled=false; }
}
function preencherPedido(p){
    $('b_num').value=p.numero;
    BLING_PED={tipo:p.tipo||'pedido',id:p.id,numero:String(p.numero),cotacoes:p.cotacoes||null}; $('s_transp').dataset.escolhida='';
    const avisos=[];
    if(p.pesoBruto>0) $('peso').value=p.pesoBruto; else avisos.push('sem peso no Bling (nem no documento nem nos produtos): informe o peso');
    if(p.origemPeso==='itens') avisos.push('peso calculado pelos itens (peso dos produtos e componentes dos kits)');
    if(p.avisoItens) avisos.push(p.avisoItens);
    else if(p.pesoItens>0&&Math.abs(p.pesoItens-p.pesoBruto)>Math.max(1,p.pesoBruto*0.05)) avisos.push(`peso pelos itens é ${p.pesoItens.toLocaleString('pt-BR')} kg, diferente do peso do pedido`);
    // valor da NF = produtos + IPI (a nota já traz o IPI no valor total)
    const ipi=p.tipo==='nota'?0:(+p.valorIPI||0), nf=p.valorProdutos?+(p.valorProdutos+ipi).toFixed(2):p.valorTotal;
    if(nf>0){ $('nf').value=nf; if(ipi>0) avisos.push(`valor da NF = produtos ${brl(p.valorProdutos)} + IPI ${brl(ipi)}`); } else avisos.push('valor do pedido zerado: informe o valor da NF');
    if(p.volumes>0) $('qv').value=p.volumes;
    $('s_cliente').value=p.cliente||''; $('s_pedido').value=p.numero; $('doc_dest').value=p.documento||'';
    mostrarCotacoesDoc(); if(!p.cotacoes) carregarCotacoesDoc();
    $('b_status').innerHTML=`<b>${{proposta:'Proposta',nota:'Nota fiscal'}[p.tipo]||'Pedido'} ${esc(p.numero)}</b>${p.tipo==='nota'&&p.transportadora?' · transportadora da NF: '+esc(p.transportadora):''}${p.canal&&p.canal!=='Venda direta'?' · '+canalTag(p.canal):''}${p.cliente?' · '+esc(p.cliente):''}<br>`+
      `Peso ${p.pesoBruto>0?p.pesoBruto.toLocaleString('pt-BR')+' kg':'—'} · ${p.volumes>0?p.volumes+' volume(s) · ':''}NF ${nf>0?brl(nf):'—'}`+
      `${p.freteAtual>0?' · frete já lançado no Bling: '+brl(p.freteAtual):''}`+
      (p.cep?`<br>CEP ${fmtCep(+p.cep)} (${esc(p.origemCep)})`:'')+
      (avisos.length?`<br><span class="aviso">Atenção: ${avisos.join('; ')}.</span>`:'');
    if(p.cep){ $('cep').value=fmtCep(+p.cep); $('cep').dispatchEvent(new Event('input')); }
    else { $('b_status').innerHTML+='<br><span class="aviso">O pedido não tem CEP de entrega: informe o CEP.</span>'; calc(); }
}

// ---------- Cadastro de transportadoras (acréscimo e transportador no Bling) ----------
let CAD_TR=[];
async function carregarCadastroTransp(){
  $('tr_status').textContent='Carregando…';
  try{
    const [c,s,ev]=await Promise.all([api('/api/transportadoras/cadastro'),api('/api/online/status').catch(()=>({integracoes:[]})),api('/api/bling/envio-config').catch(()=>null)]);
    const nomes=new Set(TABELAS.map(t=>t.transportadora));
    (s.integracoes||[]).forEach(i=>{ if(i.transportadora&&!TABELAS.some(t=>t.id===i.tabela)) nomes.add(i.transportadora); });
    c.cadastro.forEach(x=>nomes.add(x.nome));
    CAD_TR=[...nomes].sort((a,b)=>a.localeCompare(b,'pt-BR')).map(n=>{ const x=c.cadastro.find(y=>y.nome===n)||{};
      return {nome:n,bling_contato_id:x.bling_contato_id||'',bling_contato_nome:x.bling_contato_nome||'',atualizado_por:x.atualizado_por,atualizado_em:x.atualizado_em}; });
    desenharCadastroTransp();
    $('tr_status').textContent='';
    carregarAcrescimo();
    if(ev){ $('ev_modo').value=ev.modo; $('ev_teste').value=ev.numero_teste||''; $('ev_modelo').value=ev.modelo_numero||''; $('ev_pedmodelo').value=ev.pedido_modelo_numero||''; }
  }catch(e){ $('tr_status').innerHTML='<span class="err">'+esc(e.message)+'</span>'; }
}
function desenharCadastroTransp(){
  const ed=pode('acao.configuracoes'), dis=ed?'':'disabled';
  $('tr_tab').innerHTML='<tr><th>Transportadora</th><th>Transportador no Bling (código)</th><th>Nome no Bling</th><th></th></tr>'+
    CAD_TR.map((x,i)=>`<tr><td><b>${esc(x.nome)}</b>${x.atualizado_por?`<br><span class="small">alterado por ${esc(x.atualizado_por)} em ${horaBR(x.atualizado_em)}</span>`:''}</td>
      <td><input data-tr="${i}" data-k="bling_contato_id" value="${esc(x.bling_contato_id)}" inputmode="numeric" style="width:140px" placeholder="—" ${dis}></td>
      <td class="small" id="tr_nome_${i}">${esc(x.bling_contato_nome||'')}</td>
      <td>${ed?`<button class="btn btn-mini btn2" data-trbusca="${i}">Buscar no Bling</button>`:''}</td></tr>`).join('');
  $('tr_tab').querySelectorAll('input[data-tr]').forEach(inp=>inp.oninput=()=>{ const x=CAD_TR[+inp.dataset.tr]; x[inp.dataset.k]=inp.value;
    if(inp.dataset.k==='bling_contato_id'){ x.bling_contato_nome=''; $('tr_nome_'+inp.dataset.tr).textContent=''; } });
  $('tr_tab').querySelectorAll('button[data-trbusca]').forEach(b=>b.onclick=()=>buscarContatoBling(+b.dataset.trbusca));
}
function buscarContatoBling(i){
  const x=CAD_TR[i], termo=x.nome.replace(/\(.*?\)/g,'').replace(/transportes?|e logística|expresso/gi,'').trim();
  abrirModal(`<div class="modal-cab"><h2>Transportador no Bling · ${esc(x.nome)}</h2><button class="x" data-fechar aria-label="Fechar">×</button></div><div class="modal-corpo"><p class="small">Busque pelo nome, CNPJ ou código do contato cadastrado no Bling.</p>
    <div class="bling-busca"><input id="cb_q" value="${esc(termo)}"><button class="btn" id="cb_ir">Buscar</button></div><div id="cb_res" class="small" style="margin-top:10px"></div>
    <div class="salvar-acao" style="margin-top:14px"><button class="btn btn2" id="cb_fechar">Fechar</button></div></div>`);
  $('cb_fechar').onclick=fecharModal;
  const ir=async()=>{ $('cb_res').textContent='Buscando no Bling…';
    try{ const j=await api('/api/transportadoras/contatos-bling?q='+encodeURIComponent($('cb_q').value.trim()));
      $('cb_res').innerHTML=j.contatos.length?`<table class="mini"><tr><th>Código</th><th>Nome</th><th>CPF/CNPJ</th><th></th></tr>${j.contatos.map((c,k)=>`<tr><td>${c.id}</td><td>${esc(c.nome)}</td><td>${esc(c.documento||'')}</td><td><button class="btn btn-mini" data-cb="${k}">Usar</button></td></tr>`).join('')}</table>`:'Nenhum contato encontrado.';
      $('cb_res').querySelectorAll('button[data-cb]').forEach(b=>b.onclick=()=>{ const c=j.contatos[+b.dataset.cb];
        x.bling_contato_id=String(c.id); x.bling_contato_nome=c.nome; fecharModal(); desenharCadastroTransp();
        $('tr_status').innerHTML='<span class="aviso">Clique em "Salvar cadastro" para gravar.</span>'; });
    }catch(e){ $('cb_res').innerHTML='<span class="err">'+esc(e.message)+'</span>'; } };
  $('cb_ir').onclick=ir; $('cb_q').addEventListener('keydown',e=>{ if(e.key==='Enter') ir(); }); ir();
}
$('tr_salvar').onclick=async()=>{
  const b=$('tr_salvar'); b.disabled=true; $('tr_status').className='small'; $('tr_status').textContent='Salvando…';
  try{ await api('/api/transportadoras/cadastro',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({cadastro:CAD_TR})});
    await carregarCadastroTransp(); $('tr_status').className='small ok'; $('tr_status').textContent='Cadastro salvo.'; }
  catch(e){ $('tr_status').className='small err'; $('tr_status').textContent=e.message; }
  finally{ b.disabled=false; }
};
$('ev_salvar').onclick=async()=>{
  $('ev_status').className='small'; $('ev_status').textContent='Salvando…';
  try{ const c=await api('/api/bling/envio-config',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({modo:$('ev_modo').value,numero_teste:$('ev_teste').value,modelo_numero:$('ev_modelo').value,pedido_modelo_numero:$('ev_pedmodelo').value})});
    $('ev_modo').value=c.modo; $('ev_teste').value=c.numero_teste; $('ev_modelo').value=c.modelo_numero||''; $('ev_pedmodelo').value=c.pedido_modelo_numero||''; $('ev_status').className='small ok'; $('ev_status').textContent='Salvo.'; }
  catch(e){ $('ev_status').className='small err'; $('ev_status').textContent=e.message; }
};

// ---------- Envio da cotação para a proposta comercial no Bling (com prévia) ----------
const botaoEnvioBling=(cotId)=>pode('acao.bling_proposta')?` <button class="btn btn-mini" data-envbling="${cotId}">Enviar para a proposta no Bling</button>`:'';
document.addEventListener('click',e=>{ const b=e.target.closest('button[data-envbling]'); if(!b) return; e.preventDefault(); previaEnvioBling(+b.dataset.envbling); });
const linhaAntesDepois=(rot,a,d)=>`<tr><td><b>${rot}</b></td><td>${a}</td><td>${d}</td></tr>`;
const preTxt=t=>t?`<pre class="obs-pre">${esc(t)}</pre>`:'<span class="small">(vazio)</span>';
async function previaEnvioBling(cotId){
  abrirModal('<div class="modal-cab"><h2>Enviar para a proposta no Bling</h2><button class="x" data-fechar aria-label="Fechar">×</button></div><div class="modal-corpo"><p class="small">Lendo a proposta no Bling…</p></div>');
  try{ const p=await api('/api/bling/proposta/previa',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({cotacao_id:cotId})});
    const tr=p.transportador?`${esc(p.transportador.nome||'')} <span class="small">(código ${p.transportador.id})</span>`:'<span class="small">não alterado</span>';
    abrirModal(`<div class="modal-cab"><h2>Enviar para a proposta nº ${esc(p.proposta.numero)} no Bling</h2><button class="x" data-fechar aria-label="Fechar">×</button></div><div class="modal-corpo">
      <p class="small">${p.proposta.cliente?esc(p.proposta.cliente)+' · ':''}cotação nº ${cotId} · ${esc(p.transportadora)}</p>
      ${p.bloqueio?`<div class="note">${esc(p.bloqueio)}</div>`:''}
      ${p.avisos.map(a=>`<div class="note">${esc(a)}</div>`).join('')}
      <table class="mini mt"><tr><th></th><th>Hoje no Bling</th><th>Depois do envio</th></tr>
        ${linhaAntesDepois('Valor do frete',p.antes.frete!=null?brl(+p.antes.frete):'—',`<b>${brl(p.valor_enviado)}</b><br><span class="small">custo ${brl(p.valor_custo)} + ${String(p.acrescimo_pct).replace('.',',')}%</span>`)}
        ${linhaAntesDepois('Transportador',p.antes.transportadorId?'código '+p.antes.transportadorId:'—',tr)}
        ${linhaAntesDepois('Observações<br><span class="small">(saem na proposta impressa)</span>',preTxt(p.antes.observacoes),preTxt(p.depois.observacoes))}
        ${linhaAntesDepois('Observação interna',preTxt(p.antes.observacaoInterna),preTxt(p.depois.observacaoInterna))}
      </table>
      ${p.envios.length?`<p class="small">Envios anteriores desta cotação: ${p.envios.map(x=>`${horaBR(x.criado_em)} por ${esc(x.usuario)} (${x.ok?'ok':'com problema'})`).join(' · ')}</p>`:''}
      <div class="salvar-acao" style="margin-top:14px">${p.bloqueio?'':'<button class="btn" id="eb_ok">Confirmar e gravar no Bling</button>'}<button class="btn btn2" id="eb_fechar">${p.bloqueio?'Fechar':'Cancelar'}</button><span class="small" id="eb_status"></span></div></div>`);
    $('eb_fechar').onclick=fecharModal;
    if($('eb_ok')) $('eb_ok').onclick=async()=>{
      $('eb_ok').disabled=true; $('eb_status').className='small'; $('eb_status').textContent='Gravando no Bling…';
      try{ const r=await api('/api/bling/proposta/enviar',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({cotacao_id:cotId})});
        const c=r.conferencia, m=v=>v===true?'✓ conferido':v===false?'<span class="err">✗ não ficou como enviado</span>':'—';
        $('eb_status').innerHTML='';
        $('eb_ok').remove();
        $('modal').querySelector('.modal-corpo').insertAdjacentHTML('beforeend',`<div class="${r.ok?'vinculo':'note'}" style="margin-top:12px"><b>${r.ok?'Proposta atualizada no Bling.':'O Bling aceitou, mas confira a proposta:'}</b><br>
          Observações: ${m(c.observacoes)} · Observação interna: ${m(c.observacao)} · Valor do frete (${brl(r.valor_enviado)}): ${m(c.frete)} · Transportador: ${m(c.transportador)} · Itens: ${c.itens===false?'<span class="err">✗ mudaram</span>':'✓ mantidos'}
          ${c.total_antes!=null?`<br>Total da proposta: ${brl(+c.total_antes)} → ${brl(+c.total_depois)}`:''}</div>`);
        $('eb_fechar').textContent='Fechar';
      }catch(e){ $('eb_ok').disabled=false; $('eb_status').className='small err'; $('eb_status').textContent=e.message; }
    };
  }catch(e){ abrirModal(`<div class="modal-cab"><h2>Enviar para a proposta no Bling</h2><button class="x" data-fechar aria-label="Fechar">×</button></div><div class="modal-corpo"><div class="note">${esc(e.message)}</div><div class="salvar-acao"><button class="btn btn2" id="eb_fechar">Fechar</button></div></div>`); $('eb_fechar').onclick=fecharModal; }
}

// ---------- Vínculo da cotação com o documento do Bling ----------
// A cotação salva fica ligada ao pedido, proposta ou NF buscado; entre pedido e NF o vínculo vale para os dois.
const docNome=(tipo,numero)=>`${{proposta:'proposta',nota:'NF'}[tipo]||'pedido'} ${numero}`;
const aoDoc=tipo=>tipo==='nota'?'à':'ao';
const docRotulo=(tipo,numero)=>`${{proposta:'Proposta',nota:'NF'}[tipo]||'Pedido'} ${esc(numero)}`;
// Documento a que a próxima cotação salva ficará ligada (enquanto o nº no painel Salvar for o do documento buscado).
const docVinculado=()=>BLING_PED&&$('s_pedido').value.trim()===BLING_PED.numero?BLING_PED:null;
function atualizarVinculo(){
  const v=docVinculado(), el=$('s_vinculo'); el.classList.toggle('hide',!BLING_PED);
  if(!BLING_PED) return;
  el.innerHTML=v?`🔗 Ao salvar, a cotação fica vinculada ${aoDoc(v.tipo)} <b>${docRotulo(v.tipo,v.numero)}</b> do Bling. <a href="#" id="s_desvincular">Não vincular</a>`
    :`<span class="aviso">O nº do pedido foi alterado: a cotação não será vinculada ${aoDoc(BLING_PED.tipo)} ${docRotulo(BLING_PED.tipo,BLING_PED.numero)}.</span> <a href="#" id="s_revincular">Vincular de novo</a>`;
  const d=$('s_desvincular'); if(d) d.onclick=e=>{ e.preventDefault(); BLING_PED=null; $('b_cots').innerHTML=''; atualizarVinculo(); };
  const r=$('s_revincular'); if(r) r.onclick=e=>{ e.preventDefault(); $('s_pedido').value=BLING_PED.numero; atualizarVinculo(); };
}
$('s_pedido').addEventListener('input',atualizarVinculo);
// Lista de cotações de um documento (calculadora, detalhe do documento nas telas do Bling).
function htmlCotacoesDoc(L,tipo){
  if(!L||!L.length) return '';
  const via={pedido:'feita pelo pedido desta NF',nota:'feita pela NF deste pedido'};
  return `<table class="mini cot-doc"><tr><th>Cotação</th><th>Data da cotação</th><th>Usuário</th><th>Transportadora</th><th class="n">Valor</th><th></th></tr>`+
    L.map(c=>`<tr><td><a href="#" data-cot="${c.id}">nº ${c.id}</a></td><td>${horaBR(c.criado_em)}</td><td class="small">${esc(c.usuario||'')}</td>
      <td>${esc(c.transportadora_escolhida||c.melhor_transportadora||'')}</td><td class="n">${brl(+(c.valor_escolhido??c.melhor_valor)||0)}</td>
      <td class="small">${c.via&&c.via!=='direto'?via[c.via]||'':''}</td></tr>`).join('')+'</table>';
}
function mostrarCotacoesDoc(){
  const el=$('b_cots'); atualizarVinculo();
  if(!BLING_PED||!BLING_PED.cotacoes){ el.innerHTML=''; return; }
  const L=BLING_PED.cotacoes, nome=docRotulo(BLING_PED.tipo,BLING_PED.numero);
  const via={pedido:' (pelo pedido)',nota:' (pela NF)'};
  const lista=L.slice(0,5).map(c=>`<li><a href="#" data-cot="${c.id}">nº ${c.id}</a> · ${horaBR(c.criado_em)} · ${esc(c.transportadora_escolhida||c.melhor_transportadora||'')} <b>${brl(+(c.valor_escolhido??c.melhor_valor)||0)}</b> <span class="small">${esc(c.usuario||'')}${via[c.via]||''}</span></li>`).join('');
  el.innerHTML=L.length?`<div class="cot-doc-box"><b>${L.length===1?'1 cotação já vinculada':L.length+' cotações já vinculadas'} a este documento (${nome})</b><ul>${lista}</ul>${L.length>5?`<a href="#" data-cotdoc="1" class="small">ver todas no Histórico</a>`:''}</div>`
    :`<div class="small">Nenhuma cotação vinculada a este documento ainda.</div>`;
  ligarLinksCotacao(el,BLING_PED.numero);
}
async function carregarCotacoesDoc(){
  const d=BLING_PED; if(!d||!API_OK||!pode('menu.bling')) return;
  try{ const j=await api(`/api/bling/itens?tipo=${d.tipo}&id=${d.id}`); if(BLING_PED===d){ d.cotacoes=j.cotacoes||[]; mostrarCotacoesDoc(); } }catch(e){}
}
// Links "nº X" de cotação: abre o Histórico filtrado pelo documento, com o detalhe da cotação.
function ligarLinksCotacao(el,numeroDoc){
  el.querySelectorAll('a[data-cot],a[data-cotdoc]').forEach(a=>a.onclick=e=>{ e.preventDefault(); e.stopPropagation(); abrirCotacao(a.dataset.cot,numeroDoc); });
}
async function abrirCotacao(id,numeroDoc){
  if(!pode('menu.hist')){ alert('Seu perfil não tem acesso ao Histórico de cotações.'); return; }
  $('h_busca').value=numeroDoc||''; $('h_manual').checked=false;
  irPara('hist'); if(id) await detalheHistorico(id);
}

// ---------- Dados importados do Bling (pedidos, propostas, notas, produtos) ----------
const dataBR=d=>d?new Date(String(d).length===10?d+'T12:00:00':d).toLocaleDateString('pt-BR'):'—';
const horaBR=d=>d?new Date(d).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'}):'—';
const kg=v=>(+v||0)>0?(+v).toLocaleString('pt-BR',{maximumFractionDigits:3})+' kg':'—';
const NOME_REC={pedidos:'Pedidos',propostas:'Propostas',notas:'Notas fiscais',produtos:'Produtos'};
const FILTROS={
  pedidos:[['','Todos'],['sem_cotacao','Sem cotação'],['sem_frete','Sem frete lançado no Bling'],['acima','Frete no Bling acima da cotação']],
  propostas:[['','Todas'],['sem_cotacao','Sem cotação']],
  notas:[['','Todas'],['autorizadas','Autorizadas'],['sem_pedido','Sem pedido ligado'],['sem_cotacao','Sem cotação']],
  produtos:[['','Todos'],['kits','Só kits (com estrutura)'],['sem_peso','Sem peso cadastrado']]};
const BUSCA={pedidos:'Buscar por nº, nº da loja, cliente, cidade, CEP ou CPF/CNPJ',propostas:'Buscar por nº, cliente, cidade ou CEP',
  notas:'Buscar por nº, cliente, cidade, CEP, transportadora ou chave',produtos:'Buscar por código ou nome'};
let REC='pedidos', LISTA=[], pTimer=null;
const canalTag=c=>{ c=c||'Venda direta'; const k=c==='Venda direta'?'cd':c==='Mercado Livre'?'ml':'mk'; return `<span class="canal canal-${k}">${esc(c)}</span>`; };
const pesoDoc=d=>{ // peso do documento vs. peso calculado pelos itens
  const calc=+d.peso_calculado||0, sem=+d.itens_sem_peso||0;
  let h=calc>0?kg(calc):'<span class="aviso">—</span>';
  if(sem>0) h+=`<br><span class="small aviso">${sem} item(ns) sem peso</span>`;
  return h; };
function mudarRecurso(r){
  REC=r; document.querySelectorAll('#b_sub button').forEach(b=>b.classList.toggle('on',b.dataset.r===r));
  $('p_filtro').innerHTML=FILTROS[r].map(([v,t])=>`<option value="${v}">${t}</option>`).join('');
  $('p_canal').classList.toggle('hide',r!=='pedidos'); $('p_busca').placeholder=BUSCA[r]; $('p_busca').value='';
  carregarBling();
}
document.querySelectorAll('#b_sub button').forEach(b=>b.onclick=()=>mudarRecurso(b.dataset.r));
$('p_busca').addEventListener('input',()=>{ clearTimeout(pTimer); pTimer=setTimeout(carregarBling,400); });
$('p_filtro').onchange=()=>carregarBling(); $('p_canal').onchange=()=>carregarBling();
$('p_sync').onclick=async()=>{
  const b=$('p_sync'); b.disabled=true; $('p_status').textContent='Sincronizando com o Bling…';
  try{ const r=await api('/api/bling/sincronizar',{method:'POST'}); BLING_SYNC=null; await carregarBling(); if(r.emAndamento) $('p_status').innerHTML='<span class="aviso">'+esc(r.mensagem)+'</span> '+$('p_status').innerHTML; }
  catch(e){ $('p_status').innerHTML='<span class="err">Erro ao sincronizar: '+esc(e.message)+'</span>'; }
  finally{ b.disabled=false; }
};
function textoSync(){
  if(!BLING_SYNC) return 'Ainda não houve sincronização. A importação automática roda a cada 5 minutos.';
  const rs=BLING_SYNC.recursos||[];
  return `Última sincronização: ${horaBR(BLING_SYNC.ultima_execucao)}. `+(rs.length?rs.map(x=>`<b>${esc(NOME_REC[x.recurso]||x.recurso)}</b>: ${esc(x.mensagem||'—')}${x.ultimo_completo?'':' <span class="aviso">(importação inicial em andamento)</span>'}`).join(' · '):esc(BLING_SYNC.mensagem||''))+
    ' A importação automática roda a cada 5 minutos.';
}
async function carregarBling(){
  const r=REC; $('p_status').textContent='Carregando…'; $('p_det').innerHTML='';
  try{
    const q=new URLSearchParams({busca:$('p_busca').value.trim(),filtro:$('p_filtro').value,limite:'300'});
    if(r==='pedidos'&&$('p_canal').value) q.set('canal',$('p_canal').value);
    const [j,s]=await Promise.all([api(`/api/bling/${r}?`+q),api('/api/bling/status').catch(()=>null)]);
    if(r!==REC) return;
    if(s&&s.sync) BLING_SYNC=s.sync;
    LISTA=j[r]; const n=LISTA.length;
    $('p_status').innerHTML=`${n} registro(s)${n===300?' (mostrando os 300 mais recentes)':''}. Clique numa linha para ver os itens. ${textoSync()}`;
    $('p_tab').innerHTML=n?RENDER[r].cab+LISTA.map((x,i)=>`<tr class="lin" data-i="${i}">${RENDER[r].lin(x,i)}</tr>`).join(''):'';
    $('p_tab').querySelectorAll('tr.lin').forEach(tr=>tr.onclick=e=>{ if(e.target.closest('button,a')) return; detalheItens(r,LISTA[+tr.dataset.i],tr); });
    $('p_tab').querySelectorAll('tr.lin').forEach(tr=>ligarLinksCotacao(tr,LISTA[+tr.dataset.i].numero));
    $('p_tab').querySelectorAll('button[data-cotar]').forEach(b=>b.onclick=()=>cotarDoc(r,LISTA[+b.dataset.cotar]));
  }catch(e){ $('p_status').innerHTML='<span class="err">Erro ao carregar: '+esc(e.message)+'</span>'; $('p_tab').innerHTML=''; }
}
const cotCel=x=>{ const cot=x.cotacao_id?(+(x.valor_escolhido??x.melhor_valor)):null;
  return cot!=null?brl(cot)+`<br><span class="small">${esc(x.transportadora_escolhida||x.melhor_transportadora||'')}</span>`+
    `<br><a href="#" class="small" data-cot="${x.cotacao_id}" title="Abrir no Histórico">nº ${x.cotacao_id}${+x.n_cotacoes>1?` (+${+x.n_cotacoes-1})`:''}</a>`:'<span class="small">sem cotação</span>'; };
const destCel=x=>x.cidade?esc(x.cidade)+'/'+esc(x.uf):'<span class="aviso">sem CEP</span>';
const RENDER={
  pedidos:{cab:'<tr><th>Nº</th><th>Data do pedido</th><th>Canal</th><th>Situação</th><th>Cliente</th><th>Destino</th><th class="n">Peso no pedido</th><th class="n">Peso pelos itens</th><th class="n">Valor</th><th class="n">Frete no Bling</th><th class="n">Cotação</th><th class="n">Diferença</th><th></th></tr>',
    lin:(p,i)=>{ const cot=p.cotacao_id?(+(p.valor_escolhido??p.melhor_valor)):null, fb=+p.frete_bling||0, dif=(cot!=null&&fb>0)?fb-cot:null, cm=+p.custo_frete_marketplace||0;
      return `<td>${esc(p.numero)}${p.numero_loja?`<br><span class="small">loja ${esc(p.numero_loja)}</span>`:''}</td><td>${dataBR(p.data)}</td><td>${canalTag(p.canal)}</td>
      <td class="small">${esc(p.situacao||(p.situacao_id!=null?'Situação '+p.situacao_id:'—'))}</td><td>${esc(p.cliente||'')}</td><td>${destCel(p)}</td>
      <td class="n">${kg(p.peso_bruto)}</td><td class="n">${pesoDoc(p)}</td><td class="n">${brl(+(p.valor_produtos||p.valor_total||0))}</td>
      <td class="n">${fb>0?brl(fb):'<span class="small">não lançado</span>'}${p.transportadora_bling?`<br><span class="small">${esc(p.transportadora_bling)}</span>`:''}${cm>0?`<br><span class="small">custo frete marketplace: ${brl(cm)}</span>`:''}</td>
      <td class="n">${cotCel(p)}</td><td class="n ${dif>0.01?'dif-pos':dif<-0.01?'dif-neg':''}">${dif!=null?(dif>0?'+':'')+brl(dif):'—'}</td>
      <td><button class="btn btn-mini" data-cotar="${i}">Cotar</button></td>`; }},
  propostas:{cab:'<tr><th>Nº</th><th>Data da proposta</th><th>Situação</th><th>Cliente</th><th>Destino</th><th class="n">Peso pelos itens</th><th class="n">Valor</th><th class="n">Frete na proposta</th><th class="n">Cotação</th><th></th></tr>',
    lin:(p,i)=>`<td>${esc(p.numero)}</td><td>${dataBR(p.data)}</td><td class="small">${esc(p.situacao||'—')}</td><td>${esc(p.cliente||'')}</td><td>${destCel(p)}</td>
      <td class="n">${pesoDoc(p)}</td><td class="n">${brl(+(p.valor_produtos||p.valor_total||0))}</td><td class="n">${+p.frete>0?brl(+p.frete):'—'}</td>
      <td class="n">${cotCel(p)}</td><td><button class="btn btn-mini" data-cotar="${i}">Cotar</button></td>`},
  notas:{cab:'<tr><th>NF</th><th>Data da NF (emissão)</th><th>Pedido</th><th>Cliente</th><th>Destino</th><th>Transportadora</th><th class="n">Volumes</th><th class="n">Peso na NF</th><th class="n">Peso pelos itens</th><th class="n">Valor da NF</th><th class="n">Frete na NF</th><th class="n">Cotação</th><th></th></tr>',
    lin:(n,i)=>`<td>${esc(n.numero)}${n.serie?`<span class="small">/${esc(n.serie)}</span>`:''}</td><td>${dataBR(n.data_emissao)}</td>
      <td>${n.pedido_numero?esc(n.pedido_numero)+'<br>'+canalTag(n.canal):'<span class="small">—</span>'}</td><td>${esc(n.cliente||'')}</td><td>${destCel(n)}</td>
      <td class="small">${esc(n.transportadora||'—')}</td><td class="n">${n.volumes||'—'}</td><td class="n">${kg(n.peso_bruto)}</td><td class="n">${pesoDoc(n)}</td>
      <td class="n">${brl(+n.valor_nota||0)}</td><td class="n">${+n.valor_frete>0?brl(+n.valor_frete):'—'}</td>
      <td class="n">${cotCel(n)}</td><td><button class="btn btn-mini" data-cotar="${i}">Cotar</button></td>`},
  produtos:{cab:'<tr><th>Código</th><th>Produto</th><th>Tipo</th><th class="n">Preço</th><th class="n">Peso bruto (cadastro)</th><th class="n">Peso usado</th><th class="n">Componentes</th></tr>',
    lin:p=>`<td>${esc(p.codigo||'')}</td><td>${esc(p.nome||'')}${p.situacao==='I'?' <span class="small">(inativo)</span>':''}</td>
      <td class="small">${+p.n_componentes>0?'Kit':p.formato==='V'?'Com variações':'Simples'}</td><td class="n">${p.preco!=null?brl(+p.preco):'—'}</td>
      <td class="n">${kg(p.peso_bruto)}</td><td class="n">${+p.peso_unitario>0?kg(p.peso_unitario)+(p.origem_peso==='componentes'?'<br><span class="small">soma dos componentes</span>':''):'<span class="aviso">sem peso</span>'}</td>
      <td class="n">${+p.n_componentes||'—'}</td>`}};
async function detalheItens(tipoLista,x,tr){
  const tipo={pedidos:'pedido',propostas:'proposta',notas:'nota',produtos:'produto'}[tipoLista];
  $('p_tab').querySelectorAll('tr.sel').forEach(t=>t.classList.remove('sel')); tr.classList.add('sel');
  $('p_det').innerHTML='<div class="card small">Carregando itens…</div>';
  try{ const j=await api(`/api/bling/itens?tipo=${tipo}&id=${x.id}`);
    const titulo=tipo==='produto'?`Produto ${esc(x.codigo||'')} – ${esc(x.nome||'')}`:`${{pedido:'Pedido',proposta:'Proposta',nota:'NF'}[tipo]} ${esc(x.numero)}${x.cliente?' · '+esc(x.cliente):''}`;
    let tot=0;
    const linhas=j.itens.map(i=>{
      const pu=+i.peso_unitario||0, pt=pu*(+i.quantidade||0); tot+=pt;
      const comp=i.componentes.length?`<tr class="comp"><td></td><td colspan="6"><table class="mini"><tr><th>Componente</th><th class="n">Qtd. por kit</th><th class="n">Qtd. total</th><th class="n">Peso unit.</th><th class="n">Peso total</th><th class="n">Preço unit.</th></tr>`+
        i.componentes.map(c=>`<tr><td>${esc(c.codigo||'')} ${esc(c.nome||'(produto '+c.componente_id+' ainda não importado)')}</td><td class="n">${(+c.quantidade).toLocaleString('pt-BR')}</td>
          <td class="n">${(+c.quantidade*(+i.quantidade||0)).toLocaleString('pt-BR')}</td><td class="n">${kg(c.peso_bruto)}</td>
          <td class="n">${kg((+c.peso_bruto||0)*(+c.quantidade)*(+i.quantidade||0))}</td><td class="n">${c.preco!=null?brl(+c.preco):'—'}</td></tr>`).join('')+'</table></td></tr>':'';
      return `<tr><td>${esc(i.codigo||'')}</td><td>${esc(i.descricao||i.nome||'')}${i.componentes.length?' <span class="canal canal-mk">kit</span>':''}${!i.pid?' <span class="small aviso">produto não encontrado no cadastro</span>':''}</td>
        <td class="n">${(+i.quantidade).toLocaleString('pt-BR')} ${esc(i.unidade||'')}</td><td class="n">${i.valor!=null?brl(+i.valor):'—'}</td>
        <td class="n">${pu>0?kg(pu):'<span class="aviso">sem peso</span>'}</td><td class="n">${pt>0?kg(pt):'—'}</td><td class="n">${i.valor_total!=null?brl(+i.valor_total):brl((+i.valor||0)*(+i.quantidade||0))}</td></tr>`+comp; }).join('');
    $('p_det').innerHTML=`<div class="card"><h2>${titulo}</h2>
      ${j.itens.length?`<table><tr><th>Código</th><th>Descrição</th><th class="n">Qtd.</th><th class="n">Valor unit.</th><th class="n">Peso unit.</th><th class="n">Peso total</th><th class="n">Valor total</th></tr>${linhas}
      ${tipo!=='produto'?`<tr><td></td><td><b>Total</b></td><td></td><td></td><td></td><td class="n"><b>${kg(tot)}</b></td><td></td></tr>`:''}</table>`:'<p class="small">Sem itens importados.</p>'}
      ${tipo!=='produto'?`<h3>Cotações vinculadas</h3>${htmlCotacoesDoc(j.cotacoes,tipo)||'<p class="small">Nenhuma cotação vinculada a este documento.</p>'}`:''}</div>`;
    ligarLinksCotacao($('p_det'),x.numero);
    $('p_det').scrollIntoView({behavior:'smooth',block:'nearest'});
  }catch(e){ $('p_det').innerHTML='<div class="card small err">Erro: '+esc(e.message)+'</div>'; }
}
function cotarDoc(r,p){
  irPara('calc',false);
  const pesoPedido=+p.peso_bruto||0, pesoItens=+p.peso_calculado||0;
  preencherPedido({tipo:{propostas:'proposta',notas:'nota'}[r]||'pedido',id:p.id,numero:p.numero,cliente:p.cliente,documento:p.documento,cep:p.cep,origemCep:p.origem_cep,
    pesoBruto:pesoPedido||pesoItens||null,origemPeso:pesoPedido?'pedido':pesoItens?'itens':'',pesoItens:pesoItens||null,
    volumes:+p.volumes||null,valorProdutos:+(p.valor_produtos||p.valor_nota)||null,valorIPI:+p.valor_ipi||0,valorTotal:+p.valor_total||null,freteAtual:+(p.frete_bling||p.frete||p.valor_frete)||null,
    canal:p.canal,transportadora:p.transportadora});
  window.scrollTo({top:0,behavior:'smooth'});
}
$('b_buscar').onclick=buscarPedidoBling;
$('b_num').addEventListener('keydown',e=>{ if(e.key==='Enter') buscarPedidoBling(); });

let hTimer=null;
$('h_busca').addEventListener('input',()=>{ clearTimeout(hTimer); hTimer=setTimeout(carregarHistorico,400); });
$('h_atualizar').onclick=carregarHistorico; $('h_manual').onchange=carregarHistorico;
async function carregarHistorico(){
  $('h_det').innerHTML=''; $('h_div').innerHTML='';
  if(!API_OK){ $('h_status').textContent='O histórico só funciona no site publicado (com login).'; $('h_tab').innerHTML=''; return; }
  $('h_status').textContent='Carregando…';
  try{ const j=await api('/api/cotacoes?limite=200&busca='+encodeURIComponent($('h_busca').value.trim())+($('h_manual').checked?'&manual=1':''));
    const L=j.cotacoes;
    $('h_status').textContent=L.length?`${L.length} cotação(ões)${L.length===200?' (mostrando as 200 mais recentes)':''}. Clique numa linha para ver o detalhe.`:'Nenhuma cotação encontrada.';
    $('h_tab').innerHTML=L.length?'<tr><th>Nº</th><th>Data da cotação</th><th>Usuário</th><th>Cliente / pedido</th><th>Destino</th><th class="n">Peso (kg)</th><th class="n">NF</th><th>Melhor opção</th><th class="n">Valor</th><th>Prazo</th><th class="n">Valor manual</th></tr>'+
      L.map(c=>`<tr class="lin" data-id="${c.id}"><td>${c.id}</td><td>${new Date(c.criado_em).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'})}</td><td class="small">${esc(c.usuario)}</td>
        <td>${esc(c.cliente||'')}${(c.documentos||[]).length?`<br><span class="small">🔗 ${(c.documentos).map(d=>docRotulo(d.tipo,d.numero)).join(' · ')}</span>`:c.pedido?` <span class="small">#${esc(c.pedido)}</span>`:''}</td><td>${esc(c.cidade||'')}/${esc(c.uf||'')} <span class="small">${esc(c.cep||'')}</span></td>
        <td class="n">${(+c.peso_taxado).toLocaleString('pt-BR')}</td><td class="n">${brl(+c.valor_nf)}</td><td>${esc(c.melhor_transportadora)}${nCotOn(c,c.melhor_transportadora)}${c.transportadora_escolhida&&c.transportadora_escolhida!==c.melhor_transportadora?`<br><span class="small">escolhida: ${esc(c.transportadora_escolhida)} (${brl(+c.valor_escolhido)})</span>${nCotOn(c,c.transportadora_escolhida)}`:''}</td>
        <td class="n">${brl(+c.melhor_valor)}</td><td>${c.melhor_prazo?fp(c.melhor_prazo):'—'}</td>
        <td class="n small">${(c.manuais||[]).map(m=>`${esc(m.transportadora)}: ${brl(+m.valor_manual)}<br>${difTxt(+m.valor_manual,+m.valor_calculado)}`).join('<br>')||'—'}</td></tr>`).join(''):'';
    $('h_tab').querySelectorAll('tr.lin').forEach(tr=>tr.onclick=e=>{ if(e.target.closest('a')) return; detalheHistorico(tr.dataset.id); });
  }catch(e){ $('h_status').textContent='Erro ao carregar o histórico: '+e.message; }
}
const confirmarRemocao=()=>confirm('Remover este valor manual?');
// nº da cotação online da transportadora nesta cotação salva (lista do Histórico)
const nCotOn=(c,tr)=>{ const n=c.cotacoes_online&&c.cotacoes_online[tr]; return n?`<br><span class="small"><span class="badge b-api">online</span> nº <b class="mono">${esc(n)}</b> <a href="#" data-copiar="${esc(n)}">copiar</a></span>`:''; };
const docsCot=L=>L.map(d=>`🔗 ${docRotulo(d.tipo,d.numero)}${d.via!=='direto'?` <span class="small">(${d.via==='pedido'?'NF do pedido':'pedido da NF'})</span>`:''}`).join('<br>');
async function detalheHistorico(id){
  $('h_div').innerHTML='';
  if(!$('h_det').innerHTML) $('h_det').innerHTML='<div class="card small">Carregando…</div>';
  try{ const c=await api('/api/cotacoes/'+id);
    const rs=c.resultados||[], nc=c.sem_cotacao||[];
    $('h_det').innerHTML=`<div class="card"><h2>Cotação nº ${c.id} · ${new Date(c.criado_em).toLocaleString('pt-BR')}</h2>
      <div class="kv"><div>Usuário</div><div>${esc(c.usuario)}</div><div>Cliente / pedido</div><div>${esc(c.cliente||'—')} ${c.pedido?'#'+esc(c.pedido):''}</div>
      <div>Destino</div><div>${esc(c.cidade)}/${esc(c.uf)} ${esc(c.cep||'')}</div>
      <div>Carga</div><div>${(+c.peso_real).toLocaleString('pt-BR')} kg real · ${(+c.peso_taxado).toLocaleString('pt-BR')} kg taxado · NF ${brl(+c.valor_nf)}${c.volumes?' · '+c.volumes+' volume(s)':''}</div>
      <div>Regras</div><div>${c.com_icms?'com ICMS':'sem ICMS'} · tonelada: ${c.regra_tonelada==='tot'?'peso total':'excedente'}</div>
      ${c.transportadora_escolhida?`<div>Escolhida</div><div>${esc(c.transportadora_escolhida)} – ${brl(+c.valor_escolhido)}</div>`:''}
      ${(c.documentos||[]).length?`<div>Documentos no Bling</div><div>${docsCot(c.documentos)}${c.bling_proposta_id?botaoEnvioBling(c.id):''}</div>`:''}
      ${c.observacao?`<div>Observação</div><div>${esc(c.observacao)}</div>`:''}</div>
      <table><tr><th>#</th><th>Transportadora</th><th>Praça</th><th>Prazo</th><th>Origem do valor</th><th class="n">Total</th></tr>
      ${rs.map((r,k)=>`<tr><td>${k+1}</td><td>${esc(r.transportadora)}</td><td class="small">${esc(r.praca)}</td><td>${r.prazo?fp(r.prazo):'—'}</td><td class="small">${r.fonte_valor==='online'?`<span class="badge b-api">online</span>${r.cotacao_online?` cotação nº <b class="mono">${esc(r.cotacao_online)}</b> <a href="#" data-copiar="${esc(r.cotacao_online)}">copiar</a>`:' <span class="aviso">sem nº informado</span>'}`:r.fonte_valor==='tabela'?`<span class="badge b-tab">tabela</span>${r.erro_online?' online indisponível':''}`:'tabela'}</td><td class="n">${brl(+r.total)}</td></tr>`).join('')}</table>
      ${nc.length?`<p class="small">Sem cotação: ${nc.map(n=>esc(n.transportadora)).join(', ')}</p>`:''}
      <div class="manual"><div class="manual-tit">Valores cotados manualmente</div><div id="hm_lista">${tabelaManuais(c.valores_manuais||[],pode('acao.valor_manual'))||'<p class="small">Nenhum valor manual registrado.</p>'}</div><div id="hm_form"></div></div></div>`;
    if(c.motivos) MOTIVOS=c.motivos;
    const L=c.valores_manuais||[];
    const ligar=()=>$('hm_lista').querySelectorAll('.m_rem').forEach(a=>a.onclick=async e=>{ e.preventDefault();
      if(!confirmarRemocao()) return; await api('/api/manuais/'+L[+a.dataset.i].id,{method:'DELETE'}); detalheHistorico(id); });
    ligar();
    if(pode('acao.valor_manual')) formManual($('hm_form'),[...rs.map(r=>({nome:r.transportadora,calc:+r.total})),...nc.map(n=>({nome:n.transportadora,calc:null}))],async m=>{
      await api(`/api/cotacoes/${id}/manual`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(m)}); await detalheHistorico(id); });
    $('h_det').scrollIntoView({behavior:'smooth'});
  }catch(e){ $('h_det').innerHTML='<div class="card small err">Erro: '+esc(e.message)+'</div>'; }
}

async function analiseDivergencias(){
  $('h_det').innerHTML=''; $('h_div').innerHTML='<div class="card small">Carregando…</div>';
  try{ const d=await api('/api/divergencias');
    const pc=v=>v==null?'—':`${+v>0?'+':''}${(+v).toLocaleString('pt-BR',{maximumFractionDigits:1})}%`;
    const res=(tit,L)=>L.length?`<h3>${tit}</h3><table class="mini"><tr><th>Grupo</th><th class="n">Casos</th><th class="n">Diferença média</th><th class="n">Média %</th><th class="n">Média absoluta %</th><th class="n">Menor / maior %</th><th class="n">Acima / abaixo</th></tr>`+
      L.map(r=>`<tr><td>${esc(r.grupo)}</td><td class="n">${r.n}</td><td class="n">${brl(+r.media_dif)}</td><td class="n">${pc(r.media_pct)}</td><td class="n">${pc(r.media_abs_pct)}</td>
        <td class="n">${pc(r.min_pct)} / ${pc(r.max_pct)}</td><td class="n">${r.acima} / ${r.abaixo}</td></tr>`).join('')+'</table>':'';
    const L=d.linhas;
    $('h_div').innerHTML=`<div class="card"><div class="hist-top"><h2 style="margin:0">Análise de divergências</h2><span style="flex:1"></span><button class="btn btn2 btn-mini" id="d_xlsx">Exportar Excel</button><button class="btn btn2 btn-mini" id="d_csv">Exportar CSV</button></div>
      ${L.length?`<p class="small">${L.length} valor(es) manual(is) comparado(s) com o calculado. Diferença positiva = a transportadora cobrou mais que o sistema calculou.</p>
      ${res('Por transportadora',d.por_transportadora)}${res('Por motivo informado',d.por_motivo)}${res('Por transportadora e UF',d.por_uf)}${res('Por transportadora e faixa de peso',d.por_peso)}
      <h3>Casos</h3><div class="tbl-wrap"><table class="mini"><tr><th>Data da cotação</th><th>Cotação</th><th>Transportadora</th><th>Destino</th><th>Praça</th><th class="n">Peso</th><th class="n">NF</th><th class="n">Calculado</th><th class="n">Informado</th><th class="n">Diferença</th><th>Motivo</th><th>Obs.</th></tr>
      ${L.map(m=>`<tr class="lin" data-id="${m.cotacao_id}"><td>${dataBR(m.criado_em)}</td><td>${m.cotacao_id}</td><td>${esc(m.transportadora)}</td><td>${esc(m.cidade||'')}/${esc(m.uf||'')}</td><td class="small">${esc(m.praca||'')}</td>
        <td class="n">${kg(m.peso_real)}</td><td class="n">${brl(+m.valor_nf)}</td><td class="n">${brl(+m.valor_calculado)}</td><td class="n">${brl(+m.valor_manual)}</td>
        <td class="n">${difTxt(+m.valor_manual,+m.valor_calculado)}</td><td class="small">${esc(m.motivo||'')}</td><td class="small">${esc([m.referencia,m.observacao].filter(Boolean).join(' · '))}</td></tr>`).join('')}</table></div>`
      :'<p class="small">Ainda não há valores manuais registrados. Registre no painel "Salvar cotação" ou no detalhe de uma cotação do histórico.</p>'}
      ${d.online&&d.online.linhas.length?`<h3>Cotação online × tabela (${d.online.linhas.length} comparações em cotações salvas)</h3>
        <p class="small">Diferença positiva = a transportadora (online) cobra mais do que a nossa tabela calcula. Uso do valor online × tabela por falha da API: ${d.online.fontes.map(f=>`${esc(f.transportadora)} ${f.online} × ${f.tabela}`).join(' · ')}.</p>
        ${res('Por transportadora',d.online.por_transportadora.map(g=>({...g,media_abs_pct:null,acima:'',abaixo:''})))}${res('Por transportadora e UF',d.online.por_uf.map(g=>({...g,media_abs_pct:null,acima:'',abaixo:''})))}${res('Por transportadora, UF e praça da tabela',d.online.por_praca.map(g=>({...g,media_abs_pct:null,acima:'',abaixo:''})))}
        <div class="tbl-wrap"><table class="mini"><tr><th>Data da cotação</th><th>Cotação</th><th>Transportadora</th><th>Destino</th><th>Praça (tabela)</th><th class="n">Peso</th><th class="n">NF</th><th class="n">Tabela</th><th class="n">Online</th><th class="n">Diferença</th><th>Nº cotação</th></tr>
        ${d.online.linhas.map(m=>`<tr class="lin" data-id="${m.cotacao_id}"><td>${dataBR(m.criado_em)}</td><td>${m.cotacao_id}</td><td>${esc(m.transportadora||'')}</td><td>${esc(m.cidade||'')}/${esc(m.uf||'')}</td><td class="small">${esc(m.praca||'')}</td>
          <td class="n">${kg(m.peso_real)}</td><td class="n">${brl(+m.valor_nf)}</td><td class="n">${brl(+m.tabela)}</td><td class="n">${brl(+m.online)}</td><td class="n">${difTxt(+m.online,+m.tabela)}</td><td class="small">${esc(m.cotacao_online||'')}</td></tr>`).join('')}</table></div>`:''}
      ${d.sem_calculo.length?`<h3>Transportadoras que o sistema não cotou (${d.sem_calculo.length})</h3><table class="mini"><tr><th>Data</th><th>Transportadora</th><th>Destino</th><th class="n">Peso</th><th class="n">Informado</th><th>Obs.</th></tr>`+
        d.sem_calculo.map(m=>`<tr><td>${dataBR(m.criado_em)}</td><td>${esc(m.transportadora)}</td><td>${esc(m.cidade||'')}/${esc(m.uf||'')}</td><td class="n">${kg(m.peso_real)}</td><td class="n">${brl(+m.valor_manual)}</td><td class="small">${esc(m.observacao||'')}</td></tr>`).join('')+'</table>':''}</div>`;
    $('h_div').querySelectorAll('tr.lin').forEach(tr=>tr.onclick=()=>{ irPara('hist'); detalheHistorico(tr.dataset.id); });
    const colsM=[['Cotação',9],['Data da cotação',14,'data'],['Usuário',26],['Transportadora',24],['Cidade',22],['UF',5],['CEP',10],['Praça',18],['Peso real (kg)',11,'kg'],['Peso taxado (kg)',11,'kg'],['m³',8,'kg'],['Volumes',8,'int'],['Valor NF',12,'brl'],['Com ICMS',8],
      ['Calculado',12,'brl'],['Informado',12,'brl'],['Diferença',12,'brl'],['Diferença %',10,'pct'],['Prazo informado',10],['Motivo',26],['Referência',16],['Observação',30],['Cliente',26],['Pedido',10],['Composição do cálculo',120]];
    const linM=L.map(m=>[m.cotacao_id,m.criado_em,m.usuario,m.transportadora,m.cidade,m.uf,m.cep,m.praca,+m.peso_real||null,+m.peso_taxado||null,+m.m3||null,+m.qtd_volumes||+m.volumes||null,+m.valor_nf||null,m.com_icms?'sim':'não',
      +m.valor_calculado,+m.valor_manual,+m.diferenca,+m.diferenca_pct,m.prazo_manual||'',m.motivo||'',m.referencia||'',m.observacao||'',m.cliente||'',m.pedido||'',m.composicao||'']);
    const OL=(d.online&&d.online.linhas)||[];
    const colsO=[['Cotação',9],['Data da cotação',14,'data'],['Transportadora',22],['Cidade',22],['UF',5],['CEP',10],['Praça (tabela)',18],['Peso (kg)',10,'kg'],['Peso taxado (kg)',11,'kg'],['Volumes',8,'int'],['Valor NF',12,'brl'],['Com ICMS',8],['Tabela',12,'brl'],['Online',12,'brl'],['Diferença',12,'brl'],['Diferença %',10,'pct'],['Prazo online',10],['Nº cotação',14]];
    const linO=OL.map(m=>[m.cotacao_id,m.criado_em,m.transportadora,m.cidade,m.uf,m.cep,m.praca,+m.peso_real||null,+m.peso_taxado||null,+m.volumes||null,+m.valor_nf||null,m.com_icms?'sim':'não',+m.tabela,+m.online,+m.diferenca,+m.diferenca_pct,m.prazo||'',m.cotacao_online||'']);
    const colsS=[['Data da cotação',14,'data'],['Transportadora',24],['Cidade',22],['UF',5],['Peso (kg)',10,'kg'],['Informado',12,'brl'],['Observação',40]];
    const linS=d.sem_calculo.map(m=>[m.criado_em,m.transportadora,m.cidade,m.uf,+m.peso_real||null,+m.valor_manual,m.observacao||'']);
    const hoje=new Date().toISOString().slice(0,10);
    $('d_xlsx').onclick=()=>baixarXLSX(`divergencias-frete-${hoje}.xlsx`,[{nome:'Manual x calculado',cols:colsM,linhas:linM},{nome:'Online x tabela',cols:colsO,linhas:linO},{nome:'Sem cálculo do sistema',cols:colsS,linhas:linS}]);
    $('d_csv').onclick=()=>baixarCSV(`divergencias-frete-${hoje}.csv`,colsM,linM);
  }catch(e){ $('h_div').innerHTML='<div class="card small err">Erro: '+esc(e.message)+'</div>'; }
}

renderTab(); setDest({uf:'',cidade:''},'limpar'); irPara(location.hash.slice(1)||'calc',false);
}
