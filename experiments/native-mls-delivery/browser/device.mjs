// Local test-device harness only. Never imported by the application.
import * as Wire from "/wire/corecrypto.js";
const binary = (bytes) => Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0));
const base64 = (bytes) =>
  btoa(Array.from(bytes, (c) => String.fromCharCode(c)).join(""));
const enc = new TextEncoder(),
  dec = new TextDecoder();
const group = "/groups/group:alpha";
const post = (path, payload) => relay("POST", path, payload);
async function relay(method, path, payload) {
  const response = await fetch("/_lab" + path, {
    method,
    headers: payload ? { "Content-Type": "application/json" } : {},
    body: payload ? JSON.stringify(payload) : undefined,
  });
  if (!response.ok)
    throw new Error("test delivery rejected " + response.status);
  return response.json();
}
let engine,
  gid,
  credential,
  recipientDevices = [],
  nextEpoch = "0";
const clientId = async (uuid) =>
  Wire.ClientId.create(
    await Wire.Uuid.create(uuid),
    await Wire.DeviceId.fromHexString("01"),
    "test.invalid",
  );
async function start({ uuid, groupId }) {
  await Wire.initWasmModule({
    onFatal: async () => {
      throw new Error("CoreCrypto worker stopped");
    },
  });
  const dbKey = await Wire.DatabaseKey.create(
    crypto.getRandomValues(new Uint8Array(32)),
  );
  const db = await Wire.Database.open("native-mls-proof", dbKey);
  engine = await Wire.CoreCrypto.new(db);
  const id = await clientId(uuid),
    suite = await Wire.cipherSuiteDefault();
  gid = await Wire.ConversationId.create(enc.encode(groupId));
  await engine.transaction(async (ctx) => {
    await ctx.mlsInit(id, {
      async sendCommitBundle(bundle) {
        const welcome = bundle.welcome
          ? base64(await bundle.welcome.serialize())
          : null;
        await post(group + "/envelopes", {
          kind: "commit",
          receipt: crypto.randomUUID(),
          epoch: nextEpoch,
          bytes: base64(bundle.commit),
          welcomes: welcome
            ? recipientDevices.map((device) => ({ device, bytes: welcome }))
            : [],
        });
      },
      async prepareForTransport() {
        throw new Error("history export not supported in this proof");
      },
    });
    await ctx.addCredential(await Wire.Credential.basic(suite, id));
  });
  [credential] = await engine.findCredentials({
    cipherSuite: suite,
    credentialType: Wire.CredentialType.Basic,
  });
}
async function event(seq) {
  const { events } = await relay(
    "GET",
    group + "/envelopes?after=" + (seq - 1),
  );
  const e = events.find((e) => String(e.seq) === String(seq));
  if (!e) throw new Error("missing fixture event");
  return e;
}
export const device = {
  start,
  async publish() {
    const kp = await engine.transaction((ctx) =>
      ctx.generateKeyPackage(credential),
    );
    await post("/packages", { bytes: base64(await kp.serialize()) });
  },
  async create() {
    await engine.transaction((ctx) => ctx.createConversation(gid, credential));
    return String(await engine.conversationEpoch(gid));
  },
  async add(devices) {
    const packages = [];
    for (const device of devices) {
      const { bytes } = await post(group + "/claim/" + device, {});
      packages.push(await Wire.KeyPackage.create(binary(bytes)));
    }
    recipientDevices = devices;
    nextEpoch = String(await engine.conversationEpoch(gid));
    try {
      await engine.transaction((ctx) =>
        ctx.addClientsToConversation(gid, packages),
      );
    } finally {
      recipientDevices = [];
    }
  },
  async join(seq) {
    const e = await event(seq);
    if (!e.welcome) throw Error("missing welcome");
    const welcome = await Wire.Welcome.create(binary(e.welcome));
    await engine.transaction((ctx) => ctx.processWelcomeMessage(welcome));
  },
  async send(text) {
    const bytes = await engine.transaction((ctx) =>
      ctx.encryptMessage(gid, enc.encode(text)),
    );
    return (
      await post(group + "/envelopes", {
        kind: "application",
        receipt: crypto.randomUUID(),
        epoch: String(await engine.conversationEpoch(gid)),
        bytes: base64(bytes),
      })
    ).seq;
  },
  async read(seq) {
    const e = await event(seq);
    const result = await engine.transaction((ctx) =>
      ctx.decryptMessage(gid, binary(e.bytes)),
    );
    if (!Wire.DecryptedMessage.ApplicationMessage.instanceOf(result))
      throw Error("application message expected");
    return dec.decode(result.inner.plaintext);
  },
  async remove(uuid) {
    nextEpoch = String(await engine.conversationEpoch(gid));
    const removed = await clientId(uuid);
    await engine.transaction((ctx) =>
      ctx.removeClientsFromConversation(gid, [removed]),
    );
  },
  async consumeCommit(seq) {
    const e = await event(seq);
    const result = await engine.transaction((ctx) =>
      ctx.decryptMessage(gid, binary(e.bytes)),
    );
    if (!Wire.DecryptedMessage.Commit.instanceOf(result))
      throw Error("commit expected");
    return result.inner.isActive;
  },
  async checkRemoved(seq) {
    const e = await event(seq);
    if (e.kind !== "application" || !e.bytes)
      throw Error("missing real application envelope");
    try {
      const result = await engine.transaction((ctx) =>
        ctx.decryptMessage(gid, binary(e.bytes)),
      );
      return {
        hasPlaintext:
          Wire.DecryptedMessage.ApplicationMessage.instanceOf(result),
        fetched: true,
      };
    } catch {
      return { hasPlaintext: false, fetched: true };
    }
  },
};
