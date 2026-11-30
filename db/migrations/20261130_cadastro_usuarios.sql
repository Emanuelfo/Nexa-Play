-- Alinha os metadados de Usuario introduzidos em 44e956b com o Supabase.
-- Somente adições: não recria tabelas nem altera/remove dados existentes.
-- Se houver bloqueio prolongado, a transação falha sem aplicar parcialmente.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public.usuarios
  ADD COLUMN IF NOT EXISTS area varchar(60),
  ADD COLUMN IF NOT EXISTS habilidades text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS portfolio_url text;
COMMIT;
