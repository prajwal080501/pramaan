"use client";

import { useEffect, useState } from "react";
import {
  EmptyRow,
  FormError,
  GroupedSection,
  Icons,
  InfoRow,
  SegmentedControl,
  Spinner,
  StatusDot,
  button,
  rowInputClass,
} from "./ui";
import { PartySheet, ReminderSheet } from "./MatterSheets";
import ClientPicker from "./ClientPicker";
import { AccessRow } from "./AccessSheet";
import Link from "next/link";
import {
  ROLES,
  ROLE_LABEL,
  STATUS_LABEL,
  STATUS_TONE,
  api,
  formatDue,
  type ClientRef,
  type Matter,
  type MatterStatus,
  type Party,
  type Reminder,
} from "@/lib/matter";
import type { OpenSource } from "./ChatPanel";
import ListOfDates from "./ListOfDates";
import { ShareWithClient } from "./ClientUpdate";
import { useMe } from "./MeProvider";

type MatterForm = Record<
  "name" | "matterNumber" | "practiceArea" | "description" | "court" | "caseNumber" | "judge" | "openedAt",
  string
> & { status: MatterStatus; client: ClientRef | null };

type TextKey = Exclude<keyof MatterForm, "client" | "status">;

const toForm = (m: Matter): MatterForm => ({
  name: m.name,
  matterNumber: m.matterNumber ?? "",
  client: m.client,
  practiceArea: m.practiceArea ?? "",
  description: m.description ?? "",
  court: m.court ?? "",
  caseNumber: m.caseNumber ?? "",
  judge: m.judge ?? "",
  openedAt: m.openedAt ? m.openedAt.slice(0, 10) : "",
  status: m.status,
});

export default function MatterPanel({
  spaceId,
  onOpenSource,
  onRenamed,
}: {
  spaceId: string;
  onOpenSource: OpenSource;
  onRenamed: (name: string) => void;
}) {
  const { can } = useMe();
  const [matter, setMatter] = useState<Matter | null>(null);
  const [parties, setParties] = useState<Party[]>([]);
  const [hearings, setHearings] = useState<Reminder[]>([]);
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState<MatterForm | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [partySheet, setPartySheet] = useState<{ party?: Party } | null>(null);
  const [hearingSheet, setHearingSheet] = useState<{ reminder?: Reminder } | null>(null);

  useEffect(() => {
    let ignore = false;
    Promise.all([
      api<Matter>(`/spaces/${spaceId}/matter`),
      api<Party[]>(`/spaces/${spaceId}/parties`),
      api<Reminder[]>(`/spaces/${spaceId}/reminders`),
    ])
      .then(([m, p, r]) => {
        if (ignore) return;
        setMatter(m);
        setParties(p);
        setHearings(r.filter((x) => x.kind === "hearing" && x.status === "open"));
      })
      .catch(() => {});
    return () => {
      ignore = true;
    };
  }, [spaceId, version]);

  const reload = () => setVersion((v) => v + 1);

  async function saveMatter() {
    if (!editing) return;
    setSaving(true);
    setError("");
    try {
      const updated = await api<Matter>(`/spaces/${spaceId}/matter`, {
        method: "PATCH",
        body: { ...editing, client: undefined, clientId: editing.client?.id ?? null, openedAt: editing.openedAt || null },
      });
      setMatter(updated);
      if (updated.name !== matter?.name) onRenamed(updated.name);
      setEditing(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  async function dismissParty(p: Party) {
    await api(`/spaces/${spaceId}/parties/${p.id}/dismiss`, { method: "POST" });
    reload();
  }

  if (!matter) {
    return (
      <div className="grid gap-6 lg:grid-cols-2">
        {[0, 1].map((i) => (
          <div key={i} className="space-y-2 rounded-[12px] bg-white p-4">
            <div className="skeleton h-4 w-1/3" />
            <div className="skeleton h-4 w-2/3" />
            <div className="skeleton h-4 w-1/2" />
          </div>
        ))}
      </div>
    );
  }

  const active = parties.filter((p) => p.status === "active");
  const suggested = parties.filter((p) => p.status === "suggested");
  const nextHearing = hearings[0];
  const field = (k: TextKey) => ({
    value: editing?.[k] ?? "",
    onChange: (e: { target: { value: string } }) => setEditing((f) => (f ? { ...f, [k]: e.target.value } : f)),
  });
  const editRow = (label: string, k: TextKey, placeholder = "", type = "text") => (
    <label className="flex min-h-11 items-center gap-4 px-4 py-1.5">
      <span className="w-32 shrink-0 text-[15px] text-label">{label}</span>
      <input type={type} placeholder={placeholder} className={rowInputClass} {...field(k)} />
    </label>
  );
  const show = (v: string | null) => v || <span className="text-label-4">Not set</span>;

  return (
    <div className="animate-fade-in pb-8">
      <div className="mb-4 flex items-center justify-end gap-2">
        {editing ? (
          <>
            <button onClick={() => (setEditing(null), setError(""))} className={button("secondary", "sm")}>
              Cancel
            </button>
            <button onClick={saveMatter} disabled={saving || !editing.name.trim()} className={button("primary", "sm")}>
              {saving && <Spinner />}
              Done
            </button>
          </>
        ) : (
          <button onClick={() => setEditing(toForm(matter))} className={button("secondary", "sm")}>
            <Icons.Pencil className="h-3.5 w-3.5" /> Edit details
          </button>
        )}
      </div>
      <FormError message={error} />

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <div className="space-y-6">
          <GroupedSection title="Matter">
            {editing ? (
              <>
                {editRow("Name", "name")}
                {editRow("Matter no.", "matterNumber", "e.g. 2026/CIV/014")}
                <div className="flex min-h-11 items-start gap-4 px-4 py-2.5">
                  <label htmlFor="matter-client" className="w-32 shrink-0 pt-px text-[15px] text-label">
                    Client
                  </label>
                  <ClientPicker
                    id="matter-client"
                    compact
                    value={editing.client}
                    onChange={(client) => setEditing((f) => (f ? { ...f, client } : f))}
                  />
                </div>
                {editRow("Practice area", "practiceArea", "e.g. Real estate")}
                {editRow("Opened", "openedAt", "", "date")}
                <div className="px-4 py-2.5">
                  <SegmentedControl
                    label="Status"
                    value={editing.status}
                    onChange={(status) => setEditing((f) => (f ? { ...f, status } : f))}
                    className="w-full"
                    options={(Object.keys(STATUS_LABEL) as MatterStatus[]).map((s) => ({ value: s, label: STATUS_LABEL[s] }))}
                  />
                </div>
              </>
            ) : (
              <>
                <InfoRow label="Status">
                  <span className="inline-flex items-center gap-1.5">
                    <StatusDot tone={STATUS_TONE[matter.status]} />
                    {STATUS_LABEL[matter.status]}
                  </span>
                </InfoRow>
                <InfoRow label="Matter no.">{show(matter.matterNumber)}</InfoRow>
                <InfoRow label="Client">
                  {matter.client ? (
                    <Link href={`/clients/${matter.client.id}`} className="text-brand-600 hover:text-brand-800">
                      {matter.client.name}
                    </Link>
                  ) : (
                    show(null)
                  )}
                </InfoRow>
                <InfoRow label="Practice area">{show(matter.practiceArea)}</InfoRow>
                <InfoRow label="Opened">
                  {matter.openedAt ? new Date(matter.openedAt).toLocaleDateString(undefined, { dateStyle: "medium" }) : show(null)}
                </InfoRow>
              </>
            )}
          </GroupedSection>

          {!editing && <AccessRow matter={matter} onChanged={() => setVersion((v) => v + 1)} />}

          <GroupedSection title="Description">
            {editing ? (
              <textarea
                {...field("description")}
                rows={4}
                placeholder="What the matter is about"
                aria-label="Description"
                className="block w-full resize-none bg-transparent px-4 py-3 text-[15px] text-label placeholder:text-label-3 focus:outline-none"
              />
            ) : matter.description ? (
              <p className="whitespace-pre-wrap px-4 py-3 text-[15px] leading-relaxed text-label">{matter.description}</p>
            ) : (
              <EmptyRow>No description</EmptyRow>
            )}
          </GroupedSection>

          <GroupedSection
            title="Court"
            action={
              !editing && (
                <button onClick={() => setHearingSheet({})} className="text-[13px] font-medium text-brand-600 hover:text-brand-800">
                  Add hearing
                </button>
              )
            }
          >
            {editing ? (
              <>
                {editRow("Court / forum", "court", "e.g. Bombay High Court")}
                {editRow("Case no.", "caseNumber", "e.g. CS 123/2026")}
                {editRow("Judge / bench", "judge", "Optional")}
              </>
            ) : (
              <>
                <InfoRow label="Court / forum">{show(matter.court)}</InfoRow>
                <InfoRow label="Case no.">{show(matter.caseNumber)}</InfoRow>
                <InfoRow label="Judge / bench">{show(matter.judge)}</InfoRow>
                <button
                  onClick={() => (nextHearing ? setHearingSheet({ reminder: nextHearing }) : setHearingSheet({}))}
                  className="flex min-h-11 w-full items-center gap-4 px-4 py-2.5 text-left transition-colors hover:bg-black/[0.02]"
                >
                  <span className="w-32 shrink-0 text-[15px] text-label">Next hearing</span>
                  <span className={`flex-1 text-right text-[15px] ${nextHearing ? "font-medium text-brand-600" : "text-label-4"}`}>
                    {nextHearing ? formatDue(nextHearing.dueAt, nextHearing.allDay) : "None scheduled"}
                  </span>
                  <Icons.ChevronRight className="h-4 w-4 text-label-4" />
                </button>
                {nextHearing && can("matters") && (
                  <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                    <span className="text-[13px] text-label-2">Tell the client about the next date</span>
                    <ShareWithClient spaceId={spaceId} hearingId={nextHearing.id} />
                  </div>
                )}
              </>
            )}
          </GroupedSection>
        </div>

        <div className="space-y-6">
          {suggested.length > 0 && (
            <GroupedSection
              title={
                <span className="inline-flex items-center gap-1.5">
                  <Icons.Sparkles className="h-3.5 w-3.5 text-brand-600" /> Suggested from documents
                </span>
              }
              footer="Found in your uploaded documents. Nothing is added until you confirm it."
            >
              {suggested.map((p) => (
                <div key={p.id} className="flex items-center gap-3 px-4 py-2.5">
                  <Avatar name={p.name} muted />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] text-label">{p.name}</p>
                    <p className="truncate text-[13px] text-label-2">
                      {ROLE_LABEL[p.role]}
                      {p.organisation ? ` · ${p.organisation}` : ""}
                      {p.sourceDocumentId && (
                        <>
                          {" · "}
                          <button
                            onClick={() =>
                              onOpenSource({ id: p.sourceDocumentId!, name: p.sourceDocumentName ?? "Document", page: p.sourcePage })
                            }
                            title={p.sourceQuote ?? undefined}
                            className="text-brand-600 hover:text-brand-800"
                          >
                            {p.sourcePage ? `p.${p.sourcePage}` : "source"}
                          </button>
                        </>
                      )}
                    </p>
                  </div>
                  <button onClick={() => dismissParty(p)} className={button("ghost", "sm")} aria-label={`Dismiss ${p.name}`}>
                    Dismiss
                  </button>
                  <button onClick={() => setPartySheet({ party: p })} className={button("secondary", "sm")}>
                    Add
                  </button>
                </div>
              ))}
            </GroupedSection>
          )}

          <GroupedSection
            title="Parties & contacts"
            action={
              <button onClick={() => setPartySheet({})} className="inline-flex items-center gap-1 text-[13px] font-medium text-brand-600 hover:text-brand-800">
                <Icons.Plus className="h-3.5 w-3.5" strokeWidth={2.4} /> Add
              </button>
            }
          >
            {active.length === 0 ? (
              <div className="flex flex-col items-center px-6 py-8 text-center">
                <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-brand-50 text-brand-600">
                  <Icons.Users className="h-6 w-6" />
                </span>
                <p className="text-[15px] font-medium text-label">No parties yet</p>
                <p className="mb-4 mt-0.5 text-[13px] text-label-2">Add the client, the other side, counsel and witnesses.</p>
                <button onClick={() => setPartySheet({})} className={button("primary", "sm")}>
                  <Icons.Plus className="h-4 w-4" strokeWidth={2.4} /> Add Party
                </button>
              </div>
            ) : (
              ROLES.flatMap((role) =>
                active
                  .filter((p) => p.role === role)
                  .map((p) => (
                    <div key={p.id} className="group flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-black/[0.02]">
                      <Avatar name={p.name} />
                      <button onClick={() => setPartySheet({ party: p })} className="min-w-0 flex-1 text-left">
                        <p className="truncate text-[15px] text-label">{p.name}</p>
                        <p className="truncate text-[13px] text-label-2">
                          {ROLE_LABEL[p.role]}
                          {p.organisation ? ` · ${p.organisation}` : ""}
                        </p>
                      </button>
                      {p.phone && (
                        <a href={`tel:${p.phone.replace(/[^\d+]/g, "")}`} className={contactBtn} title={`Call ${p.phone}`} aria-label={`Call ${p.name}`}>
                          <PhoneIcon />
                        </a>
                      )}
                      {p.email && (
                        <a href={`mailto:${p.email}`} className={contactBtn} title={p.email} aria-label={`Email ${p.name}`}>
                          <MailIcon />
                        </a>
                      )}
                      <Icons.ChevronRight className="h-4 w-4 shrink-0 text-label-4" />
                    </div>
                  ))
              )
            )}
          </GroupedSection>
        </div>
      </div>

      {!editing && (
        <div className="mt-6">
          <ListOfDates key={version} spaceId={spaceId} onOpenSource={onOpenSource} canEdit={can("matters")} />
        </div>
      )}

      {partySheet && (
        <PartySheet
          spaceId={spaceId}
          party={partySheet.party}
          onClose={() => setPartySheet(null)}
          onSaved={() => {
            setPartySheet(null);
            reload();
          }}
        />
      )}
      {hearingSheet && (
        <ReminderSheet
          spaceId={spaceId}
          reminder={hearingSheet.reminder}
          defaultKind="hearing"
          onClose={() => setHearingSheet(null)}
          onSaved={() => {
            setHearingSheet(null);
            reload();
          }}
        />
      )}
      {!editing && active.length === 0 && suggested.length === 0 && !matter.matterNumber && !matter.client && (
        <p className="mt-6 text-center text-[13px] text-label-2">
          Tip: tap <button onClick={() => setEditing(toForm(matter))} className="text-brand-600">Edit details</button> to add the
          matter number, client and court.
        </p>
      )}
    </div>
  );
}

const contactBtn =
  "flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-600 transition-colors hover:bg-brand-100";

function Avatar({ name, muted = false }: { name: string; muted?: boolean }) {
  const initials = name
    .split(/\s+/)
    .filter((w) => /^[\p{L}\p{N}]/u.test(w))
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
  return (
    <span
      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold ${
        muted ? "border-[1.5px] border-dashed border-label-4 bg-fill-2 text-label-2" : "bg-gradient-to-b from-[#a1a1a6] to-[#86868b] text-white"
      }`}
    >
      {initials || "?"}
    </span>
  );
}

const PhoneIcon = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden="true">
    <path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z" />
  </svg>
);
const MailIcon = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
    <rect x="3" y="5" width="18" height="14" rx="2.5" />
    <path d="M3.5 6.5l8.5 6.5 8.5-6.5" />
  </svg>
);
