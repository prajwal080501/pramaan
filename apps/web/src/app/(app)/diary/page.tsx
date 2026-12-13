import { Suspense } from "react";
import DiaryView from "@/components/diary/DiaryView";

export default function DiaryPage() {
  return (
    <Suspense>
      <DiaryView />
    </Suspense>
  );
}
