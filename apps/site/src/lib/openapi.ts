import type { Document } from 'fumadocs-openapi';
import { createOpenAPI } from 'fumadocs-openapi/server';
import exampleDocument from '../../openapi/example.json';

export const openapi = createOpenAPI({
  input: {
    management: () => exampleDocument as unknown as Document,
  },
});
