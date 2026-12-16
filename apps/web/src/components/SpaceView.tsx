"use client";

import { use, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Icons, SegmentedControl, panelClass } from "./ui";
import MatterPanel from "./MatterPanel";
import RemindersPanel from "./RemindersPanel";
import BillingPanel from "./billing/BillingPanel";
import DraftsBoard from "./drafts/DraftsBoard";
import DocumentPanel from "./DocumentPanel";
import ChatPanel, { type ChatHandle } from "./ChatPanel";
import PdfViewer from "./PdfViewer";
import ChunkViewer from "./ChunkViewer";
import { useMe } from "./MeProvider";

type Tab = "chat" | "matter" | "reminders" | "drafts" | "billing";
const TABS: Tab[] = ["chat", "matter", "reminders", "drafts", "billing"];

interface SpaceSummary {
  id: string;
  name: string;
  matterNumber: string | null;
  client: { id: string; name: string } | null;
  overdueReminders: number;
}

export default function SpaceView({ params }: { params: Promise<{ id: string }> }) {
  const { id: spaceId } = use(params);
  const router = useRouter();
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab") as Tab | null;
  const { me, can } = useMe();
  // Accounts has no documents or chat; staff see billing for their own time only.
  const allowed = TABS.filter((t) => (t === "chat" ? can("chat") : t === "billing" ? can("billing") || can("billing.time") : true));
  const home: Tab = !me || can("chat") ? "chat" : "matter";
  const tab: Tab = tabParam && allowed.includes(tabParam) ? tabParam : home;

  const [viewingDoc, setViewingDoc] = useState<{
    id: string;
    name: string;
    page?: number | null;
  } | null>(null);
  const chat = useRef<ChatHandle>(null);
  const [space, setSpace] = useState<SpaceSummary | null>(null);
  const [viewingChunks, setViewingChunks] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => {
    let ignore = false;
    fetch("/api/spaces")
      .then((r) => (r.ok ? r.json() : []))
      .then((spaces: SpaceSummary[]) => {
        if (!ignore) setSpace(spaces.find((s) => s.id === spaceId) ?? null);
      });
    return () => {
      ignore = true;
    };
  }, [spaceId, tab]);

  // Tabs live in the URL so Back returns to the previous tab and links can open a tab directly.
  const selectTab = (next: Tab) => router.push(next === home ? `/space/${spaceId}` : `/space/${spaceId}?tab=${next}`, { scroll: false });

  return (
    <div className={`flex flex-col gap-3 animate-fade-in ${tab === "chat" ? "lg:h-[calc(100dvh-5.75rem)]" : ""}`}>
      <SpaceHeader space={space} loading={!space}>
        <SegmentedControl
          label="Space sections"
          value={tab}
          onChange={selectTab}
          className="w-full sm:w-auto"
          options={[
            ...(allowed.includes("chat") ? [{ value: "chat" as const, label: "Chat" }] : []),
            { value: "matter", label: "Matter" },
            {
              value: "reminders",
              label: (
                <>
                  Reminders
                  {space && space.overdueReminders > 0 && (
                    <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-[#ff3b30] px-1 text-[11px] font-semibold text-white">
                      {space.overdueReminders}
                    </span>
                  )}
                </>
              ),
            },
            { value: "drafts", label: "Drafts" },
            ...(allowed.includes("billing") ? [{ value: "billing" as const, label: can("billing") ? "Billing" : "Time" }] : []),
          ]}
        />
      </SpaceHeader>

      {/* Chat stays mounted (hidden) so a streaming answer survives a tab switch. */}
      {allowed.includes("chat") && (
      <div className={`min-h-0 flex-1 flex-col gap-3 lg:flex-row ${tab === "chat" ? "flex" : "hidden"}`}>
        <div className="flex h-[26rem] flex-col lg:h-auto lg:min-h-0 lg:w-2/5">
          <DocumentPanel
            spaceId={spaceId}
            onViewDoc={setViewingDoc}
            onViewChunks={setViewingChunks}
            onAsk={(q) => chat.current?.ask(q)}
          />
        </div>
        <div className="flex h-[38rem] flex-col lg:h-auto lg:min-h-0 lg:w-3/5">
          <ChatPanel ref={chat} spaceId={spaceId} onOpenSource={setViewingDoc} />
        </div>
      </div>
      )}

      {tab === "matter" && (
        <MatterPanel
          spaceId={spaceId}
          onOpenSource={setViewingDoc}
          onRenamed={(name) => setSpace((s) => (s ? { ...s, name } : s))}
        />
      )}
      {tab === "reminders" && <RemindersPanel spaceId={spaceId} onOpenSource={setViewingDoc} />}
      {tab === "drafts" && (
        <DraftsBoard
          spaceId={spaceId}
          initialId={searchParams.get("draft")}
          onOpen={(id) => router.replace(`/space/${spaceId}?tab=drafts${id ? `&draft=${id}` : ""}`, { scroll: false })}
        />
      )}
      {tab === "billing" && <BillingPanel spaceId={spaceId} onOpenSource={setViewingDoc} />}

      {viewingDoc && (
        <PdfViewer
          spaceId={spaceId}
          docId={viewingDoc.id}
          docName={viewingDoc.name}
          page={viewingDoc.page ?? null}
          onClose={() => setViewingDoc(null)}
        />
      )}

      {viewingChunks && (
        <ChunkViewer
          spaceId={spaceId}
          docId={viewingChunks.id}
          docName={viewingChunks.name}
          onClose={() => setViewingChunks(null)}
        />
      )}
    </div>
  );
}

function SpaceHeader({
  space,
  loading,
  children,
}: {
  space: { name: string; matterNumber: string | null; client: { id: string; name: string } | null } | null;
  loading: boolean;
  children?: React.ReactNode;
}) {
  const subtitle = space?.matterNumber ?? "";
  return (
    <div className="flex shrink-0 flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="flex min-w-0 flex-col gap-0.5">
        <Link
          href="/dashboard"
          className="-ml-1.5 inline-flex w-fit items-center gap-0.5 rounded-md py-0.5 pr-1.5 text-[15px] text-brand-600 transition-opacity hover:opacity-70"
        >
          <Icons.ChevronLeft className="h-5 w-5" strokeWidth={2.2} />
          Spaces
        </Link>
        {!loading && space ? (
          <>
            <h1 className="animate-fade-in truncate text-[28px] font-bold leading-tight tracking-tight text-label">{space.name}</h1>
            {(subtitle || space.client) && (
              <p className="truncate text-[15px] text-label-2">
                {subtitle}
                {subtitle && space.client && " · "}
                {space.client && (
                  <Link href={`/clients/${space.client.id}`} className="text-brand-600 hover:text-brand-800">
                    {space.client.name}
                  </Link>
                )}
              </p>
            )}
          </>
        ) : (
          <div className="skeleton my-1.5 h-7 w-48" />
        )}
      </div>
      {children}
    </div>
  );
}

function PanelSkeleton({ title }: { title: string }) {
  return (
    <div className={panelClass}>
      <div className="border-b border-separator px-5 py-3.5">
        <h2 className="text-[17px] font-semibold tracking-tight text-label">{title}</h2>
      </div>
      <div className="flex-1 space-y-3 p-5">
        <div className="skeleton h-4 w-3/4" />
        <div className="skeleton h-4 w-1/2" />
        <div className="skeleton h-4 w-2/3" />
      </div>
    </div>
  );
}

export function SpaceViewSkeleton() {
  return (
    <div className="flex flex-col gap-3 lg:h-[calc(100dvh-5.75rem)]">
      <SpaceHeader space={null} loading />
      <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row">
        <div className="flex flex-col lg:w-2/5">
          <PanelSkeleton title="Documents" />
        </div>
        <div className="flex flex-col lg:w-3/5">
          <PanelSkeleton title="Chat" />
        </div>
      </div>
    </div>
  );
}
