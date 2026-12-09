import { useRouteLoaderData } from "react-router";
import type { PublicDesign } from "./design.server";
import { DEFAULT_WATCH } from "./design";

const EMPTY: PublicDesign = { css: "", brand: "#0f4c4a", logoUrl: null, font: "inter", announcement: { enabled: false, href: null, text: {} }, menu: [], footer: [], categories: [], watch: DEFAULT_WATCH, facebookLogin: true };

/** The Designer's choices (menu, footer, logo…), loaded once by the root loader. */
export function useDesign(): PublicDesign {
  const root = useRouteLoaderData("root") as { design?: PublicDesign } | undefined;
  return root?.design ?? EMPTY;
}
