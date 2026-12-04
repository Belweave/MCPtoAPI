/** Control-plane domain errors, annotated with their public HTTP statuses. */
import { Schema } from "effect";

export class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {
  resource: Schema.String,
  id: Schema.String,
}, { httpApiStatus: 404 }) {}

export class Conflict extends Schema.TaggedError<Conflict>()("Conflict", {
  resource: Schema.String,
  id: Schema.String,
  message: Schema.String,
}, { httpApiStatus: 409 }) {}

export class DiscoveryUnavailable extends Schema.TaggedError<DiscoveryUnavailable>()("DiscoveryUnavailable", {
  message: Schema.String,
}, { httpApiStatus: 501 }) {}

export class DiscoveryFailed extends Schema.TaggedError<DiscoveryFailed>()("DiscoveryFailed", {
  message: Schema.String,
}, { httpApiStatus: 502 }) {}

export type ControlError = NotFound | Conflict | DiscoveryUnavailable | DiscoveryFailed;
