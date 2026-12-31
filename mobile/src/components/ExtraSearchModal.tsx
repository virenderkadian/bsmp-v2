import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import type { DriverExtraSearchResult } from "@shared/driver-api-types";
import { api, ApiError } from "@/api";
import { SafeModal } from "@/components/SafeModal";
import { radius } from "@/theme";
import { Ionicons } from "@expo/vector-icons";
import { useColors } from "@/ui";

export function shiftLabel(shift: "MORNING" | "EVENING" | null | undefined): string {
  return shift === "EVENING" ? "Evening" : "Morning";
}

// Find any customer in the city to add as an extra delivery on this route: a
// one-off, a customer from the other shift, or covering for another vehicle.
// Needs a connection (it searches the server); saving the extra afterwards
// works offline like any other stop.
export function ExtraSearchModal({
  visible,
  onClose,
  routeId,
  date,
  onPick,
}: {
  visible: boolean;
  onClose: () => void;
  routeId: string;
  date: string;
  // Called with the chosen customer. The screen decides what to open: their
  // normal stop if they're on this route, otherwise the extra card.
  onPick: (result: DriverExtraSearchResult) => void;
}) {
  const colors = useColors();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<DriverExtraSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    if (!visible) return;
    const current = ++seq.current;
    if (query.trim().length < 2) return;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const response = await api.searchExtras(routeId, date, query.trim());
        if (current !== seq.current) return;
        setResults(response.results);
        setError(null);
      } catch (err) {
        if (current !== seq.current) return;
        setError(err instanceof ApiError && err.status === 0 ? "No connection. Searching needs the internet." : "Couldn't search. Try again.");
      } finally {
        if (current === seq.current) setLoading(false);
      }
    }, 1000);
    return () => clearTimeout(timer);
  }, [query, visible, routeId, date]);

  const shown = query.trim().length >= 2 ? results : [];

  return (
    <SafeModal visible={visible} onClose={onClose}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 4 }}>
        <Text style={{ flex: 1, color: colors.ink, fontSize: 18, fontWeight: "800" }}>Extra delivery</Text>
        <Pressable
          onPress={onClose}
          hitSlop={10}
          style={{ width: 34, height: 34, borderRadius: 11, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" }}
        >
          <Text style={{ color: colors.ink, fontSize: 16 }}>✕</Text>
        </Pressable>
      </View>
      <Text style={{ color: colors.inkSoft, fontSize: 13, paddingHorizontal: 16, paddingBottom: 10 }}>
        Milk given today to a customer who is not on your route
      </Text>

      <View style={{ paddingHorizontal: 16, paddingBottom: 10 }}>
        <TextInput
          value={query}
          onChangeText={(text) => {
            setQuery(text);
            setError(null);
          }}
          autoFocus
          placeholder="Search name, house number, code or mobile"
          placeholderTextColor={colors.inkFaint}
          style={{
            backgroundColor: colors.surface,
            borderColor: colors.border,
            borderWidth: 1,
            borderRadius: radius.md,
            paddingHorizontal: 14,
            paddingVertical: 11,
            color: colors.ink,
            fontSize: 14,
          }}
        />
      </View>

      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
        {loading ? <ActivityIndicator color={colors.brand} style={{ marginTop: 16 }} /> : null}
        {error ? <Text style={{ color: colors.danger, fontSize: 14, textAlign: "center", marginTop: 20 }}>{error}</Text> : null}
        {!loading && !error && query.trim().length >= 2 && shown.length === 0 ? (
          <Text style={{ color: colors.inkFaint, fontSize: 14, textAlign: "center", marginTop: 30 }}>No matching customers.</Text>
        ) : null}
        {!error
          ? shown.map((result) => (
              <ResultCard key={result.customerId} result={result} query={query.trim()} onPress={() => onPick(result)} />
            ))
          : null}
      </ScrollView>
    </SafeModal>
  );
}

// Fixed sun/moon colours so the shift reads by colour and shape, not words.
const SHIFT_COLOR = { MORNING: "#d97706", EVENING: "#4f46e5" } as const;

// The part of `text` that matches what was typed, in bold and tinted, so a
// driver can see at once why this customer came up (house number or phone).
function Highlighted({ text, query, color, strong }: { text: string; query: string; color: string; strong: string }) {
  const at = query.length >= 2 ? text.toLowerCase().indexOf(query.toLowerCase()) : -1;
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <Text style={{ color: strong, fontWeight: "900", backgroundColor: color }}>{text.slice(at, at + query.length)}</Text>
      {text.slice(at + query.length)}
    </>
  );
}

function ResultCard({ result, query, onPress }: { result: DriverExtraSearchResult; query: string; onPress: () => void }) {
  const colors = useColors();
  const shift = result.usualShift;
  const shiftColor = shift ? SHIFT_COLOR[shift] : colors.inkFaint;
  const mark = colors.brandTint;

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        gap: 12,
        padding: 14,
        marginBottom: 10,
        borderRadius: radius.lg,
        borderWidth: result.onThisRoute ? 1.5 : 1,
        borderColor: result.onThisRoute ? colors.brand : colors.border,
        backgroundColor: pressed ? colors.surface2 : colors.surface,
      })}
    >
      {/* Shift at a glance: sun = morning, moon = evening, person = no route. */}
      <View
        style={{
          width: 46,
          height: 46,
          borderRadius: 23,
          backgroundColor: shift ? `${shiftColor}22` : colors.surface2,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Ionicons name={shift === "EVENING" ? "moon" : shift === "MORNING" ? "sunny" : "person"} size={24} color={shiftColor} />
      </View>

      <View style={{ flex: 1, gap: 5 }}>
        <Text style={{ color: colors.ink, fontSize: 17, fontWeight: "800" }}>
          <Highlighted text={result.name} query={query} color={mark} strong={colors.brand} />
        </Text>

        {result.area || result.mobile ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 14, rowGap: 4 }}>
            {result.area ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                <Ionicons name="location" size={15} color={colors.inkSoft} />
                <Text style={{ color: colors.inkSoft, fontSize: 14, fontWeight: "600" }}>{result.area}</Text>
              </View>
            ) : null}
            {result.mobile ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                <Ionicons name="call" size={14} color={colors.inkSoft} />
                <Text style={{ color: colors.inkSoft, fontSize: 14, fontWeight: "600" }}>
                  <Highlighted text={result.mobile} query={query} color={mark} strong={colors.brand} />
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}

        {result.onThisRoute ? (
          <Tag icon="checkmark-circle" label="On your route · tap to open" fg={colors.brand} bg={colors.brandTint} />
        ) : result.usualRoute && shift ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", paddingVertical: 4, paddingHorizontal: 10, borderRadius: radius.pill, backgroundColor: `${shiftColor}18` }}>
            <Ionicons name="car" size={14} color={shiftColor} />
            <Text style={{ color: colors.ink, fontSize: 13 }}>
              <Text style={{ fontWeight: "900", color: shiftColor }}>{shiftLabel(shift)}</Text>
              {`  ${result.usualRoute}`}
            </Text>
          </View>
        ) : (
          <Tag icon="help-circle" label="Not on any route" fg={colors.inkSoft} bg={colors.surface2} />
        )}

        {result.hasExtraToday && !result.onThisRoute ? (
          <Tag icon="checkmark-done" label="Already added today · tap to edit" fg={colors.delivered} bg={colors.deliveredTint} />
        ) : null}
      </View>

      <Ionicons name="chevron-forward" size={22} color={colors.inkFaint} style={{ alignSelf: "center" }} />
    </Pressable>
  );
}

function Tag({ icon, label, fg, bg }: { icon: keyof typeof Ionicons.glyphMap; label: string; fg: string; bg: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 5, alignSelf: "flex-start", paddingVertical: 4, paddingHorizontal: 10, borderRadius: radius.pill, backgroundColor: bg }}>
      <Ionicons name={icon} size={14} color={fg} />
      <Text style={{ color: fg, fontSize: 13, fontWeight: "800" }}>{label}</Text>
    </View>
  );
}
