import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import WebSocket from "ws";

function waitFor(ws, predicate, ms = 8000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("等待消息超时")), ms);
    const onMessage = (raw) => {
      const msg = JSON.parse(String(raw));
      if (!predicate(msg)) return;
      clearTimeout(timer);
      ws.off("message", onMessage);
      resolve(msg);
    };
    ws.on("message", onMessage);
  });
}

async function openClient(port) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  await once(ws, "open");
  return ws;
}

test("next hand starts automatically and unrelated events keep the deadline", async () => {
  const port = 18000 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, ["server.js"], {
    cwd: new URL("..", import.meta.url),
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.stderr.on("data", (chunk) => { output += chunk; });
  try {
    const started = Date.now();
    while (!output.includes("已启动")) {
      if (Date.now() - started > 5000) throw new Error(output || "server did not start");
      await delay(50);
    }

    const ws = await openClient(port);
    ws.send(JSON.stringify({
      type: "create",
      name: "阿宁",
      avatar: 0,
      settings: { turnSeconds: 20, showdownSeconds: 3, nextHandSeconds: 3, smallBlind: 10, bigBlind: 20, startingChips: 2000 },
    }));
    const joined = await waitFor(ws, (msg) => msg.type === "joined");
    ws.send(JSON.stringify({ type: "addBot" }));
    await waitFor(ws, (msg) => msg.type === "state" && msg.state.players.length >= 2);
    ws.send(JSON.stringify({ type: "start" }));

    let latest = await waitFor(ws, (msg) => msg.type === "state" && msg.state.phase === "betting");
    const foldIfNeeded = () => {
      const you = latest.state.players.find((p) => p.id === latest.state.you);
      if (latest.state.phase === "betting" && you && you.seat === latest.state.toActSeat) {
        ws.send(JSON.stringify({ type: "action", action: { type: "fold" } }));
      }
    };
    foldIfNeeded();

    const pause = await waitFor(ws, (msg) => {
      if (msg.type !== "state") return false;
      latest = msg;
      foldIfNeeded();
      return msg.state.phase === "showdown" || msg.state.phase === "hand_pause";
    }, 12000);
    assert.ok(pause.deadline > Date.now());
    const held = pause.deadline;

    ws.send(JSON.stringify({ type: "voiceJoin" }));
    const afterVoice = await waitFor(ws, (msg) => msg.type === "state" && (msg.state.voice || []).some((item) => item.id === joined.playerId));
    assert.equal(afterVoice.deadline, held);

    ws.close();
    const again = await openClient(port);
    again.send(JSON.stringify({ type: "join", code: joined.code, name: "阿宁", playerId: joined.playerId, avatar: 0 }));
    const rejoined = await waitFor(again, (msg) => msg.type === "state" && msg.state.you === joined.playerId);
    assert.equal(rejoined.deadline, held);

    const next = await waitFor(again, (msg) => msg.type === "state" && msg.state.handNumber >= 2 && msg.state.phase === "betting", 12000);
    assert.equal(next.state.handNumber, 2);
    again.close();
  } finally {
    child.kill("SIGTERM");
  }
});
