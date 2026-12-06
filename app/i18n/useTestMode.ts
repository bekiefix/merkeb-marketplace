import { useRouteLoaderData } from "react-router";

/** True only on a test database with simulated payments switched on. */
export function useTestMode(): boolean {
  const root = useRouteLoaderData("root") as { testMode?: boolean } | undefined;
  return root?.testMode === true;
}
