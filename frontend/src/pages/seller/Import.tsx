import { useRef, useState } from "react";
import type { DragEvent } from "react";
import { LuDownload, LuFileCheck, LuFileSpreadsheet, LuImagePlus, LuUpload } from "react-icons/lu";
import { api, errorMessage } from "../../lib/api";
import { invalidate } from "../../lib/query";
import { useToast } from "../../state/app";
import { Alert, Button, Card, PageHeader } from "../../ui/core";

interface Report {
  ok: boolean; dry_run: boolean; errors: { row: number; field: string; message: string }[]; error_count: number;
  rows: number; new: number; updates: number; created?: number; updated?: number;
}

export function ImportPage() {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState<"" | "check" | "apply">("");

  const run = async (dryRun: boolean) => {
    if (!file) return;
    setBusy(dryRun ? "check" : "apply");
    try {
      const r = await api.upload<Report>("/api/seller/import", file, { dry_run: dryRun ? "true" : "false" });
      setReport(r);
      if (!dryRun && r.ok) {
        invalidate("/api/seller/");
        toast(`Imported: ${r.created ?? 0} new drafts, ${r.updated ?? 0} updated.`);
      }
    } catch (err) {
      toast(errorMessage(err), "bad");
    } finally { setBusy(""); }
  };

  return (
    <>
      <PageHeader title="Bulk import" subtitle="Create drafts or update price and stock for many listings from one CSV file." />
      <div className="import-steps">
        <Card pad>
          <div className="stack" style={{ "--gap": "10px" }}>
            <div className="micro">Step 1</div>
            <h3>Download the template</h3>
            <p className="small muted">One row per listing. Vehicle codes link a row to exact variants; the codes file lists every code, category and brand.</p>
            <div className="row row--wrap">
              <a className="btn btn--secondary btn--sm" href="/api/seller/import/template.csv" download><LuDownload aria-hidden="true" /> Template</a>
              <a className="btn btn--secondary btn--sm" href="/api/seller/import/reference.csv" download><LuDownload aria-hidden="true" /> Codes reference</a>
            </div>
          </div>
        </Card>
        <Card pad>
          <div className="stack" style={{ "--gap": "10px" }}>
            <div className="micro">Step 2</div>
            <h3>Choose your file</h3>
            <p className="small muted">UTF-8 CSV, up to 500 rows and 1 MB. Existing SKUs are updated; new SKUs become drafts.</p>
            <input ref={input} type="file" accept=".csv,text/csv" hidden onChange={(e) => { setFile(e.target.files?.[0] ?? null); setReport(null); e.target.value = ""; }} />
            <div className="row row--wrap"><Button icon={LuFileSpreadsheet} size="sm" onClick={() => input.current?.click()}>{file ? "Choose another file" : "Choose CSV"}</Button>{file && <span className="small strong">{file.name}</span>}</div>
          </div>
        </Card>
        <Card pad>
          <div className="stack" style={{ "--gap": "10px" }}>
            <div className="micro">Step 3</div>
            <h3>Check, then import</h3>
            <p className="small muted">Checking validates every row without saving. Nothing is imported unless the whole file is valid.</p>
            <div className="row row--wrap">
              <Button icon={LuFileCheck} size="sm" disabled={!file} busy={busy === "check"} onClick={() => void run(true)}>Check file</Button>
              <Button icon={LuUpload} size="sm" variant="primary" disabled={!file || !report?.ok || !report.dry_run} busy={busy === "apply"} onClick={() => void run(false)}>Import</Button>
            </div>
          </div>
        </Card>
      </div>

      {report && (
        <div style={{ marginTop: 20 }} className="stack">
          {report.ok && report.dry_run && <Alert kind="ok" title="Ready to import">{report.rows} rows checked: {report.new} new listings, {report.updates} updates.</Alert>}
          {report.ok && !report.dry_run && <Alert kind="ok" title="Import complete">{report.created} new drafts created and {report.updated} listings updated. Add their photos in Step 4 below, then submit the drafts for review.</Alert>}
          {!report.ok && (
            <Card title={`${report.error_count} problem${report.error_count === 1 ? "" : "s"} to fix`}>
              <div className="table-wrap" style={{ maxHeight: 420 }}>
                <table className="table">
                  <thead><tr><th>Row</th><th>Column</th><th>Problem</th></tr></thead>
                  <tbody>{report.errors.map((e, i) => <tr key={i}><td className="strong">{e.row || "—"}</td><td className="pn">{e.field}</td><td>{e.message}</td></tr>)}</tbody>
                </table>
              </div>
            </Card>
          )}
        </div>
      )}

      <BulkPhotos />
    </>
  );
}

/* ---------------- bulk photos: file name = SKU ---------------- */

interface Match {
  name: string;
  status: "ok" | "no_match" | "archived";
  sku: string;
  product_id?: number;
  title?: string;
  position?: number | null;
  existing_photos?: number;
  listing_status?: string;
}

interface Row {
  file: File;
  match: Match | null;
  problem: string | null; // why it won't be uploaded
  slot: number | null; // photo number it will get (1 = main)
}

const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_MB = 5;

/** Order each listing's photos (numbered ones first, by number, then the rest by name) and flag the extras. */
function planRows(files: File[], matches: Match[], mode: "add" | "replace", max: number): Row[] {
  const rows: Row[] = files.map((file, i) => {
    const match = matches[i] ?? null;
    let problem: string | null = null;
    if (!PHOTO_TYPES.includes(file.type)) problem = "Not a JPG, PNG or WebP photo";
    else if (file.size > MAX_MB * 1024 * 1024) problem = `Over ${MAX_MB} MB`;
    else if (!match || match.status === "no_match") problem = "No listing with this SKU";
    else if (match.status === "archived") problem = "Listing is archived";
    return { file, match, problem, slot: null };
  });
  const groups = new Map<number, Row[]>();
  for (const r of rows) if (!r.problem && r.match?.product_id) groups.set(r.match.product_id, [...(groups.get(r.match.product_id) ?? []), r]);
  for (const list of groups.values()) {
    list.sort((a, b) => (a.match!.position ?? 99) - (b.match!.position ?? 99) || a.file.name.localeCompare(b.file.name));
    const kept = mode === "replace" ? 0 : list[0]!.match!.existing_photos ?? 0;
    list.forEach((r, i) => {
      if (kept + i >= max) r.problem = `Listing already has ${max} photos`;
      else r.slot = kept + i + 1;
    });
  }
  return rows;
}

function BulkPhotos() {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [matches, setMatches] = useState<Match[]>([]);
  const [max, setMax] = useState(5);
  const [mode, setMode] = useState<"add" | "replace">("add");
  const [busy, setBusy] = useState<"" | "match" | "upload">("");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [result, setResult] = useState<{ photos: number; listings: number; review: number; failed: string[] } | null>(null);
  const [over, setOver] = useState(false);

  const choose = async (list: FileList | File[]) => {
    const picked = Array.from(list).slice(0, 500);
    if (!picked.length) return;
    setResult(null);
    setBusy("match");
    try {
      const r = await api.post<{ items: Match[]; max_photos: number }>("/api/seller/photos/match", { names: picked.map((f) => f.name) });
      setFiles(picked);
      setMatches(r.items);
      setMax(r.max_photos);
    } catch (err) {
      toast(errorMessage(err), "bad");
    } finally { setBusy(""); }
  };

  const rows = planRows(files, matches, mode, max);
  const ready = rows.filter((r) => !r.problem);
  const listings = new Set(ready.map((r) => r.match!.product_id!));

  const upload = async () => {
    setBusy("upload");
    setProgress({ done: 0, total: ready.length });
    const failed: string[] = [];
    let photos = 0;
    let review = 0;
    let done = 0;
    // One listing at a time: upload its photos, then attach them, so unattached uploads never pile up.
    for (const productId of listings) {
      const group = ready.filter((r) => r.match!.product_id === productId).sort((a, b) => a.slot! - b.slot!);
      const ids: number[] = [];
      for (const r of group) {
        try {
          ids.push((await api.upload<{ id: number }>("/api/seller/media", r.file)).id);
        } catch (err) {
          failed.push(`${r.file.name}: ${errorMessage(err)}`);
        }
        done += 1;
        setProgress({ done, total: ready.length });
      }
      if (!ids.length) continue;
      try {
        const res = await api.post<{ added: number; status: string }>(`/api/seller/photos/${productId}/attach`, { media_ids: ids, mode });
        photos += res.added;
        if (res.status === "pending" && group[0]!.match!.listing_status === "active") review += 1;
      } catch (err) {
        failed.push(`${group[0]!.match!.sku}: ${errorMessage(err)}`);
      }
    }
    invalidate("/api/seller/");
    setResult({ photos, listings: listings.size, review, failed });
    setFiles([]);
    setMatches([]);
    setBusy("");
  };

  return (
    <Card title="Step 4 · Add photos in bulk" pad>
      <div className="stack" style={{ "--gap": "14px" }}>
        <p className="small muted">
          Name each photo with the listing's SKU: <span className="pn">SKU-BD-0001-1.jpg</span> becomes photo 1 (the main photo) of listing{" "}
          <span className="pn">SKU-BD-0001</span>, <span className="pn">SKU-BD-0001-2.jpg</span> photo 2, and so on, up to {max} per listing.
          Nothing is uploaded until you check the list and confirm.
        </p>
        <button
          type="button"
          className={`dropzone dropzone--wide ${over ? "is-over" : ""}`}
          onClick={() => input.current?.click()}
          onDragOver={(e: DragEvent<HTMLButtonElement>) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(e: DragEvent<HTMLButtonElement>) => { e.preventDefault(); setOver(false); void choose(e.dataTransfer.files); }}
          disabled={busy !== ""}
          aria-busy={busy === "match"}
        >
          <LuImagePlus aria-hidden="true" />
          <span className="strong">{busy === "match" ? "Matching photos to your listings…" : "Drop photos here or click to choose"}</span>
          <span>JPG, PNG or WebP · up to {MAX_MB} MB each · up to 500 at once</span>
        </button>
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => { if (e.target.files) void choose(e.target.files); e.target.value = ""; }} />

        {result && (
          <Alert kind={result.failed.length ? "warn" : "ok"} title={`${result.photos} photo${result.photos === 1 ? "" : "s"} added to ${result.listings} listing${result.listings === 1 ? "" : "s"}`}>
            {result.review > 0 && <>{result.review} live listing{result.review === 1 ? "" : "s"} went back to review because the photos changed. </>}
            {result.failed.length > 0 && <>Couldn't add: {result.failed.join("; ")}</>}
          </Alert>
        )}

        {rows.length > 0 && (
          <>
            <div className="row row--wrap" role="radiogroup" aria-label="Existing photos">
              <label className="check"><input type="radio" name="photo-mode" checked={mode === "add"} onChange={() => setMode("add")} /> Add after existing photos</label>
              <label className="check"><input type="radio" name="photo-mode" checked={mode === "replace"} onChange={() => setMode("replace")} /> Replace existing photos</label>
            </div>
            <div className="table-wrap" style={{ maxHeight: 420 }}>
              <table className="table">
                <thead><tr><th>Photo file</th><th>Listing</th><th>Photo no.</th><th>Status</th></tr></thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={`${r.file.name}-${i}`}>
                      <td className="pn">{r.file.name}</td>
                      <td>{r.match?.title ? <><span className="pn">{r.match.sku}</span><div className="cell-sub">{r.match.title}</div></> : <span className="muted">—</span>}</td>
                      <td>{r.slot ? (r.slot === 1 ? "1 (main)" : r.slot) : "—"}</td>
                      <td>{r.problem ? <span className="bad-text">{r.problem}</span> : <span className="ok-text">Ready</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="row row--wrap">
              <Button variant="primary" icon={LuUpload} disabled={!ready.length || busy !== ""} busy={busy === "upload"} onClick={() => void upload()}>
                {busy === "upload" ? `Uploading ${progress.done} of ${progress.total}…` : `Upload ${ready.length} photo${ready.length === 1 ? "" : "s"} to ${listings.size} listing${listings.size === 1 ? "" : "s"}`}
              </Button>
              <Button variant="ghost" disabled={busy !== ""} onClick={() => { setFiles([]); setMatches([]); }}>Clear</Button>
              {rows.length - ready.length > 0 && <span className="small muted">{rows.length - ready.length} photo{rows.length - ready.length === 1 ? "" : "s"} will be skipped</span>}
            </div>
          </>
        )}
      </div>
    </Card>
  );
}
