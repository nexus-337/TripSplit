"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { SessionInfoDTO, UserTripListItemDTO } from "@/contracts/types";
import {
  apiClient,
  ApiClientError,
  clearCachedTrips,
  getCachedTrips,
  setCachedTrips,
} from "@/frontend/lib/api-client";
import { CreateTripForm } from "./landing/CreateTripForm";
import { HeroSection } from "./landing/HeroSection";
import { JoinTripForm } from "./landing/JoinTripForm";
import { LandingHeader } from "./landing/LandingHeader";
import { RecentTripsGrid } from "./landing/RecentTripsGrid";
import { SecretCodeBanner } from "./landing/SecretCodeBanner";
import { SecretCodeLoginModal } from "./landing/SecretCodeLoginModal";

export function LandingView() {
  const router = useRouter();
  const [myTrips, setMyTrips] = useState<UserTripListItemDTO[]>([]);
  const [loadingTrips, setLoadingTrips] = useState(true);
  const [demoLoading, setDemoLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [sessionInfo, setSessionInfo] = useState<SessionInfoDTO | null>(null);
  const [loginModalOpen, setLoginModalOpen] = useState(false);

  useEffect(() => {
    let active = true;

    Promise.all([
      apiClient.getSessionInfo().catch(() => null),
      apiClient.listMyTrips().catch(() => null),
    ])
      .then(([sessRes, tripsRes]) => {
        if (!active) return;
        if (sessRes) {
          setSessionInfo(sessRes);
          if (!sessRes.authenticated) {
            clearCachedTrips();
            setMyTrips([]);
            return;
          }
        }

        if (tripsRes) {
          setMyTrips(tripsRes.trips);
          setCachedTrips(tripsRes.trips);
        } else if (sessRes?.authenticated) {
          const cached = getCachedTrips();
          if (cached.length > 0) {
            setMyTrips(cached);
          }
        }
      })
      .finally(() => {
        if (active) setLoadingTrips(false);
      });

    return () => {
      active = false;
    };
  }, []);

  async function handleEnsureSecretCode() {
    setErrorMsg(null);
    try {
      const info = await apiClient.ensureSession();
      setSessionInfo(info);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Could not generate secret code",
      );
    }
  }

  async function handleLogoutSession() {
    try {
      await apiClient.logoutSession();
      clearCachedTrips();
      setMyTrips([]);
      setSessionInfo({ authenticated: false, secretCode: null, tripCount: 0 });
      setStatusNotice(
        "Signed out and revoked active sessions across browsers. Use your Secret Login Code anytime to restore your trips.",
      );
    } catch {
      setErrorMsg("Could not sign out");
    }
  }

  async function handleLaunchDemo() {
    setErrorMsg(null);
    setDemoLoading(true);
    try {
      const res = await apiClient.launchDemoTrip();
      clearCachedTrips();
      router.push(`/trips/${res.tripId}`);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Failed to launch demo trip",
      );
      setDemoLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <LandingHeader
        demoLoading={demoLoading}
        onOpenLogin={() => setLoginModalOpen(true)}
        onLaunchDemo={handleLaunchDemo}
      />

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
        <HeroSection demoLoading={demoLoading} onLaunchDemo={handleLaunchDemo} />

        {errorMsg && (
          <div className="mb-6 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-600 dark:text-rose-400">
            {errorMsg}
          </div>
        )}

        {statusNotice && (
          <div className="mb-6 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300">
            {statusNotice}
          </div>
        )}

        <SecretCodeBanner
          sessionInfo={sessionInfo}
          onEnsureSecretCode={handleEnsureSecretCode}
          onOpenLogin={() => setLoginModalOpen(true)}
          onLogout={handleLogoutSession}
          onFallbackNotice={setStatusNotice}
        />

        {!loadingTrips && <RecentTripsGrid trips={myTrips} />}

        <section
          id="create-trip"
          className="grid gap-6 lg:grid-cols-[1.45fr_0.85fr]"
        >
          <CreateTripForm onError={setErrorMsg} />
          <JoinTripForm onError={setErrorMsg} />
        </section>
      </main>

      <footer className="border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] py-6 text-center text-xs text-[var(--text-muted)]">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>TripSplit — Collaborative Multi-Stop Trip &amp; Expense Settlement</span>
          <span className="font-medium text-[var(--text-primary)]">
            Developed by Alvin
          </span>
        </div>
      </footer>

      <SecretCodeLoginModal
        open={loginModalOpen}
        existingTripCount={myTrips.length}
        onClose={() => setLoginModalOpen(false)}
        onRecovered={(res) => {
          setMyTrips(res.trips);
          setSessionInfo({
            authenticated: true,
            secretCode: res.secretCode,
            tripCount: res.trips.length,
          });
          setStatusNotice(
            `Restored session and synced ${res.trips.length} trip(s) to this browser.`,
          );
        }}
      />
    </div>
  );
}
