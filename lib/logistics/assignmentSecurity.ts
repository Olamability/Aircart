import "server-only";

import { isClerkUserActive } from "@/lib/clerkAccount";
import { supabaseAdmin } from "@/lib/supabase/admin";

export type AssignmentTargetDriverAccountStatus =
  | "active"
  | "restricted"
  | "not_found"
  | "unavailable";

export async function checkAssignmentTargetDriverAccount(
  driverId: string,
): Promise<AssignmentTargetDriverAccountStatus> {
  const { data, error } = await supabaseAdmin
    .from("logistics_drivers")
    .select("clerk_user_id")
    .eq("id", driverId)
    .maybeSingle();

  if (error) {
    console.error("Unable to retrieve assignment target driver account.", error);
    return "unavailable";
  }

  if (!data?.clerk_user_id) {
    return "not_found";
  }

  try {
    return (await isClerkUserActive(data.clerk_user_id))
      ? "active"
      : "restricted";
  } catch (error) {
    console.error("Unable to verify assignment target Clerk account.", error);
    return "unavailable";
  }
}
