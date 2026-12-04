/** Node 26 entrypoint for the self-host Docker image. */
import { NodeRuntime } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { loadSelfHostConfig } from "./config.ts";
import { makeServerLayer } from "./app.ts";

const program = Effect.flatMap(loadSelfHostConfig(), (config) => Layer.launch(makeServerLayer(config)));

NodeRuntime.runMain(program);
