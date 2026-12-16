import { SignupForm } from "@/components/AuthForms";

export default function SignupPage() {
  return (
    <div className="rounded-[18px] bg-white p-7 shadow-[0_0_0_0.5px_rgb(0_0_0/0.06),0_8px_30px_rgb(0_0_0/0.06)] sm:p-8">
      <h1 className="mb-1 text-center text-[28px] font-bold tracking-tight text-label">Create an account</h1>
      <p className="mb-7 text-center text-[15px] text-label-2">Get started with Pramaan</p>
      <SignupForm />
    </div>
  );
}
