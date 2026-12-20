import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getAuth } from "./auth.js";
import { roleForUser, USER_ROLES } from "./user-roles.js";

export const getUserSession = cache(async () => {
  const requestHeaders = await headers();
  const auth = await getAuth();
  const session = await auth.api.getSession({ headers: requestHeaders });
  if (!session) return null;
  return {
    ...session,
    user: {
      ...session.user,
      role: roleForUser(session.user),
    },
  };
});

export async function requireSignedInUser(callbackURL) {
  const session = await getUserSession();
  if (!session) {
    redirect(`/sign-in?callbackURL=${encodeURIComponent(callbackURL)}`);
  }
  return session;
}

export async function requireAdminUser(callbackURL = "/admin") {
  const session = await requireSignedInUser(callbackURL);
  if (session.user.role !== USER_ROLES.ADMIN) {
    redirect("/dashboard");
  }
  return session;
}

export async function getUserAccountProviders(userId) {
  const auth = await getAuth();
  const { adapter } = await auth.$context;
  // The caller has already authenticated; listUserAccounts rechecks the session.
  return adapter.findMany({
    model: "account",
    where: [{ field: "userId", value: userId }],
    select: ["providerId"],
  });
}
