-- ============================================================
-- SIGA — Migração 023
-- Bucket privado 'dashboards': dados dos dashboards embebidos (SEGO, GPS, Ponto)
--   Leitura: utilizadores ativos do SIGA, com sessão iniciada
--   Escrita: só Superadmin
-- Aditiva e repetível. Não toca em tabelas nem em buckets existentes.
--
-- Reversão:
--   BEGIN;
--   DROP POLICY IF EXISTS "dashboards_select" ON storage.objects;
--   DROP POLICY IF EXISTS "dashboards_insert" ON storage.objects;
--   DROP POLICY IF EXISTS "dashboards_update" ON storage.objects;
--   DROP POLICY IF EXISTS "dashboards_delete" ON storage.objects;
--   COMMIT;
--   (depois, esvaziar e apagar o bucket 'dashboards' em Storage)
-- ============================================================
BEGIN;

-- Guarda de segurança: aborta se faltarem as funções de papel do SIGA
DO $$
BEGIN
  IF to_regprocedure('public.is_active_user()') IS NULL
     OR to_regprocedure('public.is_superadmin()') IS NULL THEN
    RAISE EXCEPTION 'Migração 023 abortada: is_active_user() ou is_superadmin() em falta';
  END IF;
END $$;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('dashboards', 'dashboards', false, 52428800, ARRAY['application/json'])
ON CONFLICT (id) DO UPDATE
  SET public = false,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "dashboards_select" ON storage.objects;
CREATE POLICY "dashboards_select" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'dashboards' AND public.is_active_user());

DROP POLICY IF EXISTS "dashboards_insert" ON storage.objects;
CREATE POLICY "dashboards_insert" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'dashboards' AND public.is_superadmin());

DROP POLICY IF EXISTS "dashboards_update" ON storage.objects;
CREATE POLICY "dashboards_update" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'dashboards' AND public.is_superadmin())
  WITH CHECK (bucket_id = 'dashboards' AND public.is_superadmin());

DROP POLICY IF EXISTS "dashboards_delete" ON storage.objects;
CREATE POLICY "dashboards_delete" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'dashboards' AND public.is_superadmin());

COMMIT;
