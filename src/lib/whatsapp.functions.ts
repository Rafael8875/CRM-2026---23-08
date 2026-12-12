import { z } from "zod";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { AuthContext } from "@/integrations/supabase/auth-middleware";
import { mergeConfig, sendWhatsAppText, onlyDigits } from "./whatsapp.server";

// Números do Rafael (editáveis em Configurações > WhatsApp; ficam salvos
// na tabela notification_settings, isto aqui é só o pré-preenchimento).
export const DEFAULT_NOTIFY_NUMBERS = ["5579996531966", "5579981004975"];

export const sendWhatsAppTest = createServerFn({ method: "POST" })
  .validator((data: any) =>
    z.object({
      provider: z.enum(["evolution", "zapi", "callmebot", "greenapi"]).default("evolution"),
      base_url: z.string().default(""),
      instance: z.string().default(""),
      api_token: z.string().default(""),
      callmebot_keys: z.record(z.string(), z.string()).default({}),
      numbers: z.array(z.string()).min(1),
    }).parse(data),
  )
  .middleware([requireSupabaseAuth])
  .handler(async ({ data }) => {
    const config = mergeConfig(data);
    const results: Array<{ number: string; ok: boolean; detail: string }> = [];
    for (const number of data.numbers.map(onlyDigits).filter(Boolean)) {
      try {
        const r = await sendWhatsAppText(
          config,
          number,
          "✅ *Teste do CRM Festa e Eventos*\n\nSe você recebeu esta mensagem, as notificações de evento pelo WhatsApp estão funcionando. 🎉",
        );
        results.push({ number, ok: r.ok, detail: r.detail || (r.ok ? "enviado" : `HTTP ${r.status}: ${r.body}`) });
      } catch (e: any) {
        results.push({ number, ok: false, detail: e?.message || "erro desconhecido" });
      }
    }
    return { results };
  });
