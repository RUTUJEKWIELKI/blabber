import { createAuthClient } from "better-auth/client";
import { afterEach, expect, it, vi } from "vitest";
import { incommonIdentityLoginClient } from "./identity-login-client";

const search="?ba_param=client_id&client_id=fixture&sig=sig&title=ignored";
afterEach(()=>{window.history.replaceState(null,"","/");});

it.each([
  ["/identity/login", "/sign-in/email", true],
  ["/identity/login", "/sign-in/social", true],
  ["/identity/login", "/two-factor/verify-totp", true],
  ["/identity/login", "/two-factor/verify-backup-code", true],
  ["/identity/login", "/passkey/verify-authentication", true],
  ["/identity/login", "/update-user", false],
  ["/identity/consent", "/sign-in/email", false],
  ["/login", "/sign-in/email", false],
  ["/developers", "/sign-in/email", false],
])("uses signed context on %s and %s only when expected",async(page,endpoint,include)=>{
  window.history.replaceState(null,"",page+search);
  const transport=vi.fn<typeof fetch>().mockResolvedValue(Response.json({ok:true}));
  const client=createAuthClient({baseURL:"https://identity.example/api/auth",fetchOptions:{customFetchImpl:transport},plugins:[incommonIdentityLoginClient()]});
  await client.$fetch(endpoint,{method:"POST",body:{fixture:true}});
  expect(transport).toHaveBeenCalledOnce();
  const body=JSON.parse(transport.mock.calls[0]![1]!.body as string);
  expect(body).toEqual(include?{fixture:true,oauth_query:"ba_param=client_id&client_id=fixture&sig=sig"}:{fixture:true});
});
