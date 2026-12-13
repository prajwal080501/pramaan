import { Suspense } from "react";
import InviteView from "@/components/InviteView";
import { Spinner } from "@/components/ui";

export default function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  return (
    <Suspense
      fallback={
        <div className="flex justify-center py-16 text-label-3">
          <Spinner className="h-5 w-5" />
        </div>
      }
    >
      <InviteView params={params} />
    </Suspense>
  );
}
