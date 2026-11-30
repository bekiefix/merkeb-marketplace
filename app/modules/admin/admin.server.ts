// Staff area helpers (server-only). Every admin action is a database function
// that checks the role again and writes the audit log.
import { requireAnyRole } from "../auth/roles.server";
import type { StaffRole } from "../auth/roles.server";

export async function requireStaff(request: Request, allowed: StaffRole[]) {
  return requireAnyRole(request, allowed);
}

export function adminErrorText(message: string) {
  if (message.includes("REASON_REQUIRED")) return "Write a reason (at least 5 characters). It is saved in the audit log and sent to the person.";
  if (message.includes("CANNOT_SUSPEND_SELF")) return "You can't suspend your own account.";
  if (message.includes("CANNOT_SUSPEND_STAFF")) return "Staff accounts can't be suspended here. Remove their staff role first.";
  if (message.includes("OWNER_SUSPENDED")) return "The owner's account is suspended. Restore the account instead (Users).";
  if (message.includes("NOT_ALLOWED")) return "Your role can't do this.";
  if (message.includes("NOT_FOUND")) return "Not found — it may have been deleted.";
  return "Something went wrong. Please try again.";
}

/** Read "search" text from the URL, safely shortened. */
export function readSearch(url: URL, key = "q") {
  return (url.searchParams.get(key) ?? "").trim().slice(0, 100);
}
