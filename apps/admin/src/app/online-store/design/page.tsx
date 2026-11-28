"use client";

import React from "react";
import { Crown, Paintbrush, Wand2 } from "lucide-react";
import { THEME_IDS, THEME_PRESETS, THEMES, presetsForTheme, switchTheme, type ThemeId } from "@devsfleet/shared-types";
import { usePermission } from "@/lib/require-auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DraftBar } from "../draft-bar";
import { ThemeThumbnail } from "../editor/theme-thumbnail";
import { Loading, Notice, PageHeader } from "../shared";
import { useStoreDraft } from "../use-store-draft";

/**
 * The one place for how the website looks. The current theme on top with a
 * single way in (Customize, which opens the editor for the home page, theme,
 * menus and brand), the other themes underneath. Trying a theme puts it in the
 * draft; shoppers see nothing until it is published.
 *
 * Links into the editor are full page loads: the editor's security policy (it
 * alone may frame a shop) arrives with its own document.
 */
export default function DesignPage() {
  const mayWrite = usePermission("storefront:write");
  const store = useStoreDraft();
  const { overview, loading, missing, error, success, setError, setSuccess, saving, patch } = store;

  if (loading && !overview) return <Loading label="Loading your design..." />;
  if (missing || !overview) {
    return (
      <div className="space-y-6">
        <PageHeader title="Design" description="How your website looks." />
        {error && <Notice kind="error" message={error} onClose={() => setError(null)} />}
        <Card className="p-6 text-sm text-muted-foreground">Create your online store first, in Settings.</Card>
      </div>
    );
  }

  const current = overview.draft.theme;
  const definition = THEMES[current.id];
  const style = THEME_PRESETS[current.preset];
  const themeChanged = overview.changed.includes("theme");
  const locked = (id: ThemeId) => THEMES[id].tier === "premium" && !overview.premiumThemes;

  const tryTheme = async (id: ThemeId) => {
    if (await patch({ theme: switchTheme(current, id) }, null)) window.location.assign("/online-store/editor");
  };

  return (
    <div className="space-y-8">
      <PageHeader title="Design" description="Your theme, home page, menus and brand. Changes stay in a draft until you publish them." />
      {success && <Notice kind="success" message={success} onClose={() => setSuccess(null)} />}
      {error && <Notice kind="error" message={error} onClose={() => setError(null)} />}

      <section aria-labelledby="current-theme" className="space-y-3">
        <Card className="overflow-hidden md:grid md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <ThemeThumbnail theme={current.id} preset={{ ...style, colors: current.colors, font: current.font, radius: current.radius }} name={overview.storefront.name} />
          <div className="flex flex-col gap-4 p-5 sm:p-6">
            <div className="space-y-1.5">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{themeChanged ? "Your draft theme" : "Your theme"}</p>
              <h2 id="current-theme" className="flex flex-wrap items-center gap-2 text-xl font-semibold">
                {definition.label}
                <span className="text-sm font-normal text-muted-foreground">· {style.label} style</span>
                {definition.tier === "premium" && <Badge variant="secondary"><Crown className="mr-1 h-3 w-3" aria-hidden /> Premium</Badge>}
              </h2>
              <p className="text-sm text-muted-foreground">{definition.blurb}</p>
              {locked(current.id) && <p className="text-sm text-amber-700 dark:text-amber-400">Your plan does not include premium themes. Preview it freely; publishing it needs an upgrade.</p>}
            </div>
            <ul className="space-y-1 text-sm text-muted-foreground">
              <li>· {overview.draft.homeSections.filter((s) => s.enabled).length} sections on the home page</li>
              <li>· {overview.draft.navigation.header.length > 0 ? `${overview.draft.navigation.header.length} header links` : "Built-in header links"}</li>
            </ul>
            <div className="mt-auto">
              <Button asChild size="lg" className="w-full sm:w-auto">
                <a href="/online-store/editor"><Paintbrush className="h-4 w-4" aria-hidden /> {mayWrite ? "Customize" : "View design"}</a>
              </Button>
            </div>
          </div>
        </Card>
        <DraftBar store={store} mayWrite={mayWrite} />
      </section>

      <section aria-labelledby="theme-library" className="space-y-3">
        <div>
          <h2 id="theme-library" className="text-base font-semibold">Other themes</h2>
          <p className="text-sm text-muted-foreground">Each is a complete design. Your products, pages and menus carry over, and trying one changes nothing for shoppers until you publish.</p>
        </div>
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {THEME_IDS.filter((id) => id !== current.id).map((id) => {
            const theme = THEMES[id];
            const styles = presetsForTheme(id);
            return (
              <Card key={id} className="flex flex-col overflow-hidden">
                <ThemeThumbnail theme={id} preset={THEME_PRESETS[styles[0]!]} name={overview.storefront.name} />
                <div className="flex flex-1 flex-col gap-2.5 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold">{theme.label}</h3>
                    {theme.tier === "premium" && <Badge variant="secondary"><Crown className="mr-1 h-3 w-3" aria-hidden /> Premium</Badge>}
                  </div>
                  <p className="text-sm text-muted-foreground">{theme.bestFor}</p>
                  <div className="flex items-center gap-1.5" aria-label={`${styles.length} styles: ${styles.map((p) => THEME_PRESETS[p].label).join(", ")}`}>
                    {styles.map((p) => (
                      <span key={p} title={THEME_PRESETS[p].label} aria-hidden className="flex h-5 w-8 overflow-hidden rounded border border-border">
                        <span className="flex-1" style={{ background: THEME_PRESETS[p].colors.ink }} />
                        <span className="flex-1" style={{ background: THEME_PRESETS[p].colors.accent }} />
                        <span className="flex-1" style={{ background: THEME_PRESETS[p].colors.background }} />
                      </span>
                    ))}
                  </div>
                  {locked(id) && <p className="text-xs text-amber-700 dark:text-amber-400">Not in your plan: try it freely, upgrade to publish it.</p>}
                  {mayWrite && (
                    <Button className="mt-auto self-start" size="sm" variant="outline" disabled={saving} onClick={() => void tryTheme(id)}>
                      <Wand2 className="h-4 w-4" aria-hidden /> Try on my shop
                    </Button>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      </section>
    </div>
  );
}
