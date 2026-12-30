export const personaKeys = {
  list: ["personas"] as const,
  summaries: ["personas", "summaries"] as const,
  presence: ["personas", "presence"] as const,
  summaryDetail: (id: string) => ["personas", "summary", id] as const,
  detail: (id: string) => ["personas", id] as const,
  gallery: (id: string) => ["personas", id, "gallery"] as const,
  activeSummary: ["personas", "active-summary"] as const,
  groups: ["persona-groups"] as const,
  groupDetail: (id: string) => ["persona-groups", id] as const,
};
