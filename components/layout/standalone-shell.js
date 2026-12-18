"use client";

import { usePathname } from "next/navigation";

const standalonePages = new Set([
  "/sign-in",
  "/sign-up",
  "/forgot-password",
  "/reset-password",
  "/oauth/consent",
]);

export default function StandaloneShell({ children }) {
  const pathname = usePathname();
  return standalonePages.has(pathname) ? (
    <div id="workspace" className="min-w-0">
      {children}
    </div>
  ) : (
    children
  );
}
