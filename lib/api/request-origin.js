export function validateJsonRequest(request) {
  const contentType = request.headers
    .get("content-type")
    ?.split(";")[0]
    .trim()
    .toLowerCase();
  if (contentType !== "application/json") {
    return Response.json({ error: "JSON is required." }, { status: 415 });
  }

  const configuredOrigins = [
    process.env.BETTER_AUTH_URL,
    ...(process.env.BETTER_AUTH_TRUSTED_ORIGINS ?? "").split(","),
    ...(process.env.NODE_ENV === "production"
      ? []
      : ["http://localhost:3000", "http://127.0.0.1:3000"]),
  ]
    .map((value) => value?.trim())
    .filter(Boolean);
  const allowedOrigins = configuredOrigins.map(
    (value) => new URL(value).origin,
  );
  if (!allowedOrigins.includes(request.headers.get("origin"))) {
    return Response.json(
      { error: "Untrusted request origin." },
      { status: 403 },
    );
  }
  return null;
}
