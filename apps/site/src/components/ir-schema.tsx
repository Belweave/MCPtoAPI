import { irJsonSchema } from '@mcptoapi/ir';

export function IrSchema() {
  const schema = irJsonSchema();
  return (
    <pre className="max-h-[36rem] overflow-auto rounded-xl border bg-fd-card p-4 text-xs leading-5">
      <code>{JSON.stringify(schema, null, 2)}</code>
    </pre>
  );
}
