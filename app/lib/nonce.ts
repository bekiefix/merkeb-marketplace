// The random "nonce" of the current page (see security-headers.ts).
// The server puts it on our own <script> tags; the browser hides it again,
// so in the browser this is simply "".
import { createContext, useContext } from "react";

export const NonceContext = createContext<string>("");

export function useNonce() {
  return useContext(NonceContext);
}
