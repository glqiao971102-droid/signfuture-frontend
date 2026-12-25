"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import AdminCrm, { type CrmView } from "@/components/admin/AdminCrm";

const VIEWS: CrmView[] = ["overview", "inbox", "leads", "customers", "source", "numbers", "tasks", "calendar", "risk", "audit", "devices", "offboarding"];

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
