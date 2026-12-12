import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FileUp, FileText, Search, Trash2, Download, Eye, Loader2, CheckCircle2, XCircle } from "lucide-react";
import { toast } from "sonner";
import {
  extractPdfText, parseContractValues, formatBRL, type ExtractedContractValues,
} from "@/lib/contract-values";
import { MonthlyValuesPanel } from "@/components/crm/MonthlyValuesPanel";
import { BRANDS, STATIONS } from "@/lib/stations";

export const Route = createFileRoute("/_authenticated/meus-contratos")({
  component: MeusContratosComponent,
});

interface UploadedFile {
  id: string;
  file_name: string;
  file_path: string;
  status: string; // pendente_conferencia | confirmado
  extracted: Partial<ExtractedContractValues> | null;
  contract_id: string | null;
  created_at: string;
}

interface QueueItem {
  name: string;
  state: "aguardando" | "lendo" | "enviando" | "pronto" | "erro";
  detail?: string;
}

const BUCKET = "contract-pdfs";

function MeusContratosComponent() {
  const [search, setSearch] = useState("");
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [reviewing, setReviewing] = useState<UploadedFile | null>(null);
  const [form, setForm] = useState<ExtractedContractValues | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();

  const { data: files = [], isLoading } = useQuery({
    queryKey: ["uploaded-contract-files"],
    queryFn: async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("Não autenticado");
      const { data, error } = await supabase
        .from("uploaded_contract_files" as any)
        .select("*")
        .eq("user_id", session.user.id)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data || []) as unknown as UploadedFile[];
    },
  });

  const filtered = useMemo(
    () => files.filter((f) =>
      f.file_name.toLowerCase().includes(search.toLowerCase()) ||
      (f.extracted?.client_name || "").toLowerCase().includes(search.toLowerCase())),
    [files, search],
  );

  async function handleFiles(selected: FileList | null) {
    if (!selected?.length) return;
    const list = Array.from(selected).filter((f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf"));
    if (!list.length) { toast.error("Selecione arquivos PDF."); return; }
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) { toast.error("Não autenticado"); return; }

    setQueue(list.map((f) => ({ name: f.name, state: "aguardando" })));
    const update = (i: number, patch: Partial<QueueItem>) =>
      setQueue((q) => q.map((item, idx) => (idx === i ? { ...item, ...patch } : item)));

    for (let i = 0; i < list.length; i++) {
      const file = list[i]!;
      try {
        update(i, { state: "lendo" });
        let extracted: ExtractedContractValues | null = null;
        try {
          extracted = parseContractValues(await extractPdfText(file));
        } catch {
          extracted = null; // PDF escaneado/sem texto: conferência manual
        }
        update(i, { state: "enviando" });
        const safeName = file.name.replace(/[^\w.\-]+/g, "_");
        const filePath = `uploads/${session.user.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safeName}`;
        const { error: upError } = await supabase.storage.from(BUCKET).upload(filePath, file);
        if (upError) throw upError;
        const { error: dbError } = await supabase.from("uploaded_contract_files" as any).insert({
          user_id: session.user.id,
          file_name: file.name,
          file_path: filePath,
          status: "pendente_conferencia",
          extracted: extracted ? { ...extracted, raw_text: undefined } : null,
        } as any);
        if (dbError) throw dbError;
        update(i, { state: "pronto", detail: extracted?.total_value ? `Total lido: ${formatBRL(extracted.total_value)}` : "Sem valores lidos — confira manualmente" });
      } catch (e: any) {
        update(i, { state: "erro", detail: e?.message || "erro no envio" });
      }
    }
    queryClient.invalidateQueries({ queryKey: ["uploaded-contract-files"] });
    toast.success("Envio concluído. Confira os valores de cada contrato para lançar no financeiro.");
    if (fileRef.current) fileRef.current.value = "";
  }

  function openReview(file: UploadedFile) {
    const ex = file.extracted || {};
    setForm({
      brand: ex.brand || "",
      stations: ex.stations || [],
      client_name: ex.client_name || "",
      total_value: ex.total_value ?? null,
      down_payment: ex.down_payment ?? null,
      balance_remaining: ex.balance_remaining ?? null,
      event_date: ex.event_date || "",
      event_time: ex.event_time || "",
      event_location: ex.event_location || "",
      event_address: ex.event_address || "",
      raw_text: "",
    });
    setReviewing(file);
  }

  const confirmMutation = useMutation({
    mutationFn: async () => {
      if (!reviewing || !form) return;
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("Não autenticado");
      const total = Number(form.total_value || 0);
      const down = Number(form.down_payment || 0);
      const balance = form.balance_remaining != null ? Number(form.balance_remaining) : Math.max(0, total - down);

      // Cliente: reaproveita pelo nome ou cria
      let clientId: string | null = null;
      const name = form.client_name.trim();
      if (name) {
        const { data: existing } = await supabase
          .from("clients").select("id").eq("user_id", session.user.id).ilike("name", name).maybeSingle();
        clientId = (existing as any)?.id || null;
        if (!clientId) {
          const { data: created, error } = await supabase
            .from("clients").insert({ user_id: session.user.id, name } as any).select("id").single();
          if (error) throw error;
          clientId = (created as any).id;
        }
      }
      if (!clientId) throw new Error("Informe o nome do cliente para lançar o contrato.");

      const eventDateTime = form.event_date
        ? new Date(`${form.event_date}T${form.event_time || "00:00"}:00`).toISOString()
        : null;
      const { data: contract, error: cError } = await supabase
        .from("contracts")
        .insert({
          user_id: session.user.id,
          client_id: clientId,
          total_value: total,
          down_payment: down,
          balance_remaining: balance,
          status: "Fechado",
          contract_date: new Date().toISOString().slice(0, 10),
          event_date_time: eventDateTime,
          brand: form.brand || null,
          stations: form.stations || [],
          event_location: form.event_location || null,
          event_address: form.event_address || null,
          service_description: `Contrato enviado: ${reviewing.file_name}`,
        } as any)
        .select("id")
        .single();
      if (cError) throw cError;

      const { error: uError } = await supabase
        .from("uploaded_contract_files" as any)
        .update({ status: "confirmado", contract_id: (contract as any).id, extracted: { ...form, raw_text: undefined } } as any)
        .eq("id", reviewing.id);
      if (uError) throw uError;
    },
    onSuccess: () => {
      toast.success("Contrato lançado! Os valores já entraram na gestão do mês.");
      setReviewing(null); setForm(null);
      queryClient.invalidateQueries({ queryKey: ["uploaded-contract-files"] });
      queryClient.invalidateQueries({ queryKey: ["monthly-values-contracts"] });
    },
    onError: (e: any) => toast.error(`Erro ao lançar: ${e.message}`),
  });

  const deleteMutation = useMutation({
    mutationFn: async (file: UploadedFile) => {
      await supabase.storage.from(BUCKET).remove([file.file_path]);
      const { error } = await supabase.from("uploaded_contract_files" as any).delete().eq("id", file.id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Arquivo excluído.");
      queryClient.invalidateQueries({ queryKey: ["uploaded-contract-files"] });
    },
    onError: (e: any) => toast.error(`Erro ao excluir: ${e.message}`),
  });

  async function openFile(file: UploadedFile, download = false) {
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(file.file_path, 300, { download });
    if (error || !data) { toast.error("Erro ao gerar link do arquivo."); return; }
    window.open(data.signedUrl, "_blank");
  }

  const numField = (label: string, key: "total_value" | "down_payment" | "balance_remaining") => (
    <div className="space-y-2">
      <label className="text-xs font-bold text-muted-foreground uppercase tracking-widest">{label} (R$)</label>
      <Input type="number" step="0.01" min="0" value={form?.[key] ?? ""}
        onChange={(e) => setForm((f) => f && { ...f, [key]: e.target.value === "" ? null : Number(e.target.value) })}
        className="bg-task-dark border-white/10 text-white h-11" />
    </div>
  );
  const textField = (label: string, key: keyof ExtractedContractValues, type = "text") => (
    <div className="space-y-2">
      <label className="text-xs font-bold text-muted-foreground uppercase tracking-widest">{label}</label>
      <Input type={type} value={String(form?.[key] ?? "")}
        onChange={(e) => setForm((f) => f && { ...f, [key]: e.target.value })}
        className="bg-task-dark border-white/10 text-white h-11" />
    </div>
  );

  return (
    <div className="flex flex-col gap-10 p-10 max-w-7xl mx-auto w-full animate-in fade-in duration-500">
      <div>
        <h1 className="text-4xl font-extrabold tracking-tight text-white mb-2">Meus Contratos</h1>
        <p className="text-muted-foreground font-medium">
          Envie vários contratos em PDF de uma vez. O sistema lê os valores e você confere
          antes de lançar — nada entra no financeiro sem o seu OK.
        </p>
      </div>

      <Card className="bg-white/[0.02] border-white/5 backdrop-blur-md shadow-2xl">
        <CardHeader><CardTitle className="text-white flex items-center gap-2">
          <FileUp className="h-5 w-5 text-primary" /> Enviar contratos (PDF)
        </CardTitle></CardHeader>
        <CardContent className="space-y-5">
          <input ref={fileRef} type="file" accept="application/pdf,.pdf" multiple className="hidden"
            onChange={(e) => handleFiles(e.target.files)} />
          <Button onClick={() => fileRef.current?.click()}
            className="bg-primary hover:bg-primary/90 text-primary-foreground font-bold px-8 h-12">
            <FileUp className="h-4 w-4 mr-2" /> SELECIONAR VÁRIOS PDFs
          </Button>
          {queue.length > 0 && (
            <div className="space-y-2">
              {queue.map((item, i) => (
                <div key={i} className="flex items-center gap-3 rounded-lg bg-white/[0.03] border border-white/5 px-4 py-3">
                  {item.state === "pronto" ? <CheckCircle2 className="h-4 w-4 text-task-green shrink-0" />
                    : item.state === "erro" ? <XCircle className="h-4 w-4 text-destructive shrink-0" />
                    : <Loader2 className="h-4 w-4 animate-spin text-primary shrink-0" />}
                  <span className="text-sm text-white font-semibold truncate">{item.name}</span>
                  <span className="text-xs text-muted-foreground ml-auto text-right">
                    {item.state === "aguardando" && "Na fila…"}
                    {item.state === "lendo" && "Lendo valores…"}
                    {item.state === "enviando" && "Enviando…"}
                    {(item.state === "pronto" || item.state === "erro") && item.detail}
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <MonthlyValuesPanel />

      <Card className="bg-white/[0.02] border-white/5 backdrop-blur-md shadow-2xl">
        <CardHeader className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <CardTitle className="text-white flex items-center gap-2">
            <FileText className="h-5 w-5 text-primary" /> Contratos enviados
          </CardTitle>
          <div className="relative w-full md:w-72">
            <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input placeholder="Buscar por arquivo ou cliente…" value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 bg-task-dark border-white/10 text-white h-11" />
          </div>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader><TableRow className="border-white/5">
                <TableHead>Arquivo</TableHead><TableHead>Cliente (lido)</TableHead>
                <TableHead className="text-right">Total (lido)</TableHead>
                <TableHead>Enviado em</TableHead><TableHead>Status</TableHead>
                <TableHead className="text-right">Ações</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {filtered.map((f) => (
                  <TableRow key={f.id} className="border-white/5">
                    <TableCell className="text-white font-semibold">{f.file_name}</TableCell>
                    <TableCell className="text-muted-foreground">{f.extracted?.client_name || "—"}</TableCell>
                    <TableCell className="text-right text-white">{formatBRL(f.extracted?.total_value)}</TableCell>
                    <TableCell className="text-muted-foreground">{new Date(f.created_at).toLocaleDateString("pt-BR")}</TableCell>
                    <TableCell>
                      {f.status === "confirmado"
                        ? <Badge className="bg-task-green/15 text-task-green border-task-green/30">Lançado</Badge>
                        : <Badge variant="outline" className="text-amber-300 border-amber-300/40">Conferir valores</Badge>}
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        {f.status !== "confirmado" && (
                          <Button size="sm" onClick={() => openReview(f)}
                            className="bg-primary hover:bg-primary/90 text-primary-foreground font-bold">
                            Conferir e lançar
                          </Button>
                        )}
                        <Button variant="ghost" size="icon" title="Abrir" onClick={() => openFile(f)}>
                          <Eye className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="icon" title="Baixar" onClick={() => openFile(f, true)}>
                          <Download className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="icon" title="Excluir"
                          onClick={() => confirm(`Excluir "${f.file_name}"?`) && deleteMutation.mutate(f)}>
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
                {!isLoading && filtered.length === 0 && (
                  <TableRow className="border-white/5">
                    <TableCell colSpan={6} className="text-center text-muted-foreground py-8">
                      Nenhum contrato enviado ainda.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Dialog open={!!reviewing} onOpenChange={(open) => { if (!open) { setReviewing(null); setForm(null); } }}>
        <DialogContent className="sm:max-w-[640px] bg-task-dark border-white/10 text-white max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Conferir valores — {reviewing?.file_name}</DialogTitle>
          </DialogHeader>
          {form && (
            <div className="grid md:grid-cols-2 gap-4 py-2">
              <div className="space-y-2">
                <label className="text-xs font-bold text-muted-foreground uppercase tracking-widest">Marca / empresa</label>
                <select value={form.brand}
                  onChange={(e) => setForm((f) => f && { ...f, brand: e.target.value })}
                  className="w-full bg-task-dark border border-white/10 text-white h-11 rounded-md px-3">
                  <option value="">Selecione…</option>
                  {BRANDS.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
                </select>
              </div>
              <div className="space-y-2">
                <label className="text-xs font-bold text-muted-foreground uppercase tracking-widest">Cliente</label>
                <Input value={form.client_name}
                  onChange={(e) => setForm((f) => f && { ...f, client_name: e.target.value })}
                  className="bg-task-dark border-white/10 text-white h-11" />
              </div>
              <div className="md:col-span-2 space-y-2">
                <label className="text-xs font-bold text-muted-foreground uppercase tracking-widest">
                  Estações / serviços (marque e informe o valor de cada uma, se tiver)
                </label>
                <div className="grid md:grid-cols-2 gap-2">
                  {STATIONS.map((st) => {
                    const item = form.stations.find((x) => x.id === st.id);
                    return (
                      <div key={st.id} className="flex items-center gap-2 rounded-lg bg-white/[0.03] border border-white/5 px-3 py-2">
                        <input type="checkbox" checked={!!item} className="h-4 w-4 accent-emerald-500"
                          onChange={(e) => setForm((f) => {
                            if (!f) return f;
                            const stations = e.target.checked
                              ? [...f.stations, { id: st.id, label: st.label, value: null }]
                              : f.stations.filter((x) => x.id !== st.id);
                            return { ...f, stations, brand: f.brand || st.brand };
                          })} />
                        <span className="text-sm text-white font-semibold flex-1">{st.label}</span>
                        {item && (
                          <Input type="number" step="0.01" min="0" placeholder="R$"
                            value={item.value ?? ""}
                            onChange={(e) => setForm((f) => f && {
                              ...f,
                              stations: f.stations.map((x) => x.id === st.id
                                ? { ...x, value: e.target.value === "" ? null : Number(e.target.value) } : x),
                            })}
                            className="w-28 bg-task-dark border-white/10 text-white h-9" />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
              {numField("Valor total", "total_value")}
              {numField("Entrada / sinal (já entrou)", "down_payment")}
              {numField("Restante a receber", "balance_remaining")}
              {textField("Data do evento", "event_date", "date")}
              {textField("Hora do evento", "event_time", "time")}
              {textField("Local do evento", "event_location")}
              <div className="md:col-span-2">{textField("Endereço (para o Google Maps)", "event_address")}</div>
              <p className="md:col-span-2 text-xs text-muted-foreground">
                Valores lidos automaticamente do PDF — corrija o que estiver errado.
                Ao confirmar, o contrato entra na gestão de valores do mês e o evento
                passa a gerar os avisos no WhatsApp (1 dia antes e no dia).
              </p>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => { setReviewing(null); setForm(null); }}
              className="border-white/15 text-white">Cancelar</Button>
            <Button onClick={() => confirmMutation.mutate()} disabled={confirmMutation.isPending}
              className="bg-primary hover:bg-primary/90 text-primary-foreground font-bold">
              {confirmMutation.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Confirmar e lançar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
