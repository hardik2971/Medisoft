import clsx from "clsx";
import { Calendar } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { fmtDate, parseSmartDate } from "../lib/format";

interface Props {
  name?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (iso: string) => void;
  min?: string;
  max?: string;
  required?: boolean;
  className?: string;
  placeholder?: string;
}

const toDisplay = (iso?: string) => (iso ? fmtDate(iso) : "");

/**
 * Universal DD/MM/YY date input with native calendar picker fallback.
 * Typing an 8-digit date like "12022026" converts immediately to "12/02/26";
 * 6-digit "120226" or "DD/MM/YY" converts on blur / Enter.
 */
export function DateInput({ name, value, defaultValue = "", onChange, min, max, required, className, placeholder = "DD/MM/YY" }: Props) {
  const controlled = value !== undefined;
  const [innerIso, setInnerIso] = useState(defaultValue);
  const iso = controlled ? value : innerIso;
  const [text, setText] = useState(() => toDisplay(iso));
  const [invalid, setInvalid] = useState(false);
  const pickerRef = useRef<HTMLInputElement>(null);
  const hiddenRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setText(toDisplay(iso));
    setInvalid(false);
  }, [iso]);

  const commitIso = (nextIso: string) => {
    if (hiddenRef.current) hiddenRef.current.value = nextIso;
    if (!controlled) setInnerIso(nextIso);
    onChange?.(nextIso);
  };

  const inBounds = (d: string) => (!min || d >= min) && (!max || d <= max);

  const handleChange = (raw: string) => {
    setText(raw);
    const trimmed = raw.trim();
    if (!trimmed) {
      setInvalid(false);
      if (!required) commitIso("");
      return;
    }
    // Live-convert unambiguous full inputs (DDMMYYYY, DD/MM/YYYY, YYYY-MM-DD) or DD/MM/YY when editing the day segment.
    const isFullTyped = /^\d{8}$/.test(trimmed) || /^\d{1,2}\s*[/.-]\s*\d{1,2}\s*[/.-]\s*\d{4}$/.test(trimmed) || /^\d{4}-\d{2}-\d{2}$/.test(trimmed) || /^\d{2}\/\d{2}\/\d{2}$/.test(trimmed);
    if (!isFullTyped) {
      setInvalid(false);
      return;
    }
    const parsed = parseSmartDate(trimmed, /^\d{2}\/\d{2}\/\d{2}$/.test(trimmed));
    if (parsed && inBounds(parsed.iso)) {
      setText(parsed.display);
      setInvalid(false);
      commitIso(parsed.iso);
    } else {
      setInvalid(true);
    }
  };

  const handleCommit = () => {
    const trimmed = text.trim();
    if (!trimmed) {
      if (required && iso) {
        setText(toDisplay(iso));
      } else {
        commitIso("");
      }
      setInvalid(false);
      return;
    }
    const parsed = parseSmartDate(trimmed, true);
    if (parsed && inBounds(parsed.iso)) {
      setText(parsed.display);
      setInvalid(false);
      commitIso(parsed.iso);
    } else {
      setInvalid(true);
    }
  };

  const openPicker = () => {
    const el = pickerRef.current;
    if (!el) return;
    try {
      el.showPicker?.();
    } catch {
      el.click();
    }
  };

  return (
    <div className={clsx("relative inline-flex items-center", className?.includes("w-auto") ? "w-36" : "w-full", className)}>
      {name && <input ref={hiddenRef} type="hidden" name={name} value={iso} />}
      <input
        type="text"
        inputMode="numeric"
        value={text}
        placeholder={placeholder}
        maxLength={10}
        onFocus={(e) => {
          const el = e.currentTarget;
          if (/^\d{2}\/\d{2}\/\d{2}$/.test(el.value)) {
            window.requestAnimationFrame(() => el.setSelectionRange(0, 2));
          }
        }}
        onChange={(e) => handleChange(e.target.value)}
        onBlur={handleCommit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            handleCommit();
          }
        }}
        className={clsx("input pr-9 tabular-nums", className?.includes("py-2") && "py-2", invalid && "border-rose-400 focus:border-rose-500")}
        aria-label={placeholder}
      />
      <button
        type="button"
        onClick={openPicker}
        tabIndex={-1}
        aria-label="Choose date"
        className="absolute right-2 rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-brand-600"
      >
        <Calendar className="size-4" />
      </button>
      <input
        ref={pickerRef}
        type="date"
        tabIndex={-1}
        aria-hidden="true"
        value={iso}
        min={min}
        max={max}
        onChange={(e) => {
          if (e.target.value) {
            setInvalid(false);
            commitIso(e.target.value);
          }
        }}
        className="pointer-events-none absolute right-0 bottom-0 h-0 w-0 opacity-0"
      />
    </div>
  );
}
