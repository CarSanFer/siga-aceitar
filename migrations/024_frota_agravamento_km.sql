-- 024 · Frota: agravamento do suplemento Km+ quando o excesso de kms ultrapassa 25% dos contratados
-- Regra (contratos Locarent): se os kms no fim do contrato excederem os contratados em mais de 25%,
-- a totalidade do excesso é cobrada a Km+ × agravamento (normalmente 1,50).
-- NULL = cláusula desconhecida / inexistente no contrato (mostra "??" na ficha; cálculo sem agravamento).

BEGIN;

ALTER TABLE public.frota
  ADD COLUMN IF NOT EXISTS agravamento_km_mais numeric
  CHECK (agravamento_km_mais IS NULL OR agravamento_km_mais > 0);

COMMENT ON COLUMN public.frota.agravamento_km_mais IS
  'Multiplicador do suplemento Km+ quando o excesso de kms > 25% dos contratados (ex.: 1.5). NULL = desconhecido.';

-- Guarda: aborta se alguma matrícula esperada não existir
DO $$
DECLARE m text;
BEGIN
  FOREACH m IN ARRAY ARRAY['00-bb-00','BU-63-ID','CG-75-IV','CH-62-LN','CL-43-IM','BI-49-QS','BL-89-SZ'] LOOP
    IF NOT EXISTS (SELECT 1 FROM public.frota WHERE matricula = m) THEN
      RAISE EXCEPTION 'Matrícula % não encontrada — migração abortada', m;
    END IF;
  END LOOP;
END $$;

-- Valores lidos nos contratos/propostas (16/12/2026)
UPDATE public.frota SET agravamento_km_mais = 1.5
 WHERE matricula IN ('00-bb-00','BU-63-ID','CG-75-IV','CH-62-LN','CL-43-IM');
-- MG4 e Volvo EX40: contrato indica "multiplicado por 0" → interpretado como sem agravamento (×1)
UPDATE public.frota SET agravamento_km_mais = 1
 WHERE matricula IN ('BI-49-QS','BL-89-SZ');
-- BM-49-LL (sem contrato anexo) e BT-41-LS (Leasys, sem cláusula) ficam NULL ("??")

-- Aplica o agravamento ao custo estimado de fim de contrato dos controlos já registados
-- (só onde o custo já estava calculado; reversível dividindo pelo agravamento)
UPDATE public.frota_controlos c
   SET custo_extrapolado = c.custo_extrapolado * f.agravamento_km_mais
  FROM public.frota f
 WHERE c.viatura_id = f.id
   AND f.agravamento_km_mais IS NOT NULL
   AND f.agravamento_km_mais <> 1
   AND f.kms_contratados > 0
   AND c.custo_extrapolado > 0
   AND c.kms_extrapolados > f.kms_contratados * 1.25;

COMMIT;
