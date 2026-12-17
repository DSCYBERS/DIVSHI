import { instrumentSerif } from "@/lib/fonts";

// Brand mark — "DV" on brand orange in Instrument Serif for DIVSHI.
export function CoMark({ size = 28 }: { size?: number }) {
  return (
    <span
      aria-hidden="true"
      className={`${instrumentSerif.className} inline-flex shrink-0 items-center justify-center rounded-md bg-brand font-semibold tracking-tight text-white`}
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.52),
        letterSpacing: "0.02em",
        lineHeight: 1,
      }}
    >
      DV
    </span>
  );
}
