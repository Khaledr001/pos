import { NavAnchor } from "@/components/store/nav-anchor";
import { Hero, heroCopy } from "@/components/store/sections/hero";
import { cn } from "@/lib/cn";
import { safeImageSrc } from "@/lib/links";
import type { ThemeHeroProps } from "../types";

const HEIGHT = { sm: "min-h-[26rem]", md: "min-h-[34rem]", lg: "min-h-[44rem]" } as const;

/**
 * An editorial hero: the photo edge to edge, the headline large in the serif
 * at the bottom, and plain underlined links instead of buttons. With no photo
 * there is nothing to be editorial about, so it falls back to the base hero's
 * quiet text-only layout.
 */
export function AtelierHero({ settings, home, store, options, first }: ThemeHeroProps) {
  const { lead, headline, sub, cta, secondary } = heroCopy({ settings, home, store });
  const photo = safeImageSrc(settings.imageUrl) ?? safeImageSrc(lead?.imageUrl);
  if (!photo) return <Hero settings={{ ...settings, variant: "minimal" }} home={home} store={store} />;

  const centered = settings.align === "center";
  // The header lies over the photo only when the hero opens the page and the shop allows it.
  const overlay = first && options.overlayHeader === true;
  return (
    <section
      className={cn(
        "atelier-hero relative isolate flex overflow-hidden bg-ink text-white",
        HEIGHT[settings.height ?? "lg"] ?? HEIGHT.lg,
        overlay && "atelier-hero--overlay",
      )}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- tenant-uploaded photo of unknown size */}
      <img src={photo} alt="" fetchPriority="high" className="absolute inset-0 -z-10 size-full object-cover" />
      <span aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-t from-black/65 via-black/20 to-black/10" />
      <div className={cn("mx-auto flex w-full max-w-7xl flex-col justify-end px-4 pb-14 sm:pb-20", overlay ? "pt-32" : "pt-16", centered && "items-center text-center")}>
        <h1 className="atelier-display max-w-[16ch]">{headline}</h1>
        {sub && <p className="mt-5 max-w-[48ch] text-lg text-white/85">{sub}</p>}
        {(cta || secondary) && (
          <div className="mt-8 flex flex-wrap gap-8">
            {cta && (
              <NavAnchor href={cta.href} className="atelier-text-link">
                {cta.label}
              </NavAnchor>
            )}
            {secondary && (
              <NavAnchor href={secondary.href} className="atelier-text-link opacity-85">
                {secondary.label}
              </NavAnchor>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
