"use client";

import dynamic from "next/dynamic";

/**
 * The shoe page, loaded only where it is drawn. The theme registry reaches it
 * from the store layout, and a client component imported there ships on every
 * page of every shop; GSAP alone is ~28 KB gzipped, so the cart, checkout and
 * every non-Rail store would carry it unused. It still renders on the server,
 * so the shoe is in the first paint and only the motion waits for the chunk.
 */
export const LazySneakerHero = dynamic(() => import("./sneaker-hero").then((m) => m.SneakerHero));
