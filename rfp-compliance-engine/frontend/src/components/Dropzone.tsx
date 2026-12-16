"use client";
import { useRef, useState } from "react";
import { IconFile, IconUpload, IconX } from "./icons";
import { cx } from "./ui";

/** Drag-and-drop file input that still submits as a normal <input type="file" name=…>. */
export function Dropzone({ name, accept, hint, required }: { name: string; accept: string; hint: string; required?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [over, setOver] = useState(false);

  function take(files: FileList | null) {
    const f = files?.[0];
    if (!f || !ref.current) return;
    const dt = new DataTransfer();
    dt.items.add(f);
    ref.current.files = dt.files;
    setFile(f);
  }

  return (
    <label
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        take(e.dataTransfer.files);
      }}
      className={cx(
        "relative flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-8 text-center transition-colors",
        over ? "border-brand-400 bg-brand-50/60" : file ? "border-emerald-300 bg-emerald-50/40" : "border-slate-200 bg-slate-50/60 hover:border-brand-300 hover:bg-brand-50/30",
      )}
    >
      <input ref={ref} name={name} type="file" accept={accept} required={required} className="sr-only" onChange={(e) => take(e.target.files)} />
      {file ? (
        <div className="flex items-center gap-3 rounded-lg bg-white px-3 py-2 text-left shadow-card ring-1 ring-slate-200">
          <span className="grid h-9 w-9 place-items-center rounded-lg bg-emerald-50 text-emerald-600">
            <IconFile />
          </span>
          <div className="min-w-0">
            <p className="max-w-[240px] truncate text-sm font-medium">{file.name}</p>
            <p className="text-xs text-slate-500">{(file.size / 1024).toFixed(1)} KB · ready</p>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              if (ref.current) ref.current.value = "";
              setFile(null);
            }}
            className="ml-1 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            aria-label="Remove file"
          >
            <IconX width={14} height={14} />
          </button>
        </div>
      ) : (
        <>
          <span className="mb-3 grid h-10 w-10 place-items-center rounded-full bg-white text-brand-600 shadow-card ring-1 ring-slate-200">
            <IconUpload />
          </span>
          <p className="text-sm font-medium text-slate-800">
            <span className="text-brand-600">Click to upload</span> or drag and drop
          </p>
          <p className="mt-1 text-xs text-slate-500">{hint}</p>
        </>
      )}
    </label>
  );
}

export function Modal({ open, onClose, title, description, children }: { open: boolean; onClose: () => void; title: string; description?: string; children: React.ReactNode }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 pt-[10vh] backdrop-blur-[2px] animate-fade-in" onClick={onClose}>
      <div className="w-full max-w-lg rounded-2xl bg-white shadow-pop ring-1 ring-slate-200" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={title}>
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-6 py-4">
          <div>
            <h2 className="text-base font-semibold">{title}</h2>
            {description && <p className="mt-0.5 text-sm text-slate-500">{description}</p>}
          </div>
          <button onClick={onClose} className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600" aria-label="Close">
            <IconX />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export const inputCls =
  "h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm shadow-sm placeholder:text-slate-400 focus:border-brand-400 focus:outline-none focus:ring-4 focus:ring-brand-100";
