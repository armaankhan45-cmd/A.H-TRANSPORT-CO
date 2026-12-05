/** Reads an invoice (PDF or photo) in the browser and guesses LR / TCC fields. Everything is editable afterwards. */
export interface Guess { invoiceNo?: string; date?: string; consignor?: string; consignee?: string; address?: string; vehicleNo?: string; goods?: string; net?: string; from?: string; to?: string }

export async function readText(file: File, onStatus?: (s: string) => void): Promise<string> {
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
    const pdfjs = await import("pdfjs-dist");
    const worker = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
    pdfjs.GlobalWorkerOptions.workerSrc = worker;
    const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    let out = "";
    for (let i = 1; i <= Math.min(doc.numPages, 3); i++) {
      const c = await (await doc.getPage(i)).getTextContent();
      // group items by line using their y position
      const rows = new Map<number, { x: number; s: string }[]>();
      for (const it of c.items as { str: string; transform: number[] }[]) {
        const y = Math.round(it.transform[5] / 3); const r = rows.get(y) || []; r.push({ x: it.transform[4], s: it.str }); rows.set(y, r);
      }
      out += [...rows.entries()].sort((a, b) => b[0] - a[0]).map(([, r]) => r.sort((a, b) => a.x - b.x).map((t) => t.s).join(" ")).join("\n") + "\n";
    }
    if (out.replace(/\s/g, "").length > 40) return out;
    onStatus?.("Scanned PDF — reading the picture…");
  }
  onStatus?.("Reading the picture (first time takes a moment)…");
  const { createWorker } = await import("tesseract.js");
  const w = await createWorker("eng");
  try {
    let img: Blob = file;
    if (file.type === "application/pdf") {
      const pdfjs = await import("pdfjs-dist");
      const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
      const pg = await doc.getPage(1); const vp = pg.getViewport({ scale: 2 });
      const cv = document.createElement("canvas"); cv.width = vp.width; cv.height = vp.height;
      await pg.render({ canvas: cv, viewport: vp }).promise;
      img = await new Promise<Blob>((res) => cv.toBlob((b) => res(b as Blob), "image/png"));
    }
    return (await w.recognize(img)).data.text;
  } finally { await w.terminate(); }
}

const clean = (s: string) => s.replace(/\s+/g, " ").replace(/^[\s:.\-–]+|[\s:.\-–]+$/g, "").trim();

export function guessFields(text: string, knownNames: string[] = []): Guess {
  const g: Guess = {};
  const lines = text.split(/\r?\n/).map(clean).filter(Boolean);
  const after = (re: RegExp) => {
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(re);
      if (m) { const rest = clean(lines[i].slice((m.index || 0) + m[0].length)); if (rest.length > 2) return rest; if (lines[i + 1]) return lines[i + 1]; }
    }
    return undefined;
  };
  const veh = text.toUpperCase().match(/\b([A-Z]{2})[\s-]?(\d{1,2})[\s-]?([A-Z]{1,3})[\s-]?(\d{4})\b/);
  if (veh) g.vehicleNo = `${veh[1]}${veh[2].padStart(2, "0")}${veh[3]}${veh[4]}`;
  const inv = text.match(/invoice\s*(?:no\.?|number|#)?\s*[:.\-]?\s*([A-Z0-9][A-Z0-9/\-]{2,})/i);
  if (inv) g.invoiceNo = inv[1];
  const d = text.match(/\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})\b/);
  if (d) { const y = d[3].length === 2 ? "20" + d[3] : d[3]; g.date = `${y}-${d[2].padStart(2, "0")}-${d[1].padStart(2, "0")}`; }
  const wt = text.match(/(?:net\s*(?:wt|weight)|quantity|qty)[^\d]{0,20}([\d,]+(?:\.\d+)?)\s*(kgs?|mt|tons?|ltrs?|litres?)?/i);
  if (wt) { let n = Number(wt[1].replace(/,/g, "")); if (/mt|ton/i.test(wt[2] || "")) n *= 1000; if (n > 0) g.net = Math.round(n).toLocaleString("en-IN"); }
  g.goods = after(/(?:description\s*of\s*goods|nature\s*of\s*goods|product|material|item)\s*[:\-]?/i)?.slice(0, 40);
  g.consignee = after(/(?:ship(?:ped)?\s*to|consignee|buyer|deliver(?:y)?\s*to|bill\s*to)\s*[:\-]?/i)?.slice(0, 80);
  g.consignor = after(/(?:consignor|seller|supplier|shipped\s*from|dispatch(?:ed)?\s*from)\s*[:\-]?/i)?.slice(0, 80);
  const low = text.toLowerCase();
  const hits = knownNames.filter((n) => n.length > 3 && low.includes(n.toLowerCase()));
  if (hits.length) { if (!g.consignor) g.consignor = hits[0]; if (!g.consignee) g.consignee = hits[1] || hits[0]; if (hits.length > 1 && g.consignee === g.consignor) g.consignee = hits[1]; }
  if (!g.consignor && lines[0]) g.consignor = lines[0].slice(0, 80);
  const rt = text.match(/(?:from)\s*[:\-]?\s*([A-Za-z ]{3,25})\s+(?:to)\s*[:\-]?\s*([A-Za-z ]{3,25})/i);
  if (rt) { g.from = clean(rt[1]); g.to = clean(rt[2]); }
  return g;
}
