import { Link } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button, ErrorText, Field, Icon } from "@/components/ui";
import { useSession } from "@/lib/session";
import { c, type } from "@/lib/theme";

export default function Login() {
  const { signIn } = useSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    if (!email.trim() || !password) return setError("Enter your email and password");
    setBusy(true);
    setError("");
    try {
      await signIn(email.trim().toLowerCase(), password);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not sign in");
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="height">
        <ScrollView contentContainerStyle={s.wrap} keyboardShouldPersistTaps="handled">
          <View style={s.logo}>
            <Icon name="gavel" size={30} color="#fff" />
          </View>
          <Text style={[type.title, { textAlign: "center" }]}>Verbatix</Text>
          <Text style={[type.small, { textAlign: "center", marginBottom: 24 }]}>Your matters, diary and documents, in your pocket.</Text>
          <View style={{ gap: 12 }}>
            <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" textContentType="emailAddress" />
            <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" onSubmitEditing={submit} returnKeyType="go" />
            <ErrorText>{error}</ErrorText>
            <Button title="Sign in" onPress={submit} busy={busy} />
          </View>
          <Text style={[type.small, { textAlign: "center", marginTop: 24 }]}>
            New here?{" "}
            <Link href="/signup" style={{ color: c.brand, fontWeight: "600" }}>
              Create an account
            </Link>
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  wrap: { flexGrow: 1, justifyContent: "center", padding: 24, gap: 6 },
  logo: { alignSelf: "center", width: 64, height: 64, borderRadius: 18, backgroundColor: c.brand, alignItems: "center", justifyContent: "center", marginBottom: 12 },
});
