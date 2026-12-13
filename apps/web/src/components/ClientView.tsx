"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import ClientSheet from "./ClientSheet";
import { useQuickCreate } from "./QuickCreate";
import { EmptyRow, GroupedSection, Icons, InfoRow, Spinner, StatusDot, button } from "./ui";
import {
  CLIENT_TYPE_LABEL,
  KIND_LABEL,
  STATUS_LABEL,
  STATUS_TONE,
  api,
  formatDue,
  initials,
  isOverdue,
  type ClientDetail,
} from "@/lib/matter";

/** One client: contact actions, details, their matters and what's coming up across them. */
export default function ClientView({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { newSpace } = useQuickCreate();
  const [client, setClient] = useState<ClientDetail | null>(null);
  const [missing, setMissing] = useState(false);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    let ignore = false;
    api<ClientDetail>(`/clients/${id}`)
      .then((c) => !ignore && setClient(c))
      .catch(() => !ignore && setMissing(true));
    return () => {
      ignore = true;
    };
  }, [id]);

  if (missing) {
    return (
      <div className="mx-auto max-w-3xl rounded-[14px] bg-white px-6 py-16 text-center shadow-[0_0_0_0.5px_rgb(0_0_0/0.06)]">
        <h1 className="text-[20px] font-semibold text-label">Client Not Found</h1>
        <p className="mb-6 mt-1 text-[15px] text-label-2">It may have been deleted.</p>
        <Link href="/clients" className={button("secondary")}>
          Back to Clients
        </Link>
      </div>
    );
  }
  if (!client) {
    return (
      <div className="flex justify-center py-16 text-label-3">
        <Spinner className="h-5 w-5" />
      </div>
    );
  }

  const org = client.type === "organisation";
  const details: [string, string | null][] = [
    ["Type", CLIENT_TYPE_LABEL[client.type]],
    ...(org ? [["Contact person", client.contactPerson] as [string, string | null]] : []),
    ["Email", client.email],
    ["Phone", client.phone],
    ["Address", client.address],
    ["PAN / GSTIN / ID", client.taxId],
  ];

  return (
    <div className="mx-auto max-w-3xl animate-fade-in">
      <Link
        href="/clients"
        className="mb-4 inline-flex items-center gap-0.5 text-[15px] text-brand-600 hover:text-brand-800"
      >
        <Icons.ChevronLeft className="h-4 w-4" /> Clients
      </Link>

      <header className="mb-8 flex flex-col items-center text-center">
        <span
          className={`mb-3 flex h-20 w-20 items-center justify-center text-[28px] font-semibold text-white ${
            org
              ? "rounded-[20px] bg-gradient-to-b from-[#8e8e93] to-[#636366]"
              : "rounded-full bg-gradient-to-b from-[#a1a1a6] to-[#86868b]"
          }`}
          aria-hidden="true"
        >
          {initials(client.name)}
        </span>
        <h1 className="text-[28px] font-bold leading-tight tracking-tight text-label">{client.name}</h1>
        <p className="mt-0.5 text-[15px] text-label-2">
          {org && client.contactPerson ? client.contactPerson : CLIENT_TYPE_LABEL[client.type]}
        </p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {client.phone && (
            <a href={`tel:${client.phone.replace(/[^\d+]/g, "")}`} className={button("secondary", "sm")}>
              <Icons.Phone className="h-4 w-4" /> Call
            </a>
          )}
          {client.email && (
            <a href={`mailto:${client.email}`} className={button("secondary", "sm")}>
              <Icons.Mail className="h-4 w-4" /> Email
            </a>
          )}
          <button onClick={() => setEditing(true)} className={button("secondary", "sm")}>
            <Icons.Pencil className="h-4 w-4" /> Edit
          </button>
        </div>
      </header>

      <div className="space-y-8">
        <GroupedSection
          title="Matters"
          action={
            <button
              onClick={() => newSpace({ id: client.id, name: client.name, type: client.type })}
              className="text-[15px] text-brand-600 hover:text-brand-800"
            >
              New Matter
            </button>
          }
        >
          {client.matters.length === 0 ? (
            <EmptyRow>No matters yet.</EmptyRow>
          ) : (
            client.matters.map((m) => (
              <Link
                key={m.id}
                href={`/space/${m.id}`}
                className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-black/[0.02]"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] text-label">{m.name}</span>
                  <span className="flex items-center gap-1.5 truncate text-[13px] text-label-2">
                    <StatusDot tone={STATUS_TONE[m.status]} />
                    {STATUS_LABEL[m.status]}
                    {m.matterNumber && <> · {m.matterNumber}</>}
                    {m.court && <> · {m.court}</>}
                  </span>
                </span>
                {m.overdueReminders > 0 ? (
                  <span className="shrink-0 text-[13px] font-medium text-sys-red">{m.overdueReminders} overdue</span>
                ) : (
                  m.nextReminder && (
                    <span className="shrink-0 text-[13px] text-label-2">
                      {formatDue(m.nextReminder.dueAt, m.nextReminder.allDay)}
                    </span>
                  )
                )}
                <Icons.ChevronRight className="h-4 w-4 shrink-0 text-label-4" />
              </Link>
            ))
          )}
        </GroupedSection>

        {client.reminders.length > 0 && (
          <GroupedSection title="Upcoming">
            {client.reminders.slice(0, 10).map((r) => {
              const late = isOverdue(r);
              return (
                <Link
                  key={r.id}
                  href={`/space/${r.spaceId}?tab=reminders`}
                  className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-black/[0.02]"
                >
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] ${
                      late ? "bg-sys-red-bg text-sys-red" : "bg-brand-50 text-brand-600"
                    }`}
                  >
                    <Icons.Calendar className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] text-label">{r.title}</span>
                    <span className="block truncate text-[13px] text-label-2">
                      {KIND_LABEL[r.kind]} · {r.spaceName}
                    </span>
                  </span>
                  <span className={`shrink-0 text-[13px] ${late ? "font-medium text-sys-red" : "text-label-2"}`}>
                    {late ? "Overdue · " : ""}
                    {formatDue(r.dueAt, r.allDay)}
                  </span>
                </Link>
              );
            })}
          </GroupedSection>
        )}

        <GroupedSection title="Details">
          {details.map(([label, value]) => (
            <InfoRow key={label} label={label}>
              {value || <span className="text-label-3">—</span>}
            </InfoRow>
          ))}
        </GroupedSection>

        {client.notes && (
          <GroupedSection title="Notes">
            <p className="whitespace-pre-wrap px-4 py-3 text-[15px] text-label">{client.notes}</p>
          </GroupedSection>
        )}
      </div>

      {editing && (
        <ClientSheet
          client={client}
          matterCount={client.matters.length}
          onClose={() => setEditing(false)}
          onSaved={(c) => {
            setClient((prev) => (prev ? { ...prev, ...c } : prev));
            setEditing(false);
          }}
          onDeleted={() => router.push("/clients")}
        />
      )}
    </div>
  );
}
