// Outgoing email through Gmail (SMTP over TLS, port 465) with an App Password.
//
// Settings: GMAIL_USER (the sending Gmail address) and GMAIL_APP_PASSWORD (a 16-letter App Password
// made in the Google account; never the normal password). Without them, development prints the
// message to the server console instead, and production reports that email is not set up.
//
// A small SMTP client is enough here: one message per connection, a handful of commands.

import { randomBytes } from "node:crypto";
import tls from "node:tls";
import type { Settings } from "../config.js";

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export class MailNotConfigured extends Error {}

export function mailConfigured(settings: Settings): boolean {
  return Boolean(settings.gmailUser && settings.gmailAppPassword);
}

export async function sendMail(settings: Settings, mail: Mail): Promise<void> {
  if (!mailConfigured(settings)) {
    if (settings.env === "production") throw new MailNotConfigured("GMAIL_USER / GMAIL_APP_PASSWORD are not set");
    console.log(`[mail] (not sent, Gmail not set up) to=${mail.to} subject="${mail.subject}"\n${mail.text}`);
    return;
  }
  await smtpSend(settings.gmailUser!, settings.gmailAppPassword!, settings.appName, mail);
}

// ---- message ----------------------------------------------------------------------------------

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
const wrap76 = (s: string) => s.replace(/.{1,76}/g, "$&\r\n").trimEnd();
const encodeWord = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);

function buildMessage(from: string, fromName: string, mail: Mail): string {
  const boundary = `pp-${randomBytes(12).toString("hex")}`;
  const domain = from.split("@")[1] ?? "localhost";
  const name = fromName.replace(/["\r\n]/g, "");
  const lines = [
    `From: "${encodeWord(name)}" <${from}>`,
    `To: <${mail.to}>`,
    `Subject: ${encodeWord(mail.subject.replace(/[\r\n]/g, " "))}`,
    `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: <${randomBytes(16).toString("hex")}@${domain}>`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    wrap76(b64(mail.text)),
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    wrap76(b64(mail.html)),
    `--${boundary}--`,
    "",
  ];
  return lines.join("\r\n");
}

// ---- SMTP -------------------------------------------------------------------------------------

function smtpSend(user: string, pass: string, fromName: string, mail: Mail): Promise<void> {
  if (/[\r\n<>]/.test(mail.to) || /[\r\n<>]/.test(user)) return Promise.reject(new Error("bad address"));
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host: "smtp.gmail.com", port: 465, servername: "smtp.gmail.com" });
    socket.setTimeout(20_000, () => socket.destroy(new Error("SMTP timed out")));
    let buffer = "";
    let waiting: ((reply: { code: number; text: string }) => void) | null = null;
    const replies: { code: number; text: string }[] = [];
    let current: string[] = [];

    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      let i: number;
      while ((i = buffer.indexOf("\r\n")) >= 0) {
        const line = buffer.slice(0, i);
        buffer = buffer.slice(i + 2);
        current.push(line);
        // "250-..." continues a reply; "250 ..." ends it.
        if (/^\d{3}(?: |$)/.test(line)) {
          const reply = { code: Number(line.slice(0, 3)), text: current.join("\n") };
          current = [];
          if (waiting) { const w = waiting; waiting = null; w(reply); } else replies.push(reply);
        }
      }
    });
    socket.on("error", reject);

    const next = () => new Promise<{ code: number; text: string }>((res) => {
      const ready = replies.shift();
      if (ready) res(ready); else waiting = res;
    });
    const expect = async (codes: number[], step: string) => {
      const reply = await next();
      // Never echo what was sent (it may hold the credentials); the server's reply is enough.
      if (!codes.includes(reply.code)) throw new Error(`SMTP ${step} failed: ${reply.text.slice(0, 200)}`);
    };
    const send = (line: string) => socket.write(`${line}\r\n`);

    (async () => {
      await expect([220], "greeting");
      send("EHLO partzit");
      await expect([250], "EHLO");
      send(`AUTH PLAIN ${Buffer.from(`\u0000${user}\u0000${pass}`, "utf8").toString("base64")}`);
      await expect([235], "login");
      send(`MAIL FROM:<${user}>`);
      await expect([250], "MAIL FROM");
      send(`RCPT TO:<${mail.to}>`);
      await expect([250, 251], "RCPT TO");
      send("DATA");
      await expect([354], "DATA");
      // Dot-stuffing: a line that starts with "." gets a second one.
      socket.write(`${buildMessage(user, fromName, mail).replace(/^\./gm, "..")}\r\n.\r\n`);
      await expect([250], "message");
      send("QUIT");
      socket.end();
    })().then(resolve, (err) => { socket.destroy(); reject(err); });
  });
}
