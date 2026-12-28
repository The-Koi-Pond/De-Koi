export type TourSide = "top" | "bottom" | "left" | "right";

export type TourActionKey = "import";

export interface OnboardingStep {
  target: string | null;
  side?: TourSide;
  title: string;
  body: string;
  actionLabel?: string;
  actionKey?: TourActionKey;
}

export const ONBOARDING_TUTORIAL_STEPS: readonly OnboardingStep[] = [
  {
    target: null,
    title: "Welcome to De-Koi!",
    body: "This quick tour only points things out, and you can exit at any time. You can start it again later from Discover.",
  },
  {
    target: "sidebar-toggle",
    side: "right",
    title: "Chats Sidebar",
    body: "This is where your conversations live. Create a chat, search your history, or return to something recent.",
  },
  {
    target: "panel-buttons",
    side: "bottom",
    title: "Workspace Navigation",
    body: "Use these labeled menus to open your Library, tools, Connections, Settings, and Discover. You do not need to learn everything now—open a section when your current task calls for it.",
  },
  {
    target: "chat-area",
    side: "left",
    title: "Main Workspace",
    body: "This is where your current Conversation, Roleplay, Fanfic, Scripts, or setup task appears. Home will guide you to the next useful action.",
  },
  {
    target: null,
    title: "Ready to Explore",
    body: "Choose an experience on Home and follow the readiness checklist's Finish setup action if De-Koi needs anything first. Open Discover when you want to find another feature.\n\nFor diagnostics, support details, or bug reporting, open Help.",
  },
];
