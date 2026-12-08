"use client";

import { Compass, MapPin, Plus, Sparkles, Users, Wallet } from "lucide-react";
import { Badge, Button, Card } from "../ui/Primitives";

const FEATURE_HIGHLIGHTS = [
  {
    icon: MapPin,
    iconColor: "text-cyan-400",
    title: "Round Trips & Pins",
    description: "Place autocomplete, click-on-map pins, and custom return routes.",
  },
  {
    icon: Users,
    iconColor: "text-emerald-400",
    title: "Granular Control",
    description:
      "Immutable Creator, Balanced/Strict/Custom permissions & stop bounds.",
  },
  {
    icon: Wallet,
    iconColor: "text-indigo-400",
    title: "Min-Tx Settlement",
    description:
      "Exact minor-unit math collapses cycles into minimal UPI-ready transfers.",
  },
  {
    icon: Compass,
    iconColor: "text-amber-400",
    title: "Parallel Travel",
    description:
      "Different travel modes per subgroup on any leg & 1-tap GPS stop tag.",
  },
] as const;

export function HeroSection({
  demoLoading,
  onLaunchDemo,
}: {
  demoLoading: boolean;
  onLaunchDemo: () => void;
}) {
  return (
    <section className="mb-10 grid gap-6 lg:grid-cols-[1.25fr_0.9fr] lg:items-center">
      <div>
        <Badge tone="cyan" className="mb-3">
          Multi-Stop &amp; Round Trips · Granular RBAC · Minimal Settlement
        </Badge>
        <h1 className="text-3xl font-bold tracking-tight sm:text-5xl leading-[1.12]">
          Plan multi-stop trips.{" "}
          <span className="bg-gradient-to-r from-cyan-400 via-emerald-400 to-indigo-400 bg-clip-text text-transparent">
            Settle every rupee cleanly.
          </span>
        </h1>
        <p className="mt-4 max-w-2xl text-sm sm:text-base text-[var(--text-muted)] leading-relaxed">
          Collaborate on outbound and custom return routes with parallel travel
          modes, place autocomplete, configurable group permissions, and
          late-joiner fair expense settlement.
        </p>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Button size="lg" onClick={onLaunchDemo} disabled={demoLoading}>
            <Sparkles className="h-4 w-4" />
            {demoLoading
              ? "Creating Demo Sandbox..."
              : "Try Interactive Demo (Rajasthan Trip)"}
          </Button>
          <a
            href="#create-trip"
            className="inline-flex h-11 items-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-5 text-sm font-medium hover:bg-[var(--bg-elevated)] transition-colors"
          >
            <Plus className="h-4 w-4 text-cyan-400" />
            Create Your Own Trip
          </a>
        </div>
      </div>

      <Card className="p-5 bg-gradient-to-br from-[var(--bg-surface)] to-[var(--bg-elevated)]">
        <div className="grid grid-cols-2 gap-3 text-xs">
          {FEATURE_HIGHLIGHTS.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 p-3.5"
              >
                <Icon className={`h-4 w-4 ${item.iconColor} mb-2`} />
                <div className="font-semibold">{item.title}</div>
                <p className="mt-1 text-[var(--text-muted)]">{item.description}</p>
              </div>
            );
          })}
        </div>
      </Card>
    </section>
  );
}
