/**
 * Server-authoritative twin compare API.
 * Left = in-process gossip Cluster; right = CentralLimiter (Redis if REDIS_URL).
 *
 *   REDIS_URL=redis://127.0.0.1:6379 npm run dev
 *   open http://localhost:8787/docs/sim-dual.html
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { TwinEngine } from "../src/twin-engine.js";
import { createCounterStoreFromEnv } from "../src/redis-store.js";
import type { CounterStore } from "../src/store.js";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const ROOT = join(__dirname, "..");
const PORT = Number(process.env.PORT ?? 8787);

let store: CounterStore;
let engine: TwinEngine;

async function bootEngine(opts?: {
  isolate?: string | null;
  resetStore?: boolean;
}): Promise<void> {
  if (opts?.resetStore !== false) await store.reset();
  engine = new TwinEngine({
    store,
    limit: Number(process.env.LIMIT ?? 10),
    seed: 0x90551b,
    gossipIsolate: opts?.isolate ?? null,
  });
  engine.loadSchedule(Number(process.env.REQUESTS ?? 30));
}

function json(res: ServerResponse, status: number, body: unknown): void {
  const data = JSON.stringify(body, null, 0);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,POST,OPTIONS",
    "access-control-allow-headers": "content-type",
  });
  res.end(data);
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
};

async function staticFile(res: ServerResponse, urlPath: string): Promise<void> {
  let rel = decodeURIComponent(urlPath.split("?")[0] ?? "/");
  if (rel === "/") rel = "/docs/sim-dual.html";
  const full = normalize(join(ROOT, rel.replace(/^\//, "")));
  if (!full.startsWith(ROOT)) {
    res.writeHead(403);
    res.end("forbidden");
    return;
  }
  try {
    const buf = await readFile(full);
    res.writeHead(200, { "content-type": MIME[extname(full)] ?? "application/octet-stream" });
    res.end(buf);
  } catch {
    res.writeHead(404);
    res.end("not found");
  }
}

async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const method = req.method ?? "GET";
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);
  const path = url.pathname;

  if (method === "OPTIONS") {
    res.writeHead(204, {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET,POST,OPTIONS",
      "access-control-allow-headers": "content-type",
    });
    res.end();
    return;
  }

  try {
    if (path === "/api/health" && method === "GET") {
      json(res, 200, {
        ok: true,
        backend: store.backend,
        storeUp: store.isUp(),
        redisUrl: process.env.REDIS_URL ? "[set]" : null,
      });
      return;
    }

    if (path === "/api/snapshot" && method === "GET") {
      json(res, 200, await engine.snapshot());
      return;
    }

    if (path === "/api/reset" && method === "POST") {
      const raw = await readBody(req);
      const body = raw ? JSON.parse(raw) : {};
      await bootEngine({ isolate: body.isolate ?? null, resetStore: true });
      if (body.storeUp === false) store.setUp(false);
      json(res, 200, await engine.snapshot());
      return;
    }

    if (path === "/api/store" && method === "POST") {
      const body = JSON.parse(await readBody(req));
      store.setUp(!!body.up);
      json(res, 200, { storeUp: store.isUp(), backend: store.backend });
      return;
    }

    if (path === "/api/gossip/partition" && method === "POST") {
      const body = JSON.parse(await readBody(req));
      if (body.isolate) engine.cluster.partition(body.isolate);
      else engine.cluster.heal();
      json(res, 200, await engine.snapshot());
      return;
    }

    if (path === "/api/gossip/heal" && method === "POST") {
      await readBody(req); // drain
      engine.cluster.heal();
      json(res, 200, await engine.snapshot());
      return;
    }

    if (path === "/api/gossip/kill" && method === "POST") {
      const body = JSON.parse(await readBody(req));
      const id = body.nodeId ?? "n2";
      if (engine.cluster.getNode(id)) engine.cluster.kill(id);
      json(res, 200, await engine.snapshot());
      return;
    }

    if (path === "/api/step" && method === "POST") {
      const raw = await readBody(req);
      const body = raw ? JSON.parse(raw) : {};
      const n = Math.max(1, Math.min(100, Number(body.n ?? 1)));
      const steps = [];
      for (let i = 0; i < n; i++) {
        const s = await engine.step({
          storeDownAt: body.storeDownAt,
          gossipKillAt: body.gossipKillAt,
          gossipKillId: body.gossipKillId,
        });
        if (!s) break;
        steps.push(s);
      }
      json(res, 200, {
        steps,
        snapshot: await engine.snapshot(),
      });
      return;
    }

    if (path === "/api/run" && method === "POST") {
      const raw = await readBody(req);
      const body = raw ? JSON.parse(raw) : {};
      await bootEngine({ isolate: body.isolate ?? null, resetStore: true });
      if (body.storeUp === false) store.setUp(false);
      const summary = await engine.runAll({
        storeDownAt: body.storeDownAt ?? null,
        gossipKillAt: body.gossipKillAt ?? null,
        gossipKillId: body.gossipKillId ?? "n2",
        requests: body.requests,
      });
      json(res, 200, { summary, snapshot: await engine.snapshot() });
      return;
    }

    if (path === "/api/compare" && method === "POST") {
      // Full scenario pack for UI table
      const scenarios = [];
      // mesh
      await bootEngine({ resetStore: true });
      let s = await engine.runAll({});
      scenarios.push({
        scenario: "mesh load",
        gossipAllowed: s.gossipAllowed,
        centralAllowed: s.centralAllowed,
        limit: s.limit,
        backend: s.backend,
      });
      // partition gossip
      await bootEngine({ isolate: "n3", resetStore: true });
      s = await engine.runAll({});
      scenarios.push({
        scenario: "partition n3",
        gossipAllowed: s.gossipAllowed,
        centralAllowed: s.centralAllowed,
        limit: s.limit,
        backend: s.backend,
      });
      // store down
      await bootEngine({ resetStore: true });
      s = await engine.runAll({ storeDownAt: 5 });
      scenarios.push({
        scenario: "store down @5",
        gossipAllowed: s.gossipAllowed,
        centralAllowed: s.centralAllowed,
        limit: s.limit,
        backend: s.backend,
      });
      // kill
      await bootEngine({ resetStore: true });
      s = await engine.runAll({ gossipKillAt: 10, gossipKillId: "n2" });
      scenarios.push({
        scenario: "kill n2 @10",
        gossipAllowed: s.gossipAllowed,
        centralAllowed: s.centralAllowed,
        limit: s.limit,
        backend: s.backend,
      });
      await bootEngine({ resetStore: true });
      json(res, 200, { backend: store.backend, scenarios });
      return;
    }

    await staticFile(res, path);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    json(res, 500, { error: msg });
  }
}

async function main(): Promise<void> {
  store = await createCounterStoreFromEnv();
  await bootEngine({ resetStore: true });
  const server = createServer((req, res) => {
    void handler(req, res);
  });
  server.listen(PORT, () => {
    console.log(`twin server http://127.0.0.1:${PORT}`);
    console.log(`  UI     http://127.0.0.1:${PORT}/docs/sim-dual.html`);
    console.log(`  store  backend=${store.backend} up=${store.isUp()}`);
    if (store.backend === "memory") {
      console.log("  tip    docker compose up -d && npm run dev:redis");
      console.log("  or      npm run redis:up && npm run dev:redis");
    }
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
