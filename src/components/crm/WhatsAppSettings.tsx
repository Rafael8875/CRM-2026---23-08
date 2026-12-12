import { useEffect, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { MessageCircle, Loader2, Send, Save } from "lucide-react";
import { toast } from "sonner";
import { sendWhatsAppTest, DEFAULT_NOTIFY_NUMBERS } from "@/lib/whatsapp.functions";

// Configuração das notificações de evento pelo WhatsApp (serviço intermediário
// no número atual). Salva na tabela notification_settings (1 linha por usuário).

interface SettingsForm {
  provider: "evolution" | "zapi" | "callmebot" | "greenapi";
  base_url: string;
  instance: string;
  api_token: string;
  callmebot_key1: string; // apikey do 1º número
  callmebot_key2: string; // apikey do 2º número
  numbers: string; // separados por vírgula
  hour_before: number;
  hour_day: number;
  enabled: boolean;
}

const DEFAULTS: SettingsForm = {
  provider: "greenapi",
  base_url: "",
  instance: "",
  api_token: "",
  callmebot_key1: "",
  callmebot_key2: "",
  numbers: DEFAULT_NOTIFY_NUMBERS.join(", "),
  hour_before: 9,
  hour_day: 8,
  enabled: true,
};

export function WhatsAppSettings() {
  const [form, setForm] = useState<SettingsForm>(DEFAULTS);
  const [testResult, setTestResult] = useState<Array<{ number: string; ok: boolean; detail: string }> | null>(null);
  const [testError, setTestError] = useState<string>("");
  const queryClient = useQueryClient();
  const testFn = useServerFn(sendWhatsAppTest);

  const { data: saved } = useQuery({
    queryKey: ["notification-settings"],
    queryFn: async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("Não autenticado");
      const { data, error } = await supabase
        .from("notification_settings" as any)
        .select("*")
        .eq("user_id", session.user.id)
        .maybeSingle();
      if (error) throw error;
      return data as any;
    },
  });

  useEffect(() => {
    if (saved) {
      const nums = (saved.notify_numbers?.length ? saved.notify_numbers : DEFAULT_NOTIFY_NUMBERS)
        .map((n: string) => String(n).replace(/\D/g, ""));
      const keys = saved.callmebot_keys || {};
      setForm({
        provider: saved.provider || "greenapi",
        base_url: saved.base_url || "",
        instance: saved.instance || "",
        api_token: saved.api_token || "",
        callmebot_key1: keys[nums[0]] || "",
        callmebot_key2: keys[nums[1]] || "",
        numbers: nums.join(", "),
        hour_before: saved.hour_before ?? 9,
        hour_day: saved.hour_day ?? 8,
        enabled: saved.enabled ?? true,
      });
    }
  }, [saved]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("Não autenticado");
      const nums = form.numbers.split(/[,\n;]/).map((n) => n.replace(/\D/g, "")).filter(Boolean);
      const callmebot_keys: Record<string, string> = {};
      if (nums[0] && form.callmebot_key1.trim()) callmebot_keys[nums[0]] = form.callmebot_key1.trim();
      if (nums[1] && form.callmebot_key2.trim()) callmebot_keys[nums[1]] = form.callmebot_key2.trim();
      const payload = {
        user_id: session.user.id,
        provider: form.provider,
        base_url: form.base_url.trim(),
        instance: form.instance.trim(),
        api_token: form.api_token.trim(),
        notify_numbers: nums,
        ...(form.provider === "callmebot" ? { callmebot_keys } : {}),
        hour_before: Number(form.hour_before),
        hour_day: Number(form.hour_day),
        enabled: form.enabled,
        updated_at: new Date().toISOString(),
      };
      const { error } = await supabase
        .from("notification_settings" as any)
        .upsert(payload as any, { onConflict: "user_id" });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["notification-settings"] });
      toast.success("Configurações do WhatsApp salvas!");
    },
    onError: (e: any) => toast.error(`Erro ao salvar: ${e.message}`),
  });

  const testMutation = useMutation({
    mutationFn: async () => {
      const nums = form.numbers.split(/[,\n;]/).map((n) => n.replace(/\D/g, "")).filter(Boolean);
      const callmebot_keys: Record<string, string> = {};
      if (nums[0] && form.callmebot_key1.trim()) callmebot_keys[nums[0]] = form.callmebot_key1.trim();
      if (nums[1] && form.callmebot_key2.trim()) callmebot_keys[nums[1]] = form.callmebot_key2.trim();
      return testFn({
        data: {
          provider: form.provider,
          base_url: form.base_url.trim(),
          instance: form.instance.trim(),
          api_token: form.api_token.trim(),
          callmebot_keys,
          numbers: nums,
        },
      });
    },
    onMutate: () => { setTestResult(null); setTestError(""); },
    onSuccess: ({ results }) => {
      setTestResult(results);
      for (const r of results) {
        if (r.ok) toast.success(`Teste enviado para o número final ${r.number.slice(-4)}`, { duration: 8000 });
        else toast.error(`Falhou para o número final ${r.number.slice(-4)}: ${r.detail}`, { duration: 12000 });
      }
    },
    onError: (e: any) => {
      const msg = e?.message || "erro desconhecido";
      setTestError(msg);
      toast.error(`Erro no teste: ${msg}`, { duration: 12000 });
    },
  });

  const field = (label: string, node: React.ReactNode, hint?: string) => (
    <div className="space-y-2">
      <label className="text-xs font-bold text-muted-foreground uppercase tracking-widest">{label}</label>
      {node}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
  const inputCls = "bg-task-dark border-white/10 text-white h-12";

  return (
    <Card className="bg-white/[0.02] border-white/5 backdrop-blur-md shadow-2xl">
      <CardHeader>
        <CardTitle className="text-white flex items-center gap-2">
          <MessageCircle className="h-5 w-5 text-primary" /> Notificações no WhatsApp
        </CardTitle>
        <CardDescription className="text-muted-foreground">
          Aviso automático <b>1 dia antes</b> e <b>no dia do evento</b>, com data, hora, cliente,
          local e link do Google Maps — enviado para os seus números. Opções gratuitas:
          <b> Green API</b> (plano Developer, sem mensalidade) e <b>CallMeBot</b>. Ou serviço
          intermediário conectado ao seu WhatsApp atual (Evolution API ou Z-API, via QR Code).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="grid md:grid-cols-2 gap-5">
          {field("Serviço intermediário",
            <select
              value={form.provider}
              onChange={(e) => setForm({ ...form, provider: e.target.value as SettingsForm["provider"] })}
              className={`${inputCls} w-full rounded-md px-3 border`}
            >
              <option value="greenapi">Green API (grátis)</option>
              <option value="callmebot">CallMeBot (grátis)</option>
              <option value="evolution">Evolution API</option>
              <option value="zapi">Z-API</option>
            </select>)}
          {form.provider === "greenapi" ? (
            <>
              {field("idInstance (Green API)",
                <Input placeholder="ex.: 1101000001" value={form.instance}
                  onChange={(e) => setForm({ ...form, instance: e.target.value })} className={inputCls} />,
                "Copie do painel da Green API, na sua instância")}
              {field("apiTokenInstance (Green API)",
                <Input type="password" placeholder="••••••••" value={form.api_token}
                  onChange={(e) => setForm({ ...form, api_token: e.target.value })} className={inputCls} />,
                "Copie do painel da Green API, na sua instância")}
            </>
          ) : form.provider === "callmebot" ? (
            <>
              {field("Chave CallMeBot do 1º número",
                <Input type="password" placeholder="apikey recebida no WhatsApp" value={form.callmebot_key1}
                  onChange={(e) => setForm({ ...form, callmebot_key1: e.target.value })} className={inputCls} />,
                "A chave que o robô +34 621 34 34 03 respondeu para o primeiro número da lista abaixo")}
              {field("Chave CallMeBot do 2º número",
                <Input type="password" placeholder="apikey recebida no WhatsApp" value={form.callmebot_key2}
                  onChange={(e) => setForm({ ...form, callmebot_key2: e.target.value })} className={inputCls} />,
                "A chave que o robô respondeu para o segundo número da lista abaixo")}
            </>
          ) : (
            <>
            {field("URL do serviço (base URL)",
              <Input placeholder="https://sua-evolution.exemplo.com" value={form.base_url}
                onChange={(e) => setForm({ ...form, base_url: e.target.value })} className={inputCls} />,
              form.provider === "zapi" ? "Z-API: https://api.z-api.io" : "Endereço da sua Evolution API")}
            {field("Instância",
              <Input placeholder="nome-da-instancia" value={form.instance}
                onChange={(e) => setForm({ ...form, instance: e.target.value })} className={inputCls} />)}
            {field("Token / chave da API",
              <Input type="password" placeholder="••••••••" value={form.api_token}
                onChange={(e) => setForm({ ...form, api_token: e.target.value })} className={inputCls} />)}
            </>
          )}
          {field("Meus números (com DDI e DDD, separados por vírgula)",
            <Input value={form.numbers}
              onChange={(e) => setForm({ ...form, numbers: e.target.value })} className={inputCls} />)}
          <div className="grid grid-cols-2 gap-4">
            {field("Hora do aviso (1 dia antes)",
              <Input type="number" min={0} max={23} value={form.hour_before}
                onChange={(e) => setForm({ ...form, hour_before: Number(e.target.value) })} className={inputCls} />)}
            {field("Hora do aviso (no dia)",
              <Input type="number" min={0} max={23} value={form.hour_day}
                onChange={(e) => setForm({ ...form, hour_day: Number(e.target.value) })} className={inputCls} />)}
          </div>
        </div>

        <label className="flex items-center gap-3 text-sm font-semibold text-white cursor-pointer">
          <input type="checkbox" checked={form.enabled}
            onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
            className="h-4 w-4 accent-emerald-500" />
          Notificações ativadas
        </label>

        <div className="flex flex-wrap gap-3">
          <Button onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending}
            className="bg-primary hover:bg-primary/90 text-primary-foreground font-bold px-6 h-12">
            {saveMutation.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
            SALVAR
          </Button>
          <Button variant="outline" onClick={() => testMutation.mutate()} disabled={testMutation.isPending}
            className="border-white/15 text-white font-bold px-6 h-12">
            {testMutation.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Send className="h-4 w-4 mr-2" />}
            ENVIAR TESTE AGORA
          </Button>
        </div>
        {testError && (
          <div className="rounded-md border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-200">
            <b>Erro no teste:</b> {testError}
          </div>
        )}
        {testResult && (
          <div className={`rounded-md border p-4 text-sm space-y-1 ${testResult.every((r) => r.ok) ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200" : "border-red-500/40 bg-red-500/10 text-red-200"}`}>
            <b>{testResult.every((r) => r.ok) ? "✅ Teste enviado com sucesso!" : "❌ O teste falhou:"}</b>
            {testResult.map((r) => (
              <p key={r.number}>{r.ok ? "✅" : "❌"} Número final {r.number.slice(-4)}: {r.ok ? "mensagem enviada, confira o WhatsApp" : r.detail}</p>
            ))}
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          {form.provider === "greenapi"
            ? "Green API grátis: crie conta em green-api.com, crie uma instância no plano Developer (US$ 0), conecte seu WhatsApp lendo o QR Code em Aparelhos conectados, copie idInstance e apiTokenInstance do painel, cole aqui, salve e envie o teste."
            : form.provider === "callmebot"
            ? "CallMeBot: salve o robô +34 621 34 34 03 nos contatos de cada número, envie para ele \u201CI allow callmebot to send me messages\u201D, cole aqui a chave que ele responder para cada número, salve e envie o teste."
            : "Antes do teste: crie a instância no serviço escolhido e conecte seu WhatsApp lendo o QR Code no painel dele. Depois cole aqui URL, instância e token, salve e envie o teste."}
        </p>
      </CardContent>
    </Card>
  );
}
