"use client";

import { useRouter, useSearchParams } from "next/navigation";
import DraftsBoard from "./DraftsBoard";

/** /drafts: every draft the user can see; ?id= opens one (assistants link here). */
export default function DraftsView() {
  const router = useRouter();
  const id = useSearchParams().get("id");
  return (
    <div className="animate-fade-in">
      <DraftsBoard initialId={id} onOpen={(next) => router.replace(next ? `/drafts?id=${next}` : "/drafts", { scroll: false })} />
    </div>
  );
}
