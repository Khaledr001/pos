"use client";

import type { ProductDetail } from "@devsfleet/storefront-client";
import gsap from "gsap";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import * as React from "react";
import { api, errorMessage } from "@/lib/api-browser";
import { displayName } from "@/lib/format";
import { useMe } from "@/lib/hooks/store";
import { useSite } from "@/lib/store-config";
import { resolvePrice, useAddToCart, usePersonalPrices } from "../use-buy-state";
import { blurb, firstChoice, heroModel, sizeIn, sizeState, variantFor, type Colourway, type HeroPhoto } from "./model";
import "./sneaker-hero.css";

/*
 * The shoe page: one product in its colourways. Name and copy on the left, the
 * pair floating in the middle, and the buy column on the right with sizes,
 * rating, price, colour swatches, add to cart and the wishlist heart.
 *
 * Adapted from the 21st.dev "Sneaker Product Hero" (GSAP). Its motion is kept:
 * a colour swap lifts the shoe out and raises the next in, the backdrop washes
 * into the colour, a light sweep crosses a cut-out, the pair tilts towards the
 * pointer and holding on it opens a loupe. Its numbers are not: every price,
 * stock level and rating here is the shop's own, the cart button only says
 * "Added" once the cart has it, and a colour or size that isn't sold is shown
 * as unavailable, never invented. With reduced motion everything changes in
 * place.
 */

type View = HeroPhoto & { label: string; focus?: [number, number]; zoom?: number; mirror?: boolean };

const STAR = "M10 1.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8L10 14.9l-5.2 2.7 1-5.8L1.6 7.7l5.8-.8z";
const HEART =
  "M12 20.3l-1.4-1.3C5.4 14.3 2 11.2 2 7.4 2 4.4 4.4 2 7.4 2c1.7 0 3.4.8 4.6 2.1C13.2 2.8 14.9 2 16.6 2 19.6 2 22 4.4 22 7.4c0 3.8-3.4 6.9-8.6 11.6z";

/** Close-ups framed from one side-profile cut-out, for a colour with a single photo. Focus points assume toe left. */
const FRAMINGS: Omit<View, keyof HeroPhoto>[] = [
  { label: "Side" },
  { label: "Inside", mirror: true },
  { label: "Heel", focus: [0.86, 0.42], zoom: 1.8 },
  { label: "Toe box", focus: [0.16, 0.6], zoom: 1.8 },
  { label: "Laces", focus: [0.47, 0.34], zoom: 1.8 },
];

/** Peak opacity of the floor reflection. */
const REFLECT = 0.24;

const prefersReduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const cssUrl = (src: string) => `url("${src.replace(/["\\\n]/g, encodeURIComponent)}")`;
/** A photo that can blend into the backdrop. Unknown backgrounds are framed, the safe choice. */
const blends = (p: HeroPhoto | undefined) => p?.background === "cutout" || p?.background === "white";

/** Background position that puts image point `f` (0–1) mid-box at zoom `z`. */
function focusPosition(f: number, z: number) {
  if (z <= 1) return 50;
  const p = (f * z - 0.5) / (z - 1);
  return Math.round(Math.min(1, Math.max(0, p)) * 1000) / 10;
}

function viewStyle(v: View): React.CSSProperties {
  const z = v.zoom ?? 1;
  const [fx, fy] = v.focus ?? [0.5, 0.5];
  return {
    backgroundImage: cssUrl(v.url),
    backgroundSize: z <= 1 ? (v.background === "photo" || !v.background ? "cover" : "contain") : `${z * 100}% auto`,
    backgroundPosition: `${focusPosition(fx, z)}% ${focusPosition(fy, z)}%`,
    transform: v.mirror ? "scaleX(-1)" : undefined,
  };
}

function viewsOf(cw: Colourway | undefined): View[] {
  if (!cw || cw.photos.length === 0) return [];
  if (cw.photos.length === 1 && cw.photos[0]!.background === "cutout") return FRAMINGS.map((f) => ({ ...cw.photos[0]!, ...f }));
  return cw.photos.map((p, i) => ({ ...p, label: cw.photos.length === 1 ? "Photo" : `Photo ${i + 1}` }));
}

function Stars({ value }: { value: number }) {
  const row = (fill: boolean) =>
    [0, 1, 2, 3, 4].map((i) => (
      <svg key={i} viewBox="0 0 20 20" aria-hidden="true">
        <path d={STAR} fill={fill ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
      </svg>
    ));
  return (
    <span className="snp-stars" aria-hidden="true">
      <span className="snp-starrow">{row(false)}</span>
      <span className="snp-starrow snp-starfill" style={{ clipPath: `inset(0 ${100 - value * 20}% 0 0)` }}>
        {row(true)}
      </span>
    </span>
  );
}

export function SneakerHero({
  product,
  heading = "h1",
  compact = false,
}: {
  product: ProductDetail;
  /** h1 on the product page; h2 inside the quick view. */
  heading?: "h1" | "h2";
  /** Inside the quick view: no minimum height, tighter padding. */
  compact?: boolean;
}) {
  const { features } = useSite();
  const { data: me } = useMe();
  const router = useRouter();
  const pathname = usePathname();
  const model = React.useMemo(() => heroModel(product), [product]);
  const start = React.useMemo(() => firstChoice(product, model), [product, model]);
  const count = model.colourways.length;
  const named = model.colourCode !== null;
  const title = displayName(product.name);

  const [active, setActive] = React.useState(start.colour);
  const [size, setSize] = React.useState(start.size);
  const [cart, setCart] = React.useState<"idle" | "busy" | "done">("idle");
  const [error, setError] = React.useState<string | null>(null);
  const [added, setAdded] = React.useState<string | null>(null);
  const [saved, setSaved] = React.useState<Set<string>>(() => new Set());
  const [pill, setPill] = React.useState("");
  const [toastNote, setToastNote] = React.useState("");
  const [viewer, setViewer] = React.useState<number | null>(null);
  const [vZoom, setVZoom] = React.useState(false);
  const [hintSeen, setHintSeen] = React.useState(false);
  const [thumbSet, setThumbSet] = React.useState(start.colour);

  const colourway = model.colourways[active] ?? model.colourways[0]!;
  const variant = variantFor(product, model, colourway.key, size) ?? product.variants[0]!;
  const personal = usePersonalPrices(product);
  const { unit, price, unitPrice } = resolvePrice(variant, undefined, 1, personal);
  const buy = useAddToCart(product);
  const here = sizeState(product, model, colourway.key, size);
  const rating = features.reviews ? product.rating : null;
  const eyebrow = product.brand ? displayName(product.brand.name) : product.category?.name;
  const copy = blurb(product.description);

  const shoeRefs = React.useRef<(HTMLImageElement | null)[]>([]);
  const wordRefs = React.useRef<(HTMLSpanElement | null)[]>([]);
  const reflectRefs = React.useRef<(HTMLImageElement | null)[]>([]);
  const tiltRef = React.useRef<HTMLDivElement | null>(null);
  const sheenRef = React.useRef<HTMLSpanElement | null>(null);
  const stageRef = React.useRef<HTMLDivElement | null>(null);
  const loupeRef = React.useRef<HTMLSpanElement | null>(null);
  const loupeImgRef = React.useRef<HTMLSpanElement | null>(null);
  const holding = React.useRef(false);
  const lastPointer = React.useRef("mouse");
  const reflectWrapRef = React.useRef<HTMLDivElement | null>(null);
  const floatRef = React.useRef<HTMLDivElement | null>(null);
  const floorRef = React.useRef<HTMLSpanElement | null>(null);
  const rootRef = React.useRef<HTMLElement | null>(null);
  const thumbsRef = React.useRef<HTMLSpanElement | null>(null);
  const priceRef = React.useRef<HTMLSpanElement | null>(null);
  const likeRef = React.useRef<HTMLButtonElement | null>(null);
  const burstRef = React.useRef<HTMLSpanElement | null>(null);
  const pillRef = React.useRef<HTMLSpanElement | null>(null);
  const toastRef = React.useRef<HTMLDivElement | null>(null);
  const toastTimer = React.useRef<gsap.core.Tween | null>(null);
  const cartTimer = React.useRef<number | undefined>(undefined);
  const boxRef = React.useRef<HTMLDivElement | null>(null);
  const closeRef = React.useRef<HTMLButtonElement | null>(null);
  const frameRef = React.useRef<HTMLDivElement | null>(null);
  const opener = React.useRef<HTMLElement | null>(null);
  const shown = React.useRef(start.colour);

  // Only the shoe and word on show are visible at first.
  React.useLayoutEffect(() => {
    shoeRefs.current.forEach((el, i) => el && gsap.set(el, { yPercent: 0, rotation: 0, autoAlpha: i === shown.current ? 1 : 0 }));
    wordRefs.current.forEach((el, i) => el && gsap.set(el, { yPercent: 0, autoAlpha: i === shown.current ? 1 : 0 }));
    reflectRefs.current.forEach((el, i) => el && gsap.set(el, { autoAlpha: i === shown.current ? REFLECT : 0 }));
  }, [count]);

  // A slow float while the section is on screen.
  React.useEffect(() => {
    const wrap = floatRef.current;
    const floor = floorRef.current;
    const root = rootRef.current;
    if (!wrap || !floor || !root || prefersReduced()) return;
    const tl = gsap.timeline({ repeat: -1, yoyo: true, defaults: { duration: 2.6, ease: "sine.inOut" } });
    tl.to(wrap, { y: "-1.1cqw" }, 0).to(floor, { scaleX: 0.88, opacity: 0.65 }, 0);
    if (reflectWrapRef.current) tl.to(reflectWrapRef.current, { y: "1.1cqw" }, 0);
    const io = new IntersectionObserver(([e]) => (e?.isIntersecting ? tl.resume() : tl.pause()));
    io.observe(root);
    return () => {
      io.disconnect();
      tl.kill();
    };
  }, []);

  React.useEffect(
    () => () => {
      toastTimer.current?.kill();
      window.clearTimeout(cartTimer.current);
    },
    [],
  );

  // The shoe leans towards a fine pointer; the glow and the shadow follow.
  React.useEffect(() => {
    const root = rootRef.current;
    const tilt = tiltRef.current;
    const floor = floorRef.current;
    if (!root || !tilt || !floor || prefersReduced() || !window.matchMedia("(pointer: fine)").matches) return;
    gsap.set(tilt, { transformPerspective: 1100 });
    const ry = gsap.quickTo(tilt, "rotationY", { duration: 0.8, ease: "power3.out" });
    const rx = gsap.quickTo(tilt, "rotationX", { duration: 0.8, ease: "power3.out" });
    const fx = gsap.quickTo(floor, "x", { duration: 0.9, ease: "power3.out" });
    const glow = { x: 0, y: 0 };
    const drift = (x: number, y: number) =>
      gsap.to(glow, {
        x,
        y,
        duration: 1,
        ease: "power3.out",
        overwrite: true,
        onUpdate: () => {
          root.style.setProperty("--mx", `${glow.x.toFixed(2)}%`);
          root.style.setProperty("--my", `${glow.y.toFixed(2)}%`);
        },
      });
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" && e.pointerType !== "pen") return;
      const r = (stageRef.current ?? root).getBoundingClientRect();
      const nx = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width) * 2 - 1));
      const ny = Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height) * 2 - 1));
      const k = holding.current ? 0 : 1;
      ry(nx * 12 * k);
      rx(-ny * 7 * k);
      fx(-nx * 14 * k);
      drift(nx * 8, ny * 6);
    };
    const onLeave = () => {
      ry(0);
      rx(0);
      fx(0);
      drift(0, 0);
    };
    root.addEventListener("pointermove", onMove);
    root.addEventListener("pointerleave", onLeave);
    return () => {
      root.removeEventListener("pointermove", onMove);
      root.removeEventListener("pointerleave", onLeave);
      gsap.killTweensOf(glow);
    };
  }, []);

  // A band of light crosses a cut-out shoe: once on arrival, then on every colour.
  const sweep = (delay: number) => {
    const sh = sheenRef.current;
    if (!sh || prefersReduced()) return;
    gsap.fromTo(sh, { backgroundPosition: "130% 0%" }, { backgroundPosition: "-30% 0%", duration: 1.2, ease: "power2.inOut", delay });
  };
  // Once, on arrival.
  React.useEffect(() => sweep(0.6), []);

  // The price slides when a size or colour changes it.
  const shownPrice = React.useRef(unitPrice?.fils);
  React.useEffect(() => {
    const from = shownPrice.current;
    shownPrice.current = unitPrice?.fils;
    const p = priceRef.current;
    if (!p || from === undefined || unitPrice?.fils === undefined || from === unitPrice.fils || prefersReduced()) return;
    gsap.fromTo(p, { y: unitPrice.fils > from ? 8 : -8, opacity: 0.4 }, { y: 0, opacity: 1, duration: 0.45, ease: "power2.out" });
  }, [unitPrice?.fils]);

  const pick = (next: number) => {
    const prev = shown.current;
    if (next === prev) return;
    setActive(next);
    shown.current = next;
    setSize(sizeIn(product, model, model.colourways[next]!.key, size));
    setAdded(null);
    setError(null);
    const rm = prefersReduced();
    const refl = reflectRefs.current;
    refl.forEach((el) => el && gsap.killTweensOf(el));
    if (refl[prev]) gsap.to(refl[prev], { autoAlpha: 0, duration: rm ? 0 : 0.25 });
    if (refl[next]) gsap.to(refl[next], { autoAlpha: REFLECT, duration: rm ? 0 : 0.6, delay: rm ? 0 : 0.45 });
    const shoes = shoeRefs.current;
    const words = wordRefs.current;
    [shoes, words].forEach((list) =>
      list.forEach((el, i) => {
        if (!el) return;
        gsap.killTweensOf(el);
        if (i !== prev && i !== next) gsap.set(el, { autoAlpha: 0, yPercent: 0, rotation: 0 });
      }),
    );
    if (rm) {
      [shoes, words].forEach((list) => {
        if (list[prev]) gsap.set(list[prev], { autoAlpha: 0, yPercent: 0, rotation: 0 });
        if (list[next]) gsap.set(list[next], { autoAlpha: 1, yPercent: 0, rotation: 0 });
      });
      setThumbSet(next);
      return;
    }
    if (shoes[prev]) gsap.to(shoes[prev], { yPercent: -130, rotation: -7, autoAlpha: 0, duration: 0.45, ease: "power2.in" });
    if (shoes[next]) gsap.fromTo(shoes[next], { yPercent: 130, rotation: 9, autoAlpha: 0 }, { yPercent: 0, rotation: 0, autoAlpha: 1, duration: 0.7, ease: "back.out(1.3)", delay: 0.06 });
    sweep(0.55);
    if (words[prev]) gsap.to(words[prev], { yPercent: -70, autoAlpha: 0, duration: 0.55, ease: "power2.in" });
    if (words[next]) gsap.fromTo(words[next], { yPercent: 70, autoAlpha: 0 }, { yPercent: 0, autoAlpha: 1, duration: 0.9, ease: "power3.out", delay: 0.1 });
    const thumbs = thumbsRef.current;
    if (thumbs)
      gsap.to(thumbs, {
        autoAlpha: 0,
        x: -8,
        duration: 0.16,
        ease: "power1.in",
        onComplete: () => {
          setThumbSet(next);
          gsap.fromTo(thumbs, { autoAlpha: 0, x: 8 }, { autoAlpha: 1, x: 0, duration: 0.3, ease: "power2.out" });
        },
      });
    else setThumbSet(next);
  };

  const flashPill = (message: string) => {
    setPill(message);
    const el = pillRef.current;
    if (!el) return;
    gsap.killTweensOf(el);
    if (prefersReduced()) {
      gsap.set(el, { autoAlpha: 1, y: 0 });
      gsap.to(el, { autoAlpha: 0, duration: 0, delay: 2 });
      return;
    }
    gsap
      .timeline()
      .fromTo(el, { autoAlpha: 0, y: 6, scale: 0.9 }, { autoAlpha: 1, y: 0, scale: 1, duration: 0.35, ease: "back.out(2)" })
      .to(el, { autoAlpha: 0, y: -10, duration: 0.4, ease: "power2.in" }, "+=1.4");
  };

  /** The heart saves this colour and size to the wishlist. A guest signs in first and comes back here. */
  const like = async () => {
    if (!me) {
      router.push(`/login?next=${encodeURIComponent(pathname)}`);
      return;
    }
    if (saved.has(variant.id)) {
      flashPill("Already in your wishlist");
      return;
    }
    setError(null);
    try {
      await api.post("/me/lists/wishlist/items", { variantId: variant.id, uom: unit?.uom, quantity: 1 });
    } catch (err) {
      setError(errorMessage(err));
      return;
    }
    setSaved((s) => new Set(s).add(variant.id));
    flashPill("Saved to your wishlist");
    const heart = likeRef.current?.firstElementChild;
    if (!heart || prefersReduced()) return;
    gsap.fromTo(heart, { scale: 0.5 }, { scale: 1, duration: 0.55, ease: "back.out(3)" });
    Array.from(burstRef.current?.children ?? []).forEach((h, i) => {
      const a = (-90 + (i - 3) * 26 + gsap.utils.random(-8, 8)) * (Math.PI / 180);
      const d = gsap.utils.random(26, 46);
      gsap.fromTo(
        h,
        { x: 0, y: 0, scale: 0.4, autoAlpha: 1, rotation: 0 },
        { x: Math.cos(a) * d, y: Math.sin(a) * d, scale: gsap.utils.random(0.6, 1), rotation: gsap.utils.random(-30, 30), autoAlpha: 0, duration: gsap.utils.random(0.6, 0.9), ease: "power2.out" },
      );
    });
  };

  const choiceLabel = [named ? colourway.name : null, size ? `size ${size}` : null].filter(Boolean).join(" · ");

  const showToast = () => {
    setToastNote(choiceLabel);
    const t = toastRef.current;
    if (!t) return;
    toastTimer.current?.kill();
    gsap.killTweensOf(t);
    if (prefersReduced()) {
      gsap.set(t, { autoAlpha: 1, y: 0 });
      toastTimer.current = gsap.delayedCall(3, () => gsap.set(t, { autoAlpha: 0 }));
      return;
    }
    gsap.fromTo(t, { autoAlpha: 0, y: 18 }, { autoAlpha: 1, y: 0, duration: 0.45, ease: "power3.out" });
    toastTimer.current = gsap.delayedCall(3, () => gsap.to(t, { autoAlpha: 0, y: 8, duration: 0.35, ease: "power2.in" }));
  };

  /** "Added" only once the cart has it: the button waits for the API, and says what went wrong if it didn't. */
  const addToCart = async () => {
    if (cart !== "idle" || here.soldOut || !unitPrice) return;
    setError(null);
    setAdded(null);
    setCart("busy");
    try {
      await buy.add(variant, unit?.uom, 1, unitPrice);
    } catch (err) {
      setCart("idle");
      setError(errorMessage(err));
      return;
    }
    setCart("done");
    setAdded(choiceLabel);
    showToast();
    window.clearTimeout(cartTimer.current);
    cartTimer.current = window.setTimeout(() => setCart("idle"), prefersReduced() ? 1200 : 1800);
  };

  // Hold a mouse or pen on the shoe for a loupe; tap it on touch to open the photos.
  const placeLoupe = (e: React.PointerEvent) => {
    const stage = stageRef.current;
    const img = shoeRefs.current[shown.current];
    const lp = loupeRef.current;
    const li = loupeImgRef.current;
    if (!stage || !img || !lp || !li) return;
    const st = stage.getBoundingClientRect();
    const r = img.getBoundingClientRect();
    const L = lp.offsetWidth;
    const Z = 2.2;
    gsap.set(lp, { x: e.clientX - st.left - L / 2, y: e.clientY - st.top - L / 2 });
    li.style.backgroundSize = `${r.width * Z}px ${r.height * Z}px`;
    li.style.backgroundPosition = `${-((e.clientX - r.left) * Z - L / 2)}px ${-((e.clientY - r.top) * Z - L / 2)}px`;
  };
  const onStageDown = (e: React.PointerEvent) => {
    lastPointer.current = e.pointerType;
    if (e.pointerType === "touch" || e.button !== 0) return;
    const lp = loupeRef.current;
    const li = loupeImgRef.current;
    const main = model.colourways[shown.current]?.photos[0];
    if (!lp || !li || !main || main.background === "photo" || !main.background) return;
    holding.current = true;
    setHintSeen(true);
    e.currentTarget.setPointerCapture(e.pointerId);
    li.style.backgroundImage = cssUrl(main.url);
    lp.dataset.bg = main.background;
    if (tiltRef.current) gsap.to(tiltRef.current, { rotationX: 0, rotationY: 0, duration: 0.3 });
    placeLoupe(e);
    gsap.fromTo(lp, { autoAlpha: 0, scale: 0.6 }, { autoAlpha: 1, scale: 1, duration: prefersReduced() ? 0 : 0.3, ease: "back.out(2)" });
  };
  const onStageMove = (e: React.PointerEvent) => {
    if (holding.current) placeLoupe(e);
  };
  const onStageUp = () => {
    if (!holding.current) return;
    holding.current = false;
    if (loupeRef.current) gsap.to(loupeRef.current, { autoAlpha: 0, scale: 0.7, duration: prefersReduced() ? 0 : 0.2 });
  };

  const thumbColour = model.colourways[thumbSet] ?? colourway;
  const views = viewsOf(thumbColour);
  const more = Math.max(0, views.length - 3);

  // Gallery: open, step, close, keyboard, focus kept inside.
  const openViewer = (i: number) => {
    if (views.length === 0) return;
    opener.current = document.activeElement as HTMLElement | null;
    setViewer(i);
  };
  const closeViewer = React.useCallback(() => {
    setViewer(null);
    setVZoom(false);
    opener.current?.focus();
  }, []);
  const step = React.useCallback(
    (d: number) => {
      setVZoom(false);
      setViewer((i) => (i === null ? i : (i + d + views.length) % views.length));
    },
    [views.length],
  );
  const isOpen = viewer !== null;
  React.useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // Inside the quick view, Escape closes the photos, not the whole dialog.
        e.preventDefault();
        e.stopPropagation();
        closeViewer();
      } else if (e.key === "ArrowRight") step(1);
      else if (e.key === "ArrowLeft") step(-1);
      else if (e.key === "Tab" && boxRef.current) {
        const items = Array.from(boxRef.current.querySelectorAll<HTMLElement>("button"));
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [isOpen, closeViewer, step]);
  React.useLayoutEffect(() => {
    if (!isOpen) return;
    closeRef.current?.focus();
    if (!prefersReduced() && boxRef.current) gsap.fromTo(boxRef.current, { autoAlpha: 0, scale: 0.94, y: 16 }, { autoAlpha: 1, scale: 1, y: 0, duration: 0.45, ease: "power3.out" });
  }, [isOpen]);
  React.useLayoutEffect(() => {
    if (viewer === null || prefersReduced() || !frameRef.current) return;
    gsap.fromTo(frameRef.current, { autoAlpha: 0.2, scale: 0.985 }, { autoAlpha: 1, scale: 1, duration: 0.35, ease: "power2.out" });
  }, [viewer]);

  const stockTone = here.soldOut ? "out" : here.low ? "low" : "ok";
  const stockText = here.soldOut
    ? model.sizes && size
      ? `Sold out in size ${size}${named ? ` in ${colourway.name}` : ""}`
      : `Sold out${named ? ` in ${colourway.name}` : ""}`
    : here.low
      ? here.left !== undefined
        ? `Only ${here.left} left${size ? ` in size ${size}` : ""}`
        : "Low stock"
      : "In stock";
  const Heading = heading;
  const reviewsHref = compact ? `/product/${product.slug}#reviews` : "#reviews";

  return (
    <section
      ref={rootRef}
      className="snp-root"
      data-compact={compact}
      style={{ minHeight: compact ? undefined : "min(78svh, 860px)", ["--snp-like" as string]: "#e11d48", ["--snp-tint" as string]: colourway.swatch }}
      aria-label={title}
    >
      {model.colourways.map((cw, i) => (
        <span key={cw.key || i} className="snp-bg" data-on={i === active} style={{ ["--t" as string]: cw.swatch }} aria-hidden="true" />
      ))}

      <div className="snp-body">
        <div className="snp-info">
          {eyebrow && (
            <p className="snp-eyebrow">{product.brand ? <Link href={`/brand/${product.brand.slug}`}>{eyebrow}</Link> : eyebrow}</p>
          )}
          <Heading className="snp-title">{title}</Heading>
          {copy && <p className="snp-desc">{copy}</p>}
          {views.length > 1 && (
            <div className="snp-thumbs">
              <span className="snp-thumbset" ref={thumbsRef}>
                {views.slice(0, 3).map((vw, i) => (
                  <button key={`${vw.url}-${i}`} type="button" className="snp-thumb" aria-label={`View ${vw.label.toLowerCase()}`} onClick={() => openViewer(i)}>
                    <span className="snp-view" data-bg={vw.background ?? "photo"} style={viewStyle(vw)} />
                  </button>
                ))}
              </span>
              {more > 0 && (
                <button type="button" className="snp-more" aria-label={`View all ${views.length} photos`} onClick={() => openViewer(3)}>
                  +{more}
                </button>
              )}
            </div>
          )}
        </div>

        <div
          className="snp-stage"
          ref={stageRef}
          onPointerDown={onStageDown}
          onPointerMove={onStageMove}
          onPointerUp={onStageUp}
          onPointerCancel={onStageUp}
          onClick={() => {
            if (lastPointer.current === "touch") openViewer(0);
          }}
        >
          {named &&
            model.colourways.map((cw, i) => (
              <span
                key={cw.key}
                ref={(el) => {
                  wordRefs.current[i] = el;
                }}
                className="snp-word"
                style={{ ["--t" as string]: cw.swatch, visibility: i === active ? "visible" : "hidden" }}
                aria-hidden="true"
              >
                {cw.name}
              </span>
            ))}
          <span className="snp-floor" ref={floorRef} aria-hidden="true" />
          <div className="snp-reflects" ref={reflectWrapRef} aria-hidden="true">
            {model.colourways.map((cw, i) =>
              cw.photos[0] && blends(cw.photos[0]) ? (
                // eslint-disable-next-line @next/next/no-img-element -- the shop's own photo, any host
                <img
                  key={cw.key || i}
                  ref={(el) => {
                    reflectRefs.current[i] = el;
                  }}
                  className="snp-shoe snp-reflect"
                  data-bg={cw.photos[0].background}
                  src={cw.photos[0].url}
                  alt=""
                  draggable={false}
                  style={{ visibility: i === active ? "visible" : "hidden" }}
                />
              ) : null,
            )}
          </div>
          <div className="snp-float" ref={floatRef}>
            <div className="snp-tilt" ref={tiltRef}>
              {model.colourways.map((cw, i) =>
                cw.photos[0] ? (
                  // eslint-disable-next-line @next/next/no-img-element -- the shop's own photo, any host
                  <img
                    key={cw.key || i}
                    ref={(el) => {
                      shoeRefs.current[i] = el;
                    }}
                    className="snp-shoe"
                    data-bg={cw.photos[0].background ?? "photo"}
                    src={cw.photos[0].url}
                    alt={i === active ? (named ? `${title} in ${cw.name}` : title) : ""}
                    aria-hidden={i === active ? undefined : true}
                    draggable={false}
                    fetchPriority={i === start.colour && !compact ? "high" : undefined}
                    loading={i === start.colour ? "eager" : "lazy"}
                    style={{ visibility: i === active ? "visible" : "hidden" }}
                  />
                ) : i === active ? (
                  <span key={cw.key || i} className="snp-noimage" role="img" aria-label={`${title}, no photo yet`}>
                    <svg viewBox="0 0 160 90" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M10 66c0-9 5-14 12-16l22-6c6-2 10-7 13-13l5-10c2-4 7-5 10-2 6 6 13 9 22 9 6 0 10 4 13 9l6 11c4 6 10 9 19 11 8 2 13 7 13 14v4c0 4-3 7-7 7H17c-4 0-7-3-7-7z" />
                      <path d="M10 70h141" />
                    </svg>
                  </span>
                ) : null,
              )}
              {colourway.photos[0]?.background === "cutout" && (
                <span
                  className="snp-shoe snp-sheen"
                  ref={sheenRef}
                  aria-hidden="true"
                  style={{ WebkitMaskImage: cssUrl(colourway.photos[0].url), maskImage: cssUrl(colourway.photos[0].url) }}
                />
              )}
            </div>
          </div>
          <span className="snp-loupe" ref={loupeRef} aria-hidden="true">
            <span ref={loupeImgRef} />
          </span>
          {views.length > 0 && (
            <span className="snp-hint" data-seen={hintSeen} aria-hidden="true">
              <span className="snp-hint-fine">{blends(colourway.photos[0]) ? "Hold to zoom" : ""}</span>
              <span className="snp-hint-touch">Tap to view</span>
            </span>
          )}
        </div>

        <div className="snp-buy">
          {model.sizes && (
            <>
              <span className="snp-label" id={`${product.id}-size`}>
                Size
              </span>
              <div className="snp-sizes" role="group" aria-labelledby={`${product.id}-size`}>
                {model.sizes.map((s) => {
                  const st = sizeState(product, model, colourway.key, s);
                  return (
                    <button
                      key={s}
                      type="button"
                      className="snp-size"
                      aria-pressed={size === s}
                      disabled={st.soldOut}
                      aria-label={st.soldOut ? `Size ${s}, sold out` : `Size ${s}`}
                      onClick={() => {
                        setSize(s);
                        setAdded(null);
                        setError(null);
                      }}
                    >
                      {s}
                    </button>
                  );
                })}
              </div>
            </>
          )}
          <span className="snp-stock" data-tone={stockTone} aria-live="polite">
            {stockText}
          </span>

          {rating && rating.count > 0 && (
            <div className="snp-row">
              <span className="snp-label">Reviews</span>
              <a className="snp-rating" href={reviewsHref}>
                <Stars value={Number(rating.average)} />
                <span className="snp-count">
                  <span className="sr-only">Rated {Number(rating.average).toFixed(1)} out of 5, </span>({rating.count}
                  <span className="sr-only"> reviews</span>)
                </span>
              </a>
            </div>
          )}

          <div className="snp-row" aria-live="polite">
            <span className="snp-label">Price</span>
            {unitPrice ? (
              <span className="snp-price" ref={priceRef}>
                {unitPrice.formatted}
                {price?.discounted && <span className="snp-was">{price.retailUnit.formatted}</span>}
              </span>
            ) : (
              <span className="snp-poa">Not sold online. Ask us for a price.</span>
            )}
          </div>

          {named && (
            <>
              <span className="snp-label snp-colour" id={`${product.id}-colour`}>
                Colour<b>{colourway.name}</b>
              </span>
              <div className="snp-swatches" role="group" aria-labelledby={`${product.id}-colour`}>
                {model.colourways.map((cw, i) => (
                  <button key={cw.key} type="button" className="snp-swatch" aria-pressed={i === active} aria-label={cw.name} title={cw.name} style={{ ["--sw" as string]: cw.swatch }} onClick={() => pick(i)} />
                ))}
              </div>
            </>
          )}

          <div className="snp-actions">
            {unitPrice && (
              <button type="button" className="snp-cta" data-state={cart} onClick={() => void addToCart()} disabled={here.soldOut} aria-busy={cart === "busy"}>
                <span className="snp-cta-idle">{here.soldOut ? "Sold out" : "Add to cart"}</span>
                <span className="snp-cta-busy" aria-hidden="true">
                  <i />
                </span>
                <span className="snp-cta-done" aria-hidden="true">
                  <svg viewBox="0 0 24 24">
                    <path d="M5 12.5l4.2 4.2L19 7" />
                  </svg>
                  Added
                </span>
              </button>
            )}
            {features.accounts && (
              <button
                ref={likeRef}
                type="button"
                className="snp-like"
                data-saved={saved.has(variant.id)}
                aria-label={saved.has(variant.id) ? "Saved to your wishlist" : me ? "Save to wishlist" : "Sign in to save to your wishlist"}
                onClick={() => void like()}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d={HEART} />
                </svg>
                <span className="snp-burst" ref={burstRef} aria-hidden="true">
                  {[0, 1, 2, 3, 4, 5, 6].map((i) => (
                    <svg key={i} viewBox="0 0 24 24">
                      <path d={HEART} fill="currentColor" />
                    </svg>
                  ))}
                </span>
              </button>
            )}
            <span className="snp-pill" ref={pillRef} role="status" aria-live="polite">
              {pill}
            </span>
          </div>
          <div className="snp-after" aria-live="polite">
            {error ? (
              <p role="alert" className="snp-error">
                {error}
              </p>
            ) : added !== null ? (
              <p>
                Added to your cart{added ? ` (${added})` : ""}. <Link href="/cart">View cart</Link>
              </p>
            ) : null}
          </div>
        </div>

        <div className="snp-toast" ref={toastRef} aria-hidden="true">
          <i />
          Added to your cart
          {toastNote && <small>· {toastNote}</small>}
        </div>
      </div>

      {viewer !== null && views[viewer] && (
        <div className="snp-viewer" role="dialog" aria-modal="true" aria-label={`${title} photos`} style={{ ["--snp-tint" as string]: thumbColour.swatch }}>
          <button type="button" className="snp-scrim" aria-label="Close photos" tabIndex={-1} onClick={closeViewer} />
          <div className="snp-box" ref={boxRef}>
            <div className="snp-vbar">
              <strong>{views[viewer].label}</strong>
              <span>
                {viewer + 1} / {views.length}
              </span>
              <button ref={closeRef} type="button" className="snp-vbtn snp-close" aria-label="Close photos" onClick={closeViewer}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>
            <div
              className="snp-frame"
              ref={frameRef}
              data-zoom={vZoom}
              onClick={(e) => {
                if ((e.target as HTMLElement).closest("button")) return;
                setVZoom((z) => !z);
              }}
              onPointerMove={(e) => {
                if (!vZoom) return;
                const r = e.currentTarget.getBoundingClientRect();
                const el = e.currentTarget.firstElementChild as HTMLElement | null;
                if (el) el.style.transformOrigin = `${((e.clientX - r.left) / r.width) * 100}% ${((e.clientY - r.top) / r.height) * 100}%`;
              }}
            >
              <span
                className="snp-view"
                data-bg={views[viewer].background ?? "photo"}
                style={{
                  ...viewStyle(views[viewer]),
                  backgroundSize: (views[viewer].zoom ?? 1) <= 1 ? "contain" : viewStyle(views[viewer]).backgroundSize,
                  transform: `${views[viewer].mirror ? "scaleX(-1) " : ""}scale(${vZoom ? 2.2 : 1})`,
                }}
                role="img"
                aria-label={`${named ? `${thumbColour.name} ` : ""}${views[viewer].label}`}
              />
              {views.length > 1 && (
                <>
                  <button type="button" className="snp-vbtn snp-nav-l" aria-label="Previous photo" onClick={() => step(-1)}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                      <path d="M15 5l-7 7 7 7" />
                    </svg>
                  </button>
                  <button type="button" className="snp-vbtn snp-nav-r" aria-label="Next photo" onClick={() => step(1)}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                      <path d="M9 5l7 7-7 7" />
                    </svg>
                  </button>
                </>
              )}
            </div>
            {views.length > 1 && (
              <div className="snp-rail">
                {views.map((vw, i) => (
                  <button
                    key={`${vw.url}-${i}`}
                    type="button"
                    aria-label={`Show ${vw.label.toLowerCase()}`}
                    aria-current={i === viewer}
                    onClick={() => {
                      setVZoom(false);
                      setViewer(i);
                    }}
                  >
                    <span className="snp-view" data-bg={vw.background ?? "photo"} style={viewStyle(vw)} />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
