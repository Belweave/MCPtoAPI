import { describe, expect, it } from "@effect/vitest";
import { Arbitrary } from "effect";
import {
  diffSnapshots,
  ServerSnapshot,
  type JsonSchemaDocument,
  type ServerSnapshot as ServerSnapshotType,
  type Tool,
} from "@mcptoapi/ir";

const baseSnapshot = (): ServerSnapshotType => ({
  ir: "mcptoapi.ir/v0",
  server: { name: "fixture", version: "1.0.0" },
  protocolVersion: "2026-07-28",
  capabilities: { tools: {} },
  tools: [],
  resources: [],
  resourceTemplates: [],
  prompts: [],
  events: [],
});

const makeTool = (inputSchema: JsonSchemaDocument, outputSchema?: JsonSchemaDocument): Tool => ({
  name: "create_issue",
  inputSchema,
  ...(outputSchema === undefined ? {} : { outputSchema }),
});

const snapshotWithTool = (inputSchema: JsonSchemaDocument, outputSchema?: JsonSchemaDocument): ServerSnapshotType => ({
  ...baseSnapshot(),
  tools: [makeTool(inputSchema, outputSchema)],
});

const objectInput = (properties: Record<string, unknown>, required: Array<string> = []): JsonSchemaDocument => ({
  type: "object",
  properties,
  required,
});

const diffInput = (before: JsonSchemaDocument, after: JsonSchemaDocument) =>
  diffSnapshots(snapshotWithTool(before), snapshotWithTool(after));

const uniqueKeyed = (snapshot: ServerSnapshotType) => {
  const groups = [
    snapshot.tools.map((tool) => tool.name),
    snapshot.resources.map((resource) => resource.uri),
    snapshot.resourceTemplates.map((template) => template.uriTemplate),
    snapshot.prompts.map((prompt) => prompt.name),
    snapshot.events.map((event) => event.name),
  ];
  return groups.every((keys) => new Set(keys).size === keys.length);
};

const snapshotArbitrary = Arbitrary.filter(Arbitrary.schema(ServerSnapshot), uniqueKeyed);

const controlledInput: JsonSchemaDocument = {
  type: "object",
  properties: { title: { type: "string" } },
  required: ["title"],
};

const controlledSnapshotArbitrary = Arbitrary.map(snapshotArbitrary, (snapshot) => {
  const first = snapshot.tools[0];
  const tool: Tool = {
    ...(first ?? { name: "probe", inputSchema: controlledInput }),
    inputSchema: controlledInput,
  };
  return { ...snapshot, tools: [tool] };
});

describe("IR snapshot diff", () => {
  it("classifies added tools resources templates prompts and events as minor and removals as major", () => {
    const empty = baseSnapshot();
    const full: ServerSnapshotType = {
      ...baseSnapshot(),
      tools: [makeTool(objectInput({}))],
      resources: [{ uri: "fixture://teams", name: "teams" }],
      resourceTemplates: [{ uriTemplate: "fixture://teams/{id}", name: "team" }],
      prompts: [{ name: "summarize" }],
      events: [
        {
          name: "issue_changed",
          inputSchema: { type: "object" },
          payloadSchema: { type: "object" },
          delivery: ["push"],
        },
      ],
    };

    const added = diffSnapshots(empty, full);
    expect(added.bump).toBe("minor");
    expect(added.changes.filter((change) => change.kind === "added").map((change) => change.entity).sort()).toEqual(
      ["event", "prompt", "resource", "resourceTemplate", "tool"].sort(),
    );

    const removed = diffSnapshots(full, empty);
    expect(removed.bump).toBe("major");
    expect(removed.changes.every((change) => change.kind === "removed" && change.bump === "major")).toBe(true);
  });

  it("classifies a description-only change as patch", () => {
    const before = snapshotWithTool(objectInput({}));
    const after: ServerSnapshotType = {
      ...before,
      tools: [{ ...before.tools[0]!, description: "Create an issue in the project" }],
    };
    const diff = diffSnapshots(before, after);
    expect(diff.bump).toBe("patch");
    expect(diff.changes).toHaveLength(1);
    expect(diff.changes[0]?.message).toContain("description");
  });

  it("classifies a newly required input property as major", () => {
    const before = objectInput({ title: { type: "string" } }, ["title"]);
    const after = objectInput({ title: { type: "string" }, teamId: { type: "string" } }, ["title", "teamId"]);
    const diff = diffInput(before, after);
    expect(diff.bump).toBe("major");
    expect(diff.changes.some((change) => change.message.includes("newly requires input property \"teamId\""))).toBe(true);
  });

  it("classifies making an existing input property required as major", () => {
    const before = objectInput({ title: { type: "string" }, teamId: { type: "string" } }, ["title"]);
    const after = objectInput({ title: { type: "string" }, teamId: { type: "string" } }, ["title", "teamId"]);
    const diff = diffInput(before, after);
    expect(diff.bump).toBe("major");
    expect(diff.changes.some((change) => change.message.includes("newly requires input property \"teamId\""))).toBe(true);
  });

  it("classifies a removed input property as major", () => {
    const before = objectInput({ title: { type: "string" }, teamId: { type: "string" } });
    const after = objectInput({ title: { type: "string" } });
    const diff = diffInput(before, after);
    expect(diff.bump).toBe("major");
    expect(diff.changes.some((change) => change.kind === "removed" && change.path.includes("teamId"))).toBe(true);
  });

  it("classifies a narrowed input type as major", () => {
    const diff = diffInput(
      { type: ["string", "number"] },
      { type: "string" },
    );
    expect(diff.bump).toBe("major");
    expect(diff.changes[0]?.path).toContain(".type");
  });

  it("classifies a narrowed input enum as major", () => {
    const diff = diffInput(
      { type: "string", enum: ["open", "closed"] },
      { type: "string", enum: ["open"] },
    );
    expect(diff.bump).toBe("major");
    expect(diff.changes[0]?.path).toContain(".enum");
  });

  it("classifies new additionalProperties false as major", () => {
    const diff = diffInput(
      { type: "object", additionalProperties: true },
      { type: "object", additionalProperties: false },
    );
    expect(diff.bump).toBe("major");
    expect(diff.changes[0]?.path).toContain(".additionalProperties");
  });

  it("classifies an optional input property addition as minor with a human-readable change", () => {
    const diff = diffInput(
      objectInput({ title: { type: "string" } }),
      objectInput({ title: { type: "string" }, teamId: { type: "string" } }),
    );
    expect(diff.bump).toBe("minor");
    expect(diff.changes).toHaveLength(1);
    expect(diff.changes[0]?.message).toContain('Tool "create_issue" adds optional input property "teamId"');
    expect(diff.changes[0]?.path).toBe('tools["create_issue"].inputSchema.properties["teamId"]');
  });

  it("classifies removing an output field as major", () => {
    const input = objectInput({});
    const before = snapshotWithTool(input, {
      type: "object",
      properties: { id: { type: "string" }, url: { type: "string" } },
    });
    const after = snapshotWithTool(input, {
      type: "object",
      properties: { id: { type: "string" } },
    });
    const diff = diffSnapshots(before, after);
    expect(diff.bump).toBe("major");
    expect(diff.changes.some((change) => change.kind === "removed" && change.path.includes("url"))).toBe(true);
  });

  it("classifies narrowing an output field as major", () => {
    const input = objectInput({});
    const before = snapshotWithTool(input, {
      type: "object",
      properties: { status: { type: "string", enum: ["open", "closed"] } },
    });
    const after = snapshotWithTool(input, {
      type: "object",
      properties: { status: { type: "string", enum: ["open"] } },
    });
    const diff = diffSnapshots(before, after);
    expect(diff.bump).toBe("major");
    expect(diff.changes.some((change) => change.path.includes('properties["status"]') && change.path.includes(".enum"))).toBe(true);
  });

  it("classifies annotation changes that move the HTTP route as major", () => {
    const before: ServerSnapshotType = {
      ...baseSnapshot(),
      tools: [{ ...makeTool(objectInput({})), annotations: {} }],
    };
    const after: ServerSnapshotType = {
      ...baseSnapshot(),
      tools: [{ ...makeTool(objectInput({})), annotations: { readOnlyHint: true } }],
    };
    const diff = diffSnapshots(before, after);
    expect(diff.bump).toBe("major");
    expect(diff.changes[0]?.message).toContain("the route moves");
  });

  it.prop(
    "diffing a snapshot against itself always reports none",
    { snapshot: snapshotArbitrary },
    ({ snapshot }) => diffSnapshots(snapshot, snapshot).bump === "none" && diffSnapshots(snapshot, snapshot).changes.length === 0,
    { arbitrary: { runs: 50, size: 2, seed: "t03-identity" } },
  );

  it.prop(
    "adding a required input field is always major",
    { snapshot: controlledSnapshotArbitrary },
    ({ snapshot }) => {
      const input = snapshot.tools[0]!.inputSchema;
      const afterInput: JsonSchemaDocument = {
        ...input,
        properties: { ...(input.properties as Record<string, unknown>), teamId: { type: "string" } },
        required: [...((input.required as Array<string> | undefined) ?? []), "teamId"],
      };
      const after: ServerSnapshotType = {
        ...snapshot,
        tools: [{ ...snapshot.tools[0]!, inputSchema: afterInput }],
      };
      return diffSnapshots(snapshot, after).bump === "major";
    },
    { arbitrary: { runs: 50, size: 2, seed: "t03-required-addition" } },
  );

  it("diffs a 500-tool snapshot in under 5 ms", () => {
    const makeLargeSnapshot = (includeOptionalField: boolean): ServerSnapshotType => ({
      ...baseSnapshot(),
      tools: Array.from({ length: 500 }, (_, index) => ({
        name: `tool_${index}`,
        description: `Tool number ${index}`,
        inputSchema: {
          type: "object",
          properties: {
            id: { type: "string" },
            count: { type: "number", minimum: 0 },
            mode: { type: "string", enum: ["fast", "safe"] },
            ...(includeOptionalField && index === 499 ? { extra: { type: "string" } } : {}),
          },
          required: ["id"],
        },
        outputSchema: {
          type: "object",
          properties: {
            ok: { type: "boolean" },
            items: { type: "array", items: { type: "object", properties: { id: { type: "string" } } } },
          },
        },
      })),
    });
    const before = makeLargeSnapshot(false);
    const after = makeLargeSnapshot(true);
    const iterations = 100;
    for (let index = 0; index < 10; index++) diffSnapshots(before, after);
    const timings: Array<number> = [];
    for (let index = 0; index < iterations; index++) {
      const started = performance.now();
      diffSnapshots(before, after);
      timings.push(performance.now() - started);
    }
    timings.sort((a, b) => a - b);
    const p50 = timings[Math.floor(timings.length / 2)]!;
    const max = timings[timings.length - 1]!;
    console.log(`diff bench: 500 tools, ${iterations} iterations, p50=${p50.toFixed(3)}ms max=${max.toFixed(3)}ms`);
    expect(p50).toBeLessThan(5);
  });
});
