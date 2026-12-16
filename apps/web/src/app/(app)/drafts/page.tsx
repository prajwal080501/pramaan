import { Suspense } from "react";
import DraftsView from "@/components/drafts/DraftsView";

export default function DraftsPage() {
  return (
    <Suspense>
      <DraftsView />
    </Suspense>
  );
}
