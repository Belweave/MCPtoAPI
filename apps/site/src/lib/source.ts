import { llms, loader } from 'fumadocs-core/source';
import { lucideIconsPlugin } from 'fumadocs-core/source/lucide-icons';
import { docs } from './collections';
import { openapi } from './openapi';
import { docsRoute } from './shared';

export const source = loader(
  {
    docs: docs.toFumadocsSource(),
    openapi: await openapi.staticSource({
      baseDir: 'api-reference',
      meta: true,
      groupBy: 'tag',
    }),
  },
  {
    baseUrl: docsRoute,
    plugins: [openapi.loaderPlugin(), lucideIconsPlugin()],
  },
);

export const docsLlms = llms(source, {
  renderPage: async (page) => {
    if ((page as { type?: string }).type === 'openapi') {
      const data = page.data as {
        title?: string;
        description?: string;
        getSchema?: () => { id: string; bundled: unknown };
      };
      const schema = data.getSchema?.();
      return `# ${data.title ?? 'API operation'} (${page.url})\n\n${data.description ?? ''}\n\nThis operation is generated from the checked-in OpenAPI sample document \`${schema?.id ?? 'management'}\`.\n\n\`\`\`json\n${JSON.stringify(schema?.bundled ?? {}, null, 2)}\n\`\`\`\n`;
    }

    const data = page.data as { title?: string; getText?: (kind: 'processed') => Promise<string> };
    return `# ${data.title ?? 'Documentation'} (${page.url})\n\n${(await data.getText?.('processed')) ?? ''}`;
  },
});
