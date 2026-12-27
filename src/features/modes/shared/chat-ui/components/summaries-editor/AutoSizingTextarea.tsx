import { useLayoutEffect, useRef, type TextareaHTMLAttributes } from "react";
import { cn } from "../../../../../../shared/lib/utils";

type AutoSizingTextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement>;

export function AutoSizingTextarea({ className, value, rows = 1, ...props }: AutoSizingTextareaProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useLayoutEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight}px`;
  }, [value]);

  return (
    <textarea
      ref={textareaRef}
      rows={rows}
      value={value}
      className={cn(
        "w-full resize-none overflow-hidden rounded-lg bg-[var(--secondary)] px-3 py-2 text-xs leading-relaxed text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] transition-shadow focus:ring-[var(--primary)]/50",
        className,
      )}
      {...props}
    />
  );
}
