import { Alert, Linking } from "react-native";
import { api } from "./api";

interface ClientUpdate {
  text: string;
  phone: string | null;
  clientName: string | null;
}

/**
 * Draft the hearing update on the server (matter details and the recorded outcome only, never
 * document text) and open it in WhatsApp. The user reviews and presses send there; nothing goes
 * out from Pramaan. wa.me opens the WhatsApp app when it is installed, the browser otherwise.
 */
export async function shareHearingWithClient(spaceId: string, hearingId: string) {
  try {
    const u = await api<ClientUpdate>(`/spaces/${spaceId}/matter/hearings/${hearingId}/client-update`);
    await Linking.openURL(`https://wa.me/${u.phone ?? ""}?text=${encodeURIComponent(u.text)}`);
  } catch (e) {
    Alert.alert("Couldn't open WhatsApp", e instanceof Error ? e.message : "Try again");
  }
}

/** After recording an outcome: offer the WhatsApp update in one tap. */
export function offerClientUpdate(spaceId: string, hearingId: string, matterName: string) {
  Alert.alert("Update the client?", `Send ${matterName}'s client today's outcome and the next date on WhatsApp. You'll review it before sending.`, [
    { text: "Not now", style: "cancel" },
    { text: "WhatsApp", onPress: () => void shareHearingWithClient(spaceId, hearingId) },
  ]);
}
