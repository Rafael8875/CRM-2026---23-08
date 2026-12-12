// Cliente de WhatsApp via serviço intermediário (número atual do Rafael).
// Provedores suportados (configurável em Configurações > WhatsApp ou por env):
//  - Evolution API: POST {baseUrl}/message/sendText/{instance}
//    header "apikey: <token>", body { number, text }
//  - Z-API: POST {baseUrl}/instances/{instance}/token/{token}/send-text
//    body { phone, message }
//  - Green API (grátis, plano Developer): POST https://api.green-api.com/waInstance{idInstance}/sendMessage/{apiTokenInstance}
//    body { chatId: "<numero>@c.us", message } (instance=idInstance, token=apiTokenInstance)
//  - CallMeBot (grátis, só para os próprios números):
//    GET https://api.callmebot.com/whatsapp.php?phone=<numero>&text=<texto>&apikey=<chave do numero>
// Variáveis de ambiente (têm prioridade sobre a tela de configurações):
//  WHATSAPP_PROVIDER, WHATSAPP_API_BASE_URL, WHATSAPP_INSTANCE, WHATSAPP_API_TOKEN
// SOMENTE servidor: nunca importe este arquivo em componentes do navegador.

export interface WhatsAppConfig {
  provider: "evolution" | "zapi" | "callmebot" | "greenapi";
  baseUrl: string;
  instance: string;
  callmebotKeys: Record<string, string>; // numero (só dígitos) -> apikey do CallMeBot
  token: string;
}

export function configFromEnv(): Partial<WhatsAppConfig> {
  const env = process.env;
  const out: Partial<WhatsAppConfig> = {};
  if (env["WHATSAPP_PROVIDER"]) out.provider = env["WHATSAPP_PROVIDER"] as WhatsAppConfig["provider"];
  if (env["WHATSAPP_API_BASE_URL"]) out.baseUrl = env["WHATSAPP_API_BASE_URL"];
  if (env["WHATSAPP_INSTANCE"]) out.instance = env["WHATSAPP_INSTANCE"];
  if (env["WHATSAPP_API_TOKEN"]) out.token = env["WHATSAPP_API_TOKEN"];
  return out;
}

export function mergeConfig(saved: any): WhatsAppConfig {
  const env = configFromEnv();
  return {
    provider: (env.provider || saved?.provider || "evolution") as WhatsAppConfig["provider"],
    baseUrl: (env.baseUrl || saved?.base_url || "").replace(/\/$/, ""),
    instance: env.instance || saved?.instance || "",
    callmebotKeys: saved?.callmebot_keys || saved?.callmebotKeys || {},
    token: env.token || saved?.api_token || "",
  };
}

export const onlyDigits = (n: string) => (n || "").replace(/\D/g, "");

export async function sendWhatsAppText(
  config: WhatsAppConfig,
  number: string,
  text: string,
): Promise<{ ok: boolean; status: number; body: string; detail?: string }> {
  const phone = onlyDigits(number);
  if (config.provider === "callmebot") {
    const apikey = config.callmebotKeys?.[phone] || config.callmebotKeys?.[`+${phone}`] || "";
    if (!apikey) {
      throw new Error(`CallMeBot sem chave para o número final ${phone.slice(-4)}: cole a apikey dele em Configurações > WhatsApp.`);
    }
    const url = `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent("+" + phone)}&text=${encodeURIComponent(text)}&apikey=${encodeURIComponent(apikey)}`;
    const res = await fetch(url);
    const body = await res.text().catch(() => "");
    return { ok: res.ok, status: res.status, body: body.slice(0, 500) };
  }
  if (config.provider === "greenapi") {
    if (!config.instance || !config.token) {
      throw new Error("Green API não configurada: cole idInstance e apiTokenInstance em Configurações > WhatsApp.");
    }
    const url = `https://api.green-api.com/waInstance${encodeURIComponent(config.instance)}/sendMessage/${encodeURIComponent(config.token)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chatId: `${phone}@c.us`, message: text }),
    });
    const body = await res.text().catch(() => "");
    let parsed: any = null;
    try { parsed = JSON.parse(body); } catch {}
    const providerMsg = String(parsed?.message || parsed?.error || parsed?.description || "").slice(0, 300);
    if (res.ok && parsed?.idMessage) {
      return { ok: true, status: res.status, body: body.slice(0, 500), detail: "enviado" };
    }
    let detail: string;
    if (res.status === 401 || res.status === 403) {
      detail = "Green API recusou: instância não autorizada. Confira se o WhatsApp está conectado por QR Code (Aparelhos conectados) e se idInstance/apiTokenInstance estão certos.";
    } else if (res.status === 400) {
      detail = `Green API recusou o envio (400)${providerMsg ? ": " + providerMsg : ""}. Confira o número e se a instância está conectada.`;
    } else if (res.status === 404) {
      detail = "Green API não encontrou a instância: confira o idInstance copiado do painel.";
    } else if (res.status === 429) {
      detail = "Green API limitou os envios (429): limite do plano grátis atingido ou muitos envios seguidos. Aguarde e tente de novo.";
    } else {
      detail = `Green API respondeu HTTP ${res.status}${providerMsg ? ": " + providerMsg : body ? ": " + body.slice(0, 200) : ""}`;
    }
    return { ok: false, status: res.status, body: body.slice(0, 500), detail };
  }
  if (!config.baseUrl || !config.instance || !config.token) {
    throw new Error("WhatsApp não configurado: preencha URL, instância e token em Configurações > WhatsApp.");
  }
  let url: string;
  let init: RequestInit;
  if (config.provider === "zapi") {
    url = `${config.baseUrl}/instances/${encodeURIComponent(config.instance)}/token/${encodeURIComponent(config.token)}/send-text`;
    init = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone, message: text }),
    };
  } else {
    // Evolution API (padrão)
    url = `${config.baseUrl}/message/sendText/${encodeURIComponent(config.instance)}`;
    init = {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: config.token },
      body: JSON.stringify({ number: phone, text }),
    };
  }
  const res = await fetch(url, init);
  const body = await res.text().catch(() => "");
  return { ok: res.ok, status: res.status, body: body.slice(0, 500) };
}

export function mapsLink(addressOrLocation: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addressOrLocation)}`;
}

export interface EventNotice {
  clientName: string;
  eventDateTime: string; // ISO
  location?: string | null;
  address?: string | null;
  service?: string | null;
  brand?: string | null;
  stations?: string[] | null;
}

export function buildEventMessage(kind: "whatsapp_1d" | "whatsapp_day", ev: EventNotice): string {
  const dt = new Date(ev.eventDateTime);
  const date = dt.toLocaleDateString("pt-BR", { timeZone: "America/Maceio", weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" });
  const time = dt.toLocaleTimeString("pt-BR", { timeZone: "America/Maceio", hour: "2-digit", minute: "2-digit" });
  const place = [ev.location, ev.address].filter(Boolean).join(" — ");
  const lines = [
    kind === "whatsapp_1d" ? "📅 *Amanhã tem evento!*" : "🎉 *Hoje tem evento!*",
    "",
    `👤 Cliente: ${ev.clientName}`,
    ev.brand ? `🏷️ Marca: ${ev.brand}` : null,
    ev.stations?.length ? `🍽️ Estação(ões): ${ev.stations.join(", ")}` : null,
    ev.service ? `🎪 Serviço: ${ev.service}` : null,
    `🗓️ Data: ${date}`,
    `⏰ Horário: ${time}`,
    place ? `📍 Local: ${place}` : null,
    place ? `🗺️ Google Maps: ${mapsLink(ev.address || ev.location || place)}` : null,
  ].filter(Boolean);
  return lines.join("\n");
}
