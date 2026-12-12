"use client";

import { Modal, ModalHeader } from "./ui";

export default function PdfViewer({
  spaceId,
  docId,
  docName,
  page = null,
  onClose,
}: {
  spaceId: string;
  docId: string;
  docName: string;
  /** Open at this page (browser PDF viewers honour the #page= fragment). */
  page?: number | null;
  onClose: () => void;
}) {
  return (
    <Modal onClose={onClose} className="flex h-full max-h-[56rem] max-w-5xl flex-col overflow-hidden">
      <ModalHeader
        title={docName}
        subtitle={page ? `Opened at page ${page}, where the cited passage is` : undefined}
        onClose={onClose}
      />
      <div className="flex-1 border-t border-separator bg-[#525659]">
        <iframe
          key={`${docId}-${page ?? ""}`}
          src={`/api/spaces/${spaceId}/documents/${docId}${page ? `#page=${page}` : ""}`}
          className="h-full w-full"
          title={docName}
        />
      </div>
    </Modal>
  );
}
