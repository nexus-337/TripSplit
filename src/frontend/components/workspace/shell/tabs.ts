import {
  BarChart3,
  LayoutDashboard,
  MapPin,
  MessageSquare,
  Receipt,
} from "lucide-react";

export type WorkspaceTab = "overview" | "route" | "expenses" | "chat" | "analytics";

export interface WorkspaceTabMeta {
  id: WorkspaceTab;
  label: string;
  icon: typeof LayoutDashboard;
  badgeCount?: number;
}

export function buildWorkspaceTabs(unreadChatCount: number): WorkspaceTabMeta[] {
  return [
    { id: "overview", label: "Overview", icon: LayoutDashboard },
    { id: "route", label: "Route", icon: MapPin },
    { id: "expenses", label: "Expenses", icon: Receipt },
    {
      id: "chat",
      label: "Chat",
      icon: MessageSquare,
      badgeCount: unreadChatCount,
    },
    { id: "analytics", label: "Settle", icon: BarChart3 },
  ];
}
