-- 030 · Faturas, Equipamentos (Inspect) e Follow-ups: só o Superadmin elimina.
-- Antes: qualquer utilizador autenticado (USING true). Não altera dados nem as outras permissões.
-- Reversão: ALTER POLICY <nome> ON public.<tabela> USING (true);
BEGIN;
DO $$
BEGIN
  IF to_regprocedure('public.is_superadmin()') IS NULL THEN
    RAISE EXCEPTION 'Migração 030 abortada: is_superadmin() em falta';
  END IF;
END $$;
ALTER POLICY "faturas_delete" ON public.faturas USING (public.is_superadmin());
ALTER POLICY "inspect_equip_delete" ON public.inspect_equipamentos USING (public.is_superadmin());
ALTER POLICY "followups_delete" ON public.inspect_followups USING (public.is_superadmin());
COMMIT;
