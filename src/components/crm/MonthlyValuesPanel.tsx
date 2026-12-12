import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TrendingUp, Wallet, HandCoins, FileCheck2 } from "lucide-react";
import { formatBRL } from "@/lib/contract-values";
import { BRANDS, STATIONS, brandLabel, normalizeStations } from "@/lib/stations";

// Gestão de valores do mês a partir de todos os contratos cadastrados/enviados.
// "Entrou no mês" = soma das entradas (down_payment) dos contratos cuja
// data do contrato (contract_date, ou criação) cai no mês escolhido.

interface ContractRow {
  id: string;
  total_value: number | null;
  down_payment: number | null;
  balance_remaining: number | null;
  status: string | null;
  contract_date: string | null;
  created_at: string | null;
  event_date_time: string | null;
  service_description: string | null;
  brand?: string | null;
  stations?: unknown;
  clients?: { name: string } | null;
}

const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
const contractMonth = (c: ContractRow) => (c.contract_date || c.created_at || "").slice(0, 7);

export function MonthlyValuesPanel() {
  const [month, setMonth] = useState(() => monthKey(new Date()));

  const { data: contracts = [] } = useQuery({
    queryKey: ["monthly-values-contracts"],
    queryFn: async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("Não autenticado");
      const { data, error } = await supabase
        .from("contracts")
        .select("id,total_value,down_payment,balance_remaining,status,contract_date,created_at,event_date_time,service_description,brand,stations,clients(name)")
        .eq("user_id", session.user.id)
        .order("contract_date", { ascending: false });
      if (error) throw error;
      return (data || []) as unknown as ContractRow[];
    },
  });

  const active = useMemo(
    () => contracts.filter((c) => (c.status || "").toLowerCase() !== "cancelado"),
    [contracts],
  );
  const inMonth = useMemo(() => active.filter((c) => contractMonth(c) === month), [active, month]);

  const totals = useMemo(() => ({
    entered: inMonth.reduce((s, c) => s + Number(c.down_payment || 0), 0),
    pending: inMonth.reduce((s, c) => s + Number(c.balance_remaining ?? Math.max(0, Number(c.total_value || 0) - Number(c.down_payment || 0))), 0),
    closed: inMonth.reduce((s, c) => s + Number(c.total_value || 0), 0),
    count: inMonth.length,
  }), [inMonth]);

  const history = useMemo(() => {
    const rows: Array<{ key: string; label: string; entered: number; closed: number; count: number }> = [];
    const base = new Date(`${month}-01T12:00:00`);
    for (let i = 5; i >= 0; i--) {
      const d = new Date(base.getFullYear(), base.getMonth() - i, 1);
      const key = monthKey(d);
      const list = active.filter((c) => contractMonth(c) === key);
      rows.push({
        key,
        label: d.toLocaleDateString("pt-BR", { month: "short", year: "2-digit" }),
        entered: list.reduce((s, c) => s + Number(c.down_payment || 0), 0),
        closed: list.reduce((s, c) => s + Number(c.total_value || 0), 0),
        count: list.length,
      });
    }
    return rows;
  }, [active, month]);
  const maxEntered = Math.max(1, ...history.map((h) => h.entered));

  const stationRanking = useMemo(() => {
    const map = new Map<string, { label: string; value: number; count: number }>();
    for (const st of STATIONS) map.set(st.id, { label: st.label, value: 0, count: 0 });
    for (const c of inMonth) {
      const items = normalizeStations(c.stations);
      for (const item of items) {
        const entry = map.get(item.id) || { label: item.label, value: 0, count: 0 };
        // valor do item; se não informado, rateia o total do contrato
        entry.value += item.value != null ? Number(item.value) : Number(c.total_value || 0) / Math.max(1, items.length);
        entry.count += 1;
        map.set(item.id, entry);
      }
    }
    return [...map.entries()].map(([id, v]) => ({ id, ...v }))
      .filter((r) => r.count > 0).sort((a, b) => b.value - a.value);
  }, [inMonth]);
  const maxStation = Math.max(1, ...stationRanking.map((r) => r.value));

  const brandTotals = useMemo(() => BRANDS.map((b) => {
    const list = inMonth.filter((c) => c.brand === b.id);
    return {
      ...b, count: list.length,
      entered: list.reduce((s, c) => s + Number(c.down_payment || 0), 0),
      closed: list.reduce((s, c) => s + Number(c.total_value || 0), 0),
    };
  }), [inMonth]);

  const cards = [
    { label: "Entrou no mês (entradas)", value: totals.entered, icon: HandCoins },
    { label: "Falta receber (saldos)", value: totals.pending, icon: Wallet },
    { label: "Total fechado no mês", value: totals.closed, icon: FileCheck2 },
    { label: "Contratos no mês", value: null as number | null, icon: TrendingUp, raw: String(totals.count) },
  ];

  return (
    <Card className="bg-white/[0.02] border-white/5 backdrop-blur-md shadow-2xl">
      <CardHeader className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <CardTitle className="text-white flex items-center gap-2">
          <TrendingUp className="h-5 w-5 text-primary" /> Gestão de valores do mês
        </CardTitle>
        <Input
          type="month"
          value={month}
          onChange={(e) => setMonth(e.target.value || monthKey(new Date()))}
          className="w-44 bg-task-dark border-white/10 text-white"
        />
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {cards.map((c) => (
            <div key={c.label} className="rounded-xl bg-white/[0.03] border border-white/5 p-4">
              <c.icon className="h-5 w-5 text-primary mb-2" />
              <p className="text-2xl font-extrabold text-white">{c.raw ?? formatBRL(c.value)}</p>
              <p className="text-xs text-muted-foreground font-semibold mt-1">{c.label}</p>
            </div>
          ))}
        </div>

        <div>
          <p className="text-xs font-bold text-muted-foreground uppercase tracking-widest mb-3">
            Entradas nos últimos 6 meses
          </p>
          <div className="flex items-end gap-3 h-28">
            {history.map((h) => (
              <button
                key={h.key}
                onClick={() => setMonth(h.key)}
                className="flex-1 flex flex-col items-center gap-2 group"
                title={`${h.label}: ${formatBRL(h.entered)} em ${h.count} contrato(s)`}
              >
                <span className="text-[11px] font-bold text-white/80">{formatBRL(h.entered)}</span>
                <div
                  className={`w-full rounded-t-lg transition-all ${h.key === month ? "bg-primary" : "bg-white/15 group-hover:bg-white/25"}`}
                  style={{ height: `${Math.max(4, (h.entered / maxEntered) * 72)}px` }}
                />
                <span className="text-[11px] text-muted-foreground font-semibold capitalize">{h.label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="grid md:grid-cols-2 gap-6">
          <div>
            <p className="text-xs font-bold text-muted-foreground uppercase tracking-widest mb-3">
              Resultado por estação no mês
            </p>
            <div className="space-y-3">
              {stationRanking.map((r) => (
                <div key={r.id}>
                  <div className="flex justify-between text-sm mb-1">
                    <span className="text-white font-semibold">{r.label}
                      <span className="text-muted-foreground font-normal"> • {r.count} evento(s)</span></span>
                    <span className="text-white font-bold">{formatBRL(r.value)}</span>
                  </div>
                  <div className="h-2.5 rounded-full bg-white/10 overflow-hidden">
                    <div className="h-full rounded-full bg-primary" style={{ width: `${(r.value / maxStation) * 100}%` }} />
                  </div>
                </div>
              ))}
              {stationRanking.length === 0 && (
                <p className="text-sm text-muted-foreground">Sem estações marcadas nos contratos deste mês.</p>
              )}
            </div>
          </div>
          <div>
            <p className="text-xs font-bold text-muted-foreground uppercase tracking-widest mb-3">
              Resultado por marca no mês
            </p>
            <div className="space-y-3">
              {brandTotals.map((b) => (
                <div key={b.id} className="rounded-xl bg-white/[0.03] border border-white/5 p-4 flex items-center justify-between">
                  <div>
                    <p className="text-white font-extrabold">{b.label}</p>
                    <p className="text-xs text-muted-foreground">{b.count} contrato(s) • fechado {formatBRL(b.closed)}</p>
                  </div>
                  <p className="text-xl font-extrabold text-task-green">{formatBRL(b.entered)}</p>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="border-white/5">
                <TableHead>Cliente</TableHead><TableHead>Marca / Estações</TableHead><TableHead>Evento</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="text-right">Já entrou</TableHead>
                <TableHead className="text-right">Restante</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {inMonth.map((c) => (
                <TableRow key={c.id} className="border-white/5">
                  <TableCell className="text-white font-semibold">{c.clients?.name || "—"}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {brandLabel(c.brand)}
                    {normalizeStations(c.stations).length > 0 &&
                      ` • ${normalizeStations(c.stations).map((x) => x.label).join(", ")}`}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {c.event_date_time
                      ? new Date(c.event_date_time).toLocaleDateString("pt-BR")
                      : "—"}
                    {c.service_description ? ` • ${c.service_description}` : ""}
                  </TableCell>
                  <TableCell className="text-right text-white">{formatBRL(c.total_value)}</TableCell>
                  <TableCell className="text-right text-task-green">{formatBRL(c.down_payment)}</TableCell>
                  <TableCell className="text-right text-white">{formatBRL(c.balance_remaining)}</TableCell>
                  <TableCell><Badge variant="outline">{c.status || "—"}</Badge></TableCell>
                </TableRow>
              ))}
              {inMonth.length === 0 && (
                <TableRow className="border-white/5">
                  <TableCell colSpan={7} className="text-center text-muted-foreground py-8">
                    Nenhum contrato neste mês. Envie contratos em “Meus Contratos” para alimentar este painel.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}
