import { connect as netConnect, type Socket } from "node:net";
import { connect as tlsConnect } from "node:tls";

/**
 * Minimal SMTP client for transactional auth mail (Etap 5).
 *
 * Deliberately dependency-free: EHLO, optional STARTTLS (when the server
 * advertises it), AUTH LOGIN over TLS only when
 * SMTP_USER/SMTP_PASS are set, implicit TLS on port 465 / SMTP_SECURE=true.
 * Plain-text bodies only — verification/reset/new-login mails need a link,
 * not a template engine. If SMTP_HOST/SMTP_FROM are unset the mailer is
 * "not configured": callers return an unsent result and emit only a
 * generic diagnostic. Use a private Mailpit instance for development.
 */

export type SmtpConfig = {
  host: string;
  port: number;
  user?: string;
  pass?: string;
  from: string;
  /** Implicit TLS (465-style). STARTTLS upgrade is attempted otherwise. */
  secure: boolean;
};

export type MailEnv = Record<string, string | undefined>;

export function readSmtpConfig(env: MailEnv): SmtpConfig | null {
  const host = env.SMTP_HOST?.trim();
  const from = env.SMTP_FROM?.trim();
  if (!host || !from) return null;
  const port = Number(env.SMTP_PORT) || 587;
  return {
    host,
    port,
    user: env.SMTP_USER?.trim() || undefined,
    pass: env.SMTP_PASS || undefined,
    from,
    secure: env.SMTP_SECURE === "true" || port === 465,
  };
}

/** Strip CR/LF so a value can never inject extra SMTP headers/commands. */
export function headerSafe(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

export function buildMessage(input: {
  from: string;
  to: string;
  subject: string;
  text: string;
  date?: Date;
}): string {
  const headers = [
    `From: ${headerSafe(input.from)}`,
    `To: ${headerSafe(input.to)}`,
    `Subject: ${headerSafe(input.subject)}`,
    `Date: ${(input.date ?? new Date()).toUTCString()}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: 8bit",
  ];
  // Dot-stuffing: a body line starting with "." must not end DATA early.
  const body = input.text.replace(/\r?\n/g, "\r\n").replace(/^\./gm, "..");
  return `${headers.join("\r\n")}\r\n\r\n${body}\r\n`;
}

type Reply = { code: number; lines: string[] };

function readReply(socket: Socket, buffer: { data: string }): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const onData = (chunk: Buffer) => {
      buffer.data += chunk.toString("utf8");
      const lines = buffer.data.split("\r\n");
      // A reply ends with "NNN " (space); "NNN-" continues multiline.
      for (let i = 0; i < lines.length - 1; i += 1) {
        const match = /^(\d{3}) /.exec(lines[i] ?? "");
        if (match) {
          buffer.data = lines.slice(i + 1).join("\r\n");
          socket.off("data", onData);
          socket.off("error", onError);
          resolve({ code: Number(match[1]), lines: lines.slice(0, i + 1) });
          return;
        }
      }
    };
    const onError = (error: Error) => {
      socket.off("data", onData);
      reject(error);
    };
    socket.on("data", onData);
    socket.on("error", onError);
  });
}

async function command(
  socket: Socket,
  buffer: { data: string },
  line: string | null,
  expect: number[],
): Promise<Reply> {
  if (line !== null) socket.write(`${line}\r\n`);
  const reply = await readReply(socket, buffer);
  if (!expect.includes(reply.code)) {
    // A command may itself be a credential, and relay text can echo it.
    throw new Error(`SMTP request failed: ${reply.code}`);
  }
  return reply;
}

export async function sendMail(
  config: SmtpConfig,
  mail: { to: string; subject: string; text: string },
): Promise<void> {
  const buffer = { data: "" };
  let socket: Socket = config.secure
    ? tlsConnect({ host: config.host, port: config.port, servername: config.host })
    : netConnect({ host: config.host, port: config.port });
  socket.setTimeout(15_000, () => socket.destroy(new Error("SMTP timeout")));
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once(config.secure ? "secureConnect" : "connect", resolve);
      socket.once("error", reject);
    });
    await command(socket, buffer, null, [220]);
    let ehlo = await command(socket, buffer, "EHLO incommon", [250]);
    const advertisesStartTls = ehlo.lines.some((line) => /STARTTLS/i.test(line));
    if (!config.secure && advertisesStartTls) {
      await command(socket, buffer, "STARTTLS", [220]);
      socket = tlsConnect({ socket, servername: config.host });
      socket.setTimeout(15_000, () => socket.destroy(new Error("SMTP timeout")));
      await new Promise<void>((resolve, reject) => {
        socket.once("secureConnect", resolve);
        socket.once("error", reject);
      });
      buffer.data = "";
      ehlo = await command(socket, buffer, "EHLO incommon", [250]);
    }
    if (config.user && config.pass) {
      if (!config.secure && !advertisesStartTls) {
        throw new Error("SMTP authentication requires TLS");
      }
      await command(socket, buffer, "AUTH LOGIN", [334]);
      await command(socket, buffer, Buffer.from(config.user).toString("base64"), [334]);
      await command(socket, buffer, Buffer.from(config.pass).toString("base64"), [235]);
    }
    const fromAddress = /<([^>]+)>/.exec(config.from)?.[1] ?? config.from;
    await command(socket, buffer, `MAIL FROM:<${headerSafe(fromAddress)}>`, [250]);
    await command(socket, buffer, `RCPT TO:<${headerSafe(mail.to)}>`, [250, 251]);
    await command(socket, buffer, "DATA", [354]);
    socket.write(`${buildMessage({ from: config.from, to: mail.to, subject: mail.subject, text: mail.text })}\r\n.\r\n`);
    const done = await readReply(socket, buffer);
    if (done.code !== 250) throw new Error(`SMTP DATA failed: ${done.code}`);
    await command(socket, buffer, "QUIT", [221]).catch(() => undefined);
  } finally {
    socket.destroy();
  }
}

/**
 * Do not put an address, verification link or password reset token into
 * logs, even if a production environment is only partially configured.
 */
export async function deliverAuthMail(
  env: MailEnv,
  mail: { to: string; subject: string; text: string },
  log: (message: string) => void = (message) => console.log(message),
): Promise<{ sent: boolean }> {
  const config = readSmtpConfig(env);
  if (!config) {
    log("[auth-mail] SMTP not configured; delivery skipped");
    return { sent: false };
  }
  await sendMail(config, mail);
  return { sent: true };
}
