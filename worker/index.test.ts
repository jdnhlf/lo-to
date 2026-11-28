import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

async function connect(room: string) {
  const response = await exports.default.fetch(
    `https://example.com/parties/session-server/${room}`,
    { headers: { Upgrade: "websocket" } },
  );

  const socket = response.webSocket;
  if (!socket) throw new Error(`No WebSocket in ${response.status} response`);

  socket.accept();
  return socket;
}

describe("SessionServer", () => {
  it("echoes a message back to the sender", async () => {
    const socket = await connect("echo");

    const reply = new Promise<string>((resolve) => {
      socket.addEventListener("message", (event) => {
        resolve(event.data as string);
      });
    });

    socket.send("hello");

    await expect(reply).resolves.toBe("hello");
  });
});
