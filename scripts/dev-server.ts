/**
 * Server-authoritative twin + live multi-user scheduler.
 *
 *   npm run dev:redis
 *   open http://127.0.0.1:8787/docs/sim-dual.html
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { TwinEngine } from "../src/twin-engine.js";
import { LiveWorld } from "../src/live-world.js";
import { createCounterStoreFromEnv } from "../src/redis-store.js";
import type { CounterStore } from "../src/store.js";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const ROOT = join(__dirname, "..");
const PORT = Number(process.env.PORT ?? 8787);

let store: CounterStore;
let world: LiveWorld;

async function bootWorld(): Promise<void> {
  await store.reset();
  store.setUp(true);
  world = new LiveWorld({
    store,
    limit: Number(process.env.LIMIT ?? 10),
    seed: 0x90551b,
  });
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,POST,OPTIONS",
    "access-control-allow-headers": "content-type",
  });
  res.end(JSON.stringify(body));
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
    res.writeHead(200, {
      "content-type": MIME[extname(full)] ?? "application/octet-stream",
    });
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
      json(res, 200, await world.snapshot());
      return;
    }

    if (path === "/api/reset" && method === "POST") {
      const raw = await readBody(req);
      const body = raw ? JSON.parse(raw) : {};
      await world.reset(body.isolate ?? null);
      if (body.storeUp === false) store.setUp(false);
      json(res, 200, await world.snapshot());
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
      if (body.isolate) world.engine.cluster.partition(body.isolate);
      else world.engine.cluster.heal();
      json(res, 200, await world.snapshot());
      return;
    }

    if (path === "/api/gossip/heal" && method === "POST") {
      await readBody(req);
      world.engine.cluster.heal();
      json(res, 200, await world.snapshot());
      return;
    }

    if (path === "/api/gossip/kill" && method === "POST") {
      const body = JSON.parse(await readBody(req));
      const id = body.nodeId ?? "n2";
      if (world.engine.cluster.getNode(id)) world.engine.cluster.kill(id);
      json(res, 200, await world.snapshot());
      return;
    }

    /** Live multi-user: poll scheduler, apply both limiters. */
    if (path === "/api/live/tick" && method === "POST") {
      const raw = await readBody(req);
      const body = raw ? JSON.parse(raw) : {};
      const n = Math.max(1, Math.min(30, Number(body.n ?? 1)));
      const steps = [];
      for (let i = 0; i < n; i++) {
        const s = await world.liveTick();
        if (s) steps.push(s);
      }
      json(res, 200, { steps, snapshot: await world.snapshot() });
      return;
    }

    if (path === "/api/live/start" && method === "POST") {
      await readBody(req);
      world.setRunning(true);
      json(res, 200, await world.snapshot());
      return;
    }

    if (path === "/api/live/stop" && method === "POST") {
      await readBody(req);
      world.setRunning(false);
      json(res, 200, await world.snapshot());
      return;
    }

    /** Fixed-schedule step (legacy twin fixed list). */
    if (path === "/api/step" && method === "POST") {
      const raw = await readBody(req);
      const body = raw ? JSON.parse(raw) : {};
      // prefer live multi-user
      const n = Math.max(1, Math.min(50, Number(body.n ?? 1)));
      const steps = [];
      for (let i = 0; i < n; i++) {
        const s = await world.liveTick();
        if (s) steps.push(s);
      }
      json(res, 200, { steps, snapshot: await world.snapshot() });
      return;
    }

    if (path === "/api/run" && method === "POST") {
      const raw = await readBody(req);
      const body = raw ? JSON.parse(raw) : {};
      await world.reset(body.isolate ?? null);
      if (body.storeUp === false) store.setUp(false);
      // drain a burst of live ticks
      const steps = [];
      for (let i = 0; i < (body.requests ?? 30); i++) {
        const s = await world.liveTick(Date.now() + i * 50);
        if (s) steps.push(s);
      }
      json(res, 200, {
        summary: {
          backend: store.backend,
          gossipAllowed: world.engine.gossip.getAllowedTotal(),
          centralAllowed: world.engine.central.getAllowedTotal(),
          limit: world.limit,
          events: steps.length,
        },
        snapshot: await world.snapshot(),
      });
      return;
    }

    if (path === "/api/compare" && method === "POST") {
      await readBody(req);
      const scenarios: Array<{
        scenario: string;
        gossipAllowed: number;
        centralAllowed: number;
        limit: number;
        backend: string;
      }> = [];
      const runFixed = async (
        label: string,
        cfg: {
          isolate?: string | null;
          storeDownAt?: number | null;
          gossipKillAt?: number | null;
        },
      ) => {
        await store.reset();
        store.setUp(true);
        const eng = new TwinEngine({
          store,
          limit: world.limit,
          seed: 0x90551b,
          gossipIsolate: cfg.isolate ?? null,
        });
        eng.loadSchedule(30, 0x90551b);
        const s = await eng.runAll({
          storeDownAt: cfg.storeDownAt ?? null,
          gossipKillAt: cfg.gossipKillAt ?? null,
          gossipKillId: "n2",
        });
        scenarios.push({
          scenario: label,
          gossipAllowed: s.gossipAllowed,
          centralAllowed: s.centralAllowed,
          limit: s.limit,
          backend: s.backend,
        });
      };
      await runFixed("mesh load", {});
      await runFixed("partition n3", { isolate: "n3" });
      await runFixed("store down @5", { storeDownAt: 5 });
      await runFixed("kill n2 @10", { gossipKillAt: 10 });
      await bootWorld();
      json(res, 200, { backend: store.backend, scenarios });
      return;
    }

    await staticFile(res, path);
  } catch (e) {
    json(res, 500, { error: e instanceof Error ? e.message : String(e) });
  }
}

async function main(): Promise<void> {
  store = await createCounterStoreFromEnv();
  await bootWorld();
  const server = createServer((req, res) => {
    void handler(req, res);
  });
  server.listen(PORT, () => {
    console.log(`twin+live server http://127.0.0.1:${PORT}`);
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
