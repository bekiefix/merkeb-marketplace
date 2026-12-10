import { useRouteLoaderData } from "react-router";
import type { PublicDesign } from "./design.server";
import { DEFAULT_WATCH } from "./design";
import { DEFAULT_NETWORKS, type NetworkDef } from "../stores/social";

const EMPTY: PublicDesign = { css: "", brand: "#0f4c4a", logoUrl: null, font: "inter", announcement: { enabled: false, href: null, text: {} }, menu: [], footer: [], categories: [], watch: DEFAULT_WATCH, facebookLogin: true, networks: DEFAULT_NETWORKS, siteSocial: [] };

/** The Designer's choices (menu, footer, logo…), loaded once by the root loader. */
export function useDesign(): PublicDesign {
  const root = useRouteLoaderData("root") as { design?: PublicDesign } | undefined;
  return root?.design ?? EMPTY;
}

/** Social networks as the Designer set them up (built-in list as fallback). */
export function useNetworks(): NetworkDef[] {
  const d = useDesign();
  return d.networks?.length ? d.networks : DEFAULT_NETWORKS;
}
