// Extração e leitura automática de valores de contratos em PDF (pt-BR).
// Extrai o texto com pdfjs-dist no navegador e aplica heurísticas.
// Tudo é apenas uma SUGESTÃO: a tela de conferência exige o OK do usuário
// antes de qualquer valor entrar no financeiro.

import { detectStations, detectBrand, type StationItem } from "./stations";

export interface ExtractedContractValues {
  brand: string;
  stations: StationItem[];
  client_name: string;
  total_value: number | null;
  down_payment: number | null;
  balance_remaining: number | null;
  event_date: string; // yyyy-mm-dd
  event_time: string; // HH:mm
  event_location: string;
  event_address: string;
  raw_text: string;
}

export async function extractPdfText(file: File): Promise<string> {
  const pdfjs = await import("pdfjs-dist");
  const workerUrl = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const data = new Uint8Array(await file.arrayBuffer());
  const pdf = await pdfjs.getDocument({ data }).promise;
  let text = "";
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    let lastY: number | null = null;
    for (const item of content.items as any[]) {
      const y = item.transform?.[5];
      if (lastY !== null && y !== undefined && Math.abs(y - lastY) > 2) text += "\n";
      text += `${item.str} `;
      if (y !== undefined) lastY = y;
    }
    text += "\n";
  }
  return text;
}

function parseMoney(raw?: string | null): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[^\d.,]/g, "");
  if (!cleaned) return null;
  // pt-BR: 1.234,56 | 1234,56 | 1.234
  let normalized: string;
  if (cleaned.includes(",")) normalized = cleaned.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) normalized = cleaned.replace(/\./g, "");
  else normalized = cleaned;
  const value = parseFloat(normalized);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function moneyNear(text: string, labels: string[]): number | null {
  for (const label of labels) {
    const re = new RegExp(`${label}[^\\dR$]{0,40}R?\\$?\\s*([\\d.]+,\\d{2}|[\\d.]+)`, "i");
    const m = text.match(re);
    const v = parseMoney(m?.[1]);
    if (v) return v;
  }
  return null;
}

const MONTHS: Record<string, string> = {
  janeiro: "01", fevereiro: "02", "março": "03", marco: "03", abril: "04",
  maio: "05", junho: "06", julho: "07", agosto: "08", setembro: "09",
  outubro: "10", novembro: "11", dezembro: "12",
};

export function parseContractValues(rawText: string): ExtractedContractValues {
  const text = rawText.replace(/\s+/g, " ").trim();
  const result: ExtractedContractValues = {
    brand: "", stations: [],
    client_name: "", total_value: null, down_payment: null, balance_remaining: null,
    event_date: "", event_time: "", event_location: "", event_address: "",
    raw_text: rawText.slice(0, 20000),
  };

  // Cliente / contratante
  const nameMatch =
    text.match(/contratante\s*[:\-]?\s*([A-ZÀ-Ú][\wÀ-ú.' ]{2,60}?)(?=[,.;]?\s+(?:cpf|cnpj|rg|telefone|celular|endere[çc]o|doravante|nacionalidade|estado civil)|[.;])/i) ||
    text.match(/(?:cliente|nome)\s*[:\-]\s*([A-ZÀ-Ú][\wÀ-ú.' ]{2,60}?)(?=[.;]|\s+(?:cpf|telefone))/i);
  if (nameMatch) result.client_name = (nameMatch[1] || "").trim().replace(/\s+/g, " ");

  // Valores
  result.total_value =
    moneyNear(text, ["valor total", "total do contrato", "pre[çc]o total", "valor contratado", "valor"]) ??
    (() => {
      const all = [...text.matchAll(/R\$\s*([\d.]+,\d{2})/g)].map((m) => parseMoney(m[1])).filter(Boolean) as number[];
      return all.length ? Math.max(...all) : null;
    })();
  result.down_payment = moneyNear(text, [
    "entrada", "sinal", "valor de entrada", "primeira parcela", "ato da assinatura",
  ]);
  result.balance_remaining = moneyNear(text, [
    "restante", "saldo", "valor restante", "saldo devedor", "a pagar no dia",
  ]);
  if (result.total_value && result.down_payment && !result.balance_remaining) {
    result.balance_remaining = Math.max(0, result.total_value - result.down_payment);
  }
  if (result.total_value && result.balance_remaining && !result.down_payment) {
    result.down_payment = Math.max(0, result.total_value - result.balance_remaining);
  }

  // Data do evento (preferir perto de "evento/data")
  const datePatterns: Array<{ re: RegExp; written?: boolean }> = [
    { re: /(?:data do evento|evento|realiza[çc][ãa]o)[^\d]{0,30}(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/i },
    { re: /(?:data do evento|evento|realiza[çc][ãa]o)[^\d]{0,30}(\d{1,2})\s+de\s+([a-zç]+)\s+de\s+(\d{4})/i, written: true },
    { re: /(\d{1,2})\s+de\s+(janeiro|fevereiro|março|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\s+de\s+(\d{4})/i, written: true },
    { re: /(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/ },
  ];
  for (const { re, written } of datePatterns) {
    const m = text.match(re);
    if (!m) continue;
    const day = (m[1] || "01").padStart(2, "0");
    const month = written ? MONTHS[(m[2] || "").toLowerCase()] : (m[2] || "01").padStart(2, "0");
    const year = (m[3] || "").length === 2 ? `20${m[3]}` : (m[3] || "");
    if (month) { result.event_date = `${year}-${month}-${day}`; break; }
  }

  // Hora
  const timeMatch =
    text.match(/(?:hor[áa]rio|hora|in[íi]cio|a partir das|às|as)\s*[:\-]?\s*(\d{1,2})[:h](\d{2})?/i) ||
    text.match(/\b(\d{1,2}):(\d{2})\b/);
  if (timeMatch) {
    result.event_time = `${(timeMatch[1] || "00").padStart(2, "0")}:${(timeMatch[2] || "00").padStart(2, "0")}`;
  }

  // Local / endereço
  const locMatch = text.match(/local(?: do evento)?\s*[:\-]\s*([^.;]{3,90})/i);
  if (locMatch) result.event_location = (locMatch[1] || "").trim();
  const addrMatch = text.match(/endere[çc]o(?: do evento)?\s*[:\-]\s*([^.;]{5,140})/i);
  if (addrMatch) result.event_address = (addrMatch[1] || "").trim();

  result.stations = detectStations(text);
  result.brand = detectBrand(text, result.stations);
  return result;
}

export const formatBRL = (v: number | null | undefined) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(Number(v || 0));
