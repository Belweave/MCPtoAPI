# Releasing MCPtoAPI

The product has one version. The publishable npm package is `mcptoapi` (`apps/cli/package.json`); the internal `@mcptoapi/*` workspaces stay private.

## Cut a release

1. Use a clean, current `main` checkout.
2. Run `bun run release <major|minor|patch>`. For the first public release, run `bun run release minor`: the development version `0.0.0` becomes `0.1.0`.
3. The script updates every publishable manifest, commits `Release vX.Y.Z`, creates the annotated tag `vX.Y.Z` locally, and prints the push command. It refuses dirty trees, other branches and existing local tags.
4. Push exactly the printed command:

   ```sh
   git push origin main vX.Y.Z
   ```

## What CI publishes

- `.github/workflows/release.yml` runs on `v*` tags. It runs `bun run check`, builds `apps/cli`, and publishes `mcptoapi` to npm with `npm publish --provenance --access public` through GitHub OIDC trusted publishing. There is no `NPM_TOKEN`.
- `.github/workflows/docker.yml` also runs on `v*` tags and pushes `ghcr.io/belweave/mcptoapi:X.Y.Z`, `:X.Y` and `:latest`. Pull requests only build the image. Manual workflow dispatches push `:latest` and `:sha-<commit>`.

## One-time npm trusted-publisher setup

npm exposes trusted-publisher settings only for a package that already exists. Before the first tagged release, the owner must therefore make a one-time bootstrap publish with passkey-backed interactive npm authentication; do not create a CI token. The least disruptive sequence is:

```sh
cd apps/cli
bun run build
npm publish --access public
npm deprecate mcptoapi@0.0.0 "Bootstrap publish; use mcptoapi >= 0.1.0"
```

Then open the `mcptoapi` package settings on npmjs.com, find **Trusted Publisher**, choose **GitHub Actions**, and enter:

- Organization or user: `Belweave`
- Repository: `MCPtoAPI`
- Workflow filename: `release.yml` (the filename only, not `.github/workflows/release.yml`)
- Environment name: leave blank unless a protected GitHub environment is added deliberately
- Allowed actions: allow direct `npm publish` when npm asks; staged publishing is not used

After that, every tagged release publishes with short-lived OIDC credentials and provenance.

## One-time GHCR visibility

The first pushed image creates the `mcptoapi` container package under the Belweave organization as private. Open that package's settings once and change visibility to public so `docker pull ghcr.io/belweave/mcptoapi` works anonymously.
