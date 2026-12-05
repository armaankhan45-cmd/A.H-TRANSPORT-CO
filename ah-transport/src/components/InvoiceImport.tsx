import { useRef, useState } from "react";
import { FileUp } from "lucide-react";
import { readText, guessFields, type Guess } from "../invoiceScan";
import { useStore } from "../store";

/** "Fill from invoice" button. The form stays fully editable by hand. */
export default function InvoiceImport({ onGuess }: { onGuess: (g: Guess) => void }) {
  const { db, toast } = useStore();
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState("");
  const run = async (f: File) => {
    try {
      setBusy("Reading invoice…");
      const text = await readText(f, setBusy);
      const g = guessFields(text, db.customers.map((c) => c.name));
      const found = Object.values(g).filter(Boolean).length;
      if (!found) toast("Could not read this invoice. Please type the details.", "error");
      else { onGuess(g); toast(`Filled ${found} fields — please check them before saving`); }
    } catch { toast("Could not read this file. Please type the details.", "error"); }
    finally { setBusy(""); if (ref.current) ref.current.value = ""; }
  };
  return (
    <div className="sm:col-span-2 flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-slate-300 px-3 py-2.5">
      <button type="button" disabled={!!busy} onClick={() => ref.current?.click()} className="inline-flex items-center gap-2 rounded-lg bg-signal px-3 py-2 text-sm font-semibold text-[#0b1017] disabled:opacity-60">
        <FileUp className="w-4 h-4" /> {busy || "Fill from invoice (PDF or photo)"}
      </button>
      <span className="text-xs text-slate-600">Or type everything yourself below.</span>
      <input ref={ref} type="file" accept="application/pdf,image/*" className="hidden" aria-label="Invoice file" onChange={(e) => { const f = e.target.files?.[0]; if (f) void run(f); }} />
    </div>
  );
}
