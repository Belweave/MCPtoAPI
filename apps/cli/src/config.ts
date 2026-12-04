/** CLI configuration and token storage. Tokens live separately in `auth.json`, mode 0600. */
import { Effect, FileSystem, Option, Schema } from "effect";
import { CliError } from "effect/cli";

export class CliFailure extends Schema.TaggedError<CliFailure>()("CliFailure", {
  message: Schema.String,
}) {
  override get [CliError.userMessage]() {
    return this.message;
  }
}

export const fail = (message: string) => new CliFailure({ message });

const AuthFile = Schema.Struct({
  serverUrl: Schema.String,
  accessToken: Schema.String,
  obtainedAt: Schema.String,
});
export type AuthFile = typeof AuthFile.Type;

const DeploymentFile = Schema.Struct({
  serverUrl: Schema.String,
  orgId: Schema.String,
  orgSlug: Schema.String,
  projectId: Schema.String,
  projectSlug: Schema.String,
  projectPublicSlug: Schema.String,
  serverSlug: Schema.String,
  upstreamUrl: Schema.String,
  snapshotDigest: Schema.String,
  apiKey: Schema.String,
  baseUrl: Schema.String,
});
export type DeploymentFile = typeof DeploymentFile.Type;

export const configHome = () =>
  process.env.MCPTOAPI_CONFIG_HOME ??
    (process.env.XDG_CONFIG_HOME === undefined
      ? `${process.env.HOME ?? "."}/.config/mcptoapi`
      : `${process.env.XDG_CONFIG_HOME}/mcptoapi`);

const authPath = () => `${configHome()}/auth.json`;
const deploymentPath = () => `${configHome()}/deployment.json`;

const decodeJsonFile = <A>(schema: Schema.Schema<A>, path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const text = yield* fs.readFileString(path).pipe(Effect.orDie);
    const parsed: unknown = yield* Effect.try({
      try: () => JSON.parse(text),
      catch: () => fail(`${path} is not valid JSON`),
    });
    return yield* (Schema.decodeUnknownEffect(schema)(parsed) as Effect.Effect<A, unknown, never>).pipe(
      Effect.mapError((error) => fail(`${path} is invalid: ${error instanceof Error ? error.message : String(error)}`)),
    );
  });

export const readAuth = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  if (!(yield* fs.exists(authPath()).pipe(Effect.orDie))) return Option.none<AuthFile>();
  return Option.some(yield* decodeJsonFile(AuthFile, authPath()));
});

export const writeAuth = (auth: AuthFile) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(configHome(), { recursive: true, mode: 0o700 }).pipe(Effect.orDie);
    yield* fs.writeFileString(authPath(), `${JSON.stringify(auth, null, 2)}\n`, { mode: 0o600 }).pipe(Effect.orDie);
    yield* fs.chmod(authPath(), 0o600).pipe(Effect.orDie);
  });

export const readDeployment = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  if (!(yield* fs.exists(deploymentPath()).pipe(Effect.orDie))) return Option.none<DeploymentFile>();
  return Option.some(yield* decodeJsonFile(DeploymentFile, deploymentPath()));
});

export const writeDeployment = (deployment: DeploymentFile) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(configHome(), { recursive: true, mode: 0o700 }).pipe(Effect.orDie);
    // The deployment record holds a project API key, so it gets the same 0600 mode as auth.json.
    yield* fs.writeFileString(deploymentPath(), `${JSON.stringify(deployment, null, 2)}\n`, { mode: 0o600 }).pipe(Effect.orDie);
    yield* fs.chmod(deploymentPath(), 0o600).pipe(Effect.orDie);
  });

export const deleteAuth = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.remove(authPath(), { force: true }).pipe(Effect.orDie);
});

export const requireAuth = (serverUrl: string) =>
  Effect.gen(function* () {
    const auth = yield* readAuth;
    if (Option.isNone(auth) || auth.value.serverUrl !== serverUrl) {
      return yield* fail(`Not logged in to ${serverUrl}. Run: mcptoapi login --server ${serverUrl}`);
    }
    return auth.value;
  });
