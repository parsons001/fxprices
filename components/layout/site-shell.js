"use client";

import { Suspense } from "react";
import { usePathname } from "next/navigation";
import SiteNavigation from "./site-navigation";

const standalonePages = new Set([
  "/sign-in",
  "/sign-up",
  "/forgot-password",
  "/reset-password",
  "/oauth/consent",
]);

export default function SiteShell({ children }) {
  const pathname = usePathname();
  const standalone = standalonePages.has(pathname);
  const publicPage =
    pathname === "/" ||
    pathname === "/currency-pairs" ||
    pathname === "/send-comparison" ||
    pathname.startsWith("/pair/");

  return (
    <>
      {!standalone && !publicPage && (
        <Suspense
          fallback={
            <div className="border-sidebar-border bg-sidebar h-16 border-b lg:fixed lg:inset-y-0 lg:h-full lg:w-56 lg:border-r" />
          }
        >
          <SiteNavigation />
        </Suspense>
      )}
      <div
        id="workspace"
        className={`min-w-0 ${standalone || publicPage ? "" : "lg:ml-56"}`}
      >
        {children}
      </div>
    </>
  );
}
