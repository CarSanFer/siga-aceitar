-- 028 · Remove o papel "leitor" (sem utilizadores). Papéis válidos: superadmin, admin, editor.
BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.siga_users WHERE papel = 'leitor') THEN
    RAISE EXCEPTION 'Existem utilizadores com papel leitor — migração abortada';
  END IF;
END $$;
ALTER TABLE public.siga_users DROP CONSTRAINT IF EXISTS siga_users_papel_check;
ALTER TABLE public.siga_users ADD CONSTRAINT siga_users_papel_check
  CHECK (papel = ANY (ARRAY['superadmin','admin','editor']));
COMMIT;
