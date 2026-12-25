// Test the real maximum, not merely acceptance of a numeric limit. Each leaf
// has an independent browser context, session, IndexedDB and Wire MLS engine.
// Close idle pages (never contexts) to bound peak WASM/renderer memory on CI.
import assert from "node:assert/strict";
import { expect } from "@playwright/test";

export async function runWideGroupAcceptance(h) {
  const {
    env,
    db,
    web,
    account,
    call,
    trpc,
    post,
    head,
    texts,
    fingerprintsFor,
    selectedIds,
    suffix,
    password,
    canaries,
    requests,
    unexpected,
  } = h;
  for (const flag of [
    "E2EE_NATIVE_MLS_V3_CAPACITY_16_PILOT",
    "VITE_E2EE_NATIVE_MLS_V3_CAPACITY_16_PILOT",
    "E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT",
  ])
    assert.equal(env[flag], "true");
  const peers = [],
    owners = [],
    groupName = "Disposable 16-device private group";
  const park = async (actor) => {
    if (actor.page && !actor.page.isClosed()) await actor.page.close();
  };
  async function wake(actor) {
    if (actor.page && !actor.page.isClosed()) return;
    actor.page = await actor.context.newPage();
    await actor.page.goto(web + "/native-mls-browser-acceptance.local.html");
  }
  async function once(actor, operation) {
    await wake(actor);
    try {
      return await operation();
    } finally {
      await park(actor);
    }
  }
  for (let i = 0; i < 8; i++) {
    const first = await account("wide" + i);
    owners.push(first);
    peers.push(first);
    await park(first);
    const second = await account("wide" + i + "second", first);
    peers.push(second);
    await park(second);
    assert.equal(first.ownerId, second.ownerId);
    assert.notEqual(first.sessionId, second.sessionId);
  }
  assert.equal(new Set(owners.map((a) => a.ownerId)).size, 8);
  assert.equal(new Set(peers.map((a) => a.sessionId)).size, 16);
  const a = peers[0];
  const { conversationId: id } = await once(a, () =>
    trpc(a, "chat.createGroup", { name: groupName }),
  );
  const { token } = await once(a, () =>
    trpc(a, "chat.createInvite", { conversationId: id }),
  );
  for (const actor of owners.slice(1))
    assert.equal(
      (await once(actor, () => trpc(actor, "chat.joinByInvite", { token })))
        .conversationId,
      id,
    );
  await db.$executeRaw`UPDATE native_mls_creation_policy SET enabled=true WHERE id='private-human'`;
  await db.$executeRaw`UPDATE native_mls_existing_policy SET state='frozen' WHERE id='private-human-v1'`;
  assert.equal(
    (
      await db.$queryRaw`SELECT incommon_convert_native_existing_required(${id}) AS result`
    )[0].result,
    "converted",
  );
  assert.equal(
    await db.$executeRaw`UPDATE native_mls_v3_capacity_policy SET enabled=true WHERE id='wide16'`,
    1,
  );
  const marker = await db.nativeMlsExistingRequired.findUniqueOrThrow({
    where: { conversationId: id },
  });
  const policy = {
    policyId: marker.policyId,
    archiveClosedAt: marker.archiveClosedAt.toISOString(),
  };
  const run = (actor, action) =>
    once(actor, () =>
      call(actor, id, {
        ...action,
        requireNativeRequiredLegacy: true,
        ...(["request", "consent", "send", "history"].includes(action.kind)
          ? { expectedNativeRequiredLegacyPolicy: policy }
          : {}),
      }),
    );
  const states = [];
  for (const actor of peers) states.push(await run(actor, { kind: "enroll" }));
  const ids = states.map(({ self, fingerprint }) => ({ self, fingerprint }));
  assert.equal(new Set(ids.map((s) => s.self.deviceId)).size, 16);
  assert.equal(new Set(ids.map((s) => s.fingerprint)).size, 16);
  assert.equal(new Set(ids.map((s) => s.self.mlsPublicKey)).size, 16);
  console.log(
    "Wide fixture: 8 real accounts and 16 distinct browser devices enrolled; unused renderer pages closed.",
  );
  async function approveGroup(active, records, previous) {
    const first = active[0],
      selected = selectedIds(records);
    const check = await once(first, () =>
      trpc(first, "account.stepUp", { method: "password", secret: password }),
    );
    assert.equal(check.confirmed, true);
    const requested = await run(first, {
      kind: "request",
      selectedDeviceIds: selected,
      capacityTier: "wide16",
      fingerprints: fingerprintsFor(records, records[0]),
      expectedHead: previous,
    });
    const scope = head(requested);
    assert.equal(requested.status.capacityTier, "wide16");
    assert.equal(requested.status.wide16Available, true);
    assert.equal(scope.generation, previous ? 2 : 1);
    assert.equal(requested.canSend, false);
    for (let i = 1; i < active.length; i++) {
      const current = await run(active[i], { kind: "refresh" });
      assert.deepEqual(head(current), scope);
      const consent = await run(active[i], {
        kind: "consent",
        expectedHead: scope,
        fingerprints: fingerprintsFor(records, records[i]),
      });
      assert.equal(consent.canSend, false);
    }
    await run(first, {
      kind: "consent",
      expectedHead: scope,
      fingerprints: fingerprintsFor(records, records[0]),
    });
    const confirmed = new Set();
    for (let pass = 0; pass < 8 && confirmed.size < active.length; pass++) {
      for (let i = active.length - 1; i >= 0; i--) {
        if (confirmed.has(i)) continue;
        const state = await run(active[i], { kind: "refresh" });
        assert.deepEqual(head(state), scope);
        if (state.canSend) {
          assert.equal(state.locallyVerified, true);
          assert.equal(state.status.state, "active");
          assert.deepEqual(
            texts(state),
            [],
            "A fresh generation never imports its predecessor's text or attachments",
          );
          confirmed.add(i);
        }
      }
    }
    assert.equal(confirmed.size, active.length);
    const approvals = await db.nativeMlsV3Approval.findMany({
      where: { conversationId: id, generation: scope.generation },
    });
    for (const action of ["consent", "confirm"])
      assert.deepEqual(
        approvals
          .filter((x) => x.action === action)
          .map((x) => x.deviceId)
          .sort(),
        selected,
      );
    const tags = approvals
      .filter((x) => x.action === "confirm")
      .map((x) => JSON.parse(x.payload).groupStateTag);
    assert.ok(
      tags.every(
        (tag) => typeof tag === "string" && /^[A-Za-z0-9_-]{43}$/.test(tag),
      ),
    );
    assert.equal(new Set(tags).size, 1);
    console.log(
      `Wide fixture: generation ${scope.generation} received ${active.length} separate device consents and matching MLS confirmations.`,
    );
    return scope;
  }
  async function proveExchange(active, scope, canonical = false) {
    const fromCoordinator =
        "Private wide coordinator " + scope.generation + " " + suffix,
      fromRemote = "Private wide peer " + scope.generation + " " + suffix;
    canaries.push(fromCoordinator, fromRemote);
    if (canonical) {
      // The sender uses the actual Messages UI. Remote leaves use the same
      // client module in their independent browser contexts, not server mocks.
      await once(a, async () => {
        await a.page.addInitScript(() => {
          localStorage.setItem("incommon:language", "en");
          localStorage.setItem(
            "incommon:beta7-tour",
            JSON.stringify({ step: 0, dismissed: true, completed: true }),
          );
        });
        await a.page.goto(web + "/messages/" + id);
        const region = a.page.getByRole("region", {
          name: "Experimental encrypted group",
          exact: true,
        });
        const editor = region.getByRole("textbox", {
          name: "Write a message…",
          exact: true,
        });
        await expect(editor).toBeVisible({ timeout: 30000 });
        await editor.fill(fromCoordinator);
        await region.getByRole("button", { name: "Send", exact: true }).click();
        await expect(
          region.getByText(fromCoordinator, { exact: true }),
        ).toBeVisible({ timeout: 30000 });
      });
    } else {
      const sent = await run(a, {
        kind: "send",
        text: fromCoordinator,
        expectedHead: scope,
      });
      assert.ok(texts(sent).includes(fromCoordinator));
    }
    for (const peer of active.slice(1))
      assert.ok(
        texts(await run(peer, { kind: "refresh" })).includes(fromCoordinator),
      );
    const reply = await run(active.at(-1), {
      kind: "send",
      text: fromRemote,
      expectedHead: scope,
    });
    assert.ok(texts(reply).includes(fromRemote));
    for (const peer of active.slice(0, -1))
      assert.ok(
        texts(await run(peer, { kind: "refresh" })).includes(fromRemote),
      );

    const name = "private-wide-" + scope.generation + "-" + suffix + ".txt",
      body = "Private attachment " + scope.generation + " " + suffix;
    canaries.push(name, body);
    const sender = active.at(-1),
      recipient = active[1];
    // Pass the File/Blob only inside the browser process; neither filename
    // nor plaintext bytes become arguments to any server-side file endpoint.
    const seq = await once(sender, () =>
      sender.page.evaluate(
        async ({ ownerId, id, scope, policy, name, body }) => {
          const { nativeGroup } = await import("/src/lib/e2ee/native-group.ts");
          const snap = await nativeGroup(ownerId, id, {
            kind: "sendAttachment",
            file: new File([body], name, { type: "text/plain" }),
            expectedHead: scope,
            requireNativeRequiredLegacy: true,
            expectedNativeRequiredLegacyPolicy: policy,
          });
          return snap.messages.find((msg) => msg.attachment?.name === name)
            ?.seq;
        },
        { ownerId: sender.ownerId, id, scope, policy, name, body },
      ),
    );
    assert.ok(Number.isInteger(seq) && seq > 0);
    const received = await run(recipient, { kind: "refresh" });
    assert.deepEqual(
      received.messages.find((msg) => msg.seq === seq)?.attachment,
      { name, size: Buffer.byteLength(body) },
    );
    const file = await once(recipient, () =>
      recipient.page.evaluate(
        async ({ ownerId, id, scope, policy, seq }) => {
          const { nativeGroup } = await import("/src/lib/e2ee/native-group.ts");
          const snap = await nativeGroup(ownerId, id, {
            kind: "downloadAttachment",
            seq,
            expectedHead: scope,
            requireNativeRequiredLegacy: true,
            expectedNativeRequiredLegacyPolicy: policy,
          });
          return {
            name: snap.download?.name,
            type: snap.download?.blob.type,
            body: await snap.download?.blob.text(),
          };
        },
        { ownerId: recipient.ownerId, id, scope, policy, seq },
      ),
    );
    assert.deepEqual(file, { name, type: "application/octet-stream", body });
  }
  const first = await approveGroup(peers, ids, null);
  await proveExchange(peers, first, true);
  console.log(
    "Wide fixture: canonical sender, 16 independent clients decrypted both directions in the 8-owner group.",
  );
  const last = peers.at(-1),
    removed = ids.at(-1);
  const proof = await once(last, () =>
    trpc(last, "account.stepUp", { method: "password", secret: password }),
  );
  assert.equal(proof.confirmed, true);
  const revoke = await once(last, () =>
    post(last, "/api/secure-messages/mls/device/revoke", {
      expectedOwnerId: last.ownerId,
      deviceId: removed.self.deviceId,
    }),
  );
  assert.equal(revoke.status, 200);
  assert.equal(revoke.body.revoked, true);
  const survivors = peers.slice(0, -1),
    remaining = ids.slice(0, -1);
  const current = await run(a, { kind: "refresh" });
  assert.equal(current.canSend, false);
  const next = await approveGroup(survivors, remaining, first);
  assert.notEqual(first.groupId, next.groupId);
  await proveExchange(survivors, next);
  // The account remains a member through its first device, but its separately
  // revoked second device may neither refresh the new group nor publish in it.
  const deniedText = "Revoked device must not send " + suffix;
  canaries.push(deniedText);
  await assert.rejects(run(last, { kind: "refresh" }));
  await assert.rejects(
    run(last, { kind: "send", text: deniedText, expectedHead: next }),
  );
  const survivorView = await run(a, { kind: "refresh" });
  assert.ok(!texts(survivorView).includes(deniedText));
  const rows = await db.nativeMlsV3Generation.findMany({
    where: { conversationId: id },
    orderBy: { generation: "asc" },
    select: { leafCount: true, state: true, capacityTier: true },
  });
  assert.deepEqual(rows, [
    { leafCount: 16, state: "invalidated", capacityTier: "wide16" },
    { leafCount: 15, state: "active", capacityTier: "wide16" },
  ]);
  const media = await db.nativeMlsMediaObject.findMany({
    where: { conversationId: id, protocol: 3 },
    orderBy: { generation: "asc" },
    select: { generation: true, state: true },
  });
  assert.deepEqual(media, [
    { generation: 1, state: "retired" },
    { generation: 2, state: "attached" },
  ]);
  assert.equal(await db.message.count({ where: { conversationId: id } }), 0);
  assert.ok(!requests.some((r) => r.containsCanary));
  assert.deepEqual(unexpected, []);
  console.log(
    "Wide fixture complete: 15 surviving devices verified a fresh generation and read both directions after revocation; encrypted files round-tripped in both generations, no legacy rows or plaintext HTTP.",
  );
}
