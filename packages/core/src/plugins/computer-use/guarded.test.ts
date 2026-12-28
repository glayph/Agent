import zlib from "node:zlib";
import { ComputerAgent } from "./runtime.js";
import { markPoint } from "./screen-marker.js";

function png(size: number): string {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(Buffer.alloc((size * 3 + 1) * size))), chunk("IEND", Buffer.alloc(0)),
  ]).toString("base64");
}

function fakeAgent() {
  const agent = new ComputerAgent();
  agent.settleMs = { launch: 0, input: 0 };
  const desk = { foreground: 1, clicks: 0 };
  (agent as unknown as { sidecar: unknown }).sidecar = {
    call: async (method: string) => {
      if (method === "list_windows") return { windows: [], foreground_handle: desk.foreground };
      if (method === "screenshot") return { screenshot: png(64), width: 64, height: 64 };
      if (method === "click_at") desk.clicks += 1;
      return {};
    },
    close: () => {},
  };
  return { agent, desk };
}

describe("guarded computer input", () => {
  test("does not click before the screen has been seen, then returns the result screen", async () => {
    const { agent, desk } = fakeAgent();
    const first = JSON.parse(await agent.guarded("click", { x: 30, y: 30 }));
    expect(first).toMatchObject({ confirmed: false, data: { executed: false } });
    expect(desk.clicks).toBe(0);
    const second = JSON.parse(await agent.guarded("click", { x: 30, y: 30 }));
    expect(second.data).toMatchObject({ executed: true, point: { x: 30, y: 30 } });
    expect(second.data.screenshot).toBeTruthy();
    expect(desk.clicks).toBe(1);
  });

  test("holds the click when another window took the foreground", async () => {
    const { agent, desk } = fakeAgent();
    await agent.screenshot();
    desk.foreground = 2;
    const result = JSON.parse(await agent.guarded("click", { x: 1, y: 1 }));
    expect(result.data.executed).toBe(false);
    expect(desk.clicks).toBe(0);
  });

  test("a batch sends only one input", async () => {
    const { agent, desk } = fakeAgent();
    await agent.screenshot();
    const result = JSON.parse(await agent.actions({ actions: [{ action: "click", x: 5, y: 5 }, { action: "click", x: 6, y: 6 }] }));
    expect(desk.clicks).toBe(1);
    expect(result.data).toMatchObject({ completed: 1, total: 2 });
  });

  test("marks the point on the image", () => {
    const original = png(64);
    const marked = markPoint(original, 32, 32);
    expect(marked).toBeTruthy();
    expect(marked).not.toBe(original);
  });
});
