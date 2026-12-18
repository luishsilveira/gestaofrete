// Gestão de Frete – Proloplast
// Servidor (Cloudflare Worker): API do histórico de cotações.
// O site estático (pasta public/) é servido pelo Cloudflare; só /api/* passa por aqui.
// Banco: PostgreSQL no Aiven, acessado pelo Hyperdrive (binding HYPERDRIVE).
// Usuário: e-mail do login do Cloudflare Access (cabeçalho cf-access-authenticated-user-email).

import { Client } from 'pg';
import { BLING, SCHEMA_BLING, BlingErro, blingConfigurado, pedirToken, salvarTokens, tokenValido } from './bling.js';
import { SCHEMA_CREDENCIAIS, listarCredenciais, salvarCredencial, excluirCredencial } from './credenciais.js';
import { SCHEMA_ACESSO, prepararAcesso, carregarUsuario, exigir, permissaoDaRota, registrarAcesso, listarAcesso, salvarUsuario, excluirUsuario, salvarPerfil, excluirPerfil, emailDaRequisicao, AcessoErro } from './acesso.js';
import { analisarMarketplace, lerFixos, salvarFixos, sugestoesFixos } from './marketplace.js';
import { SCHEMA_ONLINE, MIGRAR_ONLINE, cotarOnline, testarIntegracao, statusIntegracoes, ativarIntegracao, configuracao, salvarConfiguracao } from './online.js';
import { SCHEMA_PROPOSTA, configEnvio, salvarConfigEnvio, listarCadastro, salvarCadastro, buscarContatosBling, previaEnvio, enviarProposta } from './propostaBling.js';
import { rastrear, listaCadeia } from './cadeia.js';
import * as PA from './propostaApp.js';
import * as AC from './acrescimo.js';
import * as PED from './pedidoApp.js';
import { formasPagamento, vendedores } from './pagamento.js';
import { dadosCnpj, criarCliente } from './clienteApp.js';
import { SCHEMA_DOCS, buscarPedido, buscarProposta, buscarNota, completarProdutos, gravarPedidos, gravarPropostas, gravarNotas, sincronizarTudo } from './sync.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS cotacoes (
  id                    BIGSERIAL PRIMARY KEY,
  criado_em             TIMESTAMPTZ NOT NULL DEFAULT now(),
  usuario               TEXT NOT NULL,
  cliente               TEXT,
  pedido                TEXT,
  observacao            TEXT,
  cep                   TEXT,
  cidade                TEXT,
  uf                    CHAR(2),
  peso_real             NUMERIC(12,3),
  peso_taxado           NUMERIC(12,3),
  valor_nf              NUMERIC(14,2),
  volumes               INTEGER,
  m3                    NUMERIC(12,4),
  com_icms              BOOLEAN,
  regra_tonelada        TEXT,
  melhor_transportadora TEXT,
  melhor_valor          NUMERIC(14,2),
  melhor_prazo          TEXT,
  resultados            JSONB NOT NULL,
  sem_cotacao           JSONB,
  versao_app            TEXT
);
CREATE INDEX IF NOT EXISTS cotacoes_criado_em_idx ON cotacoes (criado_em DESC);
`;

// Valores cotados fora do sistema (site, e-mail ou telefone da transportadora, CT-e) para conferir divergências.
const SCHEMA_MANUAL = `
CREATE TABLE IF NOT EXISTS cotacao_valores_manuais (
  id               BIGSERIAL PRIMARY KEY,
  cotacao_id       BIGINT NOT NULL REFERENCES cotacoes(id) ON DELETE CASCADE,
  transportadora   TEXT NOT NULL,
  valor_calculado  NUMERIC(14,2),
  valor_manual     NUMERIC(14,2) NOT NULL,
  prazo_manual     TEXT,
  referencia       TEXT,
  motivo           TEXT,
  observacao       TEXT,
  usuario          TEXT NOT NULL,
  criado_em        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cvm_cotacao_idx ON cotacao_valores_manuais (cotacao_id);
ALTER TABLE cotacoes ADD COLUMN IF NOT EXISTS bling_nota_id BIGINT;
CREATE INDEX IF NOT EXISTS cotacoes_bling_nota_idx ON cotacoes (bling_nota_id, criado_em DESC);
CREATE INDEX IF NOT EXISTS cotacoes_bling_proposta_idx ON cotacoes (bling_proposta_id, criado_em DESC);
`;
export const MOTIVOS = ['Não identificado', 'Tabela desatualizada / reajuste', 'Taxa não prevista (TDE, TDA, agendamento…)',
  'Praça ou cidade diferente', 'ICMS', 'Peso ou cubagem diferente', 'Valor da NF diferente', 'Desconto ou negociação', 'Outro'];

let esquemaPronto = false;

const json = (dados, status = 200) =>
  new Response(JSON.stringify(dados), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

const texto = (v, max = 200) => (v == null || v === '' ? null : String(v).slice(0, max));
const numero = (v) => (v == null || v === '' || isNaN(+v) ? null : +v);

// Vínculo cotação × documento do Bling. Vale a cotação feita pelo próprio documento e, entre pedido e NF,
// também a do documento ligado (a NF do pedido ou o pedido da NF), mesmo que a NF tenha sido emitida depois.
// `id` é uma expressão SQL (coluna ou parâmetro); a cotação usa o apelido `c`.
const COT_DO_DOC = {
  pedido: (id) => `(c.bling_pedido_id = ${id} OR (c.bling_nota_id IS NOT NULL AND c.bling_nota_id = (SELECT pv.nota_fiscal_id FROM pedidos_bling pv WHERE pv.id = ${id})))`,
  proposta: (id) => `c.bling_proposta_id = ${id}`,
  nota: (id) => `(c.bling_nota_id = ${id} OR c.bling_pedido_id IN (SELECT pv.id FROM pedidos_bling pv WHERE pv.nota_fiscal_id = ${id}))`,
};
// Última cotação ligada ao documento e quantas existem (para as listas do Bling).
const ULTIMA_COT = (tipo, id) => `SELECT c.*, COUNT(*) OVER () AS n_cotacoes FROM cotacoes c WHERE ${COT_DO_DOC[tipo](id)} ORDER BY c.criado_em DESC LIMIT 1`;
// Todas as cotações ligadas a um documento, da mais recente para a mais antiga.
export async function cotacoesDoDocumento(db, tipo, id) {
  if (!COT_DO_DOC[tipo] || !(+id > 0)) return [];
  const r = await db.query(
    `SELECT c.id, c.criado_em, c.usuario, c.melhor_transportadora, c.melhor_valor, c.melhor_prazo,
            c.transportadora_escolhida, c.valor_escolhido,
            CASE WHEN c.bling_${tipo}_id = $1 THEN 'direto'
                 WHEN $2 = 'nota' THEN 'pedido' ELSE 'nota' END AS via
       FROM cotacoes c WHERE ${COT_DO_DOC[tipo]('$1')}
      ORDER BY c.criado_em DESC LIMIT 50`, [+id, tipo]);
  return r.rows;
}
// Documentos do Bling ligados a uma cotação (com o número de cada um), inclusive o pedido da NF e a NF do pedido.
const DOCS_DA_COT = `
  SELECT json_agg(d ORDER BY d.ordem) FROM (
    SELECT 1 AS ordem, 'pedido' AS tipo, pd.id, pd.numero::text AS numero, 'direto' AS via FROM pedidos_bling pd WHERE pd.id = c.bling_pedido_id
    UNION ALL SELECT 2, 'proposta', pr.id, pr.numero::text, 'direto' FROM propostas_bling pr WHERE pr.id = c.bling_proposta_id
    UNION ALL SELECT 3, 'nota', nf.id, nf.numero::text, 'direto' FROM notas_bling nf WHERE nf.id = c.bling_nota_id
    UNION ALL SELECT 4, 'nota', nf.id, nf.numero::text, 'pedido' FROM pedidos_bling pd JOIN notas_bling nf ON nf.id = pd.nota_fiscal_id
               WHERE pd.id = c.bling_pedido_id AND nf.id IS DISTINCT FROM c.bling_nota_id
    UNION ALL SELECT 5, 'pedido', pd.id, pd.numero::text, 'nota' FROM pedidos_bling pd
               WHERE c.bling_nota_id IS NOT NULL AND pd.nota_fiscal_id = c.bling_nota_id AND pd.id IS DISTINCT FROM c.bling_pedido_id
  ) d`;

async function comBanco(env, ctx, fn) {
  const client = new Client({ connectionString: env.HYPERDRIVE.connectionString });
  await client.connect();
  try {
    if (!esquemaPronto) {
      await client.query(SCHEMA);
      await client.query(SCHEMA_BLING);
      await client.query(SCHEMA_DOCS);
      await client.query(SCHEMA_MANUAL);
      await client.query(SCHEMA_ONLINE);
      await client.query(MIGRAR_ONLINE);
      await client.query(SCHEMA_ACESSO);
      await client.query(SCHEMA_CREDENCIAIS);
      await client.query(SCHEMA_PROPOSTA);
      await client.query(AC.SCHEMA_ACRESCIMO);
      await client.query(PA.SCHEMA_PROPOSTA_APP);
      await client.query(PED.SCHEMA_PEDIDO_APP);
      await prepararAcesso(client);
      esquemaPronto = true;
    }
    return await fn(client);
  } finally {
    ctx.waitUntil(client.end());
  }
}

async function salvarCotacao(request, env, ctx, usuario) {
  let c;
  try {
    c = await request.json();
  } catch {
    return json({ erro: 'Corpo da requisição inválido.' }, 400);
  }
  if (!Array.isArray(c.resultados) || c.resultados.length === 0) {
    return json({ erro: 'A cotação não tem resultados para salvar.' }, 400);
  }
  if (JSON.stringify(c).length > 200_000) {
    return json({ erro: 'Cotação grande demais.' }, 413);
  }
  const linha = await comBanco(env, ctx, (db) => gravarCotacao(db, c, usuario));
  return json({ ok: true, ...linha }, 201);
}

async function gravarCotacao(db, c, usuario) {
  if (!Array.isArray(c.resultados) || c.resultados.length === 0) throw Object.assign(new Error('A cotação não tem resultados para salvar.'), { status: 400 });
  if (JSON.stringify(c).length > 200_000) throw Object.assign(new Error('Cotação grande demais.'), { status: 413 });
  const melhor = c.resultados[0];
  const manuais = (Array.isArray(c.valores_manuais) ? c.valores_manuais : []).filter((m) => numero(m.valor_manual) > 0).slice(0, 20);
  const r = await db.query(
      `INSERT INTO cotacoes (usuario, cliente, pedido, observacao, cep, cidade, uf,
         peso_real, peso_taxado, valor_nf, volumes, m3, com_icms, regra_tonelada,
         melhor_transportadora, melhor_valor, melhor_prazo, resultados, sem_cotacao, versao_app,
         bling_pedido_id, transportadora_escolhida, valor_escolhido, bling_proposta_id, bling_nota_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25)
       RETURNING id, criado_em`,
      [
        usuario, texto(c.cliente, 120), texto(c.pedido, 40), texto(c.observacao, 500), texto(c.cep, 9), texto(c.cidade, 80), texto(c.uf, 2),
        numero(c.peso_real), numero(c.peso_taxado), numero(c.valor_nf), numero(c.volumes), numero(c.m3), !!c.com_icms, texto(c.regra_tonelada, 10),
        texto(melhor.transportadora, 80), numero(melhor.total), texto(melhor.prazo, 30), JSON.stringify(c.resultados), JSON.stringify(c.sem_cotacao || []),
        texto(c.versao_app, 20), numero(c.bling_pedido_id), texto(c.transportadora_escolhida, 80), numero(c.valor_escolhido),
        numero(c.bling_proposta_id), numero(c.bling_nota_id),
      ],
  );
  for (const m of manuais) await inserirManual(db, r.rows[0].id, m, c.resultados, usuario);
  return { ...r.rows[0], valores_manuais: manuais.length };
}

async function inserirManual(db, cotacaoId, m, resultados, usuario) {
  const transp = texto(m.transportadora, 80);
  if (!transp || !(numero(m.valor_manual) > 0)) throw Object.assign(new Error('Informe a transportadora e o valor.'), { status: 400 });
  // valor calculado pelo sistema para a mesma transportadora (nulo se o sistema não cotou)
  const calc = (resultados || []).find((x) => x.transportadora === transp);
  return (await db.query(
    `INSERT INTO cotacao_valores_manuais (cotacao_id, transportadora, valor_calculado, valor_manual, prazo_manual, referencia, motivo, observacao, usuario)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [cotacaoId, transp, calc ? numero(calc.total) : null, numero(m.valor_manual), texto(m.prazo_manual, 30),
     texto(m.referencia, 80), texto(m.motivo, 80), texto(m.observacao, 500), usuario])).rows[0];
}

async function adicionarManual(id, request, env, ctx, usuario) {
  let m; try { m = await request.json(); } catch { return json({ erro: 'Corpo da requisição inválido.' }, 400); }
  try {
    const r = await comBanco(env, ctx, async (db) => {
      const c = await db.query('SELECT resultados FROM cotacoes WHERE id = $1', [id]);
      if (!c.rows.length) return null;
      return inserirManual(db, id, m, c.rows[0].resultados, usuario);
    });
    return r ? json(r, 201) : json({ erro: 'Cotação não encontrada.' }, 404);
  } catch (e) { if (e.status === 400) return json({ erro: e.message }, 400); throw e; }
}

async function alterarManual(id, request, env, ctx) {
  if (request.method === 'DELETE') {
    await comBanco(env, ctx, (db) => db.query('DELETE FROM cotacao_valores_manuais WHERE id = $1', [id]));
    return json({ ok: true });
  }
  let m; try { m = await request.json(); } catch { return json({ erro: 'Corpo da requisição inválido.' }, 400); }
  const r = await comBanco(env, ctx, (db) => db.query(
    `UPDATE cotacao_valores_manuais SET motivo = $2, observacao = $3, referencia = COALESCE($4, referencia) WHERE id = $1 RETURNING *`,
    [id, texto(m.motivo, 80), texto(m.observacao, 500), texto(m.referencia, 80)]));
  return r.rows.length ? json(r.rows[0]) : json({ erro: 'Valor não encontrado.' }, 404);
}

// Divergências: cada valor manual com o contexto da cotação, e resumos por transportadora, UF, faixa de peso e motivo.
async function divergencias(url, env, ctx) {
  const params = [], cond = ['m.valor_calculado IS NOT NULL'];
  const de = url.searchParams.get('de'), ate = url.searchParams.get('ate'), tr = url.searchParams.get('transportadora');
  if (de) { params.push(de); cond.push(`c.criado_em >= $${params.length}::date`); }
  if (ate) { params.push(ate); cond.push(`c.criado_em < $${params.length}::date + 1`); }
  if (tr) { params.push(tr); cond.push(`m.transportadora = $${params.length}`); }
  const base = `
    SELECT m.*, c.criado_em AS cotado_em, c.cliente, c.pedido, c.cep, c.cidade, c.uf, c.peso_real, c.peso_taxado, c.valor_nf,
           c.volumes, c.com_icms, c.regra_tonelada, c.versao_app,
           (SELECT r->>'praca' FROM jsonb_array_elements(c.resultados) r WHERE r->>'transportadora' = m.transportadora LIMIT 1) AS praca,
           (SELECT string_agg((i->>'n') || COALESCE(' (' || NULLIF(i->>'d', '') || ')', '') || ': ' || (i->>'v'), ' | ')
              FROM jsonb_array_elements(c.resultados) r, jsonb_array_elements(COALESCE(r->'itens', '[]'::jsonb)) i
             WHERE r->>'transportadora' = m.transportadora) AS composicao,
           c.m3, c.volumes AS qtd_volumes,
           m.valor_manual - m.valor_calculado AS diferenca,
           ROUND((m.valor_manual - m.valor_calculado) / NULLIF(m.valor_calculado, 0) * 100, 2) AS diferenca_pct,
           CASE WHEN c.peso_real <= 50 THEN 'até 50 kg' WHEN c.peso_real <= 100 THEN '51 a 100 kg' WHEN c.peso_real <= 200 THEN '101 a 200 kg'
                WHEN c.peso_real <= 500 THEN '201 a 500 kg' ELSE 'acima de 500 kg' END AS faixa_peso
      FROM cotacao_valores_manuais m JOIN cotacoes c ON c.id = m.cotacao_id
     WHERE ${cond.join(' AND ')}`;
  const resumo = (grupo) => `
    SELECT ${grupo} AS grupo, COUNT(*) AS n, ROUND(AVG(diferenca), 2) AS media_dif, ROUND(AVG(diferenca_pct), 2) AS media_pct,
           ROUND(AVG(ABS(diferenca_pct)), 2) AS media_abs_pct, MIN(diferenca_pct) AS min_pct, MAX(diferenca_pct) AS max_pct,
           COUNT(*) FILTER (WHERE diferenca > 0.01) AS acima, COUNT(*) FILTER (WHERE diferenca < -0.01) AS abaixo
      FROM (${base}) d GROUP BY 1 ORDER BY 2 DESC, 1`;
  const r = await comBanco(env, ctx, (db) => Promise.all([
    db.query(base + ' ORDER BY m.criado_em DESC LIMIT 2000', params),
    db.query(resumo('transportadora'), params),
    db.query(resumo(`transportadora || ' · ' || uf`), params),
    db.query(resumo(`transportadora || ' · ' || faixa_peso`), params),
    db.query(resumo(`COALESCE(motivo, 'Sem motivo informado')`), params),
    db.query(`SELECT m.*, c.criado_em AS cotado_em, c.cidade, c.uf, c.peso_real, c.valor_nf FROM cotacao_valores_manuais m
                JOIN cotacoes c ON c.id = m.cotacao_id WHERE m.valor_calculado IS NULL ORDER BY m.criado_em DESC LIMIT 500`),
    // Cotação online (API) × tabela, gravadas juntas em cada cotação salva
    db.query(`SELECT c.id AS cotacao_id, c.criado_em, r->>'transportadora' AS transportadora, c.cidade, c.uf, c.cep, c.peso_real, c.peso_taxado, c.valor_nf,
                     r->>'praca_tabela' AS praca, (r->>'valor_tabela')::numeric AS tabela, c.com_icms, c.volumes, r->>'erro_online' AS erro_online, (r->>'valor_online')::numeric AS online,
                     r->>'cotacao_online' AS cotacao_online, r->>'prazo' AS prazo,
                     (r->>'valor_online')::numeric - (r->>'valor_tabela')::numeric AS diferenca,
                     ROUND(((r->>'valor_online')::numeric - (r->>'valor_tabela')::numeric) / NULLIF((r->>'valor_tabela')::numeric, 0) * 100, 2) AS diferenca_pct
                FROM cotacoes c CROSS JOIN LATERAL jsonb_array_elements(c.resultados) r
               WHERE r->>'valor_online' IS NOT NULL AND r->>'valor_tabela' IS NOT NULL
               ORDER BY c.criado_em DESC LIMIT 2000`),
    db.query(`SELECT r->>'transportadora' AS transportadora, COUNT(*) FILTER (WHERE r->>'fonte_valor' = 'online') AS online,
                     COUNT(*) FILTER (WHERE r->>'fonte_valor' = 'tabela') AS tabela
                FROM cotacoes c CROSS JOIN LATERAL jsonb_array_elements(c.resultados) r WHERE r ? 'fonte_valor' GROUP BY 1 ORDER BY 1`),
  ]));
  const bp = r[6].rows;
  const agrupar = (f) => Object.values(bp.reduce((a, x) => {
    const k = f(x); const g = a[k] || (a[k] = { grupo: k, n: 0, soma: 0, somaPct: 0, min: Infinity, max: -Infinity });
    g.n++; g.soma += +x.diferenca; g.somaPct += +x.diferenca_pct; g.min = Math.min(g.min, +x.diferenca_pct); g.max = Math.max(g.max, +x.diferenca_pct); return a;
  }, {})).map((g) => ({ grupo: g.grupo, n: g.n, media_dif: +(g.soma / g.n).toFixed(2), media_pct: +(g.somaPct / g.n).toFixed(2), min_pct: g.min, max_pct: g.max }))
    .sort((a, b) => b.n - a.n);
  return json({ linhas: r[0].rows, por_transportadora: r[1].rows, por_uf: r[2].rows, por_peso: r[3].rows, por_motivo: r[4].rows,
    sem_calculo: r[5].rows, motivos: MOTIVOS,
    online: { linhas: bp, por_transportadora: agrupar((x) => x.transportadora || '—'),
      por_uf: agrupar((x) => `${x.transportadora || '—'} · ${x.uf || '—'}`), por_praca: agrupar((x) => `${x.transportadora || '—'} · ${x.uf || '—'} · ${x.praca || '—'}`),
      fontes: r[7].rows } });
}

async function listarCotacoes(url, env, ctx) {
  const limite = Math.min(Math.max(parseInt(url.searchParams.get('limite') || '100', 10) || 100, 1), 500);
  const busca = (url.searchParams.get('busca') || '').trim();
  const params = [limite], cond = [];
  if (busca) {
    params.push(`%${busca}%`);
    // também pelo número do pedido, da proposta ou da NF ligados no Bling
    cond.push(`(c.cidade ILIKE $2 OR c.cliente ILIKE $2 OR c.pedido ILIKE $2 OR c.usuario ILIKE $2
              OR c.melhor_transportadora ILIKE $2 OR c.cep ILIKE $2
              OR c.resultados::text ILIKE '%"cotacao_online": "' || trim(both '%' from $2) || '"%'
              OR EXISTS (SELECT 1 FROM json_array_elements(COALESCE((${DOCS_DA_COT}), '[]'::json)) e WHERE e->>'numero' ILIKE $2))`);
  }
  if (url.searchParams.get('manual') === '1') cond.push('EXISTS (SELECT 1 FROM cotacao_valores_manuais m WHERE m.cotacao_id = c.id)');
  const filtro = cond.length ? 'WHERE ' + cond.join(' AND ') : '';
  const r = await comBanco(env, ctx, (db) =>
    db.query(
      `SELECT c.id, c.criado_em, c.usuario, c.cliente, c.pedido, c.cep, c.cidade, c.uf, c.peso_real, c.peso_taxado,
              c.valor_nf, c.volumes, c.com_icms, c.melhor_transportadora, c.melhor_valor, c.melhor_prazo,
              c.transportadora_escolhida, c.valor_escolhido, c.bling_pedido_id, c.bling_proposta_id, c.bling_nota_id,
              (${DOCS_DA_COT}) AS documentos,
              -- nº da cotação online de cada transportadora (Braspress, SSW…): { transportadora: nº }
              (SELECT jsonb_object_agg(r->>'transportadora', r->>'cotacao_online')
                 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c.resultados) = 'array' THEN c.resultados ELSE '[]'::jsonb END) r
                WHERE r->>'fonte_valor' = 'online' AND COALESCE(r->>'cotacao_online', '') <> '') AS cotacoes_online,
              (SELECT json_agg(json_build_object('transportadora', m.transportadora, 'valor_manual', m.valor_manual,
                        'valor_calculado', m.valor_calculado) ORDER BY m.id)
                 FROM cotacao_valores_manuais m WHERE m.cotacao_id = c.id) AS manuais
         FROM cotacoes c ${filtro}
        ORDER BY c.criado_em DESC
        LIMIT $1`,
      params,
    ),
  );
  return json({ cotacoes: r.rows });
}

// ---------- Bling ----------
async function blingStatus(env, ctx) {
  if (!blingConfigurado(env)) return json({ configurado: false, conectado: false });
  const [r, s] = await comBanco(env, ctx, (db) => Promise.all([
    db.query('SELECT expira_em, conectado_por, atualizado_em FROM bling_tokens WHERE id = 1'),
    db.query('SELECT recurso, ultima_execucao, ultimo_completo, mensagem FROM bling_sync_recurso ORDER BY recurso'),
  ]));
  const ult = s.rows.reduce((a, x) => (!a || new Date(x.ultima_execucao) > new Date(a) ? x.ultima_execucao : a), null);
  return json({ configurado: true, conectado: r.rows.length > 0, ...(r.rows[0] || {}),
    sync: s.rows.length ? { ultima_execucao: ult, mensagem: s.rows.map((x) => x.mensagem).join(' · '), recursos: s.rows } : null });
}

async function blingConectar(env, ctx) {
  if (!blingConfigurado(env)) return json({ erro: 'Faltam os secrets BLING_CLIENT_ID e BLING_CLIENT_SECRET no Cloudflare.' }, 400);
  const state = crypto.randomUUID();
  await comBanco(env, ctx, async (db) => {
    await db.query(`DELETE FROM bling_oauth_state WHERE criado_em < now() - interval '1 hour'`);
    await db.query('INSERT INTO bling_oauth_state (state) VALUES ($1)', [state]);
  });
  const u = new URL(BLING.authorizeUrl);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('client_id', env.BLING_CLIENT_ID);
  u.searchParams.set('state', state);
  return Response.redirect(u.toString(), 302);
}

async function blingCallback(url, env, ctx, usuario) {
  const volta = (q) => Response.redirect(`${url.origin}/?${q}`, 302);
  const code = url.searchParams.get('code'), state = url.searchParams.get('state');
  if (!code || !state) return volta('bling=erro&msg=' + encodeURIComponent('O Bling não devolveu a autorização.'));
  try {
    await comBanco(env, ctx, async (db) => {
      const s = await db.query(`DELETE FROM bling_oauth_state WHERE state = $1 AND criado_em > now() - interval '1 hour' RETURNING state`, [state]);
      if (!s.rows.length) throw new BlingErro('Pedido de autorização expirado ou inválido. Tente conectar de novo.', 400);
      const t = await pedirToken(env, { grant_type: 'authorization_code', code });
      await salvarTokens(db, t, usuario);
    });
    return volta('bling=ok');
  } catch (e) {
    console.error('Bling callback', e);
    return volta('bling=erro&msg=' + encodeURIComponent(e.message || 'Falha ao conectar.'));
  }
}

// Busca pelo número: pedido de venda e, se não houver, proposta comercial.
async function blingPedido(url, env, ctx, usuario) {
  if (!blingConfigurado(env)) return json({ erro: 'Integração com o Bling não configurada.', codigo: 'nao_configurado' }, 400);
  const numero = url.searchParams.get('numero');
  const doc = await comBanco(env, ctx, async (db) => {
    const token = await tokenValido(env, db);
    let tipo = 'pedido', p;
    try {
      p = await buscarPedido(token, numero);
    } catch (e) {
      if (e.codigo !== 'nao_encontrado') throw e;
      p = await buscarProposta(db, token, numero);
      tipo = 'proposta';
      if (!p) { p = await buscarNota(db, token, numero); tipo = 'nota'; }
      if (!p) throw new BlingErro(`Nº ${String(numero).replace(/\D/g, '')} não encontrado no Bling como pedido de venda, proposta comercial ou nota fiscal de saída.`, 404, 'nao_encontrado');
    }
    const { _bruto, ...n } = p;
    if (tipo === 'pedido') await gravarPedidos(db, [{ n, bruto: _bruto }], usuario);
    else if (tipo === 'proposta') await gravarPropostas(db, [{ n, bruto: _bruto }], usuario);
    else {
      await gravarNotas(db, [{ n, bruto: _bruto }], usuario);
      // nas notas, o peso e o valor vêm com outros nomes
      Object.assign(n, { valorProdutos: n.valorNota, freteAtual: n.valorFrete });
    }
    const tabela = { pedido: 'pedido_itens', proposta: 'proposta_itens', nota: 'nota_itens' }[tipo];
    // produtos dos itens que ainda não foram importados (para o peso pelos itens)
    try { await completarProdutos(db, token, (n.itens || []).map((i) => i.produto_id)); } catch { /* peso pelos itens é opcional */ }
    const w = (await db.query(PESO_DOC(tabela, '$1'), [n.id])).rows[0] || {};
    return { ...n, tipo, pesoItens: +w.peso_calculado || null, itensSemPeso: +w.itens_sem_peso || 0,
      cotacoes: await cotacoesDoDocumento(db, tipo, n.id) };
  });
  return json(doc);
}

async function blingSincronizar(env, ctx) {
  if (!blingConfigurado(env)) return json({ erro: 'Integração com o Bling não configurada.' }, 400);
  const r = await comBanco(env, ctx, (db) => sincronizarTudo(env, db));
  return json(r);
}

async function blingPedidos(url, env, ctx) {
  const limite = Math.min(Math.max(parseInt(url.searchParams.get('limite') || '200', 10) || 200, 1), 500);
  const busca = (url.searchParams.get('busca') || '').trim();
  const filtro = url.searchParams.get('filtro') || '';
  const cond = [], params = [limite];
  if (busca) { params.push(`%${busca}%`); cond.push(`(p.numero ILIKE $${params.length} OR p.cliente ILIKE $${params.length} OR p.cidade ILIKE $${params.length} OR p.cep ILIKE $${params.length} OR p.documento ILIKE $${params.length})`); }
  if (filtro === 'sem_cotacao') cond.push('c.id IS NULL');
  if (filtro === 'sem_frete') cond.push('COALESCE(p.frete_bling, 0) = 0');
  if (filtro === 'acima') cond.push('p.frete_bling > 0 AND c.id IS NOT NULL AND p.frete_bling > COALESCE(c.valor_escolhido, c.melhor_valor) + 0.01');
  const canal = url.searchParams.get('canal') || '';
  if (canal === 'direta') cond.push(`COALESCE(p.canal, 'Venda direta') = 'Venda direta'`);
  else if (canal === 'marketplace') cond.push(`COALESCE(p.canal, 'Venda direta') <> 'Venda direta'`);
  else if (canal) { params.push(canal); cond.push(`p.canal = $${params.length}`); }
  const r = await comBanco(env, ctx, (db) => db.query(
    `SELECT p.id, p.numero, p.data, p.situacao_id, s.nome AS situacao, p.cliente, p.documento, p.cep, p.cidade, p.uf, p.origem_cep,
            p.peso_bruto, p.volumes, p.valor_produtos, COALESCE((p.dados->'tributacao'->>'totalIPI')::numeric, (p.dados->>'totalIPI')::numeric, 0) AS valor_ipi, p.valor_total, p.frete_bling, p.frete_por_conta, p.transportadora_bling,
            p.importado_em, p.importado_por, p.atualizado_em, p.canal, p.numero_loja, p.custo_frete_marketplace, p.nota_fiscal_id,
            pw.peso_calculado, pw.itens_sem_peso, pw.n_itens,
            c.id AS cotacao_id, c.criado_em AS cotado_em, c.melhor_transportadora, c.melhor_valor, c.melhor_prazo,
            c.transportadora_escolhida, c.valor_escolhido, c.usuario AS cotado_por, c.n_cotacoes
       FROM pedidos_bling p
       LEFT JOIN bling_situacoes s ON s.id = p.situacao_id
       LEFT JOIN LATERAL (${ULTIMA_COT('pedido', 'p.id')}) c ON true
       LEFT JOIN LATERAL (${PESO_DOC('pedido_itens', 'p.id')}) pw ON true
      ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''}
      ORDER BY p.data DESC NULLS LAST, p.id DESC
      LIMIT $1`, params));
  return json({ pedidos: r.rows });
}

// Peso calculado de um documento pelos itens (peso do produto ou soma dos componentes do kit).
const PESO_DOC = (tabela, docId) => `
  SELECT ROUND(SUM(i.quantidade * COALESCE(pp.peso_unitario, 0)), 3) AS peso_calculado,
         COUNT(*) FILTER (WHERE COALESCE(pp.peso_unitario, 0) = 0) AS itens_sem_peso, COUNT(*) AS n_itens
    FROM ${tabela} i
    LEFT JOIN produtos_bling pr ON pr.id = i.produto_id OR (i.produto_id IS NULL AND pr.codigo = i.codigo)
    LEFT JOIN produtos_peso pp ON pp.id = pr.id
   WHERE i.doc_id = ${docId}`;

const parametrosLista = (url, colunasBusca) => {
  const limite = Math.min(Math.max(parseInt(url.searchParams.get('limite') || '300', 10) || 300, 1), 500);
  const busca = (url.searchParams.get('busca') || '').trim();
  const params = [limite], cond = [];
  if (busca) { params.push(`%${busca}%`); cond.push('(' + colunasBusca.map((c) => `${c} ILIKE $2`).join(' OR ') + ')'); }
  return { params, cond, filtro: url.searchParams.get('filtro') || '' };
};

async function blingPropostas(url, env, ctx) {
  const { params, cond, filtro } = parametrosLista(url, ['p.numero', 'p.cliente', 'p.cidade', 'p.cep', 'p.documento']);
  if (filtro === 'sem_cotacao') cond.push('c.id IS NULL');
  const r = await comBanco(env, ctx, (db) => db.query(
    `SELECT p.id, p.numero, p.data, p.situacao, p.cliente, p.documento, p.cep, p.cidade, p.uf, p.origem_cep,
            p.valor_produtos, COALESCE((p.dados->'tributacao'->>'totalIPI')::numeric, (p.dados->>'totalIPI')::numeric, 0) AS valor_ipi, p.valor_total, p.frete, p.atualizado_em, pw.peso_calculado, pw.itens_sem_peso, pw.n_itens,
            c.id AS cotacao_id, c.criado_em AS cotado_em, c.melhor_transportadora, c.melhor_valor, c.transportadora_escolhida, c.valor_escolhido,
            c.usuario AS cotado_por, c.n_cotacoes
       FROM propostas_bling p
       LEFT JOIN LATERAL (${ULTIMA_COT('proposta', 'p.id')}) c ON true
       LEFT JOIN LATERAL (${PESO_DOC('proposta_itens', 'p.id')}) pw ON true
      ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''}
      ORDER BY p.data DESC NULLS LAST, p.id DESC LIMIT $1`, params));
  return json({ propostas: r.rows });
}

async function blingNotas(url, env, ctx) {
  const { params, cond, filtro } = parametrosLista(url, ['n.numero', 'n.cliente', 'n.cidade', 'n.cep', 'n.documento', 'n.transportadora', 'n.chave']);
  if (filtro === 'sem_pedido') cond.push('pd.id IS NULL');
  if (filtro === 'autorizadas') cond.push('n.situacao IN (5, 6, 7)');
  if (filtro === 'sem_cotacao') cond.push('c.id IS NULL');
  const r = await comBanco(env, ctx, (db) => db.query(
    `SELECT n.id, n.numero, n.serie, n.data_emissao, n.situacao, n.chave, n.cliente, n.documento, n.cep, n.cidade, n.uf,
            n.valor_nota, n.valor_frete, n.frete_por_conta, n.transportadora, n.volumes, n.peso_bruto, n.peso_liquido,
            pd.id AS pedido_id, pd.numero AS pedido_numero, pd.canal, pw.peso_calculado, pw.itens_sem_peso, pw.n_itens,
            c.id AS cotacao_id, c.criado_em AS cotado_em, c.melhor_transportadora, c.melhor_valor, c.transportadora_escolhida,
            c.valor_escolhido, c.usuario AS cotado_por, c.n_cotacoes
       FROM notas_bling n
       LEFT JOIN LATERAL (SELECT * FROM pedidos_bling pv WHERE pv.nota_fiscal_id = n.id ORDER BY pv.id DESC LIMIT 1) pd ON true
       LEFT JOIN LATERAL (${ULTIMA_COT('nota', 'n.id')}) c ON true
       LEFT JOIN LATERAL (${PESO_DOC('nota_itens', 'n.id')}) pw ON true
      ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''}
      ORDER BY n.data_emissao DESC NULLS LAST, n.id DESC LIMIT $1`, params));
  return json({ notas: r.rows });
}

async function blingProdutos(url, env, ctx) {
  const { params, cond, filtro } = parametrosLista(url, ['p.codigo', 'p.nome']);
  if (filtro === 'sem_peso') cond.push('COALESCE(pp.peso_unitario, 0) = 0');
  if (filtro === 'kits') cond.push('EXISTS (SELECT 1 FROM produtos_estrutura e WHERE e.produto_id = p.id)');
  const r = await comBanco(env, ctx, (db) => db.query(
    `SELECT p.id, p.codigo, p.nome, p.tipo, p.formato, p.situacao, p.unidade, p.preco, p.peso_liquido, p.peso_bruto,
            p.largura, p.altura, p.profundidade, p.unidade_medida, pp.peso_unitario, pp.origem_peso,
            (SELECT COUNT(*) FROM produtos_estrutura e WHERE e.produto_id = p.id) AS n_componentes
       FROM produtos_bling p LEFT JOIN produtos_peso pp ON pp.id = p.id
      ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''}
      ORDER BY p.nome LIMIT $1`, params));
  return json({ produtos: r.rows });
}

// Itens de um documento com o peso de cada um e os componentes dos kits (base da análise de custo por item).
async function blingItens(url, env, ctx) {
  const tabelas = { pedido: 'pedido_itens', proposta: 'proposta_itens', nota: 'nota_itens', produto: null };
  const tipo = url.searchParams.get('tipo'), id = parseInt(url.searchParams.get('id') || '', 10);
  if (!(tipo in tabelas) || !id) return json({ erro: 'Parâmetros inválidos.' }, 400);
  const r = await comBanco(env, ctx, (db) => db.query(
    tipo === 'produto'
      ? `SELECT 1 AS seq, p.id AS produto_id, p.codigo, p.nome AS descricao, p.unidade, 1 AS quantidade, p.preco AS valor,
                p.preco AS valor_total, p.id AS pid, p.nome, p.peso_bruto, pp.peso_unitario, pp.origem_peso
           FROM produtos_bling p LEFT JOIN produtos_peso pp ON pp.id = p.id WHERE p.id = $1`
      : `SELECT i.seq, i.produto_id, i.codigo, i.descricao, i.unidade, i.quantidade, i.valor, i.valor_total,
                pr.id AS pid, pr.nome, pr.peso_bruto, pp.peso_unitario, pp.origem_peso
           FROM ${tabelas[tipo]} i
           LEFT JOIN produtos_bling pr ON pr.id = i.produto_id OR (i.produto_id IS NULL AND pr.codigo = i.codigo)
           LEFT JOIN produtos_peso pp ON pp.id = pr.id
          WHERE i.doc_id = $1 ORDER BY i.seq`, [id]).then(async (itens) => {
      const pids = [...new Set(itens.rows.map((x) => x.pid).filter(Boolean))];
      const comp = pids.length ? (await db.query(
        `SELECT e.produto_id, e.componente_id, e.quantidade, c.codigo, c.nome, c.unidade, c.preco, c.peso_bruto
           FROM produtos_estrutura e LEFT JOIN produtos_bling c ON c.id = e.componente_id
          WHERE e.produto_id = ANY($1::bigint[]) ORDER BY e.produto_id, c.nome`, [pids])).rows : [];
      return itens.rows.map((i) => ({ ...i, componentes: comp.filter((c) => String(c.produto_id) === String(i.pid)) }));
    }));
  const cotacoes = tipo === 'produto' ? [] : await comBanco(env, ctx, (db) => cotacoesDoDocumento(db, tipo, id));
  return json({ itens: r, cotacoes });
}

async function obterCotacao(id, env, ctx) {
  const [r, m] = await comBanco(env, ctx, (db) => Promise.all([
    db.query(`SELECT c.*, (${DOCS_DA_COT}) AS documentos FROM cotacoes c WHERE c.id = $1`, [id]),
    db.query('SELECT * FROM cotacao_valores_manuais WHERE cotacao_id = $1 ORDER BY id', [id])]));
  if (!r.rows.length) return json({ erro: 'Cotação não encontrada.' }, 404);
  return json({ ...r.rows[0], valores_manuais: m.rows, motivos: MOTIVOS });
}

// Tarefa agendada (wrangler.jsonc → triggers.crons, a cada 5 min): importa os pedidos do Bling
// (o que também renova o token) e mantém o banco ativo.
async function tarefaAgendada(env, ctx) {
  await comBanco(env, ctx, async (db) => {
    await db.query('SELECT 1');
    if (!blingConfigurado(env)) return;
    const conectado = (await db.query('SELECT 1 FROM bling_tokens WHERE id = 1')).rows.length > 0;
    if (!conectado) return;
    try {
      const r = await sincronizarTudo(env, db);
      console.log('Bling: sincronização –', r.mensagem, `(${r.chamadas} chamadas)`);
    } catch (e) {
      console.error('Bling: falha na sincronização –', e.message);
    }
  });
}

// Usuário e permissões ficam 30 s em memória (por instância), para não consultar o banco a cada chamada.
const cacheUsuarios = new Map();
async function usuarioEmCache(env, ctx, email) {
  const k = String(email || '').toLowerCase(), c = cacheUsuarios.get(k);
  if (c && Date.now() - c.em < 30e3) return c.u;
  const u = await comBanco(env, ctx, (db) => carregarUsuario(db, k));
  cacheUsuarios.set(k, { u, em: Date.now() });
  return u;
}

export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(tarefaAgendada(env, ctx));
  },

  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

    try {
      // quem é e o que pode: login do Cloudflare Access + cadastro de usuários e perfis (src/acesso.js)
      const email = await emailDaRequisicao(request, env);
      const eu = await usuarioEmCache(env, ctx, email);
      const usuario = eu.email;
      const precisa = permissaoDaRota(url.pathname, request.method);
      if (precisa) exigir(eu, ...[].concat(precisa));
      if (url.pathname === '/api/eu' && request.method === 'GET') {
        ctx.waitUntil(comBanco(env, ctx, (db) => registrarAcesso(db, usuario)).catch(() => {}));
        return json({ usuario, nome: eu.nome, perfil: eu.perfil, permissoes: eu.permissoes, vendedor: eu.vendedor_id ? { id: +eu.vendedor_id, nome: eu.vendedor_nome } : null });
      }
      // administração de usuários e perfis
      if (url.pathname.startsWith('/api/admin/')) {
        const corpo = async () => { try { return await request.json(); } catch { throw new AcessoErro('Corpo da requisição inválido.', 400, 'dados'); } };
        const r = await comBanco(env, ctx, async (db) => {
          if (url.pathname === '/api/admin/usuarios' && request.method === 'POST') await salvarUsuario(db, await corpo(), usuario);
          else if (url.pathname === '/api/admin/usuarios' && request.method === 'DELETE') await excluirUsuario(db, url.searchParams.get('email'), usuario);
          else if (url.pathname === '/api/admin/perfis' && request.method === 'POST') await salvarPerfil(db, await corpo(), usuario);
          else if (/^\/api\/admin\/perfis\/\d+$/.test(url.pathname) && request.method === 'DELETE') await excluirPerfil(db, url.pathname.split('/').pop());
          else if (!(url.pathname === '/api/admin/acesso' && request.method === 'GET')) return null;
          return listarAcesso(db);
        });
        if (!r) return json({ erro: 'Rota não encontrada.' }, 404);
        if (request.method !== 'GET') cacheUsuarios.clear();
        return json(r);
      }
      if (url.pathname === '/api/cotacoes' && request.method === 'POST') return await salvarCotacao(request, env, ctx, usuario);
      if (url.pathname === '/api/cotacoes' && request.method === 'GET') return await listarCotacoes(url, env, ctx);
      if (url.pathname === '/api/bling/status') return await blingStatus(env, ctx);
      if (url.pathname === '/api/bling/conectar') return await blingConectar(env, ctx);
      if (url.pathname === '/api/bling/callback') return await blingCallback(url, env, ctx, usuario);
      if (url.pathname === '/api/bling/cadeia/lista') {
        const f = Object.fromEntries(url.searchParams);
        return json(await comBanco(env, ctx, (db) => listaCadeia(db, f)));
      }
      if (url.pathname === '/api/bling/cadeia') {
        if (!blingConfigurado(env)) return json({ erro: 'Integração com o Bling não configurada.' }, 400);
        const q = (k) => (url.searchParams.get(k) || '').trim();
        if (!q('proposta') && !q('pedido') && !q('nota')) return json({ erro: 'Informe ao menos um número (proposta, pedido ou nota).' }, 400);
        return json(await comBanco(env, ctx, (db) => rastrear(env, db, { proposta: q('proposta'), pedido: q('pedido'), nota: q('nota') })));
      }
      if (url.pathname === '/api/bling/pedido') return await blingPedido(url, env, ctx, usuario);
      if (url.pathname === '/api/bling/pedidos' && request.method === 'GET') return await blingPedidos(url, env, ctx);
      if (url.pathname === '/api/bling/sincronizar' && request.method === 'POST') return await blingSincronizar(env, ctx);
      if (url.pathname === '/api/bling/propostas') return await blingPropostas(url, env, ctx);
      if (url.pathname === '/api/bling/notas') return await blingNotas(url, env, ctx);
      if (url.pathname === '/api/bling/produtos') return await blingProdutos(url, env, ctx);
      if (url.pathname === '/api/bling/itens') return await blingItens(url, env, ctx);
      const m = url.pathname.match(/^\/api\/cotacoes\/(\d+)$/);
      if (m && request.method === 'GET') return await obterCotacao(m[1], env, ctx);
      const mm = url.pathname.match(/^\/api\/cotacoes\/(\d+)\/manual$/);
      if (mm && request.method === 'POST') return await adicionarManual(mm[1], request, env, ctx, usuario);
      const mv = url.pathname.match(/^\/api\/manuais\/(\d+)$/);
      if (mv && (request.method === 'DELETE' || request.method === 'PATCH')) return await alterarManual(mv[1], request, env, ctx);
      if (url.pathname === '/api/divergencias' && request.method === 'GET') return await divergencias(url, env, ctx);
      // cotação online nas transportadoras (src/online.js e src/apis/)
      const corpoJson = async () => { try { return await request.json(); } catch { throw Object.assign(new Error('Corpo da requisição inválido.'), { status: 400 }); } };
      if (url.pathname === '/api/online/cotar' && request.method === 'POST') {
        const d = await corpoJson();
        return json(await comBanco(env, ctx, (db) => cotarOnline(env, db, d, usuario)));
      }
      if (url.pathname === '/api/online/credenciais') {
        await comBanco(env, ctx, async (db) => {
          if (request.method === 'POST') { const d = await corpoJson(); await salvarCredencial(env, db, String(d.tipo || ''), d.dados || {}, d.original, usuario); }
          if (request.method === 'DELETE') await excluirCredencial(env, db, url.searchParams.get('tipo'), url.searchParams.get('chave'), usuario);
        });
        return json(await comBanco(env, ctx, (db) => listarCredenciais(env, db)));
      }
      if (url.pathname === '/api/online/status') return json(await comBanco(env, ctx, (db) => statusIntegracoes(env, db)));
      if (url.pathname === '/api/online/ativar' && request.method === 'POST') {
        const d = await corpoJson();
        await comBanco(env, ctx, (db) => ativarIntegracao(env, db, String(d.id || ''), d.ativa, usuario));
        return json({ ok: true });
      }
      if (url.pathname === '/api/online/testar' && request.method === 'POST') {
        const d = await corpoJson();
        return json(await comBanco(env, ctx, (db) => testarIntegracao(env, db, String(d.id || ''), usuario)));
      }
      // resultado das vendas em marketplace (src/marketplace.js)
      if (url.pathname === '/api/marketplace/vendedores') return json({ vendedores: await comBanco(env, ctx, (db) => vendedores(env, db)) });
      if (url.pathname === '/api/marketplace') {
        const q = url.searchParams;
        return json(await comBanco(env, ctx, (db) => analisarMarketplace(db, { de: q.get('de'), ate: q.get('ate'), canal: q.get('canal'), descontarIpi: q.get('ipi') === '1', base: q.get('base'), nf: q.get('nf'), vendedor: q.get('vendedor') })));
      }
      if (url.pathname === '/api/marketplace/fixos') {
        if (request.method === 'POST') { const d = await corpoJson(); await comBanco(env, ctx, (db) => salvarFixos(db, d.fixos, usuario)); }
        return json(await comBanco(env, ctx, async (db) => ({ fixos: await lerFixos(db), sugestoes: await sugestoesFixos(db) })));
      }
      if (url.pathname === '/api/config') {
        if (request.method === 'POST') { const d = await corpoJson(); await comBanco(env, ctx, (db) => salvarConfiguracao(db, d, usuario)); }
        return json(await comBanco(env, ctx, (db) => configuracao(env, db)));
      }
      // cadastro de transportadoras (acréscimo no frete da proposta e transportador no Bling)
      if (url.pathname === '/api/transportadoras/cadastro') {
        if (request.method === 'POST') { const d = await corpoJson(); return json({ cadastro: await comBanco(env, ctx, (db) => salvarCadastro(db, d.cadastro, usuario)) }); }
        return json({ cadastro: await comBanco(env, ctx, (db) => listarCadastro(db)) });
      }
      if (url.pathname === '/api/transportadoras/contatos-bling') {
        return json({ contatos: await comBanco(env, ctx, (db) => buscarContatosBling(env, db, url.searchParams.get('q'))) });
      }
      // envio da cotação para a proposta comercial no Bling (src/propostaBling.js)
      if (url.pathname === '/api/bling/envio-config') {
        if (request.method === 'POST') { const d = await corpoJson(); return json(await comBanco(env, ctx, (db) => salvarConfigEnvio(db, d, usuario))); }
        return json(await comBanco(env, ctx, (db) => configEnvio(db)));
      }
      if (url.pathname === '/api/bling/proposta/previa' && request.method === 'POST') {
        const d = await corpoJson();
        return json(await comBanco(env, ctx, (db) => previaEnvio(env, db, +d.cotacao_id)));
      }
      if (url.pathname === '/api/bling/proposta/enviar' && request.method === 'POST') {
        const d = await corpoJson();
        return json(await comBanco(env, ctx, (db) => enviarProposta(env, db, +d.cotacao_id, usuario)));
      }
      if (url.pathname === '/api/config/impressao') {
        if (request.method === 'POST') { const d = await corpoJson(); return json(await comBanco(env, ctx, (db) => PA.salvarImpressao(db, d, usuario))); }
        return json(await comBanco(env, ctx, (db) => PA.lerImpressao(db)));
      }
      // acréscimo no frete: % padrão e % por cliente (src/acrescimo.js)
      if (url.pathname === '/api/acrescimo') {
        if (request.method === 'POST') { const d = await corpoJson(); return json(await comBanco(env, ctx, (db) => AC.salvarPadrao(db, d.pct_padrao, usuario))); }
        return json(await comBanco(env, ctx, (db) => AC.lerAcrescimo(db)));
      }
      if (url.pathname === '/api/acrescimo/cliente') {
        if (request.method === 'POST') { const d = await corpoJson(); return json(await comBanco(env, ctx, (db) => AC.salvarCliente(db, d, usuario))); }
        if (request.method === 'DELETE') return json(await comBanco(env, ctx, (db) => AC.removerCliente(db, url.searchParams.get('contato_id'))));
        return json(await comBanco(env, ctx, (db) => AC.pctDoCliente(db, url.searchParams.get('contato_id'))));
      }
      // propostas montadas aqui e gravadas no Bling (src/propostaApp.js)
      if (url.pathname.startsWith('/api/propostas-app')) {
        const q = url.searchParams;
        const m = url.pathname.match(/^\/api\/propostas-app\/(\d+)(?:\/(\w+))?$/);
        if (url.pathname === '/api/propostas-app' && request.method === 'GET')
          return json({ propostas: await comBanco(env, ctx, (db) => PA.listar(db, { busca: q.get('busca'), de: q.get('de'), ate: q.get('ate'), estado: q.get('estado') })) });
        if (url.pathname === '/api/propostas-app' && request.method === 'POST') { const d = await corpoJson(); return json(await comBanco(env, ctx, (db) => PA.salvar(db, d, usuario))); }
        if (url.pathname === '/api/propostas-app/produtos') return json({ produtos: await comBanco(env, ctx, (db) => PA.buscarProdutos(db, q.get('q'))) });
        if (url.pathname === '/api/propostas-app/clientes') return json({ clientes: await comBanco(env, ctx, (db) => PA.buscarClientes(env, db, q.get('q'))) });
        if (url.pathname === '/api/propostas-app/cnpj') return json(await dadosCnpj(q.get('c')));
        if (url.pathname === '/api/propostas-app/cliente-novo' && request.method === 'POST') { const d = await corpoJson(); return json(await comBanco(env, ctx, (db) => criarCliente(env, db, d, usuario)), 201); }
        if (url.pathname === '/api/propostas-app/vendedores') return json({ vendedores: await comBanco(env, ctx, (db) => vendedores(env, db)) });
        if (url.pathname === '/api/propostas-app/formas-pagamento') return json({ formas: await comBanco(env, ctx, (db) => formasPagamento(env, db)) });
        if (url.pathname === '/api/propostas-app/impressao') return json(await comBanco(env, ctx, (db) => PA.lerImpressao(db)));
        if (url.pathname === '/api/propostas-app/transportadoras') return json({ transportadoras: await comBanco(env, ctx, (db) => PA.transportadorasCadastro(db)) });
        if (url.pathname === '/api/propostas-app/cliente') return json(await comBanco(env, ctx, (db) => PA.dadosCliente(env, db, q.get('id'))));
        if (url.pathname === '/api/propostas-app/produtos-info') return json({ produtos: await comBanco(env, ctx, (db) => PA.infoProdutos(db, q.get('ids'))) });
        if (m && m[2] === 'cotacoes') return json({ cotacoes: await comBanco(env, ctx, (db) => PA.cotacoesDaProposta(db, +m[1])) });
        if (m && m[2] === 'cotacao' && request.method === 'POST') {
          const d = await corpoJson();
          return json(await comBanco(env, ctx, async (db) => {
            const p = await PA.obter(db, +m[1]);
            const r = await gravarCotacao(db, { ...d, cliente: p.cliente, pedido: p.bling_numero ? 'proposta ' + p.bling_numero : 'proposta ' + p.id + ' (aqui)', valores_manuais: [] }, usuario);
            await db.query('UPDATE cotacoes SET proposta_app_id = $2, bling_proposta_id = $3 WHERE id = $1', [r.id, p.id, p.bling_id || null]);
            return r;
          }), 201);
        }
        if (url.pathname === '/api/propostas-app/abrir' && request.method === 'POST') { const d = await corpoJson(); return json(await comBanco(env, ctx, (db) => PA.abrirDoBling(env, db, d.numero, usuario))); }
        if (m && !m[2] && request.method === 'GET') return json(await comBanco(env, ctx, (db) => PA.obter(db, +m[1])));
        if (m && !m[2] && request.method === 'DELETE') return json(await comBanco(env, ctx, (db) => PA.excluirRascunho(db, +m[1])));
        if (m && m[2] === 'previa') return json(await comBanco(env, ctx, (db) => PA.previa(env, db, +m[1])));
        if (m && m[2] === 'enviar' && request.method === 'POST') return json(await comBanco(env, ctx, (db) => PA.enviar(env, db, +m[1], usuario)));
        if (m && m[2] === 'verificarpedido') return json(await comBanco(env, ctx, (db) => PED.verificarPedido(env, db, +m[1], usuario)));
        if (m && m[2] === 'pedidoprevia') return json(await comBanco(env, ctx, (db) => PED.previaPedido(env, db, +m[1])));
        if (m && m[2] === 'pedido' && request.method === 'POST') return json(await comBanco(env, ctx, (db) => PED.gerarPedido(env, db, +m[1], usuario)));
        if (m && m[2] === 'trazer' && request.method === 'POST') return json(await comBanco(env, ctx, (db) => PA.trazerDoBling(env, db, +m[1], usuario)));
        return json({ erro: 'Rota não encontrada.' }, 404);
      }
      if (url.pathname === '/api/motivos') return json({ motivos: MOTIVOS });
      return json({ erro: 'Rota não encontrada.' }, 404);
    } catch (e) {
      if (e instanceof AcessoErro) return json({ erro: e.message, codigo: e.codigo }, e.status);
      if (e instanceof BlingErro) return json({ erro: e.message, codigo: e.codigo }, e.status);
      if (e.status >= 400 && e.status < 500) return json({ erro: e.message, ...(e.codigo ? { codigo: e.codigo } : {}), ...(e.contato ? { contato: e.contato } : {}) }, e.status);
      console.error('Erro na API', url.pathname, e);
      return json({ erro: 'Erro ao acessar o banco de dados.', detalhe: String(e && e.message || e) }, 500);
    }
  },
};
