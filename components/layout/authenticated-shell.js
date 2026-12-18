import { getUserSession } from "../../lib/auth-session";
import SiteShell from "./site-shell";

export default async function AuthenticatedShell({ children }) {
  const session = await getUserSession();
  const user = session?.user
    ? {
        name: session.user.name,
        email: session.user.email,
        role: session.user.role,
      }
    : null;

  return (
    <SiteShell
      user={user}
      expiresAt={
        session?.expiresAt && new Date(session.expiresAt).toISOString()
      }
    >
      {children}
    </SiteShell>
  );
}
