-- ============================================================
-- SIGA — Migração 029
-- Atualização automática dos dashboards (noturna e a pedido)
--   dash_fontes        : fontes com atualização automática ativa
--   dash_atualizacoes  : registo de cada atualização (leitura: utilizadores ativos)
--   Vault              : dois segredos gerados aqui, nunca mostrados
--   Agendador          : todos os dias às 03:00 de Lisboa (verão e inverno)
-- Aditiva e repetível. Não altera tabelas nem dados existentes.
--
-- Reversão:
--   SELECT cron.unschedule('dash-noturno');
--   DROP FUNCTION IF EXISTS private.dash_noturno();
--   DROP TABLE IF EXISTS public.dash_atualizacoes, public.dash_fontes;
--   DELETE FROM vault.secrets WHERE name IN ('dash_cron','dash_sego');
-- ============================================================
BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public.is_active_user()') IS NULL THEN
    RAISE EXCEPTION 'Migração 029 abortada: is_active_user() em falta';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'dashboards' AND public = false) THEN
    RAISE EXCEPTION 'Migração 029 abortada: bucket privado dashboards em falta (migração 023)';
  END IF;
END $$;

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.dash_fontes (
  chave  text PRIMARY KEY,
  ativa  boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS public.dash_atualizacoes (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  chave      text NOT NULL REFERENCES public.dash_fontes(chave),
  origem     text NOT NULL CHECK (origem IN ('noturna','manual')),
  pedido_por text,
  inicio     timestamptz NOT NULL DEFAULT now(),
  fim        timestamptz,
  estado     text NOT NULL DEFAULT 'a_correr' CHECK (estado IN ('a_correr','ok','erro')),
  registos   integer,
  detalhe    text
);
CREATE INDEX IF NOT EXISTS dash_atualizacoes_chave_inicio ON public.dash_atualizacoes (chave, inicio DESC);

ALTER TABLE public.dash_fontes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dash_atualizacoes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.dash_fontes, public.dash_atualizacoes FROM anon, authenticated;
GRANT SELECT ON public.dash_fontes, public.dash_atualizacoes TO authenticated;

DROP POLICY IF EXISTS dash_fontes_select ON public.dash_fontes;
CREATE POLICY dash_fontes_select ON public.dash_fontes
  FOR SELECT TO authenticated USING (public.is_active_user());
DROP POLICY IF EXISTS dash_atualizacoes_select ON public.dash_atualizacoes;
CREATE POLICY dash_atualizacoes_select ON public.dash_atualizacoes
  FOR SELECT TO authenticated USING (public.is_active_user());

INSERT INTO public.dash_fontes (chave) VALUES ('sego') ON CONFLICT DO NOTHING;

-- Segredos aleatórios (256 bits): agendador -> SIGA e SIGA -> SEGO
SELECT vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'dash_cron', 'Agendador dos dashboards')
 WHERE NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'dash_cron');
SELECT vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'dash_sego', 'Leitura do SEGO pelo SIGA')
 WHERE NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'dash_sego');

-- Pede a atualização de cada fonte ativa à função atualizar-dash
CREATE OR REPLACE FUNCTION private.dash_noturno() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $f$
  SELECT net.http_post(
    url := 'https://krryihsekhhexzjvalcc.supabase.co/functions/v1/atualizar-dash',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-dash-cron', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'dash_cron')),
    body := jsonb_build_object('chave', f.chave),
    timeout_milliseconds := 140000)
  FROM public.dash_fontes f WHERE f.ativa;
$f$;
REVOKE ALL ON FUNCTION private.dash_noturno() FROM PUBLIC, anon, authenticated;

-- O agendador usa UTC: corre às 02:00 e às 03:00 e só age quando são 3 h em Lisboa
SELECT cron.schedule('dash-noturno', '0 2,3 * * *',
  $c$SELECT private.dash_noturno() WHERE extract(hour FROM now() AT TIME ZONE 'Europe/Lisbon') = 3$c$);

COMMIT;
