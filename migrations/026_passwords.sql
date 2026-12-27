-- 026 · Menu Pwd: registo das passwords da empresa
-- Acesso exclusivo a Superadmin (RLS). Passwords guardadas em texto simples, protegidas pelo login do SIGA (decisão de Carlos, 27/12/2026).

BEGIN;

CREATE TABLE IF NOT EXISTS public.passwords (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tipo            text NOT NULL,
  nome            text NOT NULL,
  url             text,
  login           text,
  password        text,
  responsavel     text,
  data_renovacao  date,
  campos          jsonb,          -- campos específicos de cada tipo (tenant, SSID, chave de licença, ...)
  observacoes     text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.passwords ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS passwords_superadmin_all ON public.passwords;
CREATE POLICY passwords_superadmin_all ON public.passwords
  FOR ALL USING (public.is_superadmin()) WITH CHECK (public.is_superadmin());

REVOKE ALL ON public.passwords FROM anon;

COMMIT;
