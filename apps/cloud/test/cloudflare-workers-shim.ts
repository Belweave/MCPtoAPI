export const env: Record<string, string | undefined> = {};

export abstract class DurableObject {
  constructor(
    protected readonly ctx: unknown,
    protected readonly env: unknown,
  ) {}
}
