import { getAuth } from "../auth.js";

async function getSession(request) {
  const auth = await getAuth();
  return auth.api.getSession({ headers: request.headers });
}

export function withApiSession(handler, sessionProvider = getSession) {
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
    return handler(request, ...args);
  };
}
