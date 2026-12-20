import { getAuth } from "../auth.js";
import { USER_ROLES } from "../user-roles.js";

async function getSession(request) {
  const auth = await getAuth();
  return auth.api.getSession({ headers: request.headers });
}

function withSession(handler, sessionProvider) {
  return async (request, ...args) => {
    let session;
    try {
      session = await sessionProvider(request);
    } catch (error) {
      console.error("API session could not be verified", error);
      return Response.json(
        { error: "Authentication is temporarily unavailable." },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }
    if (!session?.user) {
      return Response.json(
        { error: "Authentication required." },
        { status: 401, headers: { "Cache-Control": "no-store" } },
      );
    }
    return handler(session, request, ...args);
  };
}

export function withApiSession(handler, sessionProvider = getSession) {
  return withSession(
    (_session, request, ...args) => handler(request, ...args),
    sessionProvider,
  );
}

export function withApiAdminSession(handler, sessionProvider = getSession) {
  return withSession((session, request, ...args) => {
    if (session.user.role !== USER_ROLES.ADMIN) {
      return Response.json(
        { error: "Admin access required." },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      );
    }
    return handler(request, session, ...args);
  }, sessionProvider);
}
