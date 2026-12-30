import { Info } from "lucide-react";

export function CharacterSpriteInfoCard() {
  return (
    <div className="flex items-start gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/40 p-3.5 text-xs text-[var(--muted-foreground)]">
      <Info size="0.9375rem" className="mt-0.5 shrink-0 text-[var(--primary)]" aria-hidden="true" />
      <div className="space-y-1">
        <h3 className="font-semibold text-[var(--foreground)]">How character sprites work</h3>
        <p className="leading-relaxed">
          <strong className="font-medium text-[var(--foreground)]">Facial Expressions</strong> (such as{" "}
          <code>happy</code>, <code>sad</code>, or <code>thinking</code>) switch automatically during roleplay to match
          the character&apos;s mood. <strong className="font-medium text-[var(--foreground)]">Full-body</strong> poses
          are stored with a <code>full_</code> prefix for stage and full-figure views. Click any sprite to open wand
          cleanup, or use Frame to crop its edges.
        </p>
      </div>
    </div>
  );
}
