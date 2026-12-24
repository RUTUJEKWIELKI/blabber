import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

const base = "/api/auth";
const prefix = base + "/oauth2/";
const metadataPaths = [
  base + "/.well-known/openid-configuration",
  "/.well-known/oauth-authorization-server/api/auth",
  base + "/.well-known/oauth-authorization-server",
] as const;
const form = "application/x-www-form-urlencoded";

/** A wildcard auth bridge must never provide another route to a plugin endpoint.
 * Only literal, unambiguous paths can reach the conventional auth handler. */
export function ordinaryAuthRoute(raw: string): boolean {
  const path = raw.split("?", 1)[0]!;
  if (!path.startsWith(base + "/") || /[%\\#\s\x00-\x1f\x7f]/.test(path) ||
      path.includes("//") || path.split("/").some(part => part === "." || part === "..")) return false;
  return !/^\/api\/auth\/(?:oauth2|admin\/oauth2|\.well-known|jwks|token|sign-jwt|verify-jwt)(?:\/|$)/i.test(path);
}

/** Body framing, origin/proxy routing and client IP belong to the transport;
 * forwarding them verbatim lets request headers disagree with server config. */
export function authRequestHeaders(req: FastifyRequest, clientIp: string): Headers {
  const result = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined || /^(?:host|forwarded|x-forwarded-.*|x-real-ip|x-original-url|x-rewrite-url|content-length|connection|transfer-encoding|keep-alive|upgrade|te|trailer|proxy-authenticate|proxy-authorization)$/i.test(key)) continue;
    if (Array.isArray(value)) for (const part of value) result.append(key, part);
    else result.set(key, value);
  }
  result.set("x-forwarded-for", clientIp);
  return result;
}

/** Never fold multiple cookies into one field (Expires may itself contain a comma). */
export function copyAuthResponseHeaders(headers: Headers, reply: FastifyReply): void {
  headers.forEach((value, key) => {
    if (!["set-cookie", "cache-control", "referrer-policy", "content-length", "transfer-encoding",
      "connection", "access-control-allow-origin", "access-control-allow-credentials"].includes(key)) reply.header(key, value);
  });
  const cookies = headers.getSetCookie();
  if (cookies.length) reply.header("set-cookie", cookies);
}

function distinctParameters(encoded: string): boolean {
  const seen = new Set<string>();
  for (const [key] of new URLSearchParams(encoded)) {
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}

type Options = {
  enabled: boolean;
  apiOrigin: string;
  webOrigins: readonly string[];
  clientIp: (req: FastifyRequest) => string;
  allow: (ip: string) => Promise<boolean>;
  handler: (request: Request) => Promise<Response>;
};

function profileMetadata(data: Record<string, unknown>, issuer: string): Record<string, unknown> {
  if (data.issuer !== issuer || data.authorization_endpoint !== issuer + "/oauth2/authorize" ||
      data.token_endpoint !== issuer + "/oauth2/token" || data.jwks_uri !== issuer + "/jwks") {
    throw new Error("IDENTITY_METADATA_MISMATCH");
  }
  // Start with the library's actual configured endpoints. Do not advertise
  // grants, resource APIs or operations intentionally unreachable over HTTP.
  const result: Record<string, unknown> = {
    issuer, authorization_endpoint: data.authorization_endpoint, token_endpoint: data.token_endpoint,
    jwks_uri: data.jwks_uri, revocation_endpoint: issuer + "/oauth2/revoke",
    scopes_supported: ["openid", "profile"], response_types_supported: ["code"], response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code"], token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"], code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: data.authorization_response_iss_parameter_supported === true,
  };
  if (data.userinfo_endpoint) {
    if (data.userinfo_endpoint !== issuer + "/oauth2/userinfo") throw new Error("IDENTITY_USERINFO_ORIGIN");
    Object.assign(result, {
      userinfo_endpoint: data.userinfo_endpoint, subject_types_supported: data.subject_types_supported,
      id_token_signing_alg_values_supported: data.id_token_signing_alg_values_supported,
      claims_supported: Array.isArray(data.claims_supported) ? data.claims_supported.filter(
        (claim: unknown) => ["sub", "iss", "aud", "exp", "iat", "auth_time", "nonce", "name", "picture", "given_name", "family_name"].includes(String(claim))) : undefined,
      claims_parameter_supported: false, request_parameter_supported: false, request_uri_parameter_supported: false,
      prompt_values_supported: ["consent", "none", "login"],
    });
  }
  return result;
}

/** A small, explicit public HTTP surface for the identity provider. Native
 * management/plugin endpoints remain callable only from our server wrappers. */
export function registerIdentityTransport(app: FastifyInstance, options: Options): void {
  const origin = new URL(options.apiOrigin).origin;
  const origins = new Set([...options.webOrigins, origin]);
  app.register(async scope => {
    if (scope.hasContentTypeParser(form)) scope.removeContentTypeParser(form);
    scope.addContentTypeParser(form, { parseAs: "string", bodyLimit: 8192 }, (_req, body, done) => done(null, body));
    scope.addHook("onRequest", async (req, reply) => {
      reply.header("Cache-Control", "private, no-store").header("Pragma", "no-cache")
        .header("Referrer-Policy", "no-referrer").header("X-Content-Type-Options", "nosniff")
        .header("X-Frame-Options", "DENY");
      if (!options.enabled) return reply.code(404).send({ error: "not_found" });
      if (!await options.allow(options.clientIp(req))) {
        return reply.header("Retry-After", "60").code(429).send({ error: "rate_limited" });
      }
    });
    scope.setErrorHandler((err, _req, reply) => {
      if (reply.sent) return;
      const code = (err as { statusCode?: number }).statusCode ?? 500;
      return reply.code(code >= 400 && code < 500 ? code : 500)
        .send({ error: code >= 400 && code < 500 ? "invalid_request" : "server_error" });
    });
    const endpoints = [
      ...metadataPaths.map(path => ({ path, method: "GET" as const, type: "metadata" })),
      { path: base + "/jwks", method: "GET", type: "keys" },
      { path: prefix + "authorize", method: "GET", type: "authorize" },
      { path: prefix + "consent", method: "POST", type: "browser" },
      { path: prefix + "continue", method: "POST", type: "browser" },
      { path: prefix + "token", method: "POST", type: "form" },
      { path: prefix + "revoke", method: "POST", type: "form" },
      { path: prefix + "userinfo", method: "GET", type: "userinfo" },
      { path: prefix + "userinfo", method: "POST", type: "userinfo" },
    ] as const;
    for (const { path, method, type } of endpoints) {
      scope.route({
        method, url: path, exposeHeadRoute: false, bodyLimit: type === "browser" ? 16_384 : 8192,
        async handler(req, reply) {
          const raw = req.raw.url ?? req.url;
          const queryAt = raw.indexOf("?");
          const pathname = queryAt < 0 ? raw : raw.slice(0, queryAt);
          if (pathname !== path || raw.length > 12_288 || (queryAt >= 0 &&
              (type !== "authorize" || !distinctParameters(raw.slice(queryAt + 1))))) {
            return reply.code(400).send({ error: "invalid_request" });
          }
          const headers = authRequestHeaders(req, options.clientIp(req));
          // This profile supports bearer access tokens only, not sender-bound tokens.
          if (headers.has("dpop")) return reply.code(400).send({ error: "invalid_request" });
          const mime = headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
          let body: string | undefined;
          if (type === "browser") {
            if (!origins.has(headers.get("origin") ?? "") || headers.has("authorization")) {
              return reply.code(403).send({ error: "invalid_origin" });
            }
            if (mime !== "application/json" || typeof req.body !== "object" || req.body === null || Array.isArray(req.body)) {
              return reply.code(415).send({ error: "invalid_request" });
            }
            body = JSON.stringify(req.body);
          } else if (type === "form") {
            if (mime !== form || typeof req.body !== "string") return reply.code(415).send({ error: "invalid_request" });
            if (headers.has("cookie") || headers.has("authorization") || !distinctParameters(req.body)) {
              return reply.code(400).send({ error: "invalid_request" });
            }
            if (path === prefix + "revoke" && Array.from(new URLSearchParams(req.body).keys()).some(
              key => !["client_id", "token", "token_type_hint"].includes(key))) {
              return reply.code(400).send({ error: "invalid_request" });
            }
            body = req.body;
          } else if (type === "userinfo") {
            if (headers.has("cookie") || !/^Bearer [^\s,]+$/i.test(headers.get("authorization") ?? "") ||
                (req.body !== null && req.body !== undefined && req.body !== "")) {
              return reply.header("WWW-Authenticate", "Bearer").code(401).send({ error: "invalid_token" });
            }
          } else if (type === "keys" || type === "metadata") {
            headers.delete("cookie");
            headers.delete("authorization");
          } else if (headers.has("authorization")) {
            return reply.code(400).send({ error: "invalid_request" });
          }
          const response = await options.handler(new Request(origin + raw, { method, headers, body }));
          copyAuthResponseHeaders(response.headers, reply);
          reply.code(response.status);
          if (type === "metadata" && response.ok) {
            const metadata: unknown = await response.json();
            if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) throw new Error("IDENTITY_METADATA_MISMATCH");
            return reply.type("application/json").send(profileMetadata(metadata as Record<string, unknown>, origin + base));
          }
          return reply.send(response.body ? await response.text() : null);
        },
      });
    }
  });
}
