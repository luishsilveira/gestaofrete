// Cadastro de cliente novo a partir da tela Propostas, gravado no Bling (POST /contatos) — 16/12/2026.
//  - CNPJ: dados preenchidos pela consulta pública (BrasilAPI; reserva publica.cnpj.ws);
//  - antes de criar, procura o CPF/CNPJ no Bling: se já existir, devolve o contato existente (não duplica);
//  - depois de criar, lê o contato de volta e devolve os dados para a proposta (com o endereço para a cotação).
// Modo do envio: "desligado" bloqueia; "teste" e "ligado" criam (um contato pode ser excluído no Bling sem efeito fiscal).
import { tokenValido, blingGet } from './bling.js';
import { configEnvio, blingEscrever } from './propostaBling.js';

const so = (v) => String(v ?? '').replace(/\D/g, '');
const erro = (msg, status = 400, extra = {}) => Object.assign(new Error(msg), { status, ...extra });
const txt = (v, max) => String(v ?? '').trim().slice(0, max);

export function cpfValido(c) {
  c = so(c);
  if (c.length !== 11 || /^(\d)\1+$/.test(c)) return false;
  const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += +c[i] * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === +c[9] && dv(10) === +c[10];
}
export function cnpjValido(c) {
  c = so(c);
  if (c.length !== 14 || /^(\d)\1+$/.test(c)) return false;
  const dv = (n) => { const p = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const s = p.reduce((a, w, i) => a + w * +c[i], 0); const r = s % 11; return r < 2 ? 0 : 11 - r; };
  return dv(12) === +c[12] && dv(13) === +c[13];
}

// Dados do CNPJ para preencher o formulário.
export async function dadosCnpj(cnpj, fetchImpl = fetch) {
  const c = so(cnpj);
  if (!cnpjValido(c)) throw erro('CNPJ inválido.');
  const fontes = [
    [`https://brasilapi.com.br/api/cnpj/v1/${c}`, (j) => ({
      nome: j.razao_social, fantasia: j.nome_fantasia, cep: j.cep, endereco: [j.descricao_tipo_de_logradouro, j.logradouro].filter(Boolean).join(' '),
      numero: j.numero, complemento: j.complemento, bairro: j.bairro, municipio: j.municipio, uf: j.uf, email: j.email, telefone: j.ddd_telefone_1,
      situacao: j.descricao_situacao_cadastral })],
    [`https://publica.cnpj.ws/cnpj/${c}`, (j) => { const e = j.estabelecimento || {};
      return { nome: j.razao_social, fantasia: e.nome_fantasia, cep: e.cep, endereco: [e.tipo_logradouro, e.logradouro].filter(Boolean).join(' '), numero: e.numero,
        complemento: e.complemento, bairro: e.bairro, municipio: e.cidade && e.cidade.nome, uf: e.estado && e.estado.sigla, email: e.email,
        telefone: e.ddd1 && e.telefone1 ? e.ddd1 + e.telefone1 : null, situacao: e.situacao_cadastral,
        ie: ((e.inscricoes_estaduais || []).find((i) => i.ativo) || {}).inscricao_estadual || null }; }],
  ];
  for (const [url, ler] of fontes) {
    try {
      const r = await fetchImpl(url, { headers: { accept: 'application/json', 'user-agent': 'gestaofrete-proloplast/1.0' } });
      if (!r.ok) continue;
      const x = ler(await r.json());
      if (x.nome) return { cnpj: c, ...Object.fromEntries(Object.entries(x).map(([k, v]) => [k, v == null ? null : String(v).trim()])), cep: so(x.cep) || null };
    } catch { /* próxima fonte */ }
  }
  throw erro('Não foi possível consultar o CNPJ agora. Preencha os dados à mão.', 502);
}

// Procura o CPF/CNPJ no Bling.
async function contatoPorDocumento(token, doc, fetchImpl) {
  const j = await blingGet(token, `/contatos?pagina=1&limite=20&pesquisa=${doc}`, fetchImpl);
  return ((j && j.data) || []).find((c) => so(c.numeroDocumento) === doc) || null;
}

const normNome = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
async function contatoPorNome(token, nome, fetchImpl) {
  const j = await blingGet(token, `/contatos?pagina=1&limite=50&pesquisa=${encodeURIComponent(nome)}`, fetchImpl);
  return ((j && j.data) || []).find((c) => normNome(c.nome) === normNome(nome)) || null;
}
function lerFormulario(d) {
  const tipo = d.tipo === 'F' ? 'F' : 'J';
  // sem CPF/CNPJ: permitido (o Bling aceita), mas a NF-e exige o documento do destinatário
  const semDoc = d.sem_documento === true || d.sem_documento === 'true' || d.sem_documento === '1';
  const doc = semDoc ? '' : so(d.documento);
  if (!semDoc && (tipo === 'J' ? !cnpjValido(doc) : !cpfValido(doc))) throw erro(tipo === 'J' ? 'CNPJ inválido.' : 'CPF inválido.');
  const nome = txt(d.nome, 120);
  if (nome.length < 3) throw erro('Informe o nome (ou a razão social).');
  const cep = so(d.cep);
  if (cep.length !== 8) throw erro('Informe o CEP (8 dígitos).');
  const uf = txt(d.uf, 2).toUpperCase();
  if (!/^[A-Z]{2}$/.test(uf)) throw erro('Informe a UF.');
  const municipio = txt(d.municipio, 60), endereco = txt(d.endereco, 120);
  if (!municipio || !endereco) throw erro('Informe o endereço e a cidade.');
  const email = txt(d.email, 120);
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw erro('E-mail inválido.');
  const indIe = semDoc ? 9 : [1, 2, 9].includes(+d.indicador_ie) ? +d.indicador_ie : (tipo === 'F' ? 9 : 1);
  const ie = so(d.ie) || (String(d.ie || '').trim().toUpperCase() === 'ISENTO' ? 'ISENTO' : '');
  if (indIe === 1 && !ie) throw erro('Contribuinte de ICMS: informe a inscrição estadual (ou escolha "Isento" / "Não contribuinte").');
  return {
    doc,
    corpo: {
      nome, tipo, ...(doc ? { numeroDocumento: doc } : {}), situacao: 'A',
      ...(txt(d.fantasia, 120) ? { fantasia: txt(d.fantasia, 120) } : {}),
      indicadorIe: indIe, ...(indIe === 1 ? { ie } : {}),
      ...(email ? { email } : {}),
      ...(so(d.telefone) ? { telefone: so(d.telefone) } : {}),
      ...(so(d.celular) ? { celular: so(d.celular) } : {}),
      ...(+so(d.vendedor_id) > 0 ? { vendedor: { id: +so(d.vendedor_id) } } : {}),
      ...(txt(d.observacoes, 2000) ? { observacoes: txt(d.observacoes, 2000) } : {}),
      endereco: { geral: {
        endereco, numero: txt(d.numero, 10) || 'S/N', complemento: txt(d.complemento, 60), bairro: txt(d.bairro, 60),
        cep: cep.replace(/(\d{5})(\d{3})/, '$1-$2'), municipio, uf,
      } },
    },
  };
}

export async function criarCliente(env, db, d, usuario, fetchImpl = fetch) {
  const cfg = await configEnvio(db);
  if (cfg.modo === 'desligado') throw erro('O envio para o Bling está desligado (Configurações → Envio para o Bling).', 409);
  const { doc, corpo } = lerFormulario(d);
  const token = await tokenValido(env, db, fetchImpl);
  // não duplica: pelo CPF/CNPJ; sem documento, pelo nome igual (sem acento/pontuação) — a não ser que o usuário confirme
  const existe = doc ? await contatoPorDocumento(token, doc, fetchImpl) : (d.confirmar_nome ? null : await contatoPorNome(token, corpo.nome, fetchImpl));
  if (existe) throw erro(doc ? `Este ${corpo.tipo === 'J' ? 'CNPJ' : 'CPF'} já está cadastrado no Bling: ${existe.nome} (código ${existe.id}).`
    : `Já existe no Bling um contato com este nome: ${existe.nome} (código ${existe.id}${existe.numeroDocumento ? ', documento ' + existe.numeroDocumento : ', sem CPF/CNPJ'}).`, 409,
  { codigo: 'ja_existe', semDocumento: !doc, contato: { id: +existe.id, nome: existe.nome, documento: existe.numeroDocumento || doc } });
  const reg = (ok, msg, id) => db.query(`INSERT INTO bling_envios (usuario, observacao, ok, erro, conferencia) VALUES ($1,$2,$3,$4,$5)`,
    [usuario, `Cadastro do cliente ${corpo.nome} (${doc})${id ? ' · contato ' + id : ''} pela tela Propostas`, ok, msg, null]).catch(() => null);
  let id;
  try {
    const j = await blingEscrever(token, 'POST', '/contatos', corpo, fetchImpl, 'o cadastro do cliente');
    id = +((j && j.data && j.data.id) || 0);
    if (!id) throw erro('O Bling não devolveu o código do contato criado.', 502);
  } catch (e) { await reg(false, e.message, null); throw e; }
  await reg(true, null, id);
  return { id, nome: corpo.nome, documento: doc || null, semDocumento: !doc, cep: so(corpo.endereco.geral.cep), cidade: corpo.endereco.geral.municipio, uf: corpo.endereco.geral.uf };
}
