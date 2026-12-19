# DevsFleet mark

A till receipt shaped as a D, cut out of a rounded tile. Vermilion `#d24228`,
the admin panel's primary.

| File | Use |
|---|---|
| `mark.svg` | The mark, receipt cut out. 24 px and up. |
| `mark-small.svg` | Below 24 px: two heavier lines and two teeth, so it doesn't blur. |
| `app-icon.svg` | Solid white receipt, for app icons that must read on any background. |
| `app-icon-small.svg` | The same, small cut. |

In the admin panel use `<LogoMark />` (`apps/admin/src/components/brand/logo-mark.tsx`),
which takes its colour from `currentColor`.

The PNG and ICO files in the apps are rendered from these SVGs:

| File | Rendered from |
|---|---|
| `apps/admin/src/app/icon.svg` | `app-icon-small.svg`, as is |
| `apps/admin/src/app/favicon.ico` | 16 and 32 px from `app-icon-small.svg`, 48 px from `app-icon.svg` |
| `apps/admin/src/app/apple-icon.png` | `app-icon.svg` at 180 px, on a vermilion square (iOS rounds the corners itself) |
| `apps/pos/public/icon/DevsFleet-Fav.png`, `apps/pos/build/icon.png` | `app-icon.svg` at 1024 px |

Re-render them whenever an SVG changes.

Tenant storefronts keep their own favicons; this mark is DevsFleet's, not the shop's.
