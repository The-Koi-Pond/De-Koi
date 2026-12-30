import { useEffect, useState } from "react";

function readPageVisible(): boolean {
  if (typeof document === "undefined") return true;
  return document.visibilityState === "visible";
}

export function usePageActivity(): boolean {
  const [active, setActive] = useState<boolean>(readPageVisible);

  useEffect(() => {
    if (typeof document === "undefined") return;

    const update = () => {
      setActive(document.visibilityState === "visible");
    };

    update();
    document.addEventListener("visibilitychange", update);
    window.addEventListener("pageshow", update);

    return () => {
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("pageshow", update);
    };
  }, []);

  return active;
}
