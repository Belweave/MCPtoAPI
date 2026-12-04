import { Server } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";

serveStdio(() => {
  const server = new Server(
    { name: "stdio-echo", version: "1.0.0" },
    { capabilities: { tools: {} } },
  );
  server.setRequestHandler("tools/list", async () => ({
    tools: [{
      name: "echo_stdio",
      description: "Echo text over stdio",
      inputSchema: {
        type: "object",
        properties: { text: { type: "string" } },
        required: ["text"],
        additionalProperties: false,
      },
    }],
  }));
  server.setRequestHandler("tools/call", async (request) => {
    if (request.params.name !== "echo_stdio") throw new Error(`unknown tool ${request.params.name}`);
    const text = request.params.arguments?.text ?? "";
    return { content: [{ type: "text", text: `stdio:${text}` }], structuredContent: { text: `stdio:${text}` } };
  });
  return server;
});
