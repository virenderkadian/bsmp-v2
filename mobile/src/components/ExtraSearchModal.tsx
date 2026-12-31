import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import type { DriverExtraSearchResult } from "@shared/driver-api-types";
import { api, ApiError } from "@/api";
import { SafeModal } from "@/components/SafeModal";
import { radius } from "@/theme";
import { Chip, useColors } from "@/ui";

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
        A customer who is not on this route, delivered from your vehicle today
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
              <Pressable
                key={result.customerId}
                onPress={() => onPick(result)}
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  paddingVertical: 12,
                  borderBottomWidth: 1,
                  borderBottomColor: colors.border,
                  backgroundColor: pressed ? colors.surface2 : "transparent",
                })}
              >
                <View style={{ flex: 1, paddingRight: 10 }}>
                  <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700" }}>
                    {result.name}
                    {result.area ? <Text style={{ color: colors.inkSoft, fontWeight: "500" }}>{` · ${result.area}`}</Text> : null}
                  </Text>
                  {result.mobile ? (
                    <Text style={{ color: colors.inkSoft, fontSize: 13, marginTop: 2 }}>{result.mobile}</Text>
                  ) : null}
                  <Text style={{ color: colors.inkFaint, fontSize: 12.5, marginTop: 2 }}>
                    {result.onThisRoute ? (
                      "On your route"
                    ) : result.usualRoute ? (
                      <>
                        Usually:{" "}
                        <Text style={{ color: colors.ink, fontWeight: "800" }}>{shiftLabel(result.usualShift)}</Text>
                        {` · ${result.usualRoute}`}
                      </>
                    ) : (
                      "Usually: not on any route"
                    )}
                  </Text>
                </View>
                {result.onThisRoute ? (
                  <Chip label="Open stop" tone="brand" />
                ) : result.hasExtraToday ? (
                  <Chip label="Added today" tone="delivered" />
                ) : null}
              </Pressable>
            ))
          : null}
      </ScrollView>
    </SafeModal>
  );
}
