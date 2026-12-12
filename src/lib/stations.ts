// Marcas e estações/serviços do Rafael.
// Adry Gourmet (adrygourmet.site) e Top Drinks (topdrinks.online).

export const BRANDS = [
  { id: "adry_gourmet", label: "Adry Gourmet" },
  { id: "top_drinks", label: "Top Drinks" },
] as const;
export type BrandId = (typeof BRANDS)[number]["id"];
export const brandLabel = (id?: string | null) =>
  BRANDS.find((b) => b.id === id)?.label || "—";

export interface StationItem {
  id: string;
  label: string;
  value?: number | null;
}

export const STATIONS = [
  { id: "churros", label: "Churros", brand: "adry_gourmet" as BrandId, keywords: ["churros", "churro"] },
  { id: "acai", label: "Açaí", brand: "adry_gourmet" as BrandId, keywords: ["açaí", "acai"] },
  { id: "mini_hamburguer", label: "Mini Hambúrguer Gourmet", brand: "adry_gourmet" as BrandId, keywords: ["mini hambúrguer", "mini hamburguer", "hambúrguer gourmet", "hamburguer"] },
  { id: "pastel", label: "Pastel", brand: "adry_gourmet" as BrandId, keywords: ["mini pastel", "pastel", "pastéis", "pasteis"] },
  { id: "mini_pizza", label: "Mini Pizza", brand: "adry_gourmet" as BrandId, keywords: ["mini pizza", "pizza"] },
  { id: "batatinha", label: "Batatinha", brand: "adry_gourmet" as BrandId, keywords: ["batatinha", "batata frita"] },
  { id: "drink", label: "Drink / Bancada de Drinks", brand: "top_drinks" as BrandId, keywords: ["bancada de drinks", "drinks", "drink", "coquetel"] },
] as const;

export const stationLabel = (id: string) =>
  STATIONS.find((s) => s.id === id)?.label || id;

export function detectStations(text: string): StationItem[] {
  const lower = ` ${text.toLowerCase()} `;
  const found: StationItem[] = [];
  for (const station of STATIONS) {
    if (station.keywords.some((k) => lower.includes(k))) {
      found.push({ id: station.id, label: station.label, value: null });
    }
  }
  return found;
}

export function detectBrand(text: string, stations: StationItem[]): BrandId | "" {
  const lower = text.toLowerCase();
  if (lower.includes("top drinks") || lower.includes("topdrinks")) return "top_drinks";
  if (lower.includes("adry gourmet") || lower.includes("adrygourmet")) return "adry_gourmet";
  if (stations.length && stations.every((s) => s.id === "drink")) return "top_drinks";
  if (stations.length) return "adry_gourmet";
  return "";
}

export function normalizeStations(raw: unknown): StationItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item: any) =>
      typeof item === "string"
        ? { id: item, label: stationLabel(item), value: null }
        : { id: String(item?.id || ""), label: item?.label || stationLabel(String(item?.id || "")), value: item?.value ?? null },
    )
    .filter((s) => s.id);
}
