import { describe, it, expect, vi, afterEach } from "vitest";
import { createRequire } from "node:module";
import http from "node:http";

const require = createRequire(import.meta.url);
const express = require("express");
const {
  orgFairShare,
  inFlightCount,
} = require("../src/middleware/orgFairShare.middleware");
const auditMutations = require("../src/middleware/auditMutations");
const auditService = require("../src/modules/audit/audit.service");

// Middleware that gives something back (a place, a record) only when the answer is delivered, or only after an await, never gives it back
// for a client that has left. Real sockets, destroyed while the server is still working.
let server;
afterEach(() => {
  server?.close();
  vi.restoreAllMocks();
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const listen = async (app) => {
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  return server.address().port;
};
// sends a request and destroys the socket `after` ms after it was sent
const sendAndLeave = (port, method, after) =>
  new Promise((resolve) => {
    const req = http.request({
      host: "127.0.0.1",
      port,
      path: "/",
      method,
      agent: false,
    });
    req.on("error", () => {});
    req.on("close", resolve);
    req.on("finish", () => setTimeout(() => req.destroy(), after));
    req.end();
  });

describe("orgFairShare: a client that leaves while the quota is being counted", () => {
  it("does not take a place in the bulkhead that nothing will ever give back", async () => {
    const slowStore = {
      init() {},
      async increment() {
        await sleep(40);
        return { totalHits: 1, resetTime: new Date(Date.now() + 60000) };
      },
      async decrement() {},
      async resetKey() {},
    };
    const app = express();
    app.use((req, res, next) => ((req.tenant = { id: "leaver" }), next()));
    app.use(orgFairShare({ perMinute: 100, maxInFlight: 2, store: slowStore }));
    app.get("/", (req, res) => res.json({ ok: true }));
    const port = await listen(app);
    await Promise.all(
      Array.from({ length: 5 }, () => sendAndLeave(port, "GET", 5)),
    );
    await sleep(300);
    expect(inFlightCount("leaver")).toBe(0);
  });
});

describe("auditMutations: a client that leaves before the answer", () => {
  it("a mutation that succeeded for nobody is still recorded", async () => {
    const record = vi
      .spyOn(auditService, "record")
      .mockResolvedValue(undefined);
    const app = express();
    app.use(
      (req, res, next) => (
        (req.user = { id: "u1" }),
        (req.tenant = { id: "o1" }),
        next()
      ),
    );
    app.use(auditMutations);
    // the work takes longer than the client stays
    app.post("/", async (req, res) => {
      await sleep(60);
      res.status(200).json({ ok: true });
    });
    const port = await listen(app);
    await sendAndLeave(port, "POST", 5);
    await sleep(200);
    expect(record).toHaveBeenCalledTimes(1);
  });
});
