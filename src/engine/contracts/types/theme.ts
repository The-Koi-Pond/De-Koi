export interface Theme {
  id: string;
  name: string;
  css: string;
  installedAt: string;
  createdAt: string;
  updatedAt: string;
  isActive: boolean;
  active?: boolean;
}
