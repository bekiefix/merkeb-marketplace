// A thin bar at the top while the next page loads, so taps feel answered
// at once even on slow mobile internet. Waits 150 ms so fast loads show nothing.
import { useEffect, useState } from "react";
import { useNavigation } from "react-router";
import { useT } from "../i18n/useT";

export function NavProgress() {
  const t = useT();
  const busy = useNavigation().state !== "idle";
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (!busy) { setShow(false); return; }
    const timer = setTimeout(() => setShow(true), 150);
    return () => clearTimeout(timer);
  }, [busy]);

  if (!show) return null;
  return (
    <div role="progressbar" aria-label={t("common.loading")} className="nav-progress fixed inset-x-0 top-0 z-[60] h-1 overflow-hidden bg-gold-100">
      <div className="nav-progress-bar h-full w-1/3 bg-gold-400" />
    </div>
  );
}
