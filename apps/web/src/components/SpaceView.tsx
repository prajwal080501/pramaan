"use client";

import { use, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Icons, panelClass } from "./ui";
import DocumentPanel from "./DocumentPanel";
import ChatPanel, { type ChatHandle } from "./ChatPanel";
import PdfViewer from "./PdfViewer";
import ChunkViewer from "./ChunkViewer";

export default function SpaceView({ params }: { params: Promise<{ id: string }> }) {
  const { id: spaceId } = use(params);
  const [viewingDoc, setViewingDoc] = useState<{
    id: string;
    name: string;
    page?: number | null;
  } | null>(null);
  const chat = useRef<ChatHandle>(null);
  const [spaceName, setSpaceName] = useState<string | null>(null);

  useEffect(() => {
    let ignore = false;
    fetch("/api/spaces")
      .then((r) => (r.ok ? r.json() : []))
      .then((spaces: { id: string; name: string }[]) => {
        if (!ignore) setSpaceName(spaces.find((s) => s.id === spaceId)?.name ?? null);
      });
    return () => {
      ignore = true;
    };
  }, [spaceId]);
  const [viewingChunks, setViewingChunks] = useState<{ id: string; name: string } | null>(null);

  return (
    <div className="flex flex-col gap-3 animate-fade-in lg:h-[calc(100dvh-5.75rem)]">
      <SpaceHeader name={spaceName} />
      <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row">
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

function SpaceHeader({ name }: { name: string | null }) {
  return (
    <div className="flex shrink-0 flex-col gap-0.5">
      <Link
        href="/dashboard"
        className="-ml-1.5 inline-flex w-fit items-center gap-0.5 rounded-md py-0.5 pr-1.5 text-[15px] text-brand-600 transition-opacity hover:opacity-70"
      >
        <Icons.ChevronLeft className="h-5 w-5" strokeWidth={2.2} />
        Spaces
      </Link>
      {name ? (
        <h1 className="animate-fade-in truncate text-[28px] font-bold leading-tight tracking-tight text-label">{name}</h1>
      ) : (
        <div className="skeleton my-1.5 h-7 w-48" />
      )}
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
      <SpaceHeader name={null} />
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
