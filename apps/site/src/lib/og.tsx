import { ImageResponse } from 'takumi-js/response';
import { arrowPoints } from '@/components/brand';
// Inlined so the Worker never fetches its own assets mid-render. TrueType, not WOFF2: the wasm renderer used on
// Workers drops WOFF2 faces and falls back to its default sans.
import displayFace from '@/assets/og-fonts/OpenMono-ExtraCondensedBlack.ttf?inline';
import mediumFace from '@/assets/og-fonts/OpenMono-Medium.ttf?inline';
import boldFace from '@/assets/og-fonts/OpenMono-Bold.ttf?inline';

const ink = '#111111';
const yellow = '#FFD400';

/** Decodes a Vite `?inline` data URL into font bytes. */
const bytes = (dataUrl: string) => Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), (char) => char.charCodeAt(0));

/** OpenMono faces handed to the renderer as bytes. */
const fonts = [
  { name: 'OpenMono Display', data: bytes(displayFace), weight: 900 },
  { name: 'OpenMono', data: bytes(mediumFace), weight: 500 },
  { name: 'OpenMono', data: bytes(boldFace), weight: 700 },
];

function Arrow({ size, fill }: { size: number; fill: string }) {
  return (
    <svg width={size} height={(size * 112) / 120} viewBox="0 0 120 112" xmlns="http://www.w3.org/2000/svg">
      <polygon points={arrowPoints} fill={fill} />
    </svg>
  );
}

/** The social card: yellow plate, condensed ink headline, the arrow and wordmark at the foot. */
export function ogImage(input: { title: string | readonly string[]; label?: string; description?: string | undefined }) {
  const lines = typeof input.title === 'string' ? [input.title] : input.title;
  const long = lines.some((line) => line.length > 18);
  return new ImageResponse(
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', backgroundColor: yellow, padding: '64px 72px', fontFamily: 'OpenMono', color: ink }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
        {input.label ? <div style={{ fontSize: 26, fontWeight: 700, letterSpacing: '0.04em' }}>{input.label.toUpperCase()}</div> : null}
        <div style={{ fontFamily: 'OpenMono Display', fontWeight: 900, fontSize: long ? 104 : 132, lineHeight: 0.9, letterSpacing: '-0.03em', textTransform: 'uppercase', maxWidth: 1000, display: 'flex', flexDirection: 'column' }}>
          {lines.map((line) => (
            <div key={line} style={{ display: 'flex' }}>{line}</div>
          ))}
        </div>
        {input.description ? <div style={{ fontSize: 28, fontWeight: 500, lineHeight: 1.35, maxWidth: 940 }}>{input.description}</div> : null}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
        <div style={{ width: 64, height: 64, backgroundColor: ink, borderRadius: 12, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Arrow size={40} fill={yellow} />
        </div>
        <div style={{ display: 'flex', fontFamily: 'OpenMono Display', fontWeight: 900, fontSize: 52, letterSpacing: '-0.02em' }}>
          MCP<span style={{ fontFamily: 'OpenMono', fontWeight: 500, fontSize: 40, alignSelf: 'flex-end', marginBottom: 4 }}>to</span>API
        </div>
      </div>
    </div>,
    { width: 1200, height: 630, format: 'webp', fonts, headers: { 'cache-control': 'public, max-age=86400' } },
  );
}
