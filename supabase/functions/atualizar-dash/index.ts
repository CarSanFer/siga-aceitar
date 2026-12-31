// SIGA — função "atualizar-dash": atualiza os dados de um dashboard.
// A mesma função serve o agendador noturno (cabeçalho x-dash-cron) e o botão Atualizar (sessão do SIGA).
// Se a fonte falhar ou devolver dados incompletos, ficam os dados anteriores.
import postgres from "npm:postgres@3.4.5";

const URL_SIGA = Deno.env.get("SUPABASE_URL")!;
const SERVICO = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const ORIGENS = ["https://siga.aceitar.pt"];

type Resultado = { texto: string; registos: number };
type Sql = ReturnType<typeof postgres>;

async function segredo(sql: Sql, nome: string): Promise<string> {
  const [r] = await sql`select decrypted_secret as s from vault.decrypted_secrets where name = ${nome}`;
  if (!r?.s) throw new Error("Segredo em falta: " + nome);
  return r.s;
}

// ---- Fontes: uma entrada por dashboard com atualização automática ----
const FONTES: Record<string, { papeis: string[] | null; ler: (sql: Sql) => Promise<Resultado> }> = {
  sego: {
    papeis: null, // qualquer utilizador ativo
    async ler(sql) {
      const r = await fetch("https://rdrowqgdklqwhfrmstgd.supabase.co/functions/v1/siga-dados", {
        method: "POST",
        headers: { "x-siga-chave": await segredo(sql, "dash_sego") },
        signal: AbortSignal.timeout(90_000),
      });
      const texto = await r.text();
      if (!r.ok) throw new Error("O SEGO respondeu com erro " + r.status);
      const d = JSON.parse(texto);
      if (!d?.meta?.extraido || !d?.tables?.obras?.length || !Array.isArray(d.tables.relatorios)) {
        throw new Error("Dados do SEGO incompletos");
      }
      const registos = Object.values(d.tables as Record<string, unknown[]>).reduce((t, a) => t + a.length, 0);
      return { texto, registos };
    },
  },
};

const objeto = (nome: string) => `${URL_SIGA}/storage/v1/object/dashboards/${nome}`;
const CAB = { Authorization: "Bearer " + SERVICO, apikey: SERVICO };

async function gravar(nome: string, corpo: BodyInit) {
  const r = await fetch(objeto(nome), {
    method: "POST",
    headers: { ...CAB, "Content-Type": "application/json", "x-upsert": "true", "cache-control": "max-age=0" },
    body: corpo,
  });
  if (!r.ok) throw new Error("Erro ao gravar no SIGA (" + r.status + "): " + (await r.text()).slice(0, 200));
}

function igual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

Deno.serve(async (req) => {
  const o = req.headers.get("origin") ?? "";
  const cors: Record<string, string> = {
    "Access-Control-Allow-Origin": ORIGENS.includes(o) ? o : ORIGENS[0],
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
  const resp = (corpo: unknown, status = 200) => Response.json(corpo, { status, headers: cors });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return resp({ erro: "Método não permitido" }, 405);

  const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { max: 1, prepare: false });
  let id: string | null = null;
  try {
    // 1. Quem pede: o agendador ou um utilizador ativo do SIGA
    const cron = req.headers.get("x-dash-cron");
    let origem = "manual", nome: string | null = null, papel = "";
    if (cron !== null) {
      if (!igual(cron, await segredo(sql, "dash_cron"))) return resp({ erro: "Não autorizado" }, 401);
      origem = "noturna";
    } else {
      const u = await fetch(URL_SIGA + "/auth/v1/user", {
        headers: { Authorization: req.headers.get("authorization") ?? "", apikey: ANON },
      });
      const email = u.ok ? (await u.json()).email : null;
      if (!email) return resp({ erro: "Sessão inválida. Volte a entrar no SIGA." }, 401);
      const [p] = await sql`select nome, papel from public.siga_users where email = ${email} and ativo = true`;
      if (!p) return resp({ erro: "Sem acesso ao SIGA" }, 403);
      nome = p.nome; papel = p.papel;
    }

    // 2. Fonte pedida
    const { chave } = await req.json().catch(() => ({ chave: "" }));
    const fonte = Object.hasOwn(FONTES, chave) ? FONTES[chave] : null;
    if (!fonte) return resp({ erro: "Dashboard sem atualização automática" }, 400);
    if (origem === "manual" && fonte.papeis && !fonte.papeis.includes(papel)) return resp({ erro: "Sem permissão" }, 403);

    // 3. Uma de cada vez por fonte
    const [novo] = await sql`
      insert into public.dash_atualizacoes (chave, origem, pedido_por)
      select ${chave}, ${origem}, ${nome}
      where not exists (select 1 from public.dash_atualizacoes
        where chave = ${chave} and estado = 'a_correr' and inicio > now() - interval '3 minutes')
      returning id`;
    if (!novo) return resp({ erro: "Já há uma atualização em curso" }, 409);
    id = novo.id;

    // 4. Ler, validar face à última atualização, guardar cópia da versão anterior e gravar
    const d = await fonte.ler(sql);
    const [ant] = await sql`select registos from public.dash_atualizacoes
      where chave = ${chave} and estado = 'ok' order by inicio desc limit 1`;
    if (ant?.registos && d.registos < ant.registos * 0.5) {
      throw new Error(`Só vieram ${d.registos} registos (antes ${ant.registos}); mantidos os dados anteriores`);
    }
    const velho = await fetch(objeto(chave + ".json"), { headers: CAB });
    if (velho.ok) await gravar("anterior/" + chave + ".json", await velho.arrayBuffer());
    else await velho.body?.cancel();
    await gravar(chave + ".json", d.texto);
    const [f] = await sql`update public.dash_atualizacoes set estado = 'ok', fim = now(), registos = ${d.registos}
      where id = ${id} returning fim`;
    return resp({ ok: true, registos: d.registos, fim: f.fim });
  } catch (e) {
    console.error(e);
    const m = (e as Error).message || "Erro desconhecido";
    if (id) {
      try { await sql`update public.dash_atualizacoes set estado = 'erro', fim = now(), detalhe = ${m.slice(0, 300)} where id = ${id}`; }
      catch (x) { console.error(x); }
    }
    return resp({ erro: m }, 500);
  } finally {
    await sql.end({ timeout: 2 });
  }
});
