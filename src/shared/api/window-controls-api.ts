export interface DesktopWindowVisualState {
  fullscreen: boolean;
  maximized: boolean;
}

const DEFAULT_WINDOW_VISUAL_STATE: DesktopWindowVisualState = {
  fullscreen: false,
  maximized: false,
};

export function hasDesktopWindowControls(): boolean {
  if (typeof window === "undefined") return false;
  const tauriWindow = window as unknown as { __TAURI__?: unknown; __TAURI_INTERNALS__?: unknown };
  return Boolean(tauriWindow.__TAURI__ || tauriWindow.__TAURI_INTERNALS__);
}

async function getDesktopWindow() {
  if (!hasDesktopWindowControls()) return null;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow();
}

export async function getDesktopWindowVisualState(): Promise<DesktopWindowVisualState> {
  const appWindow = await getDesktopWindow();
  if (!appWindow) return { ...DEFAULT_WINDOW_VISUAL_STATE };
  const [fullscreen, maximized] = await Promise.all([appWindow.isFullscreen(), appWindow.isMaximized()]);
  return { fullscreen, maximized };
}

export async function minimizeDesktopWindow(): Promise<void> {
  const appWindow = await getDesktopWindow();
  if (!appWindow) return;
  await appWindow.minimize();
}

export async function closeDesktopWindow(options: { force?: boolean } = {}): Promise<void> {
  const appWindow = await getDesktopWindow();
  if (!appWindow) return;
  if (options.force) {
    await appWindow.destroy();
    return;
  }
  await appWindow.close();
}

export async function startDesktopWindowDrag(): Promise<void> {
  const appWindow = await getDesktopWindow();
  if (!appWindow) return;
  await appWindow.startDragging();
}

export async function toggleDesktopWindowMaximize(): Promise<DesktopWindowVisualState> {
  const appWindow = await getDesktopWindow();
  if (!appWindow) return { ...DEFAULT_WINDOW_VISUAL_STATE };
  await appWindow.toggleMaximize();
  return getDesktopWindowVisualState();
}

export async function toggleDesktopWindowFullscreen(): Promise<DesktopWindowVisualState> {
  const appWindow = await getDesktopWindow();
  if (!appWindow) return { ...DEFAULT_WINDOW_VISUAL_STATE };
  const fullscreen = await appWindow.isFullscreen();
  await appWindow.setFullscreen(!fullscreen);
  return getDesktopWindowVisualState();
}

export async function onDesktopWindowVisualStateChanged(listener: () => void): Promise<() => void> {
  const appWindow = await getDesktopWindow();
  if (!appWindow) return () => {};
  const [unlistenResized, unlistenMoved] = await Promise.all([
    appWindow.onResized(() => listener()),
    appWindow.onMoved(() => listener()),
  ]);
  return () => {
    unlistenResized();
    unlistenMoved();
  };
}

export async function onDesktopWindowCloseRequested(
  handler: () => void | Promise<void>,
  shouldIntercept?: () => boolean,
): Promise<() => void> {
  const appWindow = await getDesktopWindow();
  if (!appWindow) return () => {};
  return appWindow.onCloseRequested((event) => {
    if (shouldIntercept && !shouldIntercept()) return;
    event.preventDefault();
    void handler();
  });
}
