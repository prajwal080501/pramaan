import { useState } from "react";
import { KeyboardAvoidingView, ScrollView, Text, View } from "react-native";
import { Button, ErrorText, Field } from "@/components/ui";
import { useSession } from "@/lib/session";
import { type } from "@/lib/theme";

export default function Signup() {
  const { signUp } = useSession();
  const [name, setName] = useState("");
  const [firmName, setFirmName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    if (!name.trim() || !email.trim()) return setError("Enter your name and email");
    if (password.length < 8) return setError("Use at least 8 characters for the password");
    setBusy(true);
    setError("");
    try {
      await signUp({ name: name.trim(), email: email.trim().toLowerCase(), password, firmName: firmName.trim() });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create the account");
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior="height">
      <ScrollView contentContainerStyle={{ padding: 20, gap: 12 }} keyboardShouldPersistTaps="handled">
        <Text style={type.small}>You start your own firm as its admin. To join a colleague’s firm, accept their invitation on the web.</Text>
        <Field label="Your name" value={name} onChangeText={setName} autoComplete="name" />
        <Field label="Firm or chamber name (optional)" value={firmName} onChangeText={setFirmName} />
        <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" />
        <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" />
        <ErrorText>{error}</ErrorText>
        <View style={{ marginTop: 4 }}>
          <Button title="Create account" onPress={submit} busy={busy} />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
