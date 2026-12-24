/** Second real-browser arm for the ordinary-conversation encrypted continuation.
 * Invoked only inside the shared disposable fixture/smoke runner. No production
 * URLs, logs of fixture contents or direct writes to the database are permitted. */
import { randomBytes } from "node:crypto";

export async function runCutover({ a, b, WEB, MATRIX, timeout, check, step, button, locate, compare, ensureReady }) {
  const getUser = async account => {
    const response = await account.context.request.get(WEB + "/api/auth/get-session");
    check(response.ok());
    const body = await response.json();
    check(typeof body.user?.id === "string" && body.user.id.length > 0);
    return body.user.id;
  };
  const post = (account, method, data) => account.context.request.post(WEB + "/trpc/" + method, { data, headers: { Origin: WEB } });
  const mutation = async (account, method, data) => {
    const response = await post(account, method, data);
    check(response.ok());
    return (await response.json()).result.data;
  };
  const [alice, bob] = await Promise.all([getUser(a), getUser(b)]);
  await mutation(a, "user.toggleFollow", { userId: bob });
  await mutation(b, "user.toggleFollow", { userId: alice });
  const { conversationId } = await mutation(a, "chat.createDm", { userId: bob });
  check(typeof conversationId === "string" && conversationId.length > 0);
  const legacy = WEB + "/messages/" + encodeURIComponent(conversationId);
  const editor = page => page.getByRole("textbox", { name: "Write a message…", exact: true });
  const thread = page => page.locator(".room-inbox-thread");
  const disclosure = page => thread(page).getByText("Encrypted continuation", { exact: true }).first();
  const ensurePanel = async page => {
    await locate(disclosure(page));
    const details = thread(page).locator("details").filter({ hasText: "Encrypted continuation" }).first();
    const expand = details.locator("summary");
    if (await expand.isVisible() && (await details.getAttribute("open")) === null) await expand.click();
  };
  const refresh = async page => { await page.reload(); await ensurePanel(page); };
  async function recoverIfRequested(account, target) {
    const page = account.page;
    const paste = page.getByLabel("Paste recovery key", { exact: true });
    const targets = Array.isArray(target) ? target : [target];
    await Promise.race([locate(paste), ...targets.map(locate)]);
    if (await paste.isVisible()) {
      check(typeof account.syntheticKey === "string" && account.syntheticKey.length > 0);
      await paste.fill(account.syntheticKey);
      await button(page, "Restore").click();
      await Promise.race(targets.map(locate));
    }
  }
  // For troubleshooting the local fixture, retain only the last status counts
  // and a fixed set of localized control-presence booleans, not identifiers.
  const statusSummary = new Map();
  for (const [label, account] of [["A", a], ["B", b]]) account.page.on("response", async response => {
    if (!response.url().endsWith("/api/secure-messages/conversations/status") || !response.ok()) return;
    try {
      const s = await response.json();
      if (["unrequested","pending","active","paused","invalidated","unsupported"].includes(s.state) && Number.isSafeInteger(s.memberCount) && Number.isSafeInteger(s.consentCount))
        statusSummary.set(label, {state:s.state,memberCount:s.memberCount,consentCount:s.consentCount,consented:s.consented===true,plaintextClosed:s.plaintextClosed===true});
    } catch { /* no response details */ }
  });
  const clickRequest = async (page, action, label) => {
    const response = await Promise.all([
      page.waitForResponse(r => r.url().endsWith("/api/secure-messages/conversations/" + action) && r.request().method() === "POST", { timeout }),
      button(page, label).click(),
    ]);
    check(response[0].ok());
  };

  try {
  step("open the new canonical conversation from both independent accounts");
  await a.page.goto(legacy);
  await b.page.goto(legacy);
  await ensurePanel(a.page);
  await ensurePanel(b.page);
  step("confirm read-only closure labels on both new private thread screens");
  await locate(a.page.getByText("Read-only history · Not end-to-end encrypted", { exact: true }).first());
  await locate(b.page.getByText("Read-only history · Not end-to-end encrypted", { exact: true }).first());
  step("new canonical private conversation refuses legacy sending from the first render");
  check(!(await editor(a.page).isVisible()) || !(await editor(a.page).isEnabled()));
  check(!(await editor(b.page).isVisible()) || !(await editor(b.page).isEnabled()));
  const initialPlain = await post(a, "chat.sendMessage", { conversationId, content: "Fixture legacy send before approval" });
  check(!initialPlain.ok());
  step("request encrypted continuation from ordinary conversation and obtain independent agreement");
  await ensurePanel(a.page);
  await clickRequest(a.page, "request", "Request encryption");
  await clickRequest(a.page, "consent", "Agree to encrypted continuation");
  const partial = button(a.page, "Activate encrypted continuation");
  check(!(await partial.isVisible()) || !(await partial.isEnabled()));
  await refresh(b.page);
  await clickRequest(b.page, "consent", "Agree to encrypted continuation");
  await refresh(a.page);
  step("activate the ordinary conversation from its encrypted setup only after the complete roster agrees");
  await thread(a.page).getByText("Open encrypted setup", { exact: true }).first().click();
  await a.page.waitForURL(url => url.pathname === "/secure-messages" && url.searchParams.get("conversation") === conversationId, { timeout });
  const setupSignIn = a.page.locator("section.secure-inbox").getByRole("button", { name: "Sign In", exact: true });
  await Promise.race([locate(setupSignIn), locate(button(a.page, "Activate encrypted continuation"))]);
  if (await setupSignIn.isVisible()) await setupSignIn.click();
  step("recover mapped secure setup on account A if the SDK requires the saved key");
  await recoverIfRequested(a, button(a.page, "Activate encrypted continuation"));
  step("submit unanimous activation to the live mapped-room broker");
  await clickRequest(a.page, "activate", "Activate encrypted continuation");
  await refresh(b.page);
  await a.page.goto(legacy);
  await ensurePanel(a.page);
  await locate(a.page.getByText("Read-only history · Not end-to-end encrypted", { exact: true }).first());
  await locate(b.page.getByText("Read-only history · Not end-to-end encrypted", { exact: true }).first());
  check(!(await editor(a.page).isVisible()) || !(await editor(a.page).isEnabled()));
  check(!(await editor(b.page).isVisible()) || !(await editor(b.page).isEnabled()));
  const subsequentPlain = await post(a, "chat.sendMessage", { conversationId, content: "Fixture old route after cutover" });
  check(!subsequentPlain.ok());

  step("ordinary mini chat uses the same protected thread, with no writable legacy composer");
  await b.page.goto(WEB + "/home");
  await b.page.waitForLoadState("domcontentloaded");
  // The actual MiniChatHost consumes this app-local UI event when a user
  // selects Open in mini window; no backend fixture privilege is involved.
  await locate(b.page.getByRole("navigation").first());
  await b.page.evaluate(id => window.dispatchEvent(new CustomEvent("incommon:open-mini-chat", { detail: { conversationId: id } })), conversationId);
  await locate(b.page.getByText("Read-only history · Not end-to-end encrypted", { exact: true }).first());
  check(!(await editor(b.page).isVisible()) || !(await editor(b.page).isEnabled()));
  await b.page.goto(legacy);
  await ensurePanel(b.page);

  const openMapped = async account => {
    const page = account.page;
    await ensurePanel(page);
    await thread(page).getByText("Open encrypted conversation", { exact: true }).first().click();
    await page.waitForURL(url => url.pathname === "/secure-messages" && url.searchParams.get("conversation") === conversationId, { timeout });
    const signIn = page.locator("section.secure-inbox").getByRole("button", { name: "Sign In", exact: true });
    if (await signIn.isVisible()) await signIn.click();
    else {
      await Promise.race([locate(signIn), locate(page.locator(".si-detail"))]);
      if (await signIn.isVisible()) await signIn.click();
    }
    const accept = page.locator(".si-detail").getByRole("button", { name: "Accept", exact: true });
    const verify = page.getByRole("button", { name: /^Verify identity · / });
    await recoverIfRequested(account, [accept, verify, page.locator(".si-detail").getByText("The room and its devices passed the encryption checks.", { exact: true })]);
    if (await accept.isVisible()) await accept.click();
  };
  step("open the mapped immutable encrypted room through both ordinary conversations");
  await Promise.all([openMapped(a), openMapped(b)]);
  await locate(a.page.getByRole("button", { name: "Verify identity · " + b.mxid, exact: true }));
  await locate(b.page.getByRole("button", { name: "Verify identity · " + a.mxid, exact: true }));
  await compare(a, b);
  await Promise.all([ensureReady(a.page), ensureReady(b.page)]);

  step("send new private text through the mapped encrypted room and read independently");
  const text = "Synthetic mapped E2EE " + randomBytes(16).toString("hex");
  await editor(a.page).fill(text);
  const [wire] = await Promise.all([
    a.page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.origin === MATRIX && response.request().method() === "PUT" && /^\/_matrix\/client\/(?:v3|r0)\/rooms\/[^/]+\/send\/m\.room\.encrypted\/[^/]+$/.test(url.pathname);
    }, { timeout }),
    button(a.page.locator(".si-detail"), "Send").click(),
  ]);
  const envelope = wire.request().postDataJSON();
  check(wire.ok() && envelope.algorithm === "m.megolm.v1.aes-sha2" && typeof envelope.ciphertext === "string" && envelope.ciphertext.length > 0 && !wire.request().postData().includes(text));
  await locate(b.page.locator(".si-timeline li[data-own='false']").getByText(text, { exact: true }));
  step("re-open canonical thread and verify it contains neither the new secure text nor a legacy composer");
  await a.page.goto(legacy);
  await locate(a.page.getByText("Read-only history · Not end-to-end encrypted", { exact: true }).first());
  check(await a.page.getByText(text, { exact: true }).count() === 0);
  check(!(await editor(a.page).isVisible()) || !(await editor(a.page).isEnabled()));
  a.syntheticKey = b.syntheticKey = undefined;
  await a.context.close();
  await b.context.close();
  console.log("PASS: new canonical secure-only conversation, explicit consent, closed ordinary and mini-chat paths, mapped SDK SAS and new encrypted text.");
  } catch (error) {
    const ui = {};
    for (const [label, account] of [["A", a], ["B", b]]) {
      const page = account.page;
      try {
        ui[label] = {
          signIn: await button(page, "Sign In").first().isVisible(),
          recoveryPaste: await page.getByLabel("Paste recovery key", { exact: true }).first().isVisible(),
          activation: await button(page, "Activate encrypted continuation").first().isVisible(),
          continuation: await disclosure(page).first().isVisible(),
          legacyComposer: await editor(page).first().isVisible(),
          unavailable: await page.getByText("Encrypted continuation unavailable. No automatic fallback.", { exact: true }).first().isVisible(),
        };
      } catch { ui[label] = {closed:true}; }
    }
    console.error("Sanitized cutover state:", JSON.stringify({status:Object.fromEntries(statusSummary),ui}));
    throw error;
  }
}
