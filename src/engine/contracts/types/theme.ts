export interface Theme {
  id: string;
  name: string;
  css: string;
  isActive: boolean;
  active?: boolean;
  installedAt: string;
  createdAt: string;
  updatedAt: string;
}
