"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Eye, EyeOff, Loader2 } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LoginShowcase } from "./showcase";

/**
 * Where to land after signing in.
 *
 * Read from `window.location` rather than `useSearchParams`, which forces the
 * page into a Suspense boundary at build time for a value only ever needed
 * inside a click handler.
 *
 * Relative paths only. Accepting an absolute URL here would make the login page
 * an open redirect — the classic phishing primitive, because the link that
 * lands the victim on a real login form is the one they trust.
 */
function nextPath(): string {
  if (typeof window === "undefined") return "/";
  const next = new URLSearchParams(window.location.search).get("next");
  return next?.startsWith("/") && !next.startsWith("//") ? next : "/";
}

/**
 * Sign-in: the form on a white panel, and what the platform does beside it.
 *
 * No "Sign in with Google", no "Sign up" and no reset link: staff accounts
 * are created by an administrator, and there is no self-service reset — a
 * button that leads nowhere is worse than none.
 */
export default function LoginPage() {
  const router = useRouter();
  const { login } = useAuth();

  /**
   * Empty, and no demo panel below.
   *
   * This page shipped with the seeded administrator's real email and password
   * pre-filled AND printed on screen under "Demo Credentials". The seed is what
   * a first install actually runs, and `ChangeMe123!` is what a great many of
   * them will still be using — so every deployment of this panel published a
   * working credential for its own tenant to anyone who loaded the login page.
   */
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      await login(email, password);
      router.push(nextPath());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't sign you in. Check your email and password.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-dvh bg-background p-3 sm:p-4 lg:grid lg:grid-cols-[minmax(440px,5fr)_7fr] lg:gap-4">
      <main className="flex min-h-[calc(100dvh-1.5rem)] flex-col rounded-panel bg-card px-6 py-8 shadow-panel sm:min-h-[calc(100dvh-2rem)] sm:px-10">
        <div className="mx-auto flex w-full max-w-[360px] flex-1 flex-col justify-center animate-fade-in-up">
          <div className="text-center">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-raised text-foreground shadow-raised">
              <svg viewBox="0 0 24 24" className="size-6" aria-hidden>
                <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="1.6" />
                <path d="M12 3v18M3 12h18M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="1.1" opacity=".45" />
                <circle cx="12" cy="12" r="2.6" fill="var(--color-primary)" />
              </svg>
            </span>
            <h1 className="mt-5 text-balance text-[26px] font-semibold leading-tight tracking-tight text-foreground">
              Welcome back to DevsFleet
            </h1>
            <p className="mt-2 text-balance text-sm text-muted-foreground">Sign in to manage your branches, stock and sales.</p>
          </div>

          <form onSubmit={handleSubmit} className="mt-9 space-y-4">
            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl bg-danger-tint px-3 py-2.5 text-[13px] text-danger ring-1 ring-inset ring-danger/20"
              >
                <AlertCircle className="mt-px h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div>
              <label htmlFor="login-email" className="mb-1.5 block text-[13px] font-medium text-foreground">
                Email
              </label>
              <Input
                id="login-email"
                type="email"
                autoComplete="username"
                autoFocus
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
                aria-invalid={error ? true : undefined}
                className="h-11"
              />
            </div>

            <div>
              <label htmlFor="login-password" className="mb-1.5 block text-[13px] font-medium text-foreground">
                Password
              </label>
              <div className="relative">
                <Input
                  id="login-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  aria-invalid={error ? true : undefined}
                  className="h-11 pr-11"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                  aria-controls="login-password"
                  className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <p className="mt-2 text-right text-[12px] text-muted-foreground">
                Forgot it? Ask an administrator to set a new one.
              </p>
            </div>

            <Button type="submit" disabled={loading} className="mt-2 h-11 w-full rounded-full text-sm font-semibold">
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              {loading ? "Signing in…" : "Sign in"}
            </Button>
          </form>
        </div>

        <p className="mt-8 text-center text-[12px] text-faint">
          Cashiers sign in at the till with their PIN, not here.
        </p>
      </main>

      <aside className="hidden lg:block">
        <LoginShowcase />
      </aside>
    </div>
  );
}
