// Schemathesis (docs/evidence/schemathesis-2026-12-20.txt) found `Content-Type: ;` makes the body parser's dependency throw a TypeError, which
// answered 500. A malformed Content-Type header is the client's mistake: it must be a 400 for everyone, never a server error.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createRequire } from "node:module";
import http from "node:http";

const require = createRequire(import.meta.url);
const express = require("express");
const errorHandler = require("../src/middleware/error.middleware");
const {
  rejectMalformedContentType,
} = require("../src/middleware/contentTypeGuard.middleware");

let server;
let port;
beforeAll(async () => {
  const app = express();
  app.use(rejectMalformedContentType);
  app.use(express.json());
  app.all("/echo", (req, res) => res.json({ body: req.body ?? null }));
  app.use(errorHandler);
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  port = server.address().port;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

// fetch() refuses odd header values, so speak raw HTTP.
const send = (contentType, body = '{"a":1}', method = "POST") =>
  new Promise((resolve, reject) => {
    const headers = { "content-length": Buffer.byteLength(body) };
    if (contentType !== undefined) headers["content-type"] = contentType;
    const req = http.request(
      { host: "127.0.0.1", port, path: "/echo", method, headers },
      (res) => {
        let data = "";
        res.on("data", (c) => (data += c));
        res.on("end", () => resolve({ status: res.statusCode, data }));
      },
    );
    req.on("error", reject);
    req.end(body);
  });

describe("malformed Content-Type is a 400, not a 500", () => {
  it.each([
    ";",
    " ;",
    "application",
    "/",
    "a/",
    "/json",
    "text/ plain",
    '"x"/y',
    "application/json; charset",
    ";charset=utf-8",
  ])("%j", async (ct) => {
    const r = await send(ct);
    expect(r.status).toBe(400);
    expect(JSON.parse(r.data).code).toBe("BAD_REQUEST");
  });

  it("well-formed values still pass through untouched", async () => {
    for (const ct of [
      "application/json",
      "application/json; charset=utf-8",
      "APPLICATION/JSON",
      "text/plain",
      "multipart/form-data; boundary=x",
    ]) {
      expect((await send(ct)).status, ct).toBe(200);
    }
  });

  it("no Content-Type at all is fine", async () => {
    expect((await send(undefined, "", "GET")).status).toBe(200);
  });
});
