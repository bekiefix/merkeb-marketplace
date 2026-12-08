// Maps for courier delivery (OpenStreetMap tiles, Leaflet).
// Leaflet only works in the browser, so it is loaded after the page appears.
import "leaflet/dist/leaflet.css";
import { useEffect, useRef, useState } from "react";
import { useFetcher, useRevalidator } from "react-router";
import type * as Leaflet from "leaflet";

export type MapPoint = { lat: number; lng: number; kind: "pickup" | "drop" | "courier"; label: string };

const EMOJI: Record<MapPoint["kind"], string> = { pickup: "🏪", drop: "🏠", courier: "🛵" };
const ADDIS_ABABA: [number, number] = [9.0108, 38.7613];
const TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

type L = typeof Leaflet;

function markerIcon(L: L, kind: MapPoint["kind"]) {
  return L.divIcon({
    html: `<span style="font-size:28px;line-height:28px;filter:drop-shadow(0 1px 2px rgba(0,0,0,.4))">${EMOJI[kind]}</span>`,
    className: "",
    iconSize: [30, 30],
    iconAnchor: [15, 15],
  });
}

/** Text-only tooltip (never HTML from user data). */
function textLabel(text: string) {
  const span = document.createElement("span");
  span.textContent = text;
  return span;
}

/** Creates the Leaflet map once, in the browser. */
function useLeaflet(el: React.RefObject<HTMLDivElement | null>, scrollZoom: boolean) {
  const [state, setState] = useState<{ L: L; map: Leaflet.Map } | null>(null);
  useEffect(() => {
    let map: Leaflet.Map | null = null;
    let cancelled = false;
    import("leaflet").then((mod) => {
      const L = ((mod as unknown as { default?: L }).default ?? mod) as L;
      if (cancelled || !el.current) return;
      map = L.map(el.current, { scrollWheelZoom: scrollZoom }).setView(ADDIS_ABABA, 12);
      L.tileLayer(TILES, { maxZoom: 19, attribution: ATTRIBUTION }).addTo(map);
      setState({ L, map });
    });
    return () => {
      cancelled = true;
      map?.remove();
    };
  }, [el, scrollZoom]);
  return state;
}

/** Shows pickup 🏪, delivery point 🏠 and the courier 🛵. */
export function MapView({ points, height = 280, label }: { points: MapPoint[]; height?: number; label: string }) {
  const el = useRef<HTMLDivElement>(null);
  const leaflet = useLeaflet(el, false);
  const layer = useRef<Leaflet.LayerGroup | null>(null);
  const fittedFor = useRef("");

  useEffect(() => {
    if (!leaflet) return;
    const { L, map } = leaflet;
    layer.current ??= L.layerGroup().addTo(map);
    layer.current.clearLayers();
    for (const p of points) {
      L.marker([p.lat, p.lng], { icon: markerIcon(L, p.kind), keyboard: false }).bindTooltip(textLabel(p.label)).addTo(layer.current);
    }
    // Zoom to fit only when the set of markers changes (not on every courier move)
    const key = points.map((p) => p.kind).join();
    if (points.length && key !== fittedFor.current) {
      fittedFor.current = key;
      if (points.length === 1) map.setView([points[0].lat, points[0].lng], 15);
      else map.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lng] as [number, number])), { padding: [30, 30], maxZoom: 16 });
    }
  }, [leaflet, points]);

  return <div ref={el} role="img" aria-label={label} style={{ height }} className="z-0 w-full overflow-hidden rounded-2xl bg-slate-100 ring-1 ring-brand-100" />;
}

/**
 * Tap the map (or use the phone's location) to choose a point.
 * Sends hidden form fields `${name}Lat` and `${name}Lng`.
 */
export function MapPicker({
  name,
  initial,
  onChange,
  texts,
  height = 280,
}: {
  name: string;
  initial?: { lat: number; lng: number } | null;
  onChange?: (p: { lat: number; lng: number }) => void;
  texts: { useMyLocation: string; locating: string; noLocation: string; mapLabel: string };
  height?: number;
}) {
  const el = useRef<HTMLDivElement>(null);
  const leaflet = useLeaflet(el, true);
  const marker = useRef<Leaflet.Marker | null>(null);
  const [point, setPoint] = useState(initial ?? null);
  const [locating, setLocating] = useState(false);
  const [problem, setProblem] = useState("");
  const change = useRef(onChange);
  change.current = onChange;

  function place(p: { lat: number; lng: number }, zoom = false) {
    const rounded = { lat: Math.round(p.lat * 1e6) / 1e6, lng: Math.round(p.lng * 1e6) / 1e6 };
    setPoint(rounded);
    change.current?.(rounded);
    if (leaflet) {
      const { L, map } = leaflet;
      if (marker.current) marker.current.setLatLng([rounded.lat, rounded.lng]);
      else marker.current = L.marker([rounded.lat, rounded.lng], { icon: markerIcon(L, "drop"), keyboard: false }).addTo(map);
      if (zoom) map.setView([rounded.lat, rounded.lng], 16);
    }
  }

  useEffect(() => {
    if (!leaflet) return;
    if (point) place(point, true);
    const onClick = (e: Leaflet.LeafletMouseEvent) => place({ lat: e.latlng.lat, lng: e.latlng.lng });
    leaflet.map.on("click", onClick);
    return () => {
      leaflet.map.off("click", onClick);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leaflet]);

  function useMyLocation() {
    if (!("geolocation" in navigator)) return setProblem(texts.noLocation);
    setLocating(true);
    setProblem("");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        place({ lat: pos.coords.latitude, lng: pos.coords.longitude }, true);
      },
      () => {
        setLocating(false);
        setProblem(texts.noLocation);
      },
      { enableHighAccuracy: true, timeout: 15000 },
    );
  }

  return (
    <div>
      <div ref={el} role="application" aria-label={texts.mapLabel} style={{ height }} className="z-0 w-full overflow-hidden rounded-2xl bg-slate-100 ring-1 ring-brand-100" />
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <button type="button" onClick={useMyLocation} disabled={locating} className="rounded-full border border-brand-700 px-4 py-1.5 text-sm font-semibold text-brand-700 hover:bg-brand-50 disabled:opacity-60">
          {locating ? texts.locating : texts.useMyLocation}
        </button>
        {point && <span className="font-mono text-xs text-slate-500" dir="ltr">{point.lat.toFixed(5)}, {point.lng.toFixed(5)}</span>}
        {problem && <span role="alert" className="text-xs text-red-700">{problem}</span>}
      </div>
      <input type="hidden" name={`${name}Lat`} value={point?.lat ?? ""} />
      <input type="hidden" name={`${name}Lng`} value={point?.lng ?? ""} />
    </div>
  );
}

/**
 * Courier's phone: shares its position while this page is open and the
 * delivery is active (sent at most every 30 seconds). Stops when closed.
 */
export function LiveLocationSender({ active, action }: { active: boolean; action: string }) {
  const fetcher = useFetcher();
  const lastSent = useRef(0);
  const [state, setState] = useState<"off" | "on" | "denied" | "unsupported">("off");
  const submit = useRef(fetcher.submit);
  submit.current = fetcher.submit;

  useEffect(() => {
    if (!active) return;
    if (!("geolocation" in navigator)) {
      setState("unsupported");
      return;
    }
    const id = navigator.geolocation.watchPosition(
      (pos) => {
        setState("on");
        const now = Date.now();
        if (now - lastSent.current < 30000) return;
        lastSent.current = now;
        const fd = new FormData();
        fd.set("intent", "location");
        fd.set("lat", String(pos.coords.latitude));
        fd.set("lng", String(pos.coords.longitude));
        submit.current(fd, { method: "post", action });
      },
      () => setState("denied"),
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [active, action]);

  if (!active) return null;
  const text = {
    off: "📍 Starting location sharing… allow location access when your phone asks.",
    on: "🟢 Sharing your live location with the buyer, the seller and Marzeneb staff while this delivery is active. Keep this page open.",
    denied: "⚠️ Location is blocked. Allow location for this site in your browser settings so the buyer can follow the delivery.",
    unsupported: "⚠️ This browser can't share location.",
  }[state];
  return <p role="status" className={`rounded-xl p-3 text-sm ${state === "on" ? "bg-brand-50 text-brand-800" : "bg-gold-50 text-gold-900"}`}>{text}</p>;
}

/** Reloads the page data every `ms` while `active` (for following a courier). */
export function useAutoRefresh(active: boolean, ms = 30000) {
  const { revalidate } = useRevalidator();
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") revalidate();
    }, ms);
    return () => clearInterval(id);
  }, [active, ms, revalidate]);
}

/** Follows the courier: asks for their position every 10 seconds while the delivery is moving. */
export function useLiveCourier(deliveryId: string, active: boolean) {
  const fetcher = useFetcher<{ status: string; lat: number | null; lng: number | null; at: string | null } | null>();
  useEffect(() => {
    if (!active) return;
    const load = () => { if (document.visibilityState === "visible") fetcher.load(`/delivery-location/${deliveryId}`); };
    load();
    const id = setInterval(load, 10_000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deliveryId, active]);
  return fetcher.data ?? null;
}
