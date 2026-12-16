// Acréscimo sobre o frete cobrado do cliente (15/12/2026).
//
// Regra: vale sempre o percentual padrão (parâmetro). Se o cliente estiver na relação de clientes com
// percentual diferenciado, vale o percentual dele — inclusive 0%, quando o valor cobrado fica igual ao original.
// Substitui o acréscimo por transportadora (coluna antiga transportadoras_cadastro.acrescimo_pct, não usada mais).
// O cliente é identificado pelo código do contato no Bling.
export const SCHEMA_ACRESCIMO = `
CREATE TABLE IF NOT EXISTS clientes_acrescimo (
  contato_id     BIGINT PRIMARY KEY,
  cliente        TEXT,
  documento      TEXT,
  pct            NUMERIC(7,3) NOT NULL,
  atualizado_em  TIMESTAMPTZ NOT NULL DEFAULT now(),
  atualizado_por TEXT
);
`;

const r2 = (v) => Math.round(((+v || 0) + Number.EPSILON) * 100) / 100;
const erro = (msg, status = 400) => Object.assign(new Error(msg), { status });
export const aplicarAcrescimo = (valor, pct) => r2((+valor || 0) * (1 + (+pct || 0) / 100));

function lerPct(v, rotulo) {
  if (v === '' || v == null) throw erro(`Informe o percentual ${rotulo}.`);
  const n = +String(v).trim().replace('%', '').replace(',', '.');
  if (!(n >= 0 && n <= 500)) throw erro(`Percentual ${rotulo} inválido: informe um número entre 0 e 500.`);
  return Math.round(n * 1000) / 1000;
}

// Percentual padrão. Na primeira leitura (sem parâmetro gravado), parte do acréscimo mais usado no cadastro
// antigo de transportadoras, para não mudar o frete cobrado de uma hora para outra.
export async function pctPadrao(db) {
  const r = await db.query(`SELECT valor FROM app_config WHERE chave = 'acrescimo_frete'`);
  if (r.rows.length && r.rows[0].valor && r.rows[0].valor.pct_padrao != null) return +r.rows[0].valor.pct_padrao;
  const v = await db.query(`SELECT acrescimo_pct AS p, count(*) AS n FROM transportadoras_cadastro WHERE acrescimo_pct > 0
                             GROUP BY 1 ORDER BY n DESC, p DESC LIMIT 1`).catch(() => ({ rows: [] }));
  return v.rows.length ? +v.rows[0].p : 0;
}
export async function salvarPadrao(db, pct, usuario) {
  const p = lerPct(pct, 'padrão');
  await db.query(`INSERT INTO app_config (chave, valor, atualizado_por) VALUES ('acrescimo_frete', $1, $2)
                  ON CONFLICT (chave) DO UPDATE SET valor = $1, atualizado_em = now(), atualizado_por = $2`,
  [JSON.stringify({ pct_padrao: p }), usuario]);
  return lerAcrescimo(db);
}
export async function lerAcrescimo(db) {
  const gravado = (await db.query(`SELECT valor, atualizado_em, atualizado_por FROM app_config WHERE chave = 'acrescimo_frete'`)).rows[0] || null;
  const clientes = (await db.query('SELECT * FROM clientes_acrescimo ORDER BY cliente, contato_id')).rows.map((c) => ({ ...c, pct: +c.pct }));
  return { pct_padrao: await pctPadrao(db), padrao_gravado: !!gravado, atualizado_em: gravado && gravado.atualizado_em, atualizado_por: gravado && gravado.atualizado_por, clientes };
}
export async function salvarCliente(db, c, usuario) {
  const id = +String(c.contato_id ?? '').replace(/\D/g, '');
  if (!(id > 0)) throw erro('Escolha o cliente (contato do Bling).');
  const p = lerPct(c.pct, 'do cliente');
  await db.query(`INSERT INTO clientes_acrescimo (contato_id, cliente, documento, pct, atualizado_por) VALUES ($1,$2,$3,$4,$5)
                  ON CONFLICT (contato_id) DO UPDATE SET cliente = COALESCE($2, clientes_acrescimo.cliente),
                    documento = COALESCE($3, clientes_acrescimo.documento), pct = $4, atualizado_em = now(), atualizado_por = $5`,
  [id, String(c.cliente || '').trim().slice(0, 200) || null, String(c.documento || '').trim().slice(0, 30) || null, p, usuario]);
  return lerAcrescimo(db);
}
export async function removerCliente(db, contatoId) {
  await db.query('DELETE FROM clientes_acrescimo WHERE contato_id = $1', [+contatoId]);
  return lerAcrescimo(db);
}
// Percentual que vale para o cliente: { pct, origem: 'cliente' | 'padrao' }.
export async function pctDoCliente(db, contatoId) {
  const id = +contatoId || 0;
  if (id > 0) {
    const r = await db.query('SELECT pct FROM clientes_acrescimo WHERE contato_id = $1', [id]);
    if (r.rows.length) return { pct: +r.rows[0].pct, origem: 'cliente' };
  }
  return { pct: await pctPadrao(db), origem: 'padrao' };
}
