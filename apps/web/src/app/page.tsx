import type { Metadata } from "next";
import Link from "next/link";
import { Instrument_Serif } from "next/font/google";
import { Icons } from "@/components/icons";
import { AskDemo } from "@/components/landing/AskDemo";
import { CaptureDemo } from "@/components/landing/CaptureDemo";
import { Reveal } from "@/components/landing/motion";
import { AuthDialogProvider, AuthLink } from "@/components/landing/AuthDialog";

// Signed-in visitors never see this page: src/proxy.ts sends them to /dashboard.

const serif = Instrument_Serif({
  weight: "400",
  style: ["normal", "italic"],
  subsets: ["latin"],
  variable: "--font-instrument",
});

export const metadata: Metadata = {
  title: "Pramaan: answers from your case files, with the page they came from",
  description:
    "Pramaan reads the PDFs in each matter and answers with a quote and a page number, or says “not found”. Court diary, reminders, client updates and billing for litigation practices in India.",
};

export default function Landing() {
  return (
    <AuthDialogProvider>
      <div className={`${serif.variable} min-h-screen overflow-x-clip bg-paper text-ink selection:bg-marker`}>
        <Nav />
        <Hero />
        <Marquee />
        <Meaning />
        <Familiar />
        <Features />
        <Trust />
        <HowItWorks />
        <Note />
        <Footer />
      </div>
    </AuthDialogProvider>
  );
}

/* ---------------------------------------------------------------- pieces */

function Mark({ size = "h-7 w-7", icon = "h-4 w-4" }: { size?: string; icon?: string }) {
  return (
    <span
      className={`flex ${size} items-center justify-center rounded-[8px] bg-gradient-to-b from-[#2e8fff] to-brand-600 text-white shadow-[0_1px_3px_rgb(0_113_227/0.35)]`}
    >
      <Icons.Logo className={icon} />
    </span>
  );
}

function PrimaryButton({ children }: { children: React.ReactNode }) {
  return (
    <AuthLink
      mode="signup"
      className="group inline-flex items-center gap-2 rounded-full bg-ink px-5 py-3 text-[15px] font-medium text-paper shadow-[0_1px_0_rgb(255_255_255/0.15)_inset,0_6px_16px_-6px_rgb(23_22_15/0.5)] transition hover:bg-[#2a281f] active:scale-[0.98]"
    >
      {children}
      <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 transition-transform duration-300 ease-spring group-hover:translate-x-1" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d="M3 8h10M9 4l4 4-4 4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </AuthLink>
  );
}

function Eyebrow({ children }: { children: React.ReactNode }) {
  return <p className="mb-4 font-mono text-[11.5px] uppercase tracking-[0.18em] text-ink-3">{children}</p>;
}

/* ---------------------------------------------------------------- nav */

function Nav() {
  return (
    <header className="sticky top-0 z-40 border-b border-transparent bg-paper/80 backdrop-blur-md supports-[backdrop-filter]:bg-paper/65">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-5 sm:px-8">
        <Link href="/" className="flex items-center gap-2.5 text-[16px] font-semibold tracking-tight">
          <Mark />
          Pramaan
        </Link>
        <nav className="hidden items-center gap-6 text-[14px] text-ink-2 md:flex">
          <a href="#features" className="transition-colors hover:text-ink">What&rsquo;s inside</a>
          <a href="#trust" className="transition-colors hover:text-ink">How we handle your files</a>
          <a href="#how" className="transition-colors hover:text-ink">Getting started</a>
        </nav>
        <div className="ml-auto flex items-center gap-1 sm:gap-2">
          <AuthLink mode="login" className="rounded-full px-3.5 py-2 text-[14px] font-medium text-ink-2 transition-colors hover:text-ink">
            Sign in
          </AuthLink>
          <AuthLink
            mode="signup"
            className="rounded-full bg-ink px-4 py-2 text-[14px] font-medium text-paper transition hover:bg-[#2a281f] active:scale-[0.98]"
          >
            Get started
          </AuthLink>
        </div>
      </div>
    </header>
  );
}

/* ---------------------------------------------------------------- hero */

function Hero() {
  return (
    <section className="relative px-5 pb-20 pt-14 sm:px-8 sm:pt-20">
      {/* faint ruled-paper texture */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-0 opacity-[0.55] [background-image:linear-gradient(to_bottom,transparent_31px,var(--color-rule)_32px)] [background-size:100%_32px] [mask-image:radial-gradient(ellipse_70%_60%_at_50%_30%,black,transparent)]"
      />
      <div className="relative mx-auto max-w-6xl">
        <div className="mx-auto max-w-3xl text-center">
          <p className="mx-auto mb-7 inline-flex animate-slide-up items-center gap-2 rounded-full border border-rule bg-white/70 py-1 pl-1.5 pr-3.5 text-[13px] text-ink-2 shadow-[0_1px_2px_rgb(0_0_0/0.04)]">
            <span className="rounded-full bg-marker px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-ink">Early access</span>
            Built for litigation practices in India
          </p>

          <h1 className="animate-slide-up font-display text-[46px] leading-[0.98] tracking-[-0.02em] [animation-delay:80ms] sm:text-[72px] lg:text-[84px]">
            Answers from your case files,{" "}
            <span className="italic text-ink-2">with the page</span>{" "}
            <span className="relative inline-block whitespace-nowrap">
              they came from.
              <svg
                viewBox="0 0 300 20"
                preserveAspectRatio="none"
                className="absolute -bottom-1.5 left-0 h-3.5 w-full text-brand-600 sm:-bottom-2.5 sm:h-5"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M3 13 C 50 5, 95 4, 140 9 S 230 16, 297 6"
                  stroke="currentColor"
                  strokeWidth="3.2"
                  strokeLinecap="round"
                  pathLength={1}
                  strokeDasharray="1"
                  className="animate-draw"
                />
              </svg>
            </span>
          </h1>

          <p className="mx-auto mt-8 max-w-xl animate-slide-up text-[17px] leading-relaxed text-ink-2 [animation-delay:160ms] sm:text-[18.5px]">
            Pramaan reads the PDFs in each matter (pleadings, orders, leases, letters) and answers your questions with a quote and
            a page number. When the documents don&rsquo;t say, it tells you so instead of guessing.
          </p>

          <div className="mt-9 flex animate-slide-up flex-col items-center justify-center gap-3 [animation-delay:240ms] sm:flex-row">
            <PrimaryButton>Start with one matter</PrimaryButton>
            <a href="#how" className="rounded-full px-5 py-3 text-[15px] font-medium text-ink-2 underline decoration-rule decoration-2 underline-offset-4 transition-colors hover:text-ink hover:decoration-ink-3">
              See how it works
            </a>
          </div>
        </div>

        <div className="relative mx-auto mt-16 max-w-5xl animate-sheet-in [animation-delay:350ms] sm:mt-20">
          {/* Sticky notes around the demo */}
          <div
            aria-hidden="true"
            style={{ "--tilt": "-5deg" } as React.CSSProperties}
            className="absolute -left-[150px] top-24 z-10 hidden w-40 animate-float rounded-sm bg-marker p-3.5 font-display text-[17px] leading-snug text-ink shadow-[0_10px_20px_-8px_rgb(80_60_0/0.35)] min-[1360px]:block"
          >
            &ldquo;Lock-in?&rdquo; <br />
            <span className="italic">p. 14, cl. 11.1</span> ✓
          </div>
          <div
            aria-hidden="true"
            style={{ "--tilt": "3deg", animationDelay: "-3s" } as React.CSSProperties}
            className="absolute -bottom-10 -right-8 z-10 hidden w-56 animate-float rounded-xl border border-rule bg-white p-3.5 shadow-[0_16px_30px_-12px_rgb(40_30_10/0.3)] lg:block"
          >
            <p className="text-[11px] font-medium uppercase tracking-wider text-ink-3">Next hearing</p>
            <p className="mt-1 text-[15px] font-semibold">Thu, 14 Jan · 2:00 PM</p>
            <p className="text-[12.5px] text-ink-2">Court 7 · alert a day before</p>
          </div>
          <AskDemo />
        </div>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- marquee */

const PAPERS = [
  "Plaints",
  "Written statements",
  "Order sheets",
  "Lease deeds",
  "Affidavits",
  "Engagement letters",
  "Legal notices",
  "Sale deeds",
  "Court-fee receipts",
  "Scanned annexures",
  "Judgments",
  "Vakalatnamas",
];

function Marquee() {
  const row = PAPERS.map((p) => (
    <span key={p} className="flex items-center gap-10 whitespace-nowrap">
      {p}
      <span className="text-[14px] text-ink-3">§</span>
    </span>
  ));
  return (
    <div className="border-y border-rule bg-paper-2/50 py-5">
      <p className="sr-only">Works with: {PAPERS.join(", ")}.</p>
      <div aria-hidden="true" className="flex overflow-hidden [mask-image:linear-gradient(to_right,transparent,black_12%,black_88%,transparent)]">
        <div className="flex w-max animate-marquee gap-10 pr-10 font-display text-[24px] italic text-ink-2 hover:[animation-play-state:paused]">
          {row}
          {row}
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- meaning */

function Meaning() {
  return (
    <section className="px-5 py-24 sm:px-8 sm:py-32">
      <Reveal className="mx-auto grid max-w-5xl items-center gap-10 md:grid-cols-[auto_1fr] md:gap-16">
        <div className="text-center md:text-left">
          <p className="text-[84px] leading-none text-ink sm:text-[112px]" lang="sa">प्रमाण</p>
          <p className="mt-3 font-display text-[19px] italic text-ink-2">
            pramāṇa, <span className="not-italic text-ink-3">n.</span> proof; the means by which a thing is known.
          </p>
        </div>
        <div className="md:border-l md:border-rule md:pl-16">
          <p className="font-display text-[30px] leading-[1.15] tracking-[-0.01em] sm:text-[38px]">
            We named it after the one thing an argument can&rsquo;t stand without.{" "}
            <span className="text-ink-3">Every answer in Pramaan shows its proof, or it isn&rsquo;t given.</span>
          </p>
        </div>
      </Reveal>
    </section>
  );
}

/* ---------------------------------------------------------------- familiar */

const PAINS = [
  { text: "“It’s in the reply somewhere. Page 40-something?”", tilt: "-2deg" },
  { text: "“I cannot miss a date. Not once.”", tilt: "1.5deg" },
  { text: "“After every hearing I type the same WhatsApp to the client.”", tilt: "-1deg" },
  { text: "“Chasing fees takes longer than the work.”", tilt: "2deg" },
];

function Familiar() {
  return (
    <section className="bg-paper-2/60 px-5 py-24 sm:px-8">
      <div className="mx-auto max-w-6xl">
        <Reveal>
          <Eyebrow>Sound familiar?</Eyebrow>
          <h2 className="max-w-2xl font-display text-[40px] leading-[1.02] tracking-[-0.015em] sm:text-[54px]">
            Practice is mostly paper, dates and follow-ups. <span className="italic text-ink-3">The law is the easy part.</span>
          </h2>
        </Reveal>
        <ul className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {PAINS.map((p, i) => (
            <Reveal as="li" key={p.text} delay={i * 90}>
              <div
                style={{ transform: `rotate(${p.tilt})` }}
                className="relative h-full rounded-[4px] bg-white px-5 pb-6 pt-9 shadow-[0_1px_2px_rgb(0_0_0/0.06),0_12px_24px_-16px_rgb(40_30_10/0.35)] transition-transform duration-500 ease-spring hover:!rotate-0 hover:-translate-y-1 [background-image:linear-gradient(to_bottom,transparent_27px,#e8eef7_28px)] [background-position:0_22px] [background-size:100%_28px]"
              >
                <span aria-hidden="true" className="absolute left-1/2 top-0 h-5 w-14 -translate-x-1/2 -translate-y-1/2 rotate-[-3deg] bg-[#efe4c6]/80" />
                <span aria-hidden="true" className="absolute inset-y-0 left-7 w-px bg-[#f3c7c7]" />
                <p className="pl-5 font-display text-[21px] leading-[28px] text-ink">{p.text}</p>
              </div>
            </Reveal>
          ))}
        </ul>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- features */

function Card({
  className = "",
  title,
  body,
  children,
  delay = 0,
}: {
  className?: string;
  title: string;
  body: string;
  children: React.ReactNode;
  delay?: number;
}) {
  return (
    <Reveal delay={delay} className={`group flex flex-col rounded-[22px] border border-rule bg-white p-6 transition-shadow duration-500 hover:shadow-[0_24px_50px_-30px_rgb(40_30_10/0.4)] sm:p-7 ${className}`}>
      <div className="mb-6 flex-1">{children}</div>
      <h3 className="text-[19px] font-semibold tracking-tight">{title}</h3>
      <p className="mt-1.5 text-[15px] leading-relaxed text-ink-2">{body}</p>
    </Reveal>
  );
}

function Features() {
  return (
    <section id="features" className="scroll-mt-16 px-5 py-24 sm:px-8 sm:py-32">
      <div className="mx-auto max-w-6xl">
        <Reveal className="mb-14 grid gap-6 md:grid-cols-2 md:items-end">
          <div>
            <Eyebrow>What&rsquo;s inside</Eyebrow>
            <h2 className="font-display text-[40px] leading-[1.02] tracking-[-0.015em] sm:text-[54px]">
              One place for the matter, <span className="italic">not just its files.</span>
            </h2>
          </div>
          <p className="max-w-md text-[16.5px] leading-relaxed text-ink-2 md:justify-self-end">
            Each matter holds its documents, court details, parties, hearings, reminders and bills. Pramaan reads the documents so the rest can fill itself in, and asks before it adds anything.
          </p>
        </Reveal>

        <div className="grid gap-5 lg:grid-cols-6">
          <Card
            className="lg:col-span-4"
            title="A court diary you can talk to"
            body="Type or say what happened in court, the way you&rsquo;d jot it down. Pramaan finds the matter (even through a typo), records the outcome and sets the next date with its alerts."
          >
            <CaptureDemo />
          </Card>

          <Card className="lg:col-span-2" title="Dates that don't slip" body="Every hearing and deadline gets alerts at the times you pick, and a morning brief of the day's board." delay={80}>
            <div className="relative flex h-full min-h-[150px] flex-col justify-center gap-2">
              {[
                { when: "1 week before", what: "Rejoinder due · Mehta v. State" },
                { when: "1 day before", what: "Hearing · Sharma v. Kapoor, 2 PM" },
                { when: "Today, 7:00 AM", what: "Your board: 4 matters listed" },
              ].map((n, i) => (
                <div
                  key={n.when}
                  style={{ marginLeft: `${i * 10}px`, animationDelay: `${i * -2.3}s` }}
                  className="animate-float rounded-xl border border-rule bg-paper px-3 py-2 text-[12.5px] shadow-[0_6px_14px_-10px_rgb(0_0_0/0.3)]"
                >
                  <span className="mr-1.5 inline-block h-1.5 w-1.5 -translate-y-px rounded-full bg-brand-500" />
                  <span className="font-medium">{n.when}</span>
                  <span className="block truncate pl-3 text-ink-2">{n.what}</span>
                </div>
              ))}
            </div>
          </Card>

          <Card className="lg:col-span-2" title="Paper books, numbered for you" body="Pick documents in filing order. You get one PDF with an index, running page numbers and annexure labels stamped on." delay={0}>
            <div className="relative mx-auto h-[150px] w-[180px]">
              {["P-3", "P-2", "P-1"].map((a, i) => (
                <div
                  key={a}
                  style={{ "--r": `${(i - 1) * 7}deg`, "--x": `${(i - 1) * 26}px` } as React.CSSProperties}
                  className="absolute inset-x-6 top-2 h-[134px] origin-bottom rounded-md border border-rule bg-white p-3 shadow-[0_6px_16px_-10px_rgb(0_0_0/0.35)] transition-transform duration-500 ease-spring [transform:translateX(calc(var(--x)*0.45))_rotate(calc(var(--r)*0.55))] group-hover:[transform:translateX(var(--x))_rotate(var(--r))]"
                >
                  <p className="text-right font-mono text-[9px] font-semibold text-sys-red">ANNEXURE {a}</p>
                  {Array.from({ length: 6 }, (_, j) => (
                    <div key={j} className="mt-2 h-[4px] rounded-full bg-paper-2" style={{ width: `${55 + ((j * 29) % 40)}%` }} />
                  ))}
                  <p className="absolute bottom-2 left-0 right-0 text-center font-mono text-[9px] text-ink-3">{[41, 23, 7][i]}</p>
                </div>
              ))}
            </div>
          </Card>

          <Card className="lg:col-span-2" title="Client updates, drafted" body="After a hearing, the WhatsApp message to your client is already written from the outcome and next date. You read it and press send." delay={80}>
            <div className="rounded-2xl bg-[#efeae2] p-3">
              <div className="ml-auto max-w-[92%] rounded-xl rounded-tr-sm bg-[#d9fdd3] px-3 py-2 text-[12.5px] leading-snug text-[#111b21] shadow-[0_1px_0.5px_rgb(0_0_0/0.13)]">
                Namaste Mr. Sharma. In your matter against Kapoor Builders, today&rsquo;s hearing was adjourned. The next date is <b>Thu, 4 Feb 2027 at 2:00 PM</b>. We&rsquo;ll update you after it.
                <span className="mt-0.5 block text-right text-[10px] text-[#667781]">draft · not sent</span>
              </div>
            </div>
          </Card>

          <Card className="lg:col-span-2" title="Bills that chase themselves" body="Hearings, time and court fees become a GST invoice in a click. Follow-ups are drafted for overdue clients, and nothing goes out until you send it." delay={160}>
            <div className="rounded-xl border border-rule bg-paper p-4 font-mono text-[12px]">
              <div className="flex items-baseline justify-between">
                <span className="font-semibold text-ink">INV/2026-27/014</span>
                <span className="rounded-full bg-sys-orange-bg px-2 py-0.5 font-sans text-[10.5px] font-medium text-sys-orange">12 days overdue</span>
              </div>
              <div className="mt-3 space-y-1 text-ink-2">
                <p className="flex justify-between"><span>3 effective hearings</span><span>45,000.00</span></p>
                <p className="flex justify-between"><span>CGST 9% + SGST 9%</span><span>8,100.00</span></p>
                <p className="flex justify-between"><span>Court fee (disb.)</span><span>2,500.00</span></p>
              </div>
              <p className="mt-2 flex justify-between border-t border-dashed border-rule pt-2 font-semibold text-ink">
                <span>Total</span>
                <span>₹55,600.00</span>
              </p>
            </div>
          </Card>
        </div>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- trust */

const PROMISES = [
  { title: "Every answer quotes its source.", body: "If no passage in the matter supports an answer, you get “not found”, not a confident guess." },
  { title: "Old drafts don’t answer.", body: "Upload a new version and only the latest is searched. The earlier one stays on file." },
  { title: "Matters stay inside the firm.", body: "A restricted matter is visible only to the people on it. To everyone else, it doesn’t exist." },
  { title: "Delete means gone.", body: "Removing a document also clears it from past answers and from any suggestion it produced." },
  { title: "Nothing reaches a client without your click.", body: "Invoices, reminders and WhatsApp updates wait as drafts until you send them." },
];

function Trust() {
  return (
    <section id="trust" className="relative scroll-mt-16 overflow-hidden bg-ink px-5 py-24 text-paper sm:px-8 sm:py-32">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-40 -top-40 h-[520px] w-[520px] rounded-full bg-brand-600/20 blur-[120px]"
      />
      <div className="relative mx-auto grid max-w-6xl gap-16 lg:grid-cols-[1fr_1.1fr]">
        <Reveal className="lg:sticky lg:top-28 lg:self-start">
          <p className="mb-4 font-mono text-[11.5px] uppercase tracking-[0.18em] text-paper/50">How we handle your files</p>
          <h2 className="font-display text-[44px] leading-[1] tracking-[-0.015em] sm:text-[60px]">
            A wrong answer is worse than <span className="italic text-marker">no answer.</span>
          </h2>
          <p className="mt-6 max-w-md text-[16.5px] leading-relaxed text-paper/65">
            Before Pramaan writes a word, it checks that what it found is close enough to your question. If it isn&rsquo;t, it stops there. That rule shapes everything else.
          </p>
        </Reveal>
        <ol className="divide-y divide-paper/10 border-y border-paper/10">
          {PROMISES.map((p, i) => (
            <Reveal as="li" key={p.title} delay={i * 70} className="flex gap-5 py-6">
              <span className="pt-1 font-mono text-[12px] text-paper/40">{String(i + 1).padStart(2, "0")}</span>
              <div>
                <h3 className="text-[18px] font-semibold tracking-tight">{p.title}</h3>
                <p className="mt-1 text-[15px] leading-relaxed text-paper/60">{p.body}</p>
              </div>
            </Reveal>
          ))}
        </ol>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- how */

const STEPS = [
  { n: "1", title: "Open a matter", body: "Court, case number, client and the next date. Restrict it to a few people if you like." },
  { n: "2", title: "Drop in the PDFs", body: "Typed or scanned. Pages with a text layer are read as they are; only scanned pages go through OCR." },
  { n: "3", title: "Ask, then check the page", body: "Every answer links to the passage it used, so you can read it in context before you rely on it." },
];

function HowItWorks() {
  return (
    <section id="how" className="scroll-mt-16 px-5 py-24 sm:px-8 sm:py-32">
      <div className="mx-auto max-w-6xl">
        <Reveal className="mx-auto max-w-2xl text-center">
          <Eyebrow>Getting started</Eyebrow>
          <h2 className="font-display text-[40px] leading-[1.02] tracking-[-0.015em] sm:text-[54px]">
            Ten minutes, <span className="italic">one matter.</span>
          </h2>
          <p className="mt-4 text-[16.5px] text-ink-2">No onboarding call, no migration project. Start with the case that&rsquo;s on your desk this week.</p>
        </Reveal>

        <div className="relative mt-16">
          <svg aria-hidden="true" className="absolute left-[16%] right-[16%] top-7 hidden h-4 w-[68%] text-ink-3 md:block" viewBox="0 0 600 16" preserveAspectRatio="none" fill="none">
            <path d="M2 8 C 150 0, 300 16, 598 8" stroke="currentColor" strokeWidth="1.4" strokeDasharray="5 7" />
          </svg>
          <ol className="grid gap-12 md:grid-cols-3 md:gap-8">
            {STEPS.map((s, i) => (
              <Reveal as="li" key={s.n} delay={i * 150} className="relative text-center">
                <span className="relative mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-rule bg-white font-display text-[28px] shadow-[0_6px_16px_-10px_rgb(0_0_0/0.3)]">
                  {s.n}
                </span>
                <h3 className="mt-6 text-[19px] font-semibold tracking-tight">{s.title}</h3>
                <p className="mx-auto mt-2 max-w-[290px] text-[15px] leading-relaxed text-ink-2">{s.body}</p>
              </Reveal>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- note + cta */

function Note() {
  return (
    <section className="px-5 pb-28 sm:px-8">
      <Reveal className="mx-auto max-w-3xl">
        <div className="relative rotate-[-0.6deg] rounded-[6px] bg-white px-7 py-10 shadow-[0_1px_2px_rgb(0_0_0/0.06),0_30px_60px_-30px_rgb(40_30_10/0.35)] sm:px-14 sm:py-14">
          <span aria-hidden="true" className="absolute -top-3 left-10 h-6 w-20 rotate-[-4deg] bg-marker/80" />
          <p className="font-mono text-[11.5px] uppercase tracking-[0.18em] text-ink-3">A short note</p>
          <div className="mt-5 space-y-4 font-display text-[22px] leading-[1.4] text-ink sm:text-[25px]">
            <p>Pramaan is early, and we&rsquo;re building it in the open.</p>
            <p className="text-ink-2">
              It won&rsquo;t write your arguments. It will find the clause, remember the date, draft the update and keep the bill straight, and it will
              always show you where it got something from.
            </p>
            <p className="text-ink-2">If a part of your practice takes longer than it should, tell us. It may be the next thing we build.</p>
          </div>
          <p className="mt-8 font-display text-[22px] italic text-ink">The Pramaan team</p>

          <div className="mt-10 flex flex-col items-start gap-4 border-t border-dashed border-rule pt-8 sm:flex-row sm:items-center">
            <PrimaryButton>Start with one matter</PrimaryButton>
            <p className="text-[14px] text-ink-3">In the browser and on Android.</p>
          </div>
        </div>
      </Reveal>
    </section>
  );
}

function Footer() {
  return (
    <footer className="border-t border-rule px-5 py-10 sm:px-8">
      <div className="mx-auto flex max-w-6xl flex-col items-center gap-4 text-[13.5px] text-ink-3 sm:flex-row">
        <span className="flex items-center gap-2 font-medium text-ink-2">
          <Mark size="h-6 w-6" icon="h-3.5 w-3.5" />
          Pramaan
        </span>
        <span>Answers with the page they came from.</span>
        <span className="flex gap-5 sm:ml-auto">
          <AuthLink mode="login" className="hover:text-ink">Sign in</AuthLink>
          <AuthLink mode="signup" className="hover:text-ink">Create an account</AuthLink>
        </span>
      </div>
    </footer>
  );
}
