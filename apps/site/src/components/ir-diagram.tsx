export function IrDiagram() {
  return (
    <figure className="overflow-x-auto rounded-2xl border border-fd-border bg-fd-card p-4" aria-labelledby="ir-diagram-title">
      <svg viewBox="0 0 920 360" role="img" className="min-w-[760px] text-current" aria-describedby="ir-diagram-desc">
        <title id="ir-diagram-title">Capability IR compiles into API surfaces served by the gateway</title>
        <desc id="ir-diagram-desc">
          An MCP server is observed as a lossless content-addressed Capability IR snapshot. Compiler surfaces derive REST,
          GraphQL, SDKs and agent documentation. The deterministic gateway serves those surfaces.
        </desc>
        <defs>
          <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="currentColor" opacity="0.7" />
          </marker>
        </defs>
        <g fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace" fontSize="14">
          <rect x="24" y="112" width="168" height="112" rx="14" fill="none" stroke="currentColor" strokeWidth="1.5" opacity="0.8" />
          <text x="108" y="154" textAnchor="middle" fontWeight="700">MCP server</text>
          <text x="108" y="178" textAnchor="middle" opacity="0.65">any protocol revision</text>
          <text x="108" y="200" textAnchor="middle" opacity="0.65">2024-11-05 → 2026-07-28</text>

          <path d="M192 168 C245 168 250 168 300 168" fill="none" stroke="currentColor" strokeWidth="1.5" markerEnd="url(#arrow)" opacity="0.65" />
          <text x="246" y="148" textAnchor="middle" fontSize="12" opacity="0.65">observe</text>

          <rect x="302" y="72" width="230" height="192" rx="14" fill="none" stroke="currentColor" strokeWidth="2" />
          <rect x="322" y="94" width="190" height="28" rx="6" fill="currentColor" opacity="0.08" />
          <text x="417" y="113" textAnchor="middle" fontWeight="700">Capability IR</text>
          <text x="417" y="149" textAnchor="middle" opacity="0.7">lossless · immutable</text>
          <text x="417" y="173" textAnchor="middle" opacity="0.7">sha256 content-addressed</text>
          <text x="417" y="197" textAnchor="middle" opacity="0.7">facets from capabilities</text>
          <text x="417" y="221" textAnchor="middle" opacity="0.7">semver snapshot diff</text>
          <text x="417" y="247" textAnchor="middle" fontSize="12" opacity="0.55">mcptoapi.ir/v0</text>

          <path d="M532 126 C584 96 592 76 642 66" fill="none" stroke="currentColor" strokeWidth="1.5" markerEnd="url(#arrow)" opacity="0.65" />
          <path d="M532 168 H642" fill="none" stroke="currentColor" strokeWidth="1.5" markerEnd="url(#arrow)" opacity="0.65" />
          <path d="M532 210 C584 240 592 260 642 270" fill="none" stroke="currentColor" strokeWidth="1.5" markerEnd="url(#arrow)" opacity="0.65" />
          <text x="586" y="108" textAnchor="middle" fontSize="12" opacity="0.65">compile</text>

          <g>
            <rect x="644" y="28" width="230" height="76" rx="12" fill="none" stroke="currentColor" opacity="0.8" />
            <text x="759" y="59" textAnchor="middle" fontWeight="700">REST + OpenAPI 3.1</text>
            <text x="759" y="82" textAnchor="middle" opacity="0.65">typed verbs from annotations</text>

            <rect x="644" y="130" width="230" height="76" rx="12" fill="none" stroke="currentColor" opacity="0.8" />
            <text x="759" y="161" textAnchor="middle" fontWeight="700">GraphQL · SDKs · CLI</text>
            <text x="759" y="184" textAnchor="middle" opacity="0.65">generated from the same IR</text>

            <rect x="644" y="232" width="230" height="76" rx="12" fill="none" stroke="currentColor" opacity="0.8" />
            <text x="759" y="263" textAnchor="middle" fontWeight="700">SSE · webhooks · agent docs</text>
            <text x="759" y="286" textAnchor="middle" opacity="0.65">lit by advertised facets</text>
          </g>

          <rect x="332" y="294" width="170" height="42" rx="10" fill="currentColor" opacity="0.1" />
          <text x="417" y="320" textAnchor="middle" fontWeight="700">deterministic gateway</text>
          <path d="M502 315 H650" fill="none" stroke="currentColor" strokeWidth="1.5" markerEnd="url(#arrow)" opacity="0.65" />
          <text x="576" y="307" textAnchor="middle" fontSize="12" opacity="0.65">serve</text>
        </g>
      </svg>
    </figure>
  );
}
