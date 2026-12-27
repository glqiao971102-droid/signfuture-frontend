"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import AdminCrm, { type CrmView } from "@/components/admin/AdminCrm";

// Customers / numbers / calendar / offboarding are hidden from the CRM nav (code + routes kept); dropped here so a manual ?view= to one of them falls back to Overview.
const VIEWS: CrmView[] = ["overview", "inbox", "leads", "source", "tasks", "risk", "audit", "saudit", "pipeline", "devices", "settings"];

function CrmViewSwitch() {
  const v = useSearchParams().get("view");
  const view = (VIEWS.includes(v as CrmView) ? v : "overview") as CrmView;
  return <AdminCrm view={view} />;
}

export default function AdminCrmPage() {
  return (
    <Suspense fallback={null}>
      <CrmViewSwitch />
    </Suspense>
  );
}
