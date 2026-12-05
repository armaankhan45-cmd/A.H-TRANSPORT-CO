/** Reads an invoice (PDF or photo) in the browser and guesses LR / TCC fields. Everything is editable afterwards. */
export interface Guess { lrNo?: string; invoiceNo?: string; date?: string; consignor?: string; consignee?: string; address?: string; vehicleNo?: string; goods?: string; net?: string; from?: string; to?: string }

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
      const rows = new Map<number, { x: number; w: number; s: string }[]>();
      for (const it of c.items as { str: string; transform: number[]; width: number }[]) {
        if (!it.str.trim()) continue;
        const y = Math.round(it.transform[5] / 3); const r = rows.get(y) || []; r.push({ x: it.transform[4], w: it.width, s: it.str }); rows.set(y, r);
      }
      out += [...rows.entries()].sort((a, b) => b[0] - a[0]).map(([, r]) => r.sort((a, b) => a.x - b.x).map((t, i, a) => (i && t.x - (a[i - 1].x + a[i - 1].w) > 14 ? " | " : i ? " " : "") + t.s).join("")).join("\n") + "\n";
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
  // --- layout of a standard Indian tax invoice (Billed To / Shipped To columns, goods table) ---
  const split = lines.map((l) => l.split(" | ").map(clean));
  const lr = text.match(/L\.?\s?R\.?\s*No\.?[\s|:.\-]*([A-Z0-9\/-]{3,})/i); if (lr) g.lrNo = lr[1];
  const dm = text.match(/\bDate\s*[:.]?\s*(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/i); if (dm) g.date = `${dm[3]}-${dm[2].padStart(2, "0")}-${dm[1].padStart(2, "0")}`;
  const si = split.findIndex((c) => c.some((x) => /ship(?:ped)?\s*to/i.test(x)));
  if (si >= 0) {
    const k = split[si].findIndex((x) => /ship(?:ped)?\s*to/i.test(x));
    const nm = clean(split[si][k].replace(/^.*?ship(?:ped)?\s*to\s*[:\-]?/i, "")) || clean(split[si + 1]?.[k] || "");
    if (nm) g.consignee = nm.slice(0, 80);
    const addr: string[] = [];
    for (let i = si + 1; i < Math.min(si + 7, split.length); i++) {
      const seg = split[i][k] ?? ""; if (!seg || /^(state|tel|gstin)\b/i.test(seg)) break; if (seg !== nm) addr.push(seg.replace(/[,\s]+$/, ""));
    }
    if (addr.length) g.address = addr.join(", ");
    const city = addr.map((a) => a.match(/^([A-Za-z ]{3,25}),\s*dist/i)?.[1]).find(Boolean); if (city) g.to = clean(city);
  }
  const head = lines.slice(0, 6).find((l) => !/invoice/i.test(l) && /\b(ltd|limited|pvt|llp|industries|chemicals?|traders?|enterprises|corporation)\b/i.test(l));
  if (head) g.consignor = clean(head.split(" | ")[0]).slice(0, 80);
  const row = lines.find((l) => /^1\s*(\|\s*)?\S/.test(l) && /\b\d{6,8}\b/.test(l));
  const gm = row?.match(/^1\s*(?:\|\s*)?(.+?)\s*(?:\|\s*)?\b\d{6,8}\b/); if (gm) g.goods = clean(gm[1]).slice(0, 40);
  const qm = text.match(/(\d[\d,]*\.?\d*)\s*(kgs?|mts?|tons?)\b/i);
  if (qm) { let n = Number(qm[1].replace(/,/g, "")); if (/mt|ton/i.test(qm[2])) n *= 1000; if (n > 0) g.net = Math.round(n).toLocaleString("en-IN"); }
  return g;
}
