"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import AdminProduction from "@/components/admin/AdminProduction";
import AdminProductionDetail from "@/components/admin/AdminProductionDetail";
import AdminProductionOverview from "@/components/admin/AdminProductionOverview";
import AdminProductionSchedule from "@/components/admin/AdminProductionSchedule";

function ProductionView() {
  const view = useSearchParams().get("view");
  if (view === "detail") return <AdminProductionDetail />;
  if (view === "overview") return <AdminProductionOverview />;
  if (view === "schedule") return <AdminProductionSchedule />;
  return <AdminProduction />;
}

export default function AdminProductionPage() {
  return (
    <Suspense fallback={null}>
      <ProductionView />
    </Suspense>
  );
}
