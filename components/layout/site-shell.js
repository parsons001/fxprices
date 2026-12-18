"use client";

import { Suspense, useEffect } from "react";
import { useRouter } from "next/navigation";
import SiteNavigation from "./site-navigation";

export default function SiteShell({ children, user, expiresAt }) {
  const router = useRouter();

  useEffect(() => {
    function refreshOnVisibility() {
      if (document.visibilityState === "visible") router.refresh();
    }

    document.addEventListener("visibilitychange", refreshOnVisibility);
    const remaining = expiresAt ? Date.parse(expiresAt) - Date.now() : 0;
    const timer =
      remaining > 0
        ? setTimeout(() => router.refresh(), Math.min(remaining, 2147483647))
        : undefined;

    return () => {
      document.removeEventListener("visibilitychange", refreshOnVisibility);
      clearTimeout(timer);
    };
  }, [expiresAt, router]);

  return (
    <>
      <Suspense
        fallback={
          <div className="border-sidebar-border bg-sidebar h-16 border-b lg:fixed lg:inset-y-0 lg:h-full lg:w-56 lg:border-r" />
        }
      >
        <SiteNavigation user={user} />
      </Suspense>
      <div id="workspace" className="min-w-0 lg:ml-56">
        {children}
      </div>
    </>
  );
}
