import { Suspense } from "react";
import InvoiceView from "@/components/billing/InvoiceView";
import { Spinner } from "@/components/ui";

export default function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense
      fallback={
        <div className="flex justify-center py-16 text-label-3">
          <Spinner className="h-5 w-5" />
        </div>
      }
    >
      <InvoiceView params={params} />
    </Suspense>
  );
}
