import { useMemo, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { SafeModal } from "@/components/SafeModal";
import type { DriverSheetCustomer } from "@shared/driver-api-types";
import { productShortLabel } from "@/product-label";
import { radius } from "@/theme";
import { Chip, useColors } from "@/ui";

// Search-and-jump list over every stop on the route — the one clearly-scoped
// screen still missing from the original design. Implemented as a Modal
// rather than a separate expo-router screen: it reuses the run screen's
// already-loaded sheet and cursor state directly via props/closures (no
// cross-screen state passing needed), and RN's Modal renders through a true
// native presentation layer, so it's guaranteed to sit above everything —
// including the native tab bar — with none of the z-order uncertainty a
// second pushed route would carry.
export function StopsListModal({
  visible,
  onClose,
  customers,
  currentIndex,
  statusOf,
  onSelect,
  onSearchAll,
}: {
  visible: boolean;
  onClose: () => void;
  customers: DriverSheetCustomer[];
  currentIndex: number;
  statusOf: (customer: DriverSheetCustomer) => { tone: "delivered" | "skipped" | "pending"; label: string };
  onSelect: (index: number) => void;
  // Search the whole city for a customer not on this route (an extra delivery).
  // Absent when extras can't be added (a previous cycle).
  onSearchAll?: () => void;
}) {
  const colors = useColors();
  const [search, setSearch] = useState("");

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return customers;
    return customers.filter(
      (customer) => customer.name.toLowerCase().includes(query) || (customer.area ?? "").toLowerCase().includes(query),
    );
  }, [customers, search]);

  return (
    <SafeModal visible={visible} onClose={onClose}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 12 }}>
          <Text style={{ flex: 1, color: colors.ink, fontSize: 18, fontWeight: "800" }}>All stops</Text>
          <Pressable
            onPress={onClose}
            hitSlop={10}
            style={{ width: 34, height: 34, borderRadius: 11, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" }}
          >
            <Text style={{ color: colors.ink, fontSize: 16 }}>✕</Text>
          </Pressable>
        </View>

        <View style={{ paddingHorizontal: 16, paddingBottom: 10 }}>
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search name or area"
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

        <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }}>
          {filtered.length === 0 ? (
            <Text style={{ color: colors.inkFaint, fontSize: 14, textAlign: "center", marginTop: 30 }}>
              No matching customers.
            </Text>
          ) : (
            filtered.map((customer, position) => {
              const index = customers.findIndex((entry) => entry.customerId === customer.customerId);
              const isCurrent = index === currentIndex;
              const status = statusOf(customer);
              const summary = customer.products
                .filter((product) => Number(product.deliveredQty) > 0)
                .map((product) => `${productShortLabel(product)} ${product.deliveredQty}`)
                .join(" · ");

              const firstExtra = Boolean(customer.extra) && !filtered[position - 1]?.extra;

              return (
                <View key={customer.customerId}>
                {firstExtra ? (
                  <Text style={{ color: colors.inkFaint, fontSize: 11, fontWeight: "700", letterSpacing: 1.2, textTransform: "uppercase", marginTop: 16, marginBottom: 4 }}>
                    Extra deliveries
                  </Text>
                ) : null}
                <Pressable
                  onPress={() => onSelect(index)}
                  style={({ pressed }) => ({
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    paddingVertical: 12,
                    paddingHorizontal: isCurrent ? 10 : 0,
                    marginHorizontal: isCurrent ? -10 : 0,
                    borderRadius: isCurrent ? radius.md : 0,
                    borderBottomWidth: isCurrent ? 0 : 1,
                    borderBottomColor: colors.border,
                    backgroundColor: isCurrent ? colors.brandTint : pressed ? colors.surface2 : "transparent",
                  })}
                >
                  <View style={{ flex: 1, paddingRight: 10 }}>
                    <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700" }}>
                      {customer.extra ? "Extra · " : `${customer.sequenceNo}. `}{customer.name}
                    </Text>
                    {summary || customer.area ? (
                      <Text style={{ color: colors.inkFaint, fontSize: 12.5, marginTop: 2 }}>{summary || customer.area}</Text>
                    ) : null}
                  </View>
                  <Chip label={isCurrent ? "Now" : status.label} tone={isCurrent ? "brand" : status.tone} />
                </Pressable>
                </View>
              );
            })
          )}
          {onSearchAll ? (
            <Pressable
              onPress={onSearchAll}
              style={({ pressed }) => ({
                marginTop: 18,
                paddingVertical: 13,
                borderRadius: radius.md,
                borderWidth: 1,
                borderColor: colors.brand,
                alignItems: "center",
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <Text style={{ color: colors.brand, fontSize: 14, fontWeight: "800" }}>Not on your route? Search all customers</Text>
            </Pressable>
          ) : null}
        </ScrollView>
    </SafeModal>
  );
}
