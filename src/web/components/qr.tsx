// A QR code as one SVG path (UI §6: the Customers page's Telegram link). uqr does the encoding; 4 modules of quiet zone.
import { encode } from "uqr";

export function Qr({ text, label, className }: { text: string; label: string; className?: string }) {
  const { size, data } = encode(text, { border: 4 });
  const d = data.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ""))).join("");
  return (
    <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} className={className} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}
