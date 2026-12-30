interface CharacterEditorSectionHeaderProps {
  title: string;
  subtitle?: string;
}

export function CharacterEditorSectionHeader({ title, subtitle }: CharacterEditorSectionHeaderProps) {
  return (
    <div className="mb-4">
      <h2 className="text-lg font-bold">{title}</h2>
      {subtitle && <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">{subtitle}</p>}
    </div>
  );
}
