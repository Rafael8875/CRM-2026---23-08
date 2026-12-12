-- CallMeBot (grátis) como provedor dos avisos de WhatsApp.
-- Cada número do Rafael tem sua própria apikey do CallMeBot:
-- callmebot_keys = {"5579...1966": "<apikey>", "5579...0975": "<apikey>"}
-- Rodar no Supabase (SQL Editor) — idempotente.

ALTER TABLE public.notification_settings
    ADD COLUMN IF NOT EXISTS callmebot_keys JSONB NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.notification_settings.provider IS 'callmebot | evolution | zapi';
COMMENT ON COLUMN public.notification_settings.callmebot_keys IS 'Mapa numero (so digitos) -> apikey do CallMeBot';
