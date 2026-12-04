import { Effect } from "effect";
import { fixtureSpecs, startFixture } from "@mcptoapi/testing";

Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const fixture = yield* startFixture(fixtureSpecs.modern);
  console.log(JSON.stringify({ url: fixture.url }));
  yield* Effect.promise(() => new Promise(() => {}));
}))).catch((error) => {
  console.error(error);
  process.exit(1);
});
