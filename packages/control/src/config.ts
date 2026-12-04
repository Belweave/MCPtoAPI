/** Host-supplied control-plane configuration and vault root key services. */
import { Context } from "effect";
import type { RootKey } from "@mcptoapi/vault";

/** The 256-bit vault root key (`MCPTOAPI_ROOT_KEY` in production). */
export class VaultRootKey extends Context.Service<VaultRootKey, RootKey>()("@mcptoapi/control/VaultRootKey") {}

export interface ControlConfigValues {
  /** HMAC-SHA-384 storage hash of the bootstrap admin token, in `mtah1|hmac-sha384|...` form. */
  readonly adminTokenHash: string;
}

/** Bootstrap control-plane configuration. Better Auth replaces the authentication layer behind this seam later. */
export class ControlConfig extends Context.Service<ControlConfig, ControlConfigValues>()("@mcptoapi/control/ControlConfig") {}
