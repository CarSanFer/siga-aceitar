// SEGO — função "siga-dados": leitura do SEGO para o dashboard do SIGA.
// Só leitura: corre numa transação READ ONLY; não cria, altera nem apaga nada.
// Só responde a quem apresentar o segredo do SIGA (aqui está apenas o respetivo SHA-256).
// Ficam de fora: obra de teste ZZ01, palavras-passe, hashes, fotografias e conteúdo dos anexos.
import postgres from "npm:postgres@3.4.5";

const HASH = "81f2a8c290e44a34407141550b9496edc5f27980165e249accb2c471721c64c6";

const SQL = `
with t as (select id from public.obras where codigo = 'ZZ01')
select jsonb_build_object(
 'pedidos_betonagem', (select coalesce(jsonb_agg(to_jsonb(x) - 'anexos_emp' order by x.created_at), '[]') from public.pedidos_betonagem x where obra_id not in (select id from t)),
 'pedidos_esclarecimento', (select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at), '[]') from public.pedidos_esclarecimento x where obra_id not in (select id from t)),
 'pedidos_aprovacao', (select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at), '[]') from public.pedidos_aprovacao x where obra_id not in (select id from t)),
 'planos_quinzenais', (select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at), '[]') from public.planos_quinzenais x where obra_id not in (select id from t)),
 'qualidade_execucao', (select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at), '[]') from public.qualidade_execucao x where obra_id not in (select id from t)),
 'lpu_obra', (select coalesce(jsonb_agg(to_jsonb(x) order by x.obra_id, x.ordem), '[]') from public.lpu_obra x where obra_id not in (select id from t)),
 'met_registos', (select coalesce(jsonb_agg(to_jsonb(x) order by x.data, x.obra_id), '[]') from public.met_registos x where obra_id not in (select id from t)),
 'tcm', (select coalesce(jsonb_agg(to_jsonb(x) - 'anexos' order by x.created_at), '[]') from public.tcm x where obra_id not in (select id from t)),
 'obras', (select coalesce(jsonb_agg(to_jsonb(x) order by x.codigo, x.sigla), '[]') from public.obras x where id not in (select id from t)),
 'sessoes', (select coalesce(jsonb_agg(jsonb_build_object('utilizador_id', utilizador_id, 'criada_em', criada_em, 'expira_em', expira_em)), '[]') from private.sessoes),
 'am_config', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.am_config x where obra_id not in (select id from t)),
 'auditoria', (select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at), '[]') from public.auditoria x),
 'autos_tcm', (select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at), '[]') from public.autos_tcm x where obra_id not in (select id from t)),
 'entidades', (select coalesce(jsonb_agg(to_jsonb(x) order by x.nome), '[]') from public.entidades x),
 'tipos_doc', (select coalesce(jsonb_agg(to_jsonb(x) order by x.ordem), '[]') from public.tipos_doc x),
 'am_faturas', (select coalesce(jsonb_agg(to_jsonb(x) - 'pdf'), '[]') from public.am_faturas x where obra_id not in (select id from t)),
 'credenciais', (select coalesce(jsonb_agg(jsonb_build_object('utilizador_id', utilizador_id, 'atualizado_em', atualizado_em)), '[]') from private.credenciais),
 'sego_config', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.sego_config x),
 'utilizadores', (select coalesce(jsonb_agg(to_jsonb(x) - 'pwd' - 'pwd_hash' - 'foto' order by x.nome), '[]') from public.utilizadores x),
 'autos_mensais', (select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at), '[]') from public.autos_mensais x where obra_id not in (select id from t)),
 'especialidades', (select coalesce(jsonb_agg(to_jsonb(x) order by x.codigo), '[]') from public.especialidades x),
 'sego_sugestoes', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.sego_sugestoes x),
 'obra_permissoes', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.obra_permissoes x where coalesce(obra_id, '') not in (select id from t)),
 'subempreiteiros', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.subempreiteiros x),
 'sego_carteira_prev', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.sego_carteira_prev x where coalesce(obra_id, '') not in (select id from t)),
 'relatorios', (select coalesce(jsonb_agg(to_jsonb(x) order by x.criado_em, x.id), '[]') from public.relatorios x where obra_id not in (select id from t)),
 'checklists_amb_seg', (select coalesce(jsonb_agg(to_jsonb(x) order by x.updated_at, x.id), '[]') from public.checklists_amb_seg x where obra_id not in (select id from t))
)::text as tabelas, (select count(*) from private.login_falhas)::int as falhas`;

// Retira o conteúdo binário dos anexos (ficam nome e tamanho), onde quer que esteja
function limpar(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(limpar);
  if (v && typeof v === "object") {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (typeof x === "string" && (k === "dados" || /^data:[^,]{0,200};base64,/.test(x))) continue;
      o[k] = limpar(x);
    }
    return o;
  }
  return v;
}

async function sha256(t: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  const chave = req.headers.get("x-siga-chave") ?? "";
  if (req.method !== "POST" || (await sha256(chave)) !== HASH) {
    return Response.json({ erro: "Não autorizado" }, { status: 401 });
  }
  const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { max: 1, prepare: false });
  try {
    const [r] = await sql.begin("read only", (tx) => tx.unsafe(SQL));
    const tables = limpar(JSON.parse(r.tabelas));
    return Response.json({
      meta: {
        extraido: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
        fonte: "Supabase SEGO (sego.aceitar.pt), leitura automática",
        exclusoes: "Obra de Teste ZZ01 e respetivos registos; conteúdo binário dos anexos (ficam nome e tamanho); palavras-passe, hashes e fotografias de utilizadores; hashes de sessão.",
        login_falhas: r.falhas,
      },
      tables,
    });
  } catch (e) {
    console.error(e);
    return Response.json({ erro: "Erro ao ler o SEGO: " + (e as Error).message }, { status: 500 });
  } finally {
    await sql.end({ timeout: 2 });
  }
});
