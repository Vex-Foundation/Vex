import { describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";

import { invalidateOnApprovalResolve } from "../invalidate-on-resolve.js";
import { USER_PROFILE_QUERY_KEY } from "../../../../lib/api/user-profile.js";

describe("invalidateOnApprovalResolve", () => {
  it("re-reads the user profile, so an approved Profile card shows in Settings and the sidebar", async () => {
    const client = new QueryClient();
    const spy = vi.spyOn(client, "invalidateQueries");
    await invalidateOnApprovalResolve(client, "00000000-0000-4000-8000-00000000000a");
    expect(spy).toHaveBeenCalledWith({ queryKey: USER_PROFILE_QUERY_KEY });
  });
});
