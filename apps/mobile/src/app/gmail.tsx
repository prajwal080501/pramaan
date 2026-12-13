import { router } from "expo-router";
import { useEffect } from "react";
import { Loading } from "@/components/ui";

/**
 * pramaan://gmail is where Google's Gmail-connect flow returns. The Team screen reads the result
 * from the browser session; this route only catches the deep link and steps back.
 */
export default function GmailReturn() {
  useEffect(() => {
    if (router.canGoBack()) router.back();
    else router.replace("/team");
  }, []);
  return <Loading />;
}
