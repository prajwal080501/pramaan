import { Icons } from "@/components/icons";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas p-4">
      <div className="w-full max-w-[380px] animate-slide-up">
        <div className="mb-6 flex flex-col items-center text-center">
          <span className="mb-3 flex h-14 w-14 items-center justify-center rounded-[14px] bg-gradient-to-b from-[#2e8fff] to-brand-600 text-white shadow-[0_4px_14px_rgb(0_113_227/0.3)]">
            <Icons.Logo className="h-7 w-7" />
          </span>
          <p className="text-[15px] font-semibold text-label">Verbatix</p>
          <p className="text-[13px] text-label-2">Ask your documents. Get answers with sources.</p>
        </div>
        {children}
      </div>
    </div>
  );
}
