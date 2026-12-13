import { cn } from "@/lib/utils";

export interface BarDatum {
  label: string;
  value: number;
}

/**
 * Bars for a short series, drawn in plain divs. Decorative to a screen
 * reader: every caller shows the same figures as text or a table beside it.
 */
export function BarChart({
  data,
  label,
  className,
  height = "h-28",
}: {
  data: BarDatum[];
  /** Names the chart for assistive technology. */
  label: string;
  className?: string;
  /** A Tailwind height class for the plot area. */
  height?: string;
}) {
  const max = Math.max(...data.map((d) => d.value), 0) || 1;
  // Roughly ten labels at most, or they overlap into a smear.
  const step = Math.ceil(data.length / 10);
  return (
    <figure className={className} aria-label={`Chart: ${label}`}>
      <div className={cn("flex items-end gap-[3px]", height)} aria-hidden>
        {data.map((d, i) => (
          <div key={i} className="group/bar relative flex h-full max-w-14 flex-1 items-end" title={`${d.label}: ${d.value.toLocaleString()}`}>
            <div
              className="w-full rounded-t-[3px] bg-primary/70 transition-colors group-hover/bar:bg-primary"
              style={{ height: `${Math.max((d.value / max) * 100, d.value > 0 ? 3 : 0)}%` }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex gap-[3px] text-[10.5px] text-faint" aria-hidden>
        {data.map((d, i) => (
          <span key={i} className="max-w-14 flex-1 truncate text-center">
            {i % step === 0 ? d.label : ""}
          </span>
        ))}
      </div>
    </figure>
  );
}
