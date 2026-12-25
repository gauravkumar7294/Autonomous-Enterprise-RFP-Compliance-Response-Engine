"use client";
import { useCallback, useRef, useState } from "react";
import { cx } from "./ui";

type T = { title: string; detail?: string; error?: boolean } | null;

export function useToast() {
  const [toast, setToast] = useState<T>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const show = useCallback((title: string, detail?: string, error?: boolean) => {
    setToast({ title, detail, error });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), error ? 7000 : 4500);
  }, []);
  return { toast, show };
}

export function Toast({ toast }: { toast: T }) {
  if (!toast) return null;
  return (
    <div role="status" className={cx("fixed bottom-5 right-5 z-50 max-w-sm rounded-2xl border bg-white px-5 py-4 shadow-lift", toast.error ? "border-hot" : "border-line")}>
      <p className={cx("font-semibold", toast.error && "text-hot")}>{toast.title}</p>
      {toast.detail && <p className="mt-1 whitespace-pre-wrap text-[14px] text-body">{toast.detail}</p>}
    </div>
  );
}
