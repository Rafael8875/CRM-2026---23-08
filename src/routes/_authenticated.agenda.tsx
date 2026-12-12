import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Plus, Calendar, Clock, MapPin, Trash2, X, ChevronLeft, ChevronRight } from "lucide-react";
import { toast } from "sonner";
import { BRANDS, STATIONS, brandLabel, normalizeStations } from "@/lib/stations";

export const Route = createFileRoute("/_authenticated/agenda")({
  component: AgendaComponent,
});

const MONTH_NAMES = ["Janeiro","Fevereiro","Março","Abril","Maio","Junho","Julho","Agosto","Setembro","Outubro","Novembro","Dezembro"];
const DAY_NAMES = ["Seg","Ter","Qua","Qui","Sex","Sab","Dom"];

interface ManualEvent {
  id: string;
  title: string;
  date: string;
  event_time?: string;
  location?: string;
  client_name?: string;
  status: string;
}

function MiniMonth({ year, month, events, contracts, onDayClick, selectedDate }: {
  year: number;
  month: number;
  events: ManualEvent[];
  contracts: any[];
  onDayClick: (date: string) => void;
  selectedDate: string | null;
}) {
  const firstDay = (new Date(year, month, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const today = new Date();

  const getEvents = (day: number) => {
    const dateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const c = contracts.filter((ct) => ct.event_date === dateStr);
    const m = events.filter((e) => e.date === dateStr);
    return { contracts: c, manual: m, total: c.length + m.length };
  };

  return (
    <Card className="bg-white/[0.02] border-white/5 overflow-hidden">
      <CardHeader className="p-3 pb-1">
        <CardTitle className="text-white text-sm font-bold text-center uppercase tracking-wider">{MONTH_NAMES[month]}</CardTitle>
      </CardHeader>
      <CardContent className="p-2 pt-0">
        <div className="grid grid-cols-7 gap-0">
          {DAY_NAMES.map((d, idx) => (
            <div key={d} className={`text-center text-[11px] font-black text-primary/80 py-1 uppercase select-none ${idx < DAY_NAMES.length - 1 ? "border-r border-white/10" : ""}`} data-gramm="false" spellCheck="false" autoComplete="off">{d}</div>
          ))}
          {Array.from({ length: firstDay }).map((_, i) => <div key={`e-${i}`} />)}
          {Array.from({ length: daysInMonth }).map((_, i) => {
            const day = i + 1;
            const dateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
            const ev = getEvents(day);
            const isToday = today.getFullYear() === year && today.getMonth() === month && today.getDate() === day;
            const isSelected = selectedDate === dateStr;
            return (
              <button
                key={day}
                onClick={() => onDayClick(dateStr)}
                className={`relative h-8 rounded-lg text-xs font-black transition-all ${
                  isSelected ? "bg-primary text-white shadow-lg shadow-primary/30" 
                  : isToday ? "bg-primary/20 text-primary border border-primary/30" 
                  : ev.total > 0 ? "bg-white/5 text-white hover:bg-white/10 border border-white/10" 
                  : "text-white/70 hover:bg-white/5 hover:text-white"
                }`}
              >
                {day}
                {ev.total > 0 && (
                  <div className="absolute -bottom-1 left-1/2 -translate-x-1/2 flex gap-0.5">
                    {ev.contracts.length > 0 && <div className="w-1.5 h-1.5 rounded-full bg-blue-400 shadow-sm shadow-blue-400/50" />}
                    {ev.manual.length > 0 && <div className="w-1.5 h-1.5 rounded-full bg-green-400 shadow-sm shadow-green-400/50" />}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

function AgendaComponent() {
  const queryClient = useQueryClient();
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [newEvent, setNewEvent] = useState({ title: "", time: "", location: "", client_name: "" });
  const [viewYear, setViewYear] = useState(new Date().getFullYear());
  const [brandFilter, setBrandFilter] = useState("");
  const [stationFilter, setStationFilter] = useState("");

  const { data: contracts = [] } = useQuery({
    queryKey: ["agenda-contracts"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("contracts")
        .select("id, event_date, event_date_time, event_start_time, event_end_time, event_location, event_address, description, service_description, contratante_name, status, total_value, brand, stations, clients(name)")
        .order("event_date_time");
      if (error) throw error;
      return (data || []).map((ct: any) => ({
        ...ct,
        event_date: ct.event_date || (ct.event_date_time ? ct.event_date_time.slice(0, 10) : null),
        event_start_time: ct.event_start_time || (ct.event_date_time
          ? new Date(ct.event_date_time).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : ""),
        contratante_name: ct.contratante_name || ct.clients?.name || "",
        description: ct.description || ct.service_description || "",
      })).filter((ct: any) => ct.event_date);
    },
  });

  const { data: manualEvents = [] } = useQuery({
    queryKey: ["manual-events"],
    queryFn: async () => {
      const { data, error } = await supabase.from("event_reminders" as any).select("*").order("event_date");
      if (error) return [];
      return (data || []) as ManualEvent[];
    },
  });

  const addEventMutation = useMutation({
    mutationFn: async (event: typeof newEvent & { date: string }) => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("Não autenticado");
      const { error } = await supabase.from("event_reminders" as any).insert({
        title: event.title, event_date: event.date, event_time: event.time || null,
        location: event.location || null, client_name: event.client_name || null,
        status: "Confirmado", user_id: session.user.id,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["manual-events"] });
      toast.success("Evento adicionado!");
      setShowAddModal(false);
      setNewEvent({ title: "", time: "", location: "", client_name: "" });
    },
    onError: (err: any) => toast.error(err.message),
  });

  const deleteEventMutation = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("event_reminders" as any).delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["manual-events"] }); toast.success("Evento removido!"); },
  });

  const filteredContracts = contracts.filter((ct: any) =>
    (!brandFilter || ct.brand === brandFilter) &&
    (!stationFilter || normalizeStations(ct.stations).some((x) => x.id === stationFilter)));

  const getEventsForDate = (dateStr: string) => {
    const c = filteredContracts.filter((ct) => ct.event_date === dateStr).map((ct) => ({
      id: ct.id, title: ct.description || "Evento", date: ct.event_date, time: ct.event_start_time || "",
      location: ct.event_location || "", client_name: ct.contratante_name || "", status: ct.status,
      type: "contract" as const, value: ct.total_value,
      brand: ct.brand, stations: normalizeStations(ct.stations),
    }));
    const m = manualEvents.filter((e) => e.date === dateStr).map((e) => ({ ...e, type: "manual" as const }));
    return [...c, ...m];
  };

  const formatCurrency = (v: number) => v?.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) || "";
  const selectedEvents = selectedDate ? getEventsForDate(selectedDate) : [];

  return (
    <div className="p-8">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-3xl font-black tracking-tight text-white">Agenda</h1>
          <p className="text-muted-foreground mt-1">Calendário de eventos e compromissos</p>
        </div>
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="icon" onClick={() => setViewYear(viewYear - 1)} className="text-white hover:bg-white/5"><ChevronLeft className="h-5 w-5" /></Button>
          <span className="text-white font-bold text-lg">{viewYear}</span>
          <Button variant="ghost" size="icon" onClick={() => setViewYear(viewYear + 1)} className="text-white hover:bg-white/5"><ChevronRight className="h-5 w-5" /></Button>
          <Button variant="outline" onClick={() => { setViewYear(new Date().getFullYear()); setSelectedDate(null); }} className="border-white/10 text-white hover:bg-white/5 ml-2">Hoje</Button>
          <Button onClick={() => setShowAddModal(true)} className="bg-primary hover:bg-primary/90 text-primary-foreground font-bold">
            <Plus className="h-4 w-4 mr-2" /> Marcar Evento
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 mb-6">
        <span className="text-sm font-bold text-muted-foreground">Filtrar:</span>
        <select value={brandFilter} onChange={(e) => setBrandFilter(e.target.value)}
          className="bg-white/[0.05] border border-white/10 text-white rounded-lg px-3 h-10 font-semibold">
          <option value="">Todas as marcas</option>
          {BRANDS.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
        </select>
        <select value={stationFilter} onChange={(e) => setStationFilter(e.target.value)}
          className="bg-white/[0.05] border border-white/10 text-white rounded-lg px-3 h-10 font-semibold">
          <option value="">Todas as estações</option>
          {STATIONS.map((st) => <option key={st.id} value={st.id}>{st.label}</option>)}
        </select>
        {(brandFilter || stationFilter) && (
          <span className="text-sm text-muted-foreground">{filteredContracts.length} evento(s) no filtro</span>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 mb-6">
        {Array.from({ length: 12 }).map((_, i) => (
          <MiniMonth
            key={i}
            year={viewYear}
            month={i}
            events={manualEvents}
            contracts={filteredContracts}
            onDayClick={setSelectedDate}
            selectedDate={selectedDate}
          />
        ))}
      </div>

      {selectedDate && (
        <Card className="bg-white/[0.02] border-white/5">
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <CardTitle className="text-white text-sm font-bold flex items-center gap-2">
              <Calendar className="h-4 w-4 text-primary" />
              {new Date(selectedDate + "T12:00:00").toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
            </CardTitle>
            <Button variant="ghost" size="icon" onClick={() => setSelectedDate(null)} className="text-white hover:bg-white/5"><X className="h-4 w-4" /></Button>
          </CardHeader>
          <CardContent>
            {selectedEvents.length === 0 ? (
              <div className="text-center py-6 text-muted-foreground/50 text-sm">
                <p className="mb-3">Nenhum evento neste dia</p>
                <Button variant="outline" size="sm" className="border-primary/30 text-primary hover:bg-primary/10 text-xs" onClick={() => setShowAddModal(true)}>
                  <Plus className="h-3 w-3 mr-1" /> Marcar Evento
                </Button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {selectedEvents.map((ev) => (
                  <div key={ev.id} className={`p-3 rounded-xl border ${ev.type === "contract" ? "bg-blue-500/5 border-blue-500/20" : "bg-green-500/5 border-green-500/20"}`}>
                    <div className="flex items-start justify-between">
                      <div className="space-y-1 flex-1">
                        <p className="text-sm font-bold text-white">{ev.client_name || ev.title}</p>
                        {(ev as any).time && <p className="text-xs text-muted-foreground flex items-center gap-1"><Clock className="h-3 w-3" /> {(ev as any).time}</p>}
                        {ev.location && <p className="text-xs text-muted-foreground flex items-center gap-1"><MapPin className="h-3 w-3" /> {ev.location}</p>}
                        {ev.type === "contract" && ((ev as any).brand || (ev as any).stations?.length > 0) && (
                          <p className="text-xs text-muted-foreground">
                            {(ev as any).brand ? brandLabel((ev as any).brand) : ""}
                            {(ev as any).stations?.length > 0 ? ` • ${(ev as any).stations.map((x: any) => x.label).join(", ")}` : ""}
                          </p>
                        )}
                        {ev.type === "contract" && "value" in ev && (ev as any).value && <p className="text-xs text-primary font-bold">{formatCurrency((ev as any).value)}</p>}
                        <span className={`inline-block text-[9px] font-bold uppercase px-2 py-0.5 rounded-full ${ev.status === "Fechado" ? "bg-green-500/20 text-green-400" : ev.status === "Confirmado" ? "bg-blue-500/20 text-blue-400" : "bg-yellow-500/20 text-yellow-400"}`}>
                          {ev.status}
                        </span>
                      </div>
                      {ev.type === "manual" && (
                        <Button variant="ghost" size="icon" className="h-6 w-6 text-red-400 hover:text-red-300 hover:bg-red-500/10" onClick={() => deleteEventMutation.mutate(ev.id)}>
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {showAddModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#0a0a0f] border border-white/10 rounded-2xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-white">Marcar Evento</h2>
              <Button variant="ghost" size="icon" onClick={() => setShowAddModal(false)} className="text-white hover:bg-white/5"><X className="h-4 w-4" /></Button>
            </div>
            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-white/60 text-[10px] font-bold uppercase">Título do Evento</label>
                <Input placeholder="Ex: Casamento João e Maria" value={newEvent.title} onChange={(e) => setNewEvent({ ...newEvent, title: e.target.value })} className="bg-white/[0.05] border-white/10" />
              </div>
              <div className="space-y-1">
                <label className="text-white/60 text-[10px] font-bold uppercase">Data</label>
                <Input type="date" value={selectedDate || ""} onChange={(e) => setSelectedDate(e.target.value)} className="bg-white/[0.05] border-white/10" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-white/60 text-[10px] font-bold uppercase">Horário</label>
                  <Input type="time" value={newEvent.time} onChange={(e) => setNewEvent({ ...newEvent, time: e.target.value })} className="bg-white/[0.05] border-white/10" />
                </div>
                <div className="space-y-1">
                  <label className="text-white/60 text-[10px] font-bold uppercase">Cliente</label>
                  <Input placeholder="Nome do cliente" value={newEvent.client_name} onChange={(e) => setNewEvent({ ...newEvent, client_name: e.target.value })} className="bg-white/[0.05] border-white/10" />
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-white/60 text-[10px] font-bold uppercase">Local</label>
                <Input placeholder="Endereço ou local do evento" value={newEvent.location} onChange={(e) => setNewEvent({ ...newEvent, location: e.target.value })} className="bg-white/[0.05] border-white/10" />
              </div>
            </div>
            <Button onClick={() => {
              if (!newEvent.title.trim()) { toast.error("Preencha o título"); return; }
              if (!selectedDate) { toast.error("Selecione a data"); return; }
              addEventMutation.mutate({ ...newEvent, date: selectedDate });
            }} className="w-full bg-primary hover:bg-primary/90 text-primary-foreground font-bold" disabled={addEventMutation.isPending}>
              {addEventMutation.isPending ? "Salvando..." : "SALVAR EVENTO"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
