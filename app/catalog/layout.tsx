import Script from "next/script";
import type { ReactNode } from "react";

// Collect Date schedule popup — shared across every storefront product.
// The static-app / box-up / neon products load the script inside their own
// iframe; the React product pages (whose Collect Date tiles use .xprod-collect-opt)
// render directly on this route, so the shared script is loaded here for them.
// Loading it on the iframe-based catalog routes too is a harmless no-op (those
// pages have no .collect-date-option / .xprod-collect-opt tiles in the parent
// document, and the script self-guards against double init).
export default function CatalogLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <Script src="/apps/_shared/collect-schedule-popup.js" strategy="afterInteractive" />
    </>
  );
}
