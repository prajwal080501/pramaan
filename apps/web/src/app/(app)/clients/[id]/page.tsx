import { Suspense } from "react";
import ClientView from "@/components/ClientView";
import { Spinner } from "@/components/ui";

export default function ClientPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense
      fallback={
        <div className="flex justify-center py-16 text-label-3">
          <Spinner className="h-5 w-5" />
        </div>
      }
    >
      <ClientView params={params} />
    </Suspense>
  );
}
