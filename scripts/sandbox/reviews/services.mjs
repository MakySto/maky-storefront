/**
 * The two other things the sandbox of ratings and questions needs, on loopback only:
 *
 *   node scripts/sandbox/reviews/services.mjs
 *
 * 127.0.0.1:3192  a mail server that keeps every letter and sends nothing on
 * 127.0.0.1:3193  the CMS (CMS_URL, http://localhost:3190), which can be told to fail
 *
 * FORMS_CMS_URL sends /api/forms/* to a second CMS, for as long as the forms and the ratings are two
 * unmerged versions of it.
 *
 * GET /sandbox/mails returns the letters, GET /sandbox/asked how often the web asked for what since the last time. POST /sandbox/cms {status: 503} makes the CMS answer 503 and
 * {delay: 8000} makes it slow, {lose: "answer"} lets it work and cuts the line before it can say so, and
 * {lose: "request"} cuts the line before it hears anything, until POST /sandbox/cms {}. Point the web at it with PAYLOAD_CMS_URL=http://localhost:3193.
 */
import { createServer, request as forward } from "node:http";
import { createServer as createMailServer } from "node:net";

const CMS = new URL(process.env.CMS_URL ?? "http://localhost:3190");
const FORMS_CMS = new URL(process.env.FORMS_CMS_URL ?? CMS);
const letters = [];
let failing = null;
let delay = 0;
let lose = null;
let reply = null;
let asked = {};

const decoded = (raw) =>
	raw
		.replace(/=\r?\n/g, "")
		.replace(/(?:=[0-9A-F]{2})+/g, (bytes) => Buffer.from(bytes.replaceAll("=", ""), "hex").toString("utf8"));

createMailServer((socket) => {
	let buffer = "";
	let inLetter = false;
	const say = (line) => socket.write(`${line}\r\n`);
	say("220 sandbox");
	socket.on("error", () => {});
	socket.on("data", (chunk) => {
		buffer += chunk;
		for (;;) {
			const end = buffer.indexOf(inLetter ? "\r\n.\r\n" : "\r\n");
			if (end < 0) return;
			const part = buffer.slice(0, end);
			buffer = buffer.slice(end + (inLetter ? 5 : 2));
			if (inLetter) {
				const text = decoded(part);
				letters.push({ to: /^To: (.*)$/m.exec(part)?.[1]?.trim() ?? null, text });
				inLetter = false;
				say("250 kept");
			} else if (/^DATA/i.test(part)) {
				inLetter = true;
				say("354 go on");
			} else if (/^QUIT/i.test(part)) socket.end("221 bye\r\n");
			else say("250 ok");
		}
	});
}).listen(3192, "127.0.0.1");

createServer(async (incoming, outgoing) => {
	const json = (body, status = 200) =>
		outgoing.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
	if (incoming.url === "/sandbox/mails") return json(letters);
	if (incoming.url === "/sandbox/cms" && incoming.method === "POST") {
		const chunks = [];
		for await (const chunk of incoming) chunks.push(chunk);
		({
			status: failing = null,
			delay = 0,
			lose = null,
			reply = null,
		} = JSON.parse(Buffer.concat(chunks).toString()));
		return json({ status: failing, delay, lose });
	}
	if (incoming.url === "/sandbox/asked") {
		const seen = asked;
		asked = {};
		return json(seen);
	}
	const path = incoming.url.split("?")[0];
	asked[path] = (asked[path] ?? 0) + 1;
	if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
	if (reply) return incoming.resume(), outgoing.writeHead(reply.status, reply.headers).end(reply.body);
	if (failing) return json({ errors: [{ message: "The sandbox told the CMS to fail." }] }, failing);
	if (lose === "request") return incoming.socket.destroy();
	const lost = lose === "answer";
	const { hostname, port } = incoming.url.startsWith("/api/forms/") ? FORMS_CMS : CMS;
	const passed = forward(
		{ hostname, port, path: incoming.url, method: incoming.method, headers: incoming.headers },
		(answer) => {
			if (lost) {
				answer.resume();
				return outgoing.destroy();
			}
			outgoing.writeHead(answer.statusCode ?? 502, answer.headers);
			answer.pipe(outgoing);
		},
	);
	passed.on("error", () => json({ errors: [{ message: "The CMS is not running." }] }, 502));
	incoming.pipe(passed);
}).listen(3193, "127.0.0.1", () => console.log("[services] mail on 3192, the CMS on 3193"));
