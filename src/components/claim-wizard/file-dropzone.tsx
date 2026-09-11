"use client";

import { useCallback, useRef, useState } from "react";
import { UploadCloud, X, FileText, Image as ImageIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const ACCEPTED = ".pdf,.jpg,.jpeg,.png,.heic,.heif";
const MAX_FILES = 20;
const MAX_SIZE = 25 * 1024 * 1024;

export function FileDropzone({ files, onChange }: { files: File[]; onChange: (files: File[]) => void }) {
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const addFiles = useCallback(
    (incoming: FileList | null) => {
      if (!incoming) return;
      setError(null);
      const next = [...files];
      for (const file of Array.from(incoming)) {
        if (next.length >= MAX_FILES) {
          setError(`Maximal ${MAX_FILES} Dateien.`);
          break;
        }
        if (file.size > MAX_SIZE) {
          setError(`"${file.name}" ist zu gross (max. 25 MB).`);
          continue;
        }
        next.push(file);
      }
      onChange(next);
    },
    [files, onChange],
  );

  return (
    <div>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          addFiles(e.dataTransfer.files);
        }}
        onClick={() => inputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => e.key === "Enter" && inputRef.current?.click()}
        aria-label="Dokumente hochladen"
        className={cn(
          "flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed p-8 text-center transition-colors",
          dragOver ? "border-slate-900 bg-slate-50" : "border-slate-300 hover:border-slate-400",
        )}
      >
        <UploadCloud className="mb-3 h-8 w-8 text-slate-400" />
        <p className="text-sm font-medium text-slate-700">Dateien hierher ziehen oder klicken zum Auswählen</p>
        <p className="mt-1 text-xs text-slate-500">PDF, JPG, PNG, HEIC — max. 25 MB pro Datei, bis zu {MAX_FILES} Dateien</p>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={ACCEPTED}
          className="hidden"
          onChange={(e) => addFiles(e.target.files)}
        />
      </div>
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
      {files.length > 0 && (
        <ul className="mt-3 space-y-2">
          {files.map((file, idx) => (
            <li key={`${file.name}-${idx}`} className="flex items-center justify-between rounded-md border border-slate-200 px-3 py-2 text-sm">
              <span className="flex items-center gap-2 truncate">
                {file.type.startsWith("image/") ? <ImageIcon className="h-4 w-4 text-slate-400" /> : <FileText className="h-4 w-4 text-slate-400" />}
                <span className="truncate">{file.name}</span>
                <span className="shrink-0 text-xs text-slate-400">({(file.size / 1024).toFixed(0)} KB)</span>
              </span>
              <button
                type="button"
                aria-label={`${file.name} entfernen`}
                onClick={() => onChange(files.filter((_, i) => i !== idx))}
                className="ml-2 shrink-0 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
