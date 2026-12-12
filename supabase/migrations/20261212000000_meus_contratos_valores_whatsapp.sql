-- Meus Contratos (upload de vários PDFs + leitura de valores),
-- gestão de valores do mês, marcas/estações e notificações WhatsApp.
-- Rodar no Supabase (SQL Editor ou `supabase db push`) ANTES do deploy.

-- 1) Colunas de marca/estações/local nos contratos (idempotente)
ALTER TABLE public.contracts ADD COLUMN IF NOT EXISTS brand TEXT; -- 'adry_gourmet' | 'top_drinks'
ALTER TABLE public.contracts ADD COLUMN IF NOT EXISTS stations JSONB NOT NULL DEFAULT '[]'::jsonb;
-- stations: [{"id":"churros","label":"Churros","value":1500}, ...]
ALTER TABLE public.contracts ADD COLUMN IF NOT EXISTS event_location TEXT;
ALTER TABLE public.contracts ADD COLUMN IF NOT EXISTS event_address TEXT;
ALTER TABLE public.contracts ADD COLUMN IF NOT EXISTS event_date_time TIMESTAMPTZ;

-- 2) Arquivos de contrato enviados (Meus Contratos)
CREATE TABLE IF NOT EXISTS public.uploaded_contract_files (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
    file_name TEXT NOT NULL,
    file_path TEXT NOT NULL, -- caminho no bucket "contract-pdfs"
    status TEXT NOT NULL DEFAULT 'pendente_conferencia', -- pendente_conferencia | confirmado
    extracted JSONB, -- valores lidos do PDF (cliente, total, entrada, restante, data, local, marca, estações)
    contract_id UUID REFERENCES public.contracts(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_uploaded_contract_files_user
    ON public.uploaded_contract_files (user_id, created_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.uploaded_contract_files TO authenticated;
GRANT ALL ON public.uploaded_contract_files TO service_role;
ALTER TABLE public.uploaded_contract_files ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own uploaded contract files" ON public.uploaded_contract_files;
CREATE POLICY "Users can manage own uploaded contract files" ON public.uploaded_contract_files
    TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- 3) Configuração das notificações WhatsApp (1 linha por usuário)
CREATE TABLE IF NOT EXISTS public.notification_settings (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL UNIQUE,
    provider TEXT NOT NULL DEFAULT 'evolution', -- 'evolution' | 'zapi'
    base_url TEXT DEFAULT '',
    instance TEXT DEFAULT '',
    api_token TEXT DEFAULT '',
    notify_numbers TEXT[] NOT NULL DEFAULT '{}',
    hour_before INT NOT NULL DEFAULT 9,  -- aviso 1 dia antes
    hour_day INT NOT NULL DEFAULT 8,     -- aviso no dia do evento
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.notification_settings TO authenticated;
GRANT ALL ON public.notification_settings TO service_role;
ALTER TABLE public.notification_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own notification settings" ON public.notification_settings;
CREATE POLICY "Users can manage own notification settings" ON public.notification_settings
    TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- 4) event_reminders já existe (unique contract_id+reminder_type);
--    novos tipos usados: 'whatsapp_1d' e 'whatsapp_day'. Nada a alterar.

-- 5) Storage: o bucket "contract-pdfs" já é usado pelo CRM.
--    Garanta no painel do Supabase que ele existe e que usuários autenticados
--    podem INSERT/SELECT/DELETE nos próprios arquivos (uploads/<user_id>/...).
